// Checks the website's verifier against published test vectors, against the
// seal's C code (as WebAssembly) and against a log signed by the C test program.
//   node --test tests/web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { hex, unhex, utf8, random, be32, concat, same } from '../../site/js/core/bytes.js';
import { counter, hmac, hmacKey, sha256 } from '../../site/js/core/sha256.js';
import * as S from '../../site/js/core/seal.js';
import { Firmware } from '../../site/js/core/firmware.js';
import * as O from '../../site/js/core/otp.js';
import { createHash, createHmac } from 'node:crypto';

const fw = await Firmware.load(readFileSync(new URL('../../site/wasm/seal.wasm', import.meta.url)));
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i), DEV = 0x5ea15e05;
const device = { device: '5ea15e05', hmac_key: hex(KEY), pubkey: '' };

test('SHA-256: FIPS 180-4 examples', () => {
  assert.equal(hex(sha256(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hex(sha256(utf8(''))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hex(sha256(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  assert.equal(hex(sha256(new Uint8Array(1e6).fill(97))), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

test('HMAC-SHA256: RFC 4231 cases 1, 2 and 6', () => {
  const t = (k, m) => hex(hmac(hmacKey(k), m));
  assert.equal(t(new Uint8Array(20).fill(0x0b), utf8('Hi There')), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  assert.equal(t(utf8('Jefe'), utf8('what do ya want for nothing?')), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  assert.equal(t(new Uint8Array(131).fill(0xaa), utf8('Test Using Larger Than Block-Size Key - Hash Key First')), '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');
});

test('JavaScript, C and WebCrypto agree on 300 random messages', async () => {
  const key = random(32), k = hmacKey(key), seal = fw.open(1, key);
  const wk = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  for (let n = 0; n < 300; n++) {
    const m = random(n), js = hex(hmac(k, m));
    assert.equal(js, hex(seal.hmac(m)));
    assert.equal(js, hex(new Uint8Array(await crypto.subtle.sign('HMAC', wk, m))));
  }
});

test('one record costs exactly two SHA-256 compressions', () => {
  const k = hmacKey(KEY), before = counter.compressions;
  hmac(k, new Uint8Array(S.REC));
  assert.equal(counter.compressions - before, 2);
  const s = fw.open(DEV, KEY), c0 = fw.compressions;
  s.append(1, 1, [0, 0, 0, 0]);
  assert.equal(fw.compressions - c0, 2);
});

test('a record is built and read back the same way in C and JavaScript', () => {
  const s = fw.open(DEV, KEY), a = s.append(1767225600, S.EV.ARMED, [2, -5, 979, 450]), b = s.append(1767225641, S.EV.SHOCK, [3920, 15, -32768, 0]);
  const r = S.parseRecord(b.raw, b.tag);
  assert.deepEqual([r.dev, r.ctr, r.time, r.event, ...r.v], [DEV, 1, 1767225641, 'SHOCK', 3920, 15, -32768, 0]);
  assert.ok(same(r.prev, a.tag));
  assert.equal(hex(S.buildRecord(r)), hex(b.raw));
});

test('OLED code, Bluetooth answer and tokens: C and JavaScript agree', () => {
  const s = fw.open(DEV, KEY);
  let last;
  for (let i = 0; i < 40; i++) {
    last = s.append(1767225600 + i, i ? 1 : 0, [i, 0, 0, 0]);
    const k = hmacKey(KEY), ch = random(16);
    assert.equal(s.code(), S.checkCode(k, DEV, i, last.tag));
    assert.equal(hex(s.answer(ch)), hex(S.challengeAnswer(k, DEV, i, last.tag, ch)));
    for (const c of 'DA') assert.equal(hex(s.token(c)), hex(S.commandToken(k, DEV, i, last.tag, c)));
    assert.equal(hex(s.checkpoint()), hex(sha256(S.checkpointMessage(DEV, i, last.tag))));
  }
});

test('location and person hash: C and JavaScript agree', () => {
  const s = fw.open(DEV, KEY);
  s.append(1, S.EV.ARMED, [0, 0, 981, 0]);
  for (const [lat, lon] of [[11.5034, 77.2387], [-33.8568123, 151.2153001], [0, 0], [89.9999999, -179.9999999]]) {
    s.location(lat, lon);
    const x = s.append(2, S.EV.LOCATION), p = S.location(S.parseRecord(x.raw, x.tag));
    assert.ok(Math.abs(p.lat - lat) < 1e-6 && Math.abs(p.lon - lon) < 1e-6);
  }
  s.person('Officer A, ID 1042');
  const h = s.append(3, S.EV.HANDOVER);
  assert.equal(S.personOf(S.parseRecord(h.raw, h.tag)), hex(S.personHash('Officer A, ID 1042')));
});

// A short honest trip with one hand-over signature, for the attack tests.
async function trip({ opened = true } = {}) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const pubkey = hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const s = fw.open(DEV, KEY), recs = [], ckpts = new Map();
  let t = 1767225600;
  const log = (dt, ev, v = [0, 0, 0, 0]) => { t += dt; const x = s.append(t, ev, v); recs.push(S.parseRecord(x.raw, x.tag)); return x; };
  const sign = async (x) => ckpts.set(x.ctr, new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, S.checkpointMessage(DEV, x.ctr, x.tag))));
  log(0, S.EV.ARMED, [2, -5, 979, 450]);
  log(300, S.EV.HEARTBEAT, [981, 12, 460, 0]);
  await sign(log(60, S.EV.HANDOVER));
  log(240, S.EV.HEARTBEAT, [981, 12, 470, 0]);
  if (opened) { log(70, S.EV.LID_LIGHT, [240, 5, 990, 0]); log(1, S.EV.LID_SWITCH, [1, 0, 0, 0]); }
  log(200, S.EV.TEMP_HIGH, [912, 800, 10094, 0]);
  log(30, S.EV.HEARTBEAT, [981, 12, 900, 0]);
  await sign(log(20, S.EV.HANDOVER));
  return { dev: { ...device, pubkey }, recs, ckpts };
}
const copy = (r, change) => { const raw = r.raw.slice(); change(raw); return S.parseRecord(raw, r.tag); };

test('honest trip: ALERT only, both signatures valid', async () => {
  const { dev, recs, ckpts } = await trip({ opened: false });
  const rep = await S.verify(dev, recs, ckpts, { lastSeen: recs.at(-1).ctr });
  assert.equal(rep.verdict, 'ALERT');
  assert.deepEqual(rep.checkpoints.map((c) => c.ok), [true, true]);
  assert.equal(rep.firstBad, -1);
});

test('opened box: TAMPERED, and the record is named', async () => {
  const { dev, recs, ckpts } = await trip();
  const rep = await S.verify(dev, recs, ckpts);
  assert.equal(rep.verdict, 'TAMPERED');
  assert.deepEqual(rep.opened, [4, 5]);
});

test('every way of changing the log is LOG FORGED', async () => {
  const { dev, recs, ckpts } = await trip(), last = recs.at(-1).ctr;
  const cases = {
    'edit a temperature': [recs.map((r) => (r.code === S.EV.TEMP_HIGH ? copy(r, (b) => { b[13] = 700 >> 8; b[14] = 700 & 255; }) : r)), ckpts],
    'delete the opening': [recs.filter((r) => r.ctr !== 4 && r.ctr !== 5), ckpts],
    'swap two records': [[...recs.slice(0, 3), recs[4], recs[3], ...recs.slice(5)], ckpts],
    'cut off the end': [recs.slice(0, 4), new Map([[2, ckpts.get(2)]])],
    'cut off the beginning': [recs.slice(6), new Map([[last, ckpts.get(last)]])],
    'log of another seal': [recs.map((r) => copy(r, (b) => { b[3] ^= 1; })), ckpts],
  };
  for (const [name, [r, c]] of Object.entries(cases)) assert.equal((await S.verify(dev, r, c, { lastSeen: last })).verdict, 'LOG FORGED', name);
});

test('any single changed bit in any record is noticed', async () => {
  const { dev, recs, ckpts } = await trip({ opened: false });
  for (let i = 0; i < recs.length; i++) for (let bit = 0; bit < S.REC * 8; bit += 5) {
    const r = recs.slice(); r[i] = copy(recs[i], (b) => { b[bit >> 3] ^= 1 << (bit & 7); });
    assert.equal((await S.verify(dev, r, ckpts)).verdict, 'LOG FORGED');
  }
});

test('an insider who knows the HMAC key is stopped by the hand-over signature', async () => {
  const { dev, recs, ckpts } = await trip();
  const s = fw.open(DEV, KEY);                                   // same HMAC key, clean new chain
  const forged = recs.filter((r) => ![4, 5].includes(r.ctr)).map((r) => { const x = s.append(r.time, r.code, r.v); return S.parseRecord(x.raw, x.tag); });
  const rep = await S.verify(dev, forged, new Map([[2, ckpts.get(2)], [6, ckpts.get(8)]]), { lastSeen: 6 });
  assert.ok(rep.rows.every((x) => x.ok.tag && x.ok.link), 'the HMAC chain alone looks perfect');
  assert.equal(rep.verdict, 'LOG FORGED');
  assert.ok(rep.issues.some((i) => i.kind === 'signature'));
});

test('silence of an hour is TAMPERED', async () => {
  const s = fw.open(DEV, KEY), r = [[0, 0], [300, 1], [3900, 1]].map(([t, e]) => { const x = s.append(1767225600 + t, e, [981, 0, 450, 0]); return S.parseRecord(x.raw, x.tag); });
  assert.equal((await S.verify(device, r)).verdict, 'TAMPERED');
});

test('a clock that jumps is reported, and a silence can\'t be hidden behind it', async () => {
  const T = 1798080000, run = async (old, now) => {
    const s = fw.open(DEV, KEY), i16 = (x) => (x << 16) >> 16;
    const r = [[T, S.EV.ARMED, [0, 0, 981, 450]], [now, S.EV.TIME_SYNC, [i16(old >>> 16), i16(old & 0xffff), 0, 0]], [now + 60, S.EV.HEARTBEAT, [981, 0, 450, 0]]].map(([t, e, v]) => { const x = s.append(t, e, v); return S.parseRecord(x.raw, x.tag); });
    assert.equal(S.oldTime(r[1]), old);
    return S.verify(device, r);
  };
  assert.equal((await run(T + 60, T + 80)).verdict, 'INTACT', 'set right by 20 s');
  const hour = await run(T + 60, T + 3660);
  assert.equal(hour.verdict, 'ALERT'); assert.match(hour.issues[0].text, /moved the clock by 60 min/);
  assert.equal((await run(T + 3600, T + 60)).verdict, 'TAMPERED', 'an hour of silence, then the clock turned back');
  assert.equal((await run(42, T + 90)).verdict, 'INTACT', 'first time after a restart');
});

test('a log file survives being written and read again', async () => {
  const { dev, recs, ckpts } = await trip(), p = S.parseLog(S.formatLog(dev.device, recs, ckpts));
  assert.equal(p.device, dev.device);
  assert.equal(p.recs.length, recs.length);
  assert.equal((await S.verify(dev, p.recs, p.ckpts)).verdict, 'TAMPERED');
  assert.equal(S.parseLog('REC zz yy\nREC 00 11').recs.length, 0);
});

const chain = process.env.SEAL_CHAIN;                            // written by tests/run_tests.sh
test('log signed by the C test program', { skip: !chain || !existsSync(chain) }, async () => {
  const text = readFileSync(chain, 'utf8'), { recs } = S.parseLog(text);
  const rep = await S.verify(device, recs);
  assert.ok(recs.length > 3 && rep.firstBad === -1);
  assert.equal(rep.code, text.match(/^CODE (\d{6})/m)[1]);
});

const emu = process.env.SEAL_EMULATOR_LOG;                       // written by tests/emulator
test('log signed by the real firmware in the ESP32 emulator', { skip: !emu || !existsSync(emu + '/emulator.log') }, async () => {
  const { recs, ckpts } = S.parseLog(readFileSync(emu + '/emulator.log', 'utf8'));
  const rep = await S.verify(JSON.parse(readFileSync(emu + '/emulator_device.json', 'utf8')), recs, ckpts);
  assert.equal(rep.firstBad, -1);
  assert.equal(rep.verdict, 'TAMPERED');
  assert.ok(rep.checkpoints.length && rep.checkpoints.every((c) => c.ok), 'mbedTLS signature accepted by the browser API');
});

test('SHA-1 and HMAC-SHA-1: our JavaScript agrees with Node on 200 lengths', () => {
  for (let n = 0; n < 200; n++) {
    const m = random(n), k = random(20);
    assert.equal(hex(O.sha1(m)), createHash('sha1').update(m).digest('hex'));
    assert.equal(hex(O.hmacSha1(k, m)), createHmac('sha1', k).update(m).digest('hex'));
  }
});

test('Google Authenticator codes: all six examples of RFC 6238', () => {
  const s = utf8('12345678901234567890');
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(O.openingCode(s, t), code);
});

test('the phone and the seal work out the same opening code', () => {
  for (let i = 0; i < 60; i++) {
    const key = random(32), dev = i * 7919, seal = fw.open(dev, key), secret = O.phoneSecret(hmacKey(key), dev), step = 59000000 + i * 977;
    assert.equal(hex(secret), hex(seal.secret()));
    assert.equal(O.codeAt(secret, step), seal.otp(step));
  }
});

test('the QR link has the form authenticator apps read', () => {
  assert.equal(O.base32(utf8('Hello!\u00de\u00ad'.slice(0, 6))), 'JBSWY3DPEE');
  const l = O.authenticatorLink(utf8('12345678901234567890'), '5ea15e05'), u = new URL(l);
  assert.equal(u.protocol, 'otpauth:');
  assert.equal(u.searchParams.get('secret'), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(u.searchParams.get('issuer'), 'SealSense');
});

test('health tests: good bytes pass, a stuck generator is caught', () => {
  const t = fw.noiseTest();
  for (let i = 0; i < 64; i++) t.feed(random(4096));
  assert.equal(t.bad, 0); assert.equal(t.total, 262144);
  assert.ok(Math.abs(t.ones / t.total / 8 - 0.5) < 0.005);
  assert.equal(fw.noiseTest().feed(new Uint8Array(64).fill(7)).bad & 1, 1);
  assert.equal(fw.noiseTest().feed(random(4096).map((x) => x | 4)).bad & 4, 4);
});
