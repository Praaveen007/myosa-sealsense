// The simulated seal: the same job as firmware/sealsense/sealsense.ino, in the
// browser. Detection, records, chain and codes come from the seal's own C code
// (firmware.js). Only the sensors are calculated: a small model of the box
// (gravity, tilt, falls, knocks, road vibration, temperature, light, lid)
// produces the 100 samples a second that the real MPU6050 would.
import { hex, random } from './bytes.js';
import { EV, NO_TEMP, checkpointMessage } from './seal.js';
import { stepOf } from './otp.js';

const G = 981, STEP = 10, HEARTBEAT = 300e3, AUTH_WINDOW = 120e3;
const rnd = (a) => a * (Math.random() * 2 - 1);

export async function newKeys(fw, key) {
  // as on the seal: 768 random bits, conditioned with SHA-256
  key ??= fw.sha256(random(96));
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { key, sign: (m) => crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, m).then((s) => new Uint8Array(s)), pub };
}

export class Twin extends EventTarget {
  static async create(fw, { dev = 0x5ea15e05, start = Math.floor(Date.now() / 1000), key } = {}) {
    fw = await fw.copy();
    return new Twin(fw, dev, start, await newKeys(fw, key));
  }

  constructor(fw, dev, start, keys) {
    super();
    this.fw = fw; this.dev = dev; this.keys = keys;
    this.device = { device: dev.toString(16).padStart(8, '0'), hmac_key: hex(keys.key), pubkey: hex(keys.pub) };
    this.seal = fw.open(dev, keys.key);
    this.start = start;            // Unix time at ms = 0
    this.ms = 0;                   // the seal's millis(), in simulated time
    this.bootMs = 0; this.synced = true; this.powered = true;
    this.mode = 'DISARMED'; this.tampered = false; this.alert = false;
    this.authUntil = -1; this.lastBeat = 0; this.lastLight = -1e9; this.lastTemp = -1e9;
    this.count = 0; this.head = new Uint8Array(32); this.lastEvent = null;
    // the box
    this.lidOpen = false; this.roomLux = 320; this.dark = false; this.switchHeld = false;
    this.temp = 4.6; this.outside = 4.6; this.tau = 900; this.hpa = 1009.4;
    this.lean = 0; this.road = 0; this.motion = null; this.lux = 0; this.a = [0, 0, G];
    this.trace = new Float32Array(1024); this.traceAt = 0;   // last 10 s of |a|
    this.signing = Promise.resolve();
    this.page = 0;                 // screen while not armed: 0 status, 1 noise, 2 opening code
  }

  // ---------------------------------------------------------------- time
  get time() { return this.synced ? this.start + Math.floor(this.ms / 1000) : Math.floor((this.ms - this.bootMs) / 1000); }
  get state() { return this.mode !== 'ARMED' ? this.mode : this.tampered ? 'TAMPERED' : this.alert ? 'ALERT' : 'INTACT'; }
  get authorised() { return this.ms < this.authUntil; }
  get g() { return this.seal.g; }
  get tilt() { return this.seal.tilt; }
  get code() { return this.seal.code(); }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // Move simulated time forward, 100 samples a second like the firmware's loop.
  tick(ms) {
    const end = this.ms + ms;
    while (this.ms < end) {
      this.ms += STEP;
      this.world(STEP / 1000);
      if (this.powered) this.loop();
    }
  }

  world(dt) {
    this.temp += (this.outside - this.temp) * Math.min(1, dt / this.tau);
    this.lux = this.lidOpen && !this.dark ? this.roomLux : 0;
    const lean = this.lean * Math.PI / 180, bump = this.road && Math.random() < 0.02 ? rnd(this.road * 3) : 0;
    let x = G * Math.sin(lean) + rnd(8 + this.road), y = rnd(8 + this.road), z = G * Math.cos(lean) + rnd(10 + this.road) + bump;
    const m = this.motion;
    if (m) {
      const t = this.ms - m.t0;
      if (t < m.fall) { x = rnd(18); y = rnd(18); z = rnd(22); }                 // weightless
      else if (t < m.fall + 30) { x += rnd(400); z = m.peak * G * (1 - (t - m.fall) / 60); }
      else if (t < m.fall + 160) z += rnd(500);                                  // small bounces
      else this.motion = null;
    }
    this.a = [x, y, z];
    this.trace[this.traceAt] = Math.hypot(x, y, z) / G;
    this.traceAt = (this.traceAt + 1) % this.trace.length;
  }

  loop() {
    const { seal, ms } = this, fw = this.fw;
    if (!this.synced && ms - this.bootMs > 4000) this.synced = true;             // internet time is back
    this.raise(seal.accel(ms, ...this.a));
    if (ms - this.lastTemp >= 10e3) { this.lastTemp = ms; this.raise(seal.temperature(ms, this.temp + rnd(0.04), this.hpa * 100)); }
    if (ms - this.lastLight >= 200) { this.lastLight = ms; this.raise(seal.light(ms, this.lux, this.authorised)); }
    this.raise(seal.lid(ms, this.lidOpen && !this.switchHeld, this.authorised));
    if (this.mode === 'ARMING') this.arming();
    if (this.mode === 'ARMED' && ms - this.lastBeat >= HEARTBEAT) { this.lastBeat = ms; seal.snapshot(); this.log(EV.HEARTBEAT); }
  }

  raise(code) {
    if (code < 0) return;
    const v = [...this.fw.v];
    this.log(code, v);
    const opening = (code === EV.LID_LIGHT && !v[3]) || (code === EV.LID_SWITCH && v[0] && !v[1]);
    if (opening) { this.tampered = true; this.emit('beep', 3); }
    else if ([EV.SHOCK, EV.DROP, EV.TILT, EV.TEMP_HIGH, EV.TEMP_LOW].includes(code)) { this.alert = true; this.emit('beep', 1); }
    this.emit('state', this.state);
  }

  // Signs a record. Without values, the ones already in the C code's buffer are used.
  log(code, v) {
    const rec = this.seal.append(this.time, code, v);
    this.count = rec.ctr + 1; this.head = rec.tag; this.lastEvent = code;
    this.emit('record', rec);
    return rec;
  }

  // ---------------------------------------------------------------- what people do
  arm() { if (this.mode === 'DISARMED') { this.mode = 'ARMING'; this.askedAt = this.quietAt = this.ms; this.emit('beep', 2); this.emit('state', this.state); } }

  arming() {
    if (this.lidOpen || this.lux > 5) this.quietAt = this.ms;
    if (this.ms - this.quietAt > 3000) this.armNow();
    else if (this.ms - this.askedAt > 120e3) { this.mode = 'DISARMED'; this.emit('state', this.state); }
  }

  armNow() {
    if (this.mode === 'ARMED') return;
    this.mode = 'ARMED'; this.tampered = this.alert = false; this.authUntil = -1; this.lastBeat = this.ms;
    this.page = 0; this.seal.resetCodes();
    this.seal.reference(...this.a.map((x) => Math.round(x)));
    this.seal.arm(true);
    this.log(EV.ARMED, [...this.a.map((x) => Math.round(x)), Math.round(this.temp * 100) || NO_TEMP]);
    this.emit('beep', 1); this.emit('state', this.state);
  }

  handover(person) {
    if (this.mode !== 'ARMED') return Promise.resolve(null);
    if (person) this.fw.x.w_who(new TextEncoder().encodeInto(person, this.fw.buf).written); else this.fw.v.fill(0);
    const rec = this.log(EV.HANDOVER), msg = checkpointMessage(this.dev, rec.ctr, rec.tag);
    this.emit('beep', 1);
    this.signing = this.keys.sign(msg).then((sig) => { this.emit('ckpt', { ctr: rec.ctr, sig, person }); return { ...rec, sig }; });
    return this.signing;
  }

  locate(lat, lon) {
    if (this.mode !== 'ARMED' || !this.powered) return null;
    this.seal.location(lat, lon);
    return this.log(EV.LOCATION);
  }

  tokenOk(letter, token) { return hex(this.seal.token(letter)) === hex(token); }
  allow(how) { this.authUntil = this.ms + AUTH_WINDOW; this.log(EV.AUTH_OPEN, [how, AUTH_WINDOW / 1000, 0, 0]); this.emit('beep', 2); }
  authorise(token) { if (this.mode !== 'ARMED' || !this.tokenOk('A', token)) return false; this.allow(2); return true; }

  // The 6 digits from the phone. Answers 'ok', 'wrong', 'wait' or why not.
  tryCode(digits, step = stepOf(this.time)) {
    if (!/^\d{6}$/.test(digits)) return 'needs 6 digits';
    if (this.mode !== 'ARMED') return 'not armed';
    if (!this.synced) return 'clock not set';
    const up = Math.floor(this.ms / 1000), r = this.seal.tryCode(step, up, digits);
    if (r === 'ok') this.allow(3);
    if (r === 'paused') { const n = this.seal.wrongCodes; this.log(EV.WRONG_CODE, [n, Math.round((this.seal.pausedUntil - up) / 60), 0, 0]); this.alert = true; this.emit('beep', 3); this.emit('state', this.state); return 'wait'; }
    return r;
  }
  get openingCode() { return this.seal.otp(stepOf(this.time)); }
  showPage(n) { if (this.mode !== 'DISARMED') return false; this.page = n; return true; }

  disarm(token) {
    if (this.mode !== 'ARMED' || !this.tokenOk('D', token)) return false;
    this.log(EV.DISARMED, [+this.tampered, +this.alert, 0, 0]);
    this.mode = 'DISARMED'; this.seal.arm(false); this.emit('state', this.state);
    return true;
  }

  openLid() { this.lidOpen = true; this.emit('lid', true); }
  closeLid() { this.lidOpen = false; this.emit('lid', false); }
  drop(cm = 40) { this.motion = { t0: this.ms, fall: 1000 * Math.sqrt(2 * cm / G), peak: 3.5 + cm / 18 }; this.emit('motion', { drop: cm, ms: this.motion.fall }); }
  knock(g = 3.8) { this.motion = { t0: this.ms, fall: 0, peak: g + 0.4 }; this.emit('motion', { knock: g }); }
  leanTo(deg) { this.lean = deg; this.emit('motion', { lean: deg }); }
  climate(c, tau = 60) { this.outside = c; this.tau = tau; }

  cutPower() { this.powered = false; this.emit('power', false); }
  restorePower() {
    if (this.powered) return;
    this.powered = true; this.bootMs = this.ms - 1500; this.synced = false; this.emit('power', true);
    if (this.mode !== 'ARMED') return;
    this.tampered = true; this.authUntil = -1; this.lastBeat = this.ms;
    this.seal.arm(true);
    this.log(EV.POWER_LOSS, [1, 1, 0, 0]);
    this.emit('beep', 3); this.emit('state', this.state);
  }

  live() { return { st: this.state, n: Math.max(0, this.count - 1), code: this.code, g: this.g, tilt: this.tilt, t: this.temp, hpa: this.hpa, lux: this.lux, lid: this.lidOpen ? 1 : 0 }; }
}
