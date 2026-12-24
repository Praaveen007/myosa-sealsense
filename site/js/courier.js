// The phone page. Two jobs: be the seal yourself (with the phone's own motion
// sensor and GPS), or carry the records of a real seal over Bluetooth.
// Everything goes to the control room through the encrypted line in channel.js.
import { b64, hex } from './core/bytes.js';
import { Firmware } from './core/firmware.js';
import { Twin } from './core/twin.js';
import { EV, parseRecord, personHash, personOf } from './core/seal.js';
import { stepOf } from './core/otp.js';
import { Channel } from './links/channel.js';
import { BleLink } from './links/ble.js';
import { drawOled } from './ui/oled.js';
import { btn, fill, h, logLine, stamp, tell } from './ui/dom.js';
import { metres } from './core/trip.js';

const main = document.querySelector('main'), at = new URLSearchParams(location.hash.slice(1)), secret = at.get('k'), broker = at.get('b') ?? 'emqx';
const top = h('div.top', h('b', { style: 'font-weight:820;font-stretch:88%;font-size:1.2rem' }, 'SealSense'), h('span.small', 'not connected'));
const line = top.lastChild;

// ---------------------------------------------------------------- the line to the control room
class Reporter {
  recs = []; ckpts = []; people = new Map();
  constructor(mode, device, act) { Object.assign(this, { mode, device, act }); }
  async open() {
    if (!secret) return;
    this.ch = new Channel(secret, 'phone');
    this.ch.addEventListener('message', (e) => this.receive(e.detail));
    this.ch.addEventListener('up', () => { line.textContent = 'connected'; this.hello(); }); this.ch.addEventListener('down', () => { line.textContent = 'line lost, trying again'; });
    line.textContent = 'connecting…';
    await this.ch.open(broker); line.textContent = 'connected'; this.hello();
    addEventListener('pagehide', () => this.ch.send({ t: 'bye' }));
  }
  hello() { this.ch?.send({ t: 'hello', mode: this.mode, device: this.device }); }
  send(m) { this.ch?.up && this.ch.send(m); }
  record(r) { this.recs[r.ctr] = r; this.send({ t: 'rec', r: b64(r.raw), g: b64(r.tag) }); }
  ckpt(ctr, sig) { const r = this.recs[ctr], p = r && this.people.get(personOf(r)); const m = { t: 'ckpt', c: ctr, s: b64(sig), p }; this.ckpts.push(m); this.send(m); }
  async receive(m) {
    if (m.t === 'who') this.hello();
    else if (m.t === 'want') { for (const r of this.recs.slice(m.from, m.from + 200)) if (r) this.send({ t: 'rec', r: b64(r.raw), g: b64(r.tag) }); for (const c of this.ckpts) this.send(c); }
    else if (m.t === 'do') { try { const x = await this.act[m.do]?.(m); this.send({ t: 'ans', id: m.id, ok: true, text: typeof x === 'string' ? x : '' }); } catch (e) { this.send({ t: 'ans', id: m.id, ok: false, text: e.message }); } }
  }
}

// ---------------------------------------------------------------- places
function watchPlace(found, say) {
  if (!navigator.geolocation) { say('This phone does not give its place to web pages.'); return; }
  let last = null, when = 0;
  return navigator.geolocation.watchPosition(({ coords: c }) => {
    const now = Date.now(), far = last ? metres(last, [c.latitude, c.longitude]) : 1e9;
    say(`Place known to about ${Math.round(c.accuracy)} m`);
    if (c.accuracy > 500 || (now - when < 60e3 && far < 40) || now - when < 8e3) return;       // a new record only if it says something new
    last = [c.latitude, c.longitude]; when = now; found(c.latitude, c.longitude, c.accuracy);
  }, (e) => say(e.code === 1 ? 'Allow the location in the browser if you want to show the place.' : 'No position yet. It works better outdoors.'), { enableHighAccuracy: true, maximumAge: 5000 });
}

let wake;
const stayAwake = async () => { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && wake) stayAwake(); });

let audio;
function beep(n) { try { audio ??= new AudioContext(); for (let i = 0; i < n; i++) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.24; o.type = 'square'; o.frequency.value = 2300; g.gain.value = 0.06; o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.12); } } catch { /* no sound */ } }

// ---------------------------------------------------------------- the phone as the seal
// Same C code as the board. Only the sensors differ: the phone's accelerometer,
// its GPS, and a thumb on the screen in place of the lid.
class PhoneSeal extends Twin {
  real = false;
  world(dt) { if (!this.real) super.world(dt); else this.lux = 0; }
  loop() {
    if (!this.real) { super.loop(); return; }
    const { seal, ms } = this;
    this.raise(seal.lid(ms, this.lidOpen, this.authorised));
    if (this.mode === 'ARMING') this.arming();
    if (this.mode === 'ARMED' && ms - this.lastBeat >= 300e3) { this.lastBeat = ms; seal.snapshot(); this.log(EV.HEARTBEAT); }
  }
  motionEvent(e) {
    const g = e.accelerationIncludingGravity; if (g?.x == null) return;
    this.real = true; this.a = [g.x * 100, g.y * 100, g.z * 100];                                  // cm/s², like the MPU6050 driver
    this.raise(this.seal.accel(Math.round(performance.now() - this.zero), ...this.a));
  }
}

async function beSeal() {
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) { try { await DeviceMotionEvent.requestPermission(); } catch { /* goes on without */ } }
  const fw = await Firmware.load(new URL('../wasm/seal.wasm', import.meta.url)), dev = crypto.getRandomValues(new Uint32Array(1))[0], base = await Twin.create(fw, { dev }), t = new PhoneSeal(base.fw, dev, Math.floor(Date.now() / 1000), base.keys);
  t.zero = performance.now(); t.lidOpen = true; t.temp = NaN;
  const say = h('p.say', { role: 'status' }), cv = h('canvas', { width: 512, height: 256, role: 'img', 'aria-label': 'Screen of the seal' }), list = h('ol.log', { reversed: true }), place = h('p.small.quiet'), verdict = h('div'), sim = h('div.row', { hidden: true }, btn('Knock', () => t.knock(4), '.light'), btn('Drop', () => t.drop(40), '.light')), recs = [];
  const act = {
    arm: () => { t.arm(); return 'Put the thumb on the phone.'; }, handover: async ({ name }) => { out.people.set(hex(personHash(name)), name); await t.handover(name); },
    openWith: ({ digits }) => t.tryCode(digits, stepOf(Date.now() / 1000)), disarm: () => { t.disarm(t.seal.token('D')); },
  };
  const out = new Reporter('seal', t.device, act);
  t.addEventListener('record', (e) => { const r = parseRecord(e.detail.raw, e.detail.tag); recs.push(r); out.record(r); draw(); });
  t.addEventListener('ckpt', (e) => out.ckpt(e.detail.ctr, e.detail.sig)); t.addEventListener('beep', (e) => { beep(e.detail); navigator.vibrate?.(e.detail > 1 ? [90, 60, 90, 60, 90] : 60); });
  addEventListener('devicemotion', (e) => t.motionEvent(e));

  const pad = h('div.pad', h('b'), h('span')), keep = h('button.link', { type: 'button' });
  let kept = false;
  const lid = (open) => { if (open === t.lidOpen) return; open ? t.openLid() : t.closeLid(); if (!open && t.mode === 'DISARMED') t.arm(); paint(); };
  const paint = () => { pad.classList.toggle('shut', !t.lidOpen); fill(pad, h('b', t.lidOpen ? 'Your thumb is the lid. Put it here and hold.' : t.mode === 'ARMING' ? 'Lid shut. Keep holding…' : 'The seal is watching.'), h('span', t.lidOpen ? (t.mode === 'ARMED' ? 'The box is open!' : 'After 3 seconds, the seal starts to watch.') : 'Now shake the phone, tip it over, or let go.')); keep.textContent = kept ? 'Open the lid' : 'Keep the lid shut without the thumb'; };
  for (const e of ['pointerdown']) pad.addEventListener(e, (x) => { x.preventDefault(); pad.setPointerCapture?.(x.pointerId); lid(false); });
  for (const e of ['pointerup', 'pointercancel']) pad.addEventListener(e, () => { if (!kept) lid(true); });
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  keep.onclick = () => { kept = !kept; lid(!kept); paint(); };
  t.addEventListener('state', paint);

  const draw = () => { fill(list, recs.slice(-6).reverse().map((r) => logLine(r, { people: out.people, state: (r.code === EV.LID_SWITCH && r.v[0] && !r.v[1]) || r.code === EV.POWER_LOSS ? 'tamper' : '' }))); };
  fill(main, top, verdict, cv, pad, h('div', keep), sim, say, h('div', h('b', 'What it has signed'), list), h('div.row', btn('Show the place', () => { watchPlace((la, lo) => t.locate(la, lo), (x) => { place.textContent = x; }); }, '.light')), place, h('p.small.quiet', 'This page runs the same C code as the real seal. The phone can\'t measure the temperature or the light in a box, so those stay empty.'));
  paint(); stayAwake();
  setInterval(() => {
    const to = performance.now() - t.zero, k = Math.floor((to - t.ms) / 10) * 10; if (k > 0) t.tick(Math.min(k, 60e3));
    const l = { ...t.live(), t: null, last: t.lastEvent, approved: t.authorised, page: 0 };
    drawOled(cv.getContext('2d'), l, { scale: 4 }); if (verdict.is !== l.st) { verdict.is = l.st; fill(verdict, l.st === 'DISARMED' || l.st === 'ARMING' ? h('p', h('b', 'Not watching yet')) : stamp(l.st)); }
    if (performance.now() - (out.t ?? 0) > 700) { out.t = performance.now(); out.send({ t: 'live', l: { st: l.st, n: l.n, code: l.code, g: l.g, tilt: l.tilt, t: null, lux: 0, lid: l.lid, last: l.last } }); }
  }, 50);
  const noSensor = () => { sim.hidden = t.real; say.textContent = t.real ? '' : 'This device has no motion sensor that web pages may use, so there are buttons for it.'; };
  setTimeout(() => { if (!t.real) { noSensor(); addEventListener('devicemotion', (e) => { if (e.accelerationIncludingGravity?.x != null && !sim.hidden) noSensor(); }); } }, 1800);
  out.open().catch((e) => { line.textContent = 'not connected'; say.textContent = e.message; });
  window.phoneSeal = t;
}

// ---------------------------------------------------------------- carrying a real seal
async function carry() {
  const link = new BleLink(); await link.open();
  const id = link.state.device, recs = [], list = h('ol.log', { reversed: true }), cv = h('canvas', { width: 512, height: 256, role: 'img', 'aria-label': 'Screen of the seal' }), place = h('p.small.quiet'), msg = h('p.say', { role: 'status' }), name = h('input', { type: 'text', maxlength: 60, placeholder: 'Your name and ID', 'aria-label': 'Your name and ID' });
  const people = (n) => { out.people.set(hex(personHash(n)), n); return personHash(n); };
  const act = { arm: () => link.arm(), handover: ({ name: n }) => link.handover(people(n)), openWith: ({ digits }) => link.openWith(digits), disarm: () => { throw new Error('Switch the seal off from the computer that enrolled it.'); } };
  const out = new Reporter('courier', { device: id }, act); let last = null;
  link.addEventListener('record', (e) => { const r = e.detail; last = r.code; recs.push(r); out.record(r); fill(list, recs.slice(-6).reverse().map((x) => logLine(x, { people: out.people }))); });
  link.addEventListener('ckpt', (e) => out.ckpt(e.detail.ctr, e.detail.sig)); link.addEventListener('live', (e) => { const l = { ...e.detail, last }; drawOled(cv.getContext('2d'), l, { scale: 4 }); delete l.tag; out.send({ t: 'live', l }); });
  link.addEventListener('close', (e) => { msg.textContent = e.detail; });
  fill(main, top, h('p', h('b', 'Carrying seal ' + id)), cv, h('label.field', 'I take this box over', h('div.row', { style: 'flex-wrap:nowrap' }, name, btn('Sign', tell(msg, async () => { if (!name.value.trim()) return 'Type your name first.'; await link.handover(people(name.value.trim())); return 'The seal has signed the hand-over.'; })))), msg,
    h('div.row', btn('Show the place', () => { watchPlace((la, lo, acc) => { link.locate(la, lo).catch(() => out.send({ t: 'gps', lat: la, lon: lo, acc })); }, (x) => { place.textContent = x; }); }, '.light')), place, h('div', h('b', 'Records in the seal'), list));
  await out.open().catch((e) => { msg.textContent = e.message; });
  await link.setTime().catch(() => {}); await link.sync(0).catch((e) => { msg.textContent = e.message; }); await link.follow(); stayAwake();
}

// ---------------------------------------------------------------- start
const say = h('p.say', { role: 'status' });
fill(main, top, h('h1', { style: 'font-size:2.3rem' }, 'What should this phone do?'), !secret && h('p.note', 'To send the records to a control room, open the website on a computer, choose Track, then A phone, and scan the QR code there. Without it, everything stays on this phone.'),
  h('button.btn.big', { type: 'button', onclick: tell(say, beSeal) }, 'Be the seal', h('small', 'with its own motion sensor and GPS')),
  h('button.btn.big.light', { type: 'button', onclick: tell(say, async () => { if (!BleLink.supported) throw new Error('This browser can\'t use Bluetooth. Use Chrome on an Android phone.'); return carry(); }) }, 'Carry a real seal', h('small', 'over Bluetooth, on Android with Chrome')), say);
line.textContent = secret ? 'ready' : 'no control room';
