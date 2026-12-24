// The seal's own C code (signing, log, detection, opening codes, random-number
// tests) as WebAssembly.
// Built from the same files as the ESP32 firmware: see tools/build_wasm.sh.
import { TAG, REC } from './seal.js';

export class Firmware {
  static async load(source) {
    const bytes = source instanceof ArrayBuffer || ArrayBuffer.isView(source) ? source : await (await fetch(source)).arrayBuffer();
    return Firmware.start(await WebAssembly.compile(bytes));
  }

  static async start(module) {
    const x = (await WebAssembly.instantiate(module, {})).exports;
    x._initialize?.();
    const f = new Firmware(x); f.module = module;
    return f;
  }

  // Another copy with its own memory, so that two seals never share a slot.
  copy() { return Firmware.start(this.module); }

  constructor(x) {
    this.x = x;
    this.buf = new Uint8Array(x.memory.buffer, x.w_buf(), 8192);
    this.v = new Int16Array(x.memory.buffer, x.w_v(), 4);
    this.next = 0;
  }

  sha256(msg) { this.buf.set(msg); this.x.w_sha256(msg.length); return this.buf.slice(0, 32); }
  get compressions() { return this.x.w_compressions() >>> 0; }
  dropHeight(ms) { return this.x.w_drop_cm(ms); }

  // The health tests that the seal runs on its random bytes. Flags: 1 repeats, 2 one value too often, 4 bits leaning.
  noiseTest() {
    this.x.w_rng_start();
    const t = { total: 0, ones: 0, bad: 0, feed: (b) => { for (let o = 0; o < b.length; o += 4096) { const p = b.subarray(o, o + 4096); this.buf.set(p); t.bad = this.x.w_rng_feed(p.length); } t.total += b.length; t.ones = this.x.w_rng_ones() >>> 0; return t; } };
    return t;
  }

  // A seal with its own key and chain. There are eight places, used in turn.
  open(dev, key) {
    const s = this.next++ % 8;
    this.buf.set(key);
    this.x.w_open(s, dev);
    return new Seal(this, s, dev);
  }
}

class Seal {
  constructor(fw, slot, dev) { this.fw = fw; this.s = slot; this.dev = dev; }

  resume(nextCounter, lastTag) { this.fw.buf.set(lastTag); this.fw.x.w_resume(this.s, nextCounter); }

  // Signs one event and moves the chain on.
  append(time, code, v) {
    const { fw } = this;
    if (v) fw.v.set(v);
    const ctr = fw.x.w_append(this.s, time, code) >>> 0;
    return { ctr, raw: fw.buf.slice(0, REC), tag: fw.buf.slice(REC, REC + TAG) };
  }

  code() { return String(this.fw.x.w_code(this.s) >>> 0).padStart(6, '0'); }
  answer(challenge) { this.fw.buf.set(challenge); this.fw.x.w_chal(this.s); return this.fw.buf.slice(0, 32); }
  token(letter) { this.fw.x.w_token(this.s, letter.charCodeAt(0)); return this.fw.buf.slice(0, 32); }
  checkpoint() { this.fw.x.w_ckpt(this.s); return this.fw.buf.slice(0, 32); }
  // opening codes
  secret() { this.fw.x.w_secret(this.s); return this.fw.buf.slice(0, 20); }
  otp(step) { return String(this.fw.x.w_otp(this.s, step) >>> 0).padStart(6, '0'); }
  tryCode(step, uptime, digits) { return ['wrong', 'ok', 'wait', 'paused'][this.fw.x.w_otp_try(this.s, step, uptime, +digits)]; }
  resetCodes() { this.fw.x.w_otp_reset(this.s); }
  get wrongCodes() { return this.fw.x.w_otp_wrong(this.s) >>> 0; }
  get pausedUntil() { return this.fw.x.w_otp_until(this.s) >>> 0; }
  hmac(msg) { this.fw.buf.set(msg); this.fw.x.w_hmac(this.s, msg.length); return this.fw.buf.slice(0, 32); }

  // Detection. Each returns the event code or -1; the values stay in fw.v.
  arm(on) { this.fw.x.w_arm(this.s, on ? 1 : 0); }
  reference(x, y, z) { this.fw.x.w_ref(this.s, x, y, z); }
  accel(ms, x, y, z) { return this.fw.x.w_accel(this.s, ms, x, y, z); }
  temperature(ms, c, pa) { return this.fw.x.w_temp(this.s, ms, c, pa); }
  light(ms, lux, ok) { return this.fw.x.w_light(this.s, ms, lux, ok ? 1 : 0); }
  lid(ms, open, ok) { return this.fw.x.w_lid(this.s, ms, open ? 1 : 0, ok ? 1 : 0); }
  snapshot() { this.fw.x.w_snap(this.s); }
  location(lat, lon) { this.fw.x.w_loc(Math.round(lat * 1e7), Math.round(lon * 1e7)); }
  person(text) { const b = new TextEncoder().encode(text); this.fw.buf.set(b); this.fw.x.w_who(b.length); }
  set(what, x) { this.fw.x.w_set(this.s, { shock: 0, freefall: 1, fallMs: 2, tilt: 3, tiltMs: 4, tempMin: 5, tempMax: 6, tempMs: 7, lux: 8 }[what], x); }
  get g() { return this.fw.x.w_g(this.s); }
  get tilt() { return this.fw.x.w_tilt(this.s); }
}
