// Attack it: every trick we could think of, on the box and on the log.
import { a, btn, fill, h, logLine, part, plural, stamp, wrap } from '../ui/dom.js';
import { EV, commandToken, headline, parseRecord, verify } from '../core/seal.js';
import { hmacKey } from '../core/sha256.js';
import { unhex } from '../core/bytes.js';
import { LOG_ATTACKS } from '../core/attacks.js';
import { STEP, codeAt, phoneSecret, stepOf } from '../core/otp.js';
import { Twin } from '../core/twin.js';
import { Trip, PEOPLE, peopleMap } from '../core/trip.js';

// Attacks on the box itself, each played on a fresh simulated seal.
const BOX_ATTACKS = {
  open: { name: 'Just open it', plan: 'Lift the lid, look inside, close it again.', run: (t) => { t.openLid(); t.tick(5000); t.closeLid(); t.tick(8000); return 'Opened the lid for 5 seconds'; }, why: 'Two witnesses: light falls on the sensor, and the lid switch opens.' },
  dark: { name: 'Open it in the dark', plan: 'Do it at night, without a lamp, so that the light sensor sees nothing.', run: (t) => { t.dark = true; t.openLid(); t.tick(5000); t.closeLid(); t.tick(8000); return 'Opened the lid in a dark room'; }, why: 'The light sensor saw nothing, but the lid switch works in the dark.' },
  battery: { name: 'Pull the battery first', plan: 'Take the power away, open the box, then put the battery back.', run: (t) => { t.cutPower(); t.openLid(); t.tick(600e3); t.closeLid(); t.restorePower(); t.tick(8000); return 'Took the power away for 10 minutes'; }, why: 'A seal that wakes up while it should be watching signs a power loss first. The missing heartbeats show how long it was off.' },
  guess: { name: 'Guess the opening code', plan: 'Try 6-digit codes until one opens the box legally.', run: (t) => { let n = 0; for (let i = 0; i < 40; i++) { if (t.tryCode(String(100000 + i * 7919).slice(0, 6)) !== 'wait') n++; t.tick(30e3); } return `Tried 40 codes in 20 minutes. The seal looked at ${n} of them`; }, why: 'After 3 wrong codes the seal waits a minute, then 2, 4, 8 and so on, and signs each pause. A month of guessing gets about 120 tries at a million codes.' },
  oldcode: { name: 'Use an old opening code', plan: 'Watch the officer type the code, and use it again ten minutes later.', run: (t) => { const s = phoneSecret(hmacKey(t.keys.key), t.dev), c = codeAt(s, stepOf(t.time)); t.tick(600e3); const r = t.tryCode(c); t.openLid(); t.tick(4000); t.closeLid(); t.tick(4000); return `Typed the 10-minute-old code ${c}: ${r}. Opened the lid anyway`; }, why: `A code is good for ${STEP} seconds, plus one step for a slow clock, and it works only once.` },
  oldtoken: { name: 'Repeat a switch-off command', plan: 'Record the command that switched the seal off yesterday, and send it again.', run: (t) => { const k = hmacKey(t.keys.key), tok = commandToken(k, t.dev, t.count - 1, t.head, 'D'); t.tick(301e3); return t.disarm(tok) ? 'Sent the recorded command, and the seal switched off' : 'Sent the recorded command. The seal refused it and is still watching'; }, refused: (t) => t.mode === 'ARMED', why: 'Each command is tied to the newest record. As soon as anything new is written, even a heartbeat, the old command is worthless.' },
  gentle: { name: 'Hold the switch down, in the dark', plan: 'Know exactly how the box is built. Work in full darkness, slip a thin blade under the lid, and keep the lever pressed the whole time.', run: (t) => { t.dark = true; t.switchHeld = true; t.openLid(); t.tick(60e3); t.closeLid(); t.tick(8000); return 'Opened the box without light, without a jolt, and with the switch held down'; }, why: 'None of the three sensors notices anything. A second switch in another corner, or a thin wire loop through the lid, would close this gap. We say it here so that nobody finds it out the hard way.' },
};

export default function attack(app) {
  const s = app.session, plans = h('ul.plans'), result = h('div.result.stack'), score = h('p.lead'), base = h('p.small.quiet', { style: 'margin-top:10px' });
  const done = new Map(), WORDS = { caught: ['ok', 'caught'], refused: ['ok', 'refused'], worked: ['no', 'worked'] };
  let now = null, log = null;

  const el = h('div.page', h('section.part', wrap(h('h2', 'Attack it'), score, base, h('div.attacks', plans, result))),
    part(h('h2', 'Limits that no trick is needed for'), h('ul', { style: 'margin-top:14px; max-width:72ch' }, [
      'The seal notices an opening. It doesn\'t stop one.',
      'It can\'t tell whether the contents were already fake when the box was sealed.',
      'If the end of a log was never sent live, a missing end shows only at the next signed hand-over.',
      'Someone who opens the chip in a laboratory could read its key. A product would use a secure key chip and encrypted flash memory.',
    ].map((x) => h('li', x)))));

  // The log the thief works on: the one on the other pages if it has enough in it, else a full demo trip.
  async function material() {
    if (s.report && s.recs.length >= 8 && s.device?.hmac_key && s.report.rows.some((x) => x.state === 'tamper')) { base.replaceChildren(`The log attacks use the log you have open now (${app.source.label.toLowerCase()}, ${plural(s.recs.length, 'record')}).`); return { recs: s.recs.slice(), ckpts: new Map(s.ckpts), device: s.device, people: s.people }; }
    if (log) return log;
    base.textContent = 'The log attacks use the log of a simulated trip, in which somebody opened the box.';
    const route = await (await fetch(new URL('../../data/route.json', import.meta.url))).json(), t = await Twin.create(app.fw, { start: Math.floor(Date.now() / 1000) - Trip.minutes * 60 }), recs = [], ckpts = new Map();
    t.addEventListener('record', (e) => recs.push(parseRecord(e.detail.raw, e.detail.tag))); t.addEventListener('ckpt', (e) => ckpts.set(e.detail.ctr, e.detail.sig));
    t.arm(); t.tick(4000); const trip = new Trip(t, route); let did = false;
    while (!trip.finished) { t.tick(5000); trip.update(); if (!did && trip.minute > 70) { did = true; t.openLid(); t.tick(9000); t.closeLid(); } }
    await t.signing; await new Promise((r) => setTimeout(r, 30));
    return (log = { recs, ckpts, device: t.device, people: peopleMap(PEOPLE) });
  }

  async function run(id) {
    now = id; draw();
    let rep, did, x, plan, people, refused = false;
    if (LOG_ATTACKS[id]) {
      plan = LOG_ATTACKS[id]; const m = await material(); people = m.people;
      x = plan.run(m); did = x.did; rep = await verify(m.device, x.recs, x.ckpts, { lastSeen: m.recs.at(-1).ctr });
    } else {
      plan = BOX_ATTACKS[id]; const t = await Twin.create(app.fw), recs = [], ckpts = new Map();
      t.addEventListener('record', (e) => recs.push(parseRecord(e.detail.raw, e.detail.tag))); t.addEventListener('ckpt', (e) => ckpts.set(e.detail.ctr, e.detail.sig));
      t.arm(); t.tick(4000); t.tick(20e3); did = plan.run(t); refused = !!plan.refused?.(t); rep = await verify(t.device, recs, ckpts);
    }
    const end = refused ? 'refused' : rep.verdict !== 'INTACT' ? 'caught' : 'worked'; done.set(id, end);
    if (now !== id) return;
    const forged = rep.verdict === 'LOG FORGED', cut = forged && rep.firstBad < 0, at = cut ? rep.rows.length - 1 : forged ? rep.firstBad : rep.rows.findIndex((r) => r.state === 'tamper' || (r.state === 'alert' && rep.verdict === 'ALERT')), from = Math.max(0, cut ? at - 2 : (at < 0 ? rep.rows.length - 3 : at) - 1);
    fill(result, h('h2', plan.name), h('p', plan.plan), h('p', h('b', did + '.')), h('p', stamp(rep.verdict)),
      h('p', end === 'worked' ? 'The seal noticed nothing, and the log says that all is well.' : refused ? 'Nothing happened, so there is nothing to report.' : headline(rep)), h('p' + (end === 'worked' ? '.note.bad' : '.note.good'), h('b', end === 'worked' ? 'This worked. ' : 'Why it fails: '), plan.why),
      h('ol.log', { style: 'margin-top:18px' }, rep.rows.slice(from, from + 4).map(({ r, state }, i) => logLine(r, { people, state, note: from + i !== at ? '' : cut ? '(the log ends here)' : '(noticed here)' }))), plan.insider && h('p.small', 'The seal\'s second key, for hand-overs, never leaves the chip. ', a('#crypto/handover', 'See how that works')));
    draw();
  }

  function draw() {
    const item = (id, p) => h('li', h('button', { type: 'button', 'aria-pressed': String(now === id), onclick: () => run(id) }, h('b', p.name), h('span.done' + (done.has(id) ? '.' + WORDS[done.get(id)][0] : ''), done.has(id) ? WORDS[done.get(id)][1] : '')));
    fill(plans, h('li', h('h3', 'On the box')), Object.entries(BOX_ATTACKS).map(([k, p]) => item(k, p)), h('li', h('h3', 'On the log')), Object.entries(LOG_ATTACKS).map(([k, p]) => item(k, p)));
    const all = Object.keys(BOX_ATTACKS).length + Object.keys(LOG_ATTACKS).length, n = [...done.values()].filter((v) => v !== 'worked').length;
    fill(score, done.size < all ? ['Pick a trick and see whether the seal catches it. ', h('button.link', { type: 'button', onclick: runAll }, `Try all ${all}`)] : `${n} of ${all} tricks failed. ${all - n === 1 ? 'One worked' : plural(all - n, 'trick') + ' worked'}, and we show you which.`);
  }
  async function runAll() { for (const id of [...Object.keys(BOX_ATTACKS), ...Object.keys(LOG_ATTACKS)]) await run(id); }

  return { el, async show() { done.clear(); now = null; draw(); await material(); if (!now) run('remove'); } };
}
