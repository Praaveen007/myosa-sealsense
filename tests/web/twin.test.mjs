// The simulated seal: does the seal's own C code notice what we do to the box?
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unhex } from '../../site/js/core/bytes.js';
import { hmacKey } from '../../site/js/core/sha256.js';
import * as S from '../../site/js/core/seal.js';
import { Firmware } from '../../site/js/core/firmware.js';
import { Twin } from '../../site/js/core/twin.js';
import * as O from '../../site/js/core/otp.js';
import { LOG_ATTACKS } from '../../site/js/core/attacks.js';

const fw = await Firmware.load(readFileSync(new URL('../../site/wasm/seal.wasm', import.meta.url)));

async function sealed() {
  const t = await Twin.create(fw), recs = [], ckpts = new Map();
  t.addEventListener('record', (e) => recs.push(S.parseRecord(e.detail.raw, e.detail.tag)));
  t.addEventListener('ckpt', (e) => ckpts.set(e.detail.ctr, e.detail.sig));
  t.arm(); t.tick(5000);
  assert.equal(t.state, 'INTACT');
  const events = () => recs.map((r) => r.event);
  return { t, recs, ckpts, events, verdict: async () => (await S.verify(t.device, recs, ckpts)).verdict };
}

test('waits for a closed lid before it starts watching', async () => {
  const t = await Twin.create(fw);
  t.openLid(); t.arm(); t.tick(10000);
  assert.equal(t.state, 'ARMING');
  t.closeLid(); t.tick(4000);
  assert.equal(t.state, 'INTACT');
});

test('two quiet hours on the road: heartbeats only', async () => {
  const s = await sealed();
  s.t.road = 60; s.t.tick(7200e3);
  assert.deepEqual([...new Set(s.events())], ['ARMED', 'HEARTBEAT']);
  assert.equal(s.recs.length, 25);
  assert.equal(await s.verdict(), 'INTACT');
});

test('drops are measured: 20, 40, 80 cm', async () => {
  for (const cm of [20, 40, 80]) {
    const s = await sealed(); s.t.drop(cm); s.t.tick(3000);
    const d = s.recs.filter((r) => r.event === 'DROP');
    assert.equal(d.length, 1); assert.equal(s.recs.length, 2, 'one drop is one record');
    assert.ok(Math.abs(d[0].v[1] - cm) / cm < 0.16, `${d[0].v[1]} cm for ${cm} cm`);
    assert.equal(await s.verdict(), 'ALERT');
  }
});

test('knock, lean, heat', async () => {
  const s = await sealed();
  s.t.knock(4); s.t.tick(3000);
  s.t.leanTo(60); s.t.tick(4000); s.t.leanTo(0); s.t.tick(3000);
  s.t.climate(24, 60); s.t.tick(180e3); s.t.climate(4, 60); s.t.tick(400e3);
  const e = s.events();
  for (const want of ['SHOCK', 'TILT', 'TEMP_HIGH', 'TEMP_OK']) assert.equal(e.filter((x) => x === want).length, 1, want);
  assert.equal(await s.verdict(), 'ALERT');
});

test('opening: caught by light and by the switch', async () => {
  const s = await sealed(); s.t.openLid(); s.t.tick(2000);
  assert.ok(s.events().includes('LID_LIGHT') && s.events().includes('LID_SWITCH'));
  assert.equal(await s.verdict(), 'TAMPERED');
});

test('opening in the dark: the switch still catches it', async () => {
  const s = await sealed(); s.t.dark = true; s.t.openLid(); s.t.tick(2000);
  assert.deepEqual(s.events(), ['ARMED', 'LID_SWITCH']);
  assert.equal(await s.verdict(), 'TAMPERED');
});

test('known limit: dark, still, and the switch held down is not noticed', async () => {
  const s = await sealed(); s.t.dark = true; s.t.switchHeld = true; s.t.openLid(); s.t.tick(60e3);
  assert.equal(await s.verdict(), 'INTACT');
});

test('pulling the battery is recorded', async () => {
  const s = await sealed(); s.t.tick(600e3); s.t.cutPower(); s.t.tick(900e3); s.t.restorePower(); s.t.tick(10e3);
  assert.ok(s.events().includes('POWER_LOSS'));
  assert.equal(await s.verdict(), 'TAMPERED');
});

test('authorised opening and one-time tokens', async () => {
  const s = await sealed(), k = hmacKey(unhex(s.t.device.hmac_key));
  const tok = (c) => S.commandToken(k, s.t.dev, s.recs.at(-1).ctr, s.recs.at(-1).tag, c);
  assert.equal(s.t.authorise(new Uint8Array(32)), false);
  const a = tok('A');
  assert.equal(s.t.authorise(a), true);
  assert.equal(s.t.authorise(a), false, 'the same token again');
  s.t.openLid(); s.t.tick(2000);
  assert.equal(await s.verdict(), 'INTACT');
  await s.t.handover('Lab reception, desk 2');
  assert.equal(s.t.disarm(tok('D')), true);
  assert.equal(s.t.state, 'DISARMED');
  const rep = await S.verify(s.t.device, s.recs, s.ckpts);
  assert.deepEqual(rep.checkpoints.map((c) => c.ok), [true]);
});

test('opening with the code on the phone', async () => {
  const s = await sealed(), secret = O.phoneSecret(hmacKey(unhex(s.t.device.hmac_key)), s.t.dev), now = () => O.openingCode(secret, s.t.time);
  assert.equal(s.t.openingCode, now());
  assert.equal(s.t.tryCode(O.openingCode(secret, s.t.time - 300)), 'wrong');
  const c = now();
  assert.equal(s.t.tryCode(c), 'ok');
  assert.equal(s.t.tryCode(c), 'wrong', 'the same code again');
  s.t.openLid(); s.t.tick(2000); s.t.closeLid(); s.t.tick(1000);
  assert.equal(await s.verdict(), 'INTACT');
  assert.match(S.describe(s.recs.find((r) => r.code === S.EV.AUTH_OPEN)), /code on the phone/);
});

test('guessing the opening code: signed, and slowed down', async () => {
  const s = await sealed(), good = s.t.openingCode, bad = good === '111111' ? '222222' : '111111';
  assert.deepEqual([s.t.tryCode(bad), s.t.tryCode(bad), s.t.tryCode(bad), s.t.tryCode(s.t.openingCode)], ['wrong', 'wrong', 'wait', 'wait']);
  assert.equal(s.recs.at(-1).event, 'WRONG_CODE');
  assert.equal(await s.verdict(), 'ALERT');
  s.t.tick(61e3);
  assert.equal(s.t.tryCode(s.t.openingCode), 'ok');
});

test('the opening code is only on the screen before the seal is armed', async () => {
  const t = await Twin.create(fw);
  assert.equal(t.showPage(2), true);
  t.arm(); t.tick(5000);
  assert.equal(t.page, 0); assert.equal(t.showPage(2), false);
});

test('every attack on the log is caught', async () => {
  const s = await sealed();
  await s.t.handover('Courier A'); s.t.tick(700e3); s.t.locate(11.5, 77.2);
  s.t.drop(35); s.t.tick(5000); s.t.openLid(); s.t.tick(2000); s.t.closeLid(); s.t.tick(700e3);
  await s.t.handover('Courier B'); s.t.tick(400e3);
  const last = s.recs.at(-1).ctr;
  for (const [id, a] of Object.entries(LOG_ATTACKS)) {
    const x = a.run({ recs: s.recs, ckpts: s.ckpts, device: s.t.device });
    const rep = await S.verify(s.t.device, x.recs, x.ckpts, { lastSeen: last });
    assert.equal(rep.verdict, 'LOG FORGED', `${id}: ${x.did}`);
    if (id === 'insider') assert.ok(rep.rows.every((r) => r.ok.tag && r.ok.link) && rep.issues.some((i) => i.kind === 'signature'));
  }
});

test('simulation speed: two hours in well under a second', async () => {
  const s = await sealed(), t0 = performance.now(); s.t.road = 60; s.t.tick(7200e3);
  assert.ok(performance.now() - t0 < 1500, `${(performance.now() - t0).toFixed(0)} ms`);
});

test('sealed again after a tampered trip: the new trip is judged on its own', async () => {
  const s = await sealed();
  s.t.openLid(); s.t.tick(3000);
  assert.equal(await s.verdict(), 'TAMPERED');
  assert.ok(s.t.disarm(s.t.seal.token('D')));
  assert.equal(await s.verdict(), 'TAMPERED', 'switching off hides nothing');
  s.t.closeLid(); s.t.tick(3600e3);                       // an hour on the shelf, not watching
  s.t.arm(); s.t.tick(5000);
  assert.equal(s.t.state, 'INTACT');
  let rep = await S.verify(s.t.device, s.recs, s.ckpts);
  assert.equal(rep.verdict, 'INTACT'); assert.equal(rep.trip, 2); assert.equal(rep.earlier[0].verdict, 'TAMPERED');
  assert.match(S.earlierTrips(rep)[0], /^Trip 1, records #0 to #\d+: TAMPERED$/);
  s.t.openLid(); s.t.tick(3000);
  rep = await S.verify(s.t.device, s.recs, s.ckpts);
  assert.equal(rep.verdict, 'TAMPERED');
  assert.match(S.headline(rep), new RegExp(`^Record #${rep.opened[0]}:`));
  assert.ok(rep.opened[0] > rep.earlier[0].to, 'the headline is about the new trip');
  rep = await S.verify(s.t.device, s.recs.filter((r) => r.ctr !== 1), s.ckpts);
  assert.equal(rep.verdict, 'LOG FORGED', 'a record of the old trip may not vanish');
});
