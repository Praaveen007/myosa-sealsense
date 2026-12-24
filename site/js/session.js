// Everything the pages share: which seal we are looking at, its records, and
// what the verifier says about them. A source (simulated seal, phone, USB,
// Bluetooth, Wi-Fi, file) delivers records; the session checks and keeps them.
import { hex, unhex, same } from './core/bytes.js';
import { hmac, hmacKey } from './core/sha256.js';
import { formatLog, parseRecord, personHash, verify, EV, location as placeOf } from './core/seal.js';

const STORE = 'sealsense.seals';
export const saved = {                                   // keys of real seals, kept in this browser only
  all() { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } },
  get(id) { return this.all()[id]; },
  put(d) { try { localStorage.setItem(STORE, JSON.stringify({ ...this.all(), [d.device]: { ...this.get(d.device), ...d } })); return true; } catch { return false; } },
  remove(id) { const a = this.all(); delete a[id]; try { localStorage.setItem(STORE, JSON.stringify(a)); } catch { /* private window */ } },
};

export class Session extends EventTarget {
  constructor() { super(); this.clear(); }

  clear(device = null, source = { kind: 'none', label: 'No seal' }) {
    Object.assign(this, { device, source, recs: [], byCtr: new Map(), ckpts: new Map(), people: new Map(), live: null, lastSeen: null, rejected: 0, report: null, contact: null, gps: null });
    this.key = device?.hmac_key ? hmacKey(unhex(device.hmac_key)) : null;
    this.version = (this.version ?? 0) + 1;
    this.emit('reset');
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  know(name) { this.people.set(hex(personHash(name)), name); this.refresh(); }

  // A record from a live source. Over the internet anyone can send anything, so
  // a record whose tag is wrong is not stored at all, only counted.
  add(r, { live = true } = {}) {
    if (!r.raw) return false;
    if (!r.prev) r = parseRecord(r.raw, r.tag);
    if (live && this.key && !same(hmac(this.key, r.raw), r.tag)) { this.rejected++; this.emit('rejected'); return false; }
    const old = this.byCtr.get(r.ctr);
    if (old && live) return same(old.raw, r.raw);
    this.byCtr.set(r.ctr, r);
    if (this.recs.length && r.ctr < this.recs.at(-1).ctr && live) this.recs = [...this.byCtr.values()].sort((a, b) => a.ctr - b.ctr); else this.recs.push(r);
    this.lastSeen = Math.max(this.lastSeen ?? 0, r.ctr);
    this.contact = Date.now();
    if (r.code === EV.LOCATION) this.gps = { ...placeOf(r), ctr: r.ctr, signed: true };
    this.emit('record', r);
    this.refresh();
    return true;
  }

  sign(ctr, sig) { this.ckpts.set(ctr, sig); this.refresh(); }
  setLive(l) { this.live = l; this.contact = Date.now(); this.emit('live', l); }

  // The first record we do not have yet: what to ask the seal for.
  get missing() { let n = this.recs[0]?.ctr ?? 0; while (this.byCtr.has(n)) n++; return n; }

  refresh() {
    if (this.pending) return;
    this.pending = true;
    const v = this.version;
    queueMicrotask(async () => {
      this.pending = false;
      if (!this.device?.hmac_key || !this.recs.length) { this.report = null; this.emit('report', null); return; }
      const rep = await verify(this.device, this.recs, this.ckpts, { lastSeen: this.lastSeen });
      if (v === this.version) { this.report = rep; this.emit('report', rep); }
    });
  }

  // Where was the box when this record was written? The last signed place before it.
  placeAt(ctr) {
    let p = null;
    for (const r of this.recs) { if (r.ctr > ctr && p) break; if (r.code === EV.LOCATION) { p = placeOf(r); if (r.ctr > ctr) break; } }
    return p;
  }

  get logText() { return formatLog(this.device?.device ?? '00000000', this.recs, this.ckpts); }
}
