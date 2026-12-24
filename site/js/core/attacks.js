// Ways to change a log after the fact. Every function works on a copy.
import { concat, be32, unhex } from './bytes.js';
import { EV, buildRecord, parseRecord, ZERO } from './seal.js';
import { hmac, hmacKey } from './sha256.js';
import { random } from './bytes.js';

export function changed(r, fields) {
  const raw = buildRecord({ ...r, ...fields });
  return parseRecord(raw, r.tag);                     // the thief cannot make the matching tag
}

const opening = (r) => (r.code === EV.LID_LIGHT && !r.v[3]) || (r.code === EV.LID_SWITCH && r.v[0] === 1 && !r.v[1]) || r.code === EV.POWER_LOSS;
const bad = (r) => opening(r) || [EV.SHOCK, EV.DROP, EV.TILT, EV.TEMP_HIGH, EV.TEMP_LOW].includes(r.code);

function resign(recs, key, keep) {
  const k = hmacKey(key), out = [], moved = new Map();
  let prev = ZERO;
  for (const r of recs.filter(keep)) {
    const raw = buildRecord({ ...r, ctr: out.length, prev }), tag = hmac(k, raw);
    moved.set(r.ctr, out.length);
    out.push(parseRecord(raw, tag)); prev = tag;
  }
  return { out, moved };
}

export const LOG_ATTACKS = {
  edit: {
    name: 'Change a reading',
    plan: 'Turn the worst reading into a normal one and hope nobody notices.',
    run({ recs, ckpts }) {
      const i = Math.max(recs.findIndex((r) => r.code === EV.TEMP_HIGH), recs.findIndex((r) => r.code === EV.DROP), recs.findIndex(opening), 1), r = recs[i];
      const v = r.code === EV.TEMP_HIGH ? [700, ...r.v.slice(1)] : r.code === EV.DROP ? [70, 2, 1100, 0] : [0, ...r.v.slice(1)];
      return { recs: recs.map((x) => (x === r ? changed(r, { v }) : x)), ckpts, did: `Changed the values in record #${r.ctr}` };
    },
    why: 'The tag is an HMAC of all 53 bytes. Without the secret key nobody can make a new tag, so one changed bit is enough to fail.',
  },
  remove: {
    name: 'Delete the evidence',
    plan: 'Remove every record that says the box was opened.',
    run({ recs, ckpts }) {
      const out = recs.filter(opening).length ? recs.filter((r) => !opening(r)) : recs.filter((_, i) => i !== recs.length >> 1);
      const gone = recs.filter((r) => !out.includes(r)).map((r) => '#' + r.ctr);
      return { recs: out, ckpts, did: `Deleted ${gone.join(', ')}` };
    },
    why: 'Records are numbered, and each one contains the tag of the one before it. A missing record leaves a hole in both.',
  },
  swap: {
    name: 'Change the order',
    plan: 'Swap two records so the opening seems to happen after delivery.',
    run({ recs, ckpts }) {
      const i = Math.min(Math.max(1, recs.findIndex(opening)), recs.length - 2), out = recs.slice();
      [out[i], out[i + 1]] = [out[i + 1], out[i]];
      return { recs: out, ckpts, did: `Swapped #${recs[i].ctr} and #${recs[i + 1].ctr}` };
    },
    why: 'The number and the link to the previous record are both signed, so a record only fits in its own place.',
  },
  shorten: {
    name: 'Cut off the end',
    plan: 'Hand over a log that stops just before the box was opened.',
    run({ recs, ckpts }) {
      const i = Math.max(2, recs.findIndex(bad)), out = recs.slice(0, i);
      return { recs: out, ckpts: new Map([...ckpts].filter(([c]) => c < out.at(-1).ctr + 1)), did: `Cut the log after #${out.at(-1).ctr}` };
    },
    why: 'The remaining chain is perfect. It is caught because the control room already received a higher number live. A log that was never sent live needs a later hand-over signature for this.',
  },
  behead: {
    name: 'Cut off the beginning',
    plan: 'Start the log after the problem, as if the trip began there.',
    run({ recs, ckpts }) {
      const i = Math.min(recs.findIndex(bad) + 1 || 2, recs.length - 1), out = recs.slice(Math.max(1, i));
      return { recs: out, ckpts: new Map([...ckpts].filter(([c]) => c >= out[0].ctr)), did: `Removed everything before #${out[0].ctr}` };
    },
    why: 'A seal writes nothing before it is sealed, so an honest log always begins with a sealing record.',
  },
  forge: {
    name: 'Build a new log',
    plan: 'Write a clean log from scratch and sign it with a made-up key.',
    run({ recs }) {
      const { out } = resign(recs, random(32), (r) => !bad(r));
      return { recs: out, ckpts: new Map(), did: `Wrote ${out.length} clean records with a guessed key` };
    },
    why: 'The key has 256 bits. A guessed key gives wrong tags on every single record.',
  },
  insider: {
    name: 'Inside job',
    plan: 'Someone in the control room knows the HMAC key and signs a clean log with it.',
    insider: true,
    run({ recs, ckpts, device }) {
      const { out, moved } = resign(recs, unhex(device.hmac_key), (r) => !bad(r));
      return { recs: out, ckpts: new Map([...ckpts].filter(([c]) => moved.has(c)).map(([c, s]) => [moved.get(c), s])), did: 'Signed a clean chain with the real HMAC key' };
    },
    why: 'Every HMAC tag is right this time. But the hand-over signatures need the private ECDSA key, which never leaves the seal, and they no longer match.',
  },
  replay: {
    name: 'Use another seal\'s log',
    plan: 'Hand in a perfect log from a different box.',
    run({ recs, ckpts }) {
      const { out } = resign(recs.map((r) => ({ ...r, dev: 0x11112222 })), random(32), (r) => !bad(r));
      return { recs: out, ckpts: new Map(), did: 'Copied the log of seal 11112222' };
    },
    why: 'The seal number is inside every signed record, and every seal has its own key.',
  },
};
