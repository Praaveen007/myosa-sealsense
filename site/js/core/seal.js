// The SealSense verifier. Same rules as verifier/sealsense_core.py.
//
// record (53 bytes) = device 4 | counter 4 | time 4 | event 1 | values 8 | previous tag 32
// tag_i             = HMAC-SHA256(K, record_i)
// OLED code         = 6 digits of HMAC(K, "SSC1" | device | counter | tag)
// BLE answer        = HMAC(K, "SSB1" | device | counter | tag | challenge 16)
// command token     = HMAC(K, "SSD1" | device | counter | tag | letter)
// hand-over         = ECDSA P-256 over SHA-256("SSE1" | device | counter | tag)
// person hash       = first 8 bytes of SHA-256("SSP1" | name and ID)
// Opening codes for Google Authenticator are in otp.js.
import { be32, concat, hex, rd16s, rd32, same, unhex, utf8 } from './bytes.js';
import { hmac, hmacKey, sha256 } from './sha256.js';

export const REC = 53, TAG = 32, ZERO = new Uint8Array(32), NO_TEMP = -32768;
export const EV = { ARMED: 0, HEARTBEAT: 1, SHOCK: 2, DROP: 3, TILT: 4, TEMP_HIGH: 5, TEMP_LOW: 6, TEMP_OK: 7, LID_LIGHT: 8,
  LID_SWITCH: 9, AUTH_OPEN: 10, POWER_LOSS: 11, HANDOVER: 12, DISARMED: 13, TIME_SYNC: 14, LOCATION: 15, WRONG_CODE: 16 };
export const NAMES = Object.keys(EV);
export const TITLES = ['Sealed', 'Heartbeat', 'Knock', 'Drop', 'Tilt', 'Too warm', 'Too cold', 'Temperature back in range', 'Light in the box',
  'Lid switch', 'Authorised opening', 'Power loss', 'Hand-over', 'Seal switched off', 'Clock set', 'Location', 'Wrong opening code'];
export const HOW = { 1: 'gesture code', 2: 'one-time token', 3: 'the code on the phone' };
const HANDLING = new Set([EV.SHOCK, EV.DROP, EV.TILT, EV.TEMP_HIGH, EV.TEMP_LOW]);
export const RANK = { INTACT: 0, ALERT: 1, TAMPERED: 2, 'LOG FORGED': 3 };
const UNSYNCED = 1e9;                      // smaller times are "seconds since the board started"

// ---------------------------------------------------------------- records
export function parseRecord(raw, tag) {
  if (raw.length !== REC || tag.length !== TAG) throw new Error('a record is 53 bytes and its tag 32 bytes');
  const code = raw[12];
  return { raw, tag, dev: rd32(raw, 0), ctr: rd32(raw, 4), time: rd32(raw, 8), code, event: NAMES[code] ?? 'UNKNOWN_' + hex([code]),
    v: [13, 15, 17, 19].map((o) => rd16s(raw, o)), prev: raw.slice(21) };
}

export function buildRecord({ dev, ctr, time, code, v, prev }) {
  const vals = new Uint8Array(8);
  v.forEach((x, i) => { vals[2 * i] = x >> 8; vals[2 * i + 1] = x; });
  return concat(be32(dev), be32(ctr), be32(time), [code], vals, prev);
}

export const oldTime = (r) => rd32(r.raw, 13);      // TIME_SYNC: what the clock showed before
export const location = (r) => ({ lat: (rd32(r.raw, 13) | 0) / 1e7, lon: (rd32(r.raw, 17) | 0) / 1e7 });
export const personHash = (text) => sha256(concat(utf8('SSP1'), utf8(text))).slice(0, 8);
export const personOf = (r) => { const h = r.raw.slice(13, 21); return h.some((x) => x) ? hex(h) : null; };

const temp = (t) => (t === NO_TEMP ? 'no temperature' : (t / 100).toFixed(1) + ' °C');

export function describe(r, people) {
  const [a, b, c, d] = r.v;
  switch (r.code) {
    case EV.ARMED: return `Lid closed and dark inside, watching started${d === NO_TEMP ? '' : ', ' + temp(d)}`;
    case EV.HEARTBEAT: return `All quiet: ${temp(c)}, tilt ${(b / 10).toFixed(0)}°, ${d} lux`;
    case EV.SHOCK: return `Hit with ${(a / 981).toFixed(1)} g`;
    case EV.DROP: return `Fell for ${a} ms, about ${b} cm, landed with ${(c / 981).toFixed(1)} g`;
    case EV.TILT: return `Leaning ${(b / 10).toFixed(0)}° for more than 2 s`;
    case EV.TEMP_HIGH: return `${temp(a)} for over a minute (limit ${temp(b)})`;
    case EV.TEMP_LOW: return `${temp(a)} for over a minute (limit ${temp(b)})`;
    case EV.TEMP_OK: return `Back to ${temp(a)}`;
    case EV.LID_LIGHT: return `${a} lux inside a closed box${d ? ', inside the authorised window' : ''}`;
    case EV.LID_SWITCH: return (a ? 'Lid opened' : 'Lid closed') + (b ? ', inside the authorised window' : '');
    case EV.AUTH_OPEN: return `Opening allowed for ${b} s, by ${HOW[a] ?? 'unknown means'}`;
    case EV.POWER_LOSS: return 'The seal lost power while it was watching';
    case EV.HANDOVER: { const h = personOf(r), n = h && people?.get(h); return n ? `Taken over by ${n}` : h ? 'Taken over, name kept as a hash' : 'Hand-over signed, no name given'; }
    case EV.DISARMED: return 'Switched off with a one-time token' + (a ? ', after tampering' : '');
    case EV.TIME_SYNC: { const old = oldTime(r); return old < UNSYNCED ? 'Clock set for the first time since the start' : `Clock moved by ${r.time - old} s`; }
    case EV.LOCATION: { const p = location(r); return `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}, from the courier's phone`; }
    case EV.WRONG_CODE: return `${a} wrong codes in a row, no new try for ${b} min`;
    default: return 'Unknown event';
  }
}

export const timeText = (t, seconds = true) => (t < UNSYNCED ? `start + ${t} s`
  : new Date(t * 1000).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }), hour12: false }));

// ---------------------------------------------------------------- values made from the key
const head = (label, dev, ctr, tag) => concat(utf8(label), be32(dev), be32(ctr), tag);

export function code6(mac) {
  const o = mac[31] & 15;
  return String((rd32(mac, o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const checkCode = (k, dev, ctr, tag) => code6(hmac(k, head('SSC1', dev, ctr, tag)));
export const challengeAnswer = (k, dev, ctr, tag, challenge) => hmac(k, concat(head('SSB1', dev, ctr, tag), challenge));
export const commandToken = (k, dev, ctr, tag, letter) => hmac(k, concat(head('SSD1', dev, ctr, tag), utf8(letter)));
export const checkpointMessage = (dev, ctr, tag) => head('SSE1', dev, ctr, tag);

const pubCache = new Map();
export async function verifySignature(pubHex, dev, ctr, tag, sig) {
  try {
    if (!pubCache.has(pubHex)) pubCache.set(pubHex, await crypto.subtle.importKey('raw', unhex(pubHex), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']));
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubCache.get(pubHex), sig, checkpointMessage(dev, ctr, tag));
  } catch { return false; }
}

// ---------------------------------------------------------------- log files
export function parseLog(text) {
  const recs = [], ckpts = new Map(), problems = [];
  let device = null;
  text.split(/\r?\n/).forEach((line, i) => {
    let m;
    try {
      if ((m = line.match(/^DEVICE\s+([0-9a-f]{8})/i))) device = m[1].toLowerCase();
      else if ((m = line.match(/\bREC\s+([0-9a-f]+)\s+([0-9a-f]+)/i))) recs.push(parseRecord(unhex(m[1]), unhex(m[2])));
      else if ((m = line.match(/\bCKPT\s+(\d+)\s+([0-9a-f]{128})/i))) ckpts.set(+m[1], unhex(m[2]));
    } catch (e) { problems.push(`line ${i + 1}: ${e.message}`); }
  });
  return { device: device ?? (recs[0] ? hex(be32(recs[0].dev)) : null), recs, ckpts, problems };
}

export const formatLog = (device, recs, ckpts) => [`DEVICE ${device}`, ...recs.map((r) => `REC ${hex(r.raw)} ${hex(r.tag)}`),
  ...[...ckpts].map(([c, s]) => `CKPT ${c} ${hex(s)}`), 'END', ''].join('\n');

// ---------------------------------------------------------------- the checks
// device: { device: '5ea15e05', hmac_key: hex, pubkey: hex }
// lastSeen: highest counter already received live; an older copy ends before it.
export async function verify(device, recs, ckpts = new Map(), { heartbeat = 300, lastSeen = null } = {}) {
  const key = hmacKey(unhex(device.hmac_key)), dev = parseInt(device.device, 16);
  // One log can hold several trips: switched off with a valid token, then sealed
  // again. The verdict is about the last trip. A forged record spoils all of them.
  const rep = { verdict: 'INTACT', issues: [], rows: [], firstBad: -1, checkpoints: [], code: '', opened: [], checks: 0, trip: 1, earlier: [] };
  let forged = false, trip = 'INTACT', tripFrom = recs[0]?.ctr ?? 0;
  const add = (level, ctr, kind, text) => {
    rep.issues.push({ level, ctr, kind, text, trip: rep.trip });
    if (level === 'LOG FORGED') forged = true; else if (RANK[level] > RANK[trip]) trip = level;
    rep.verdict = forged ? 'LOG FORGED' : trip;
  };
  if (!recs.length) { add('LOG FORGED', null, 'empty', 'The log is empty'); return rep; }

  let prev = null, authUntil = -1, armed = false;
  const numbers = new Set();
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i], ok = { device: r.dev === dev, tag: same(hmac(key, r.raw), r.tag), order: true, link: true, signature: null };
    let state = 'ok';
    rep.checks += 4;
    if (!ok.device) add('LOG FORGED', r.ctr, 'device', `Record #${r.ctr} belongs to seal ${hex(be32(r.dev))}, not ${device.device}`);
    if (!ok.tag) add('LOG FORGED', r.ctr, 'tag', `Record #${r.ctr} was changed: its tag does not match its contents`);
    if (!prev) {
      if (r.ctr === 0 && !same(r.prev, ZERO)) { ok.link = false; add('LOG FORGED', 0, 'start', 'Record #0 does not start from an empty chain'); }
      else if (r.code !== EV.ARMED) { ok.order = false; add('LOG FORGED', r.ctr, 'start', `The log starts at #${r.ctr}, which is not a sealing record: the beginning was cut off`); }
    } else {
      if (r.ctr !== prev.ctr + 1) {
        ok.order = false;
        const n = r.ctr - prev.ctr - 1;
        add('LOG FORGED', r.ctr, 'gap', r.ctr > prev.ctr + 1 ? (n === 1 ? `Record #${prev.ctr + 1} is missing` : `Records #${prev.ctr + 1} to #${r.ctr - 1} are missing`) : `Record #${r.ctr} is out of order`);
      }
      if (!same(r.prev, prev.tag)) { ok.link = false; add('LOG FORGED', r.ctr, 'link', `Record #${r.ctr} does not link to the record before it`); }
    }
    const good = ok.device && ok.tag && ok.order && ok.link;
    if (!good) { state = 'forged'; if (rep.firstBad < 0) rep.firstBad = i; }

    // what physically happened
    const sealing = r.code === EV.ARMED && !armed;
    if (sealing && prev?.code === EV.DISARMED) {
      rep.earlier.push({ from: tripFrom, to: prev.ctr, verdict: trip });
      rep.trip++; rep.opened = []; trip = 'INTACT'; tripFrom = r.ctr; authUntil = -1;
      if (!forged) rep.verdict = trip;
    }
    if (r.code === EV.ARMED) armed = true;
    else if (r.code === EV.DISARMED) armed = false;
    else if (r.code === EV.AUTH_OPEN) authUntil = r.time + r.v[1];
    else if (armed && (r.code === EV.LID_LIGHT || r.code === EV.LID_SWITCH)) {
      const opened = r.code === EV.LID_LIGHT || r.v[0] === 1, allowed = (r.code === EV.LID_LIGHT ? r.v[3] : r.v[1]) || r.time <= authUntil;
      if (opened && !allowed) { if (good) state = 'tamper'; rep.opened.push(r.ctr); add('TAMPERED', r.ctr, 'open', `Record #${r.ctr}: the box was opened without permission, ${timeText(r.time)}`); }
    } else if (armed && r.code === EV.POWER_LOSS) { if (good) state = 'tamper'; add('TAMPERED', r.ctr, 'power', `Record #${r.ctr}: the seal lost power while watching`); }
    else if (r.code === EV.WRONG_CODE) { if (good) state = 'alert'; add('ALERT', r.ctr, 'codes', `Record #${r.ctr}: someone typed wrong opening codes. ${describe(r)}`); }
    else if (armed && HANDLING.has(r.code)) { if (good) state = 'alert'; add('ALERT', r.ctr, 'handling', `Record #${r.ctr}: ${TITLES[r.code].toLowerCase()}. ${describe(r)}`); }

    // silence longer than one and a half heartbeats: switched off or taken away.
    // If the clock was moved, count with what it showed before.
    const at = r.code === EV.TIME_SYNC ? oldTime(r) : r.time;
    if (armed && r.code === EV.TIME_SYNC && at >= UNSYNCED && Math.abs(r.time - at) > 60) { if (state === 'ok') state = 'alert'; add('ALERT', r.ctr, 'clock', `Record #${r.ctr}: something moved the clock by ${Math.round((r.time - at) / 60)} min`); }
    if (armed && !sealing && prev && at >= UNSYNCED && prev.time >= UNSYNCED) {
      const gap = at - prev.time;
      if (gap > 1.5 * heartbeat) { if (state === 'ok' || state === 'alert') state = 'tamper'; add('TAMPERED', r.ctr, 'silence', `No records for ${Math.floor(gap / 60)} min before #${r.ctr}: the seal was off or taken away`); }
      if (gap < 0) add('ALERT', r.ctr, 'clock', `Record #${r.ctr}: the clock went backwards`);
    }

    if (ckpts.has(r.ctr)) {
      ok.signature = await verifySignature(device.pubkey, dev, r.ctr, r.tag, ckpts.get(r.ctr));
      rep.checks++;
      rep.checkpoints.push({ ctr: r.ctr, ok: ok.signature, time: r.time, person: r.code === EV.HANDOVER ? personOf(r) : null });
      if (!ok.signature) { state = 'forged'; if (rep.firstBad < 0) rep.firstBad = i; add('LOG FORGED', r.ctr, 'signature', `The ECDSA hand-over signature at #${r.ctr} is not valid`); }
    }
    numbers.add(r.ctr);
    rep.rows.push({ r, state, ok });
    prev = r;
  }
  for (const c of ckpts.keys()) if (!numbers.has(c)) add('LOG FORGED', c, 'signature', `There is a hand-over signature for #${c}, but that record is not in the log`);
  if (lastSeen !== null && prev.ctr < lastSeen) add('LOG FORGED', prev.ctr, 'short', `The log ends at #${prev.ctr}, but the seal had already reported #${lastSeen}: records were cut off, or this is an old copy`);
  rep.code = checkCode(key, dev, prev.ctr, prev.tag);
  return rep;
}

// What the log says about the trips before this one.
export const earlierTrips = (rep) => rep.earlier.map((t, i) => `Trip ${i + 1}, records #${t.from} to #${t.to}: ${t.verdict}`);

// The one line shown under the verdict.
export function headline(rep) {
  const first = rep.issues.find((i) => i.level === rep.verdict && (i.level === 'LOG FORGED' || i.trip === rep.trip));
  if (rep.verdict === 'INTACT') return 'Nobody opened the box, and the log was not changed.';
  return first ? first.text + '.' : '';
}
