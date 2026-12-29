// Where the records come from. A source delivers them to the session and offers
// the same actions, whether the seal is simulated, a phone, or the real board.
import { hex, random, unb64, unhex } from './core/bytes.js';
import { Twin } from './core/twin.js';
import { Trip, peopleMap, PEOPLE } from './core/trip.js';
import { commandToken, parseLog, parseRecord, personHash } from './core/seal.js';
import { hmacKey } from './core/sha256.js';
import { stepOf } from './core/otp.js';
import { saved } from './session.js';
import { Channel, everyBroker } from './links/channel.js';

// The simulated seal keeps its key in this browser, so that a phone that has
// scanned its QR code goes on showing the right opening codes after a reload.
function demoKey(fw) {
  try { const k = localStorage.getItem('sealsense.demo'); if (/^[0-9a-f]{64}$/.test(k)) return unhex(k); } catch { return undefined; }
  const k = fw.sha256(random(96));
  try { localStorage.setItem('sealsense.demo', hex(k)); } catch { /* private window */ }
  return k;
}

// ---------------------------------------------------------------- simulated seal
export class DemoSource {
  kind = 'demo';
  label = 'Simulated seal';

  static async create(app, { trip = false } = {}) {
    const s = new DemoSource(); s.app = app;
    const start = Math.floor(Date.now() / 1000) - (trip ? Trip.minutes * 60 : 0);
    const t = s.twin = await Twin.create(app.fw, { start, key: demoKey(app.fw) });
    app.session.clear(t.device, s);
    if (trip) { app.session.people = peopleMap(PEOPLE); s.label = 'Demo trip'; }
    t.addEventListener('record', (e) => app.session.add(parseRecord(e.detail.raw, e.detail.tag)));
    t.addEventListener('ckpt', (e) => app.session.sign(e.detail.ctr, e.detail.sig));
    if (trip) { s.trip = new Trip(t, trip); }
    s.speed = 1; s.last = performance.now();
    s.step = s.step.bind(s); s.timer = setInterval(s.step, 50);
    return s;
  }

  arm() { this.twin.arm(); }
  skip(ms) { this.twin.tick(ms); this.trip?.update(); this.push(); }        // simulated time only
  step() {
    const now = performance.now(), dt = Math.min(now - this.last, 7200e3); this.last = now;
    if (!this.trip) { this.rest = (this.rest ?? 0) + dt; const k = Math.floor(this.rest / 10) * 10; this.rest -= k; this.twin.tick(k); this.push(); return; }
    if (this.speed && !this.trip.finished) { let left = dt * this.speed; while (left > 0 && !this.trip.finished) { const k = Math.min(left, 1000); this.twin.tick(k); this.trip.update(); left -= k; } this.push(); }
  }
  push() { const l = { ...this.twin.live(), last: this.twin.lastEvent, power: this.twin.powered, approved: this.twin.authorised, page: this.twin.page }; this.app.session.setLive(l); }
  close() { clearInterval(this.timer); }

  actions = {
    arm: async () => { this.twin.arm(); },
    handover: async (name) => { this.app.session.know(name); await this.twin.handover(name); },
    openWith: async (digits) => this.twin.tryCode(digits, stepOf(Date.now() / 1000)),       // the phone lives in real time, also during the trip
    disarm: async () => { this.twin.disarm(this.twin.seal.token('D')); this.push(); },
  };
}

// ---------------------------------------------------------------- the real board, by cable or Bluetooth
export class BoardSource {
  static async create(app, link) {
    await link.status().catch(() => {});                 // it may have been sealed since the link was opened
    const s = new BoardSource(); Object.assign(s, { app, link, kind: link.kind, label: link.kind === 'usb' ? 'Seal on the USB cable' : 'Seal over Bluetooth' });
    const id = link.state.device, device = saved.get(id) ?? { device: id };
    app.session.clear(device, s);
    s.last = null;
    link.addEventListener('record', (e) => { s.last = e.detail.code; app.session.add(e.detail); });
    link.addEventListener('ckpt', (e) => app.session.sign(e.detail.ctr, e.detail.sig));
    link.addEventListener('live', (e) => app.session.setLive({ ...e.detail, last: s.last }));
    link.addEventListener('close', (e) => { app.session.setLive({ ...app.session.live, gone: true }); app.toast(e.detail); s.gone = true; app.changed(); });
    app.session.setLive({ ...link.state, last: null });
    if (link.kind === 'usb' && link.state.st !== 'DISARMED') app.toast('Opening the cable can restart the board. If the seal was watching, it has now signed a power loss.', 9000);
    await link.setTime().catch(() => {});
    if (link.state.n || link.state.st !== 'DISARMED') await link.sync(0).catch(() => {});
    await link.follow();
    return s;
  }

  get known() { return !!this.app.session.device?.hmac_key; }
  async token(letter) {                                  // bound to the seal's newest record
    if (!this.known) throw new Error('This browser does not have the key of this seal. Enrol it first, under Build it.');
    const st = await this.link.status();
    return commandToken(hmacKey(unhex(this.app.session.device.hmac_key)), parseInt(st.device, 16), st.n, st.tag, letter);
  }
  close() { return this.link.close(); }

  actions = {
    arm: () => this.link.arm(),
    handover: (name) => { this.app.session.know(name); return this.link.handover(personHash(name)); },
    openWith: (digits) => this.link.openWith(digits),
    disarm: async () => this.link.disarm(await this.token('D')),
    locate: (lat, lon) => this.link.locate(lat, lon),
  };
}

// ---------------------------------------------------------------- a phone, over the encrypted line
// The phone is the seal itself, or it carries the records of a real seal.
export class PhoneSource {
  kind = 'phone';
  label = 'Phone';
  waiting = new Map();
  id = 0;

  static async create(app, secret, broker) {
    const s = new PhoneSource(); s.app = app; s.ch = new Channel(secret, 'room'); s.ids = new Set();
    s.ch.addEventListener('message', (e) => s.receive(e.detail));
    s.ch.addEventListener('another', () => s.ch.send({ t: 'who' }));
    await s.ch.open(broker);
    s.ch.send({ t: 'who' });
    return s;
  }

  receive(m) {
    const { app } = this;
    if (m.t === 'hello') {
      if (this.seal !== m.device.device || this.from !== m.from) {
        this.seal = m.device.device; this.from = m.from; this.mode = m.mode;
        this.label = m.mode === 'seal' ? 'Phone as the seal' : 'Phone of the courier';
        app.session.clear(m.device.hmac_key ? m.device : saved.get(m.device.device) ?? { device: m.device.device }, this);
        app.changed();
      }
      this.ch.send({ t: 'want', from: app.session.missing });
    } else if (!this.seal) this.ch.send({ t: 'who' });
    else if (m.t === 'rec') app.session.add(parseRecord(unb64(m.r), unb64(m.g)));
    else if (m.t === 'ckpt') { if (m.p) app.session.know(m.p); app.session.sign(m.c, unb64(m.s)); }
    else if (m.t === 'live') {
      app.session.setLive(m.l);
      if (m.l.n > (app.session.lastSeen ?? -1) || app.session.missing <= m.l.n) this.ask(app.session.missing);
    } else if (m.t === 'gps') { app.session.gps = { lat: m.lat, lon: m.lon, acc: m.acc, signed: false }; app.session.emit('gps'); }
    else if (m.t === 'ans') { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (w) m.ok ? w.done(m.text) : w.fail(new Error(m.text)); }
    else if (m.t === 'bye') { app.toast('The phone has left.'); app.session.setLive({ ...app.session.live, gone: true }); }
  }
  ask(from) { const now = Date.now(); if (now - (this.asked ?? 0) > 1500) { this.asked = now; this.ch.send({ t: 'want', from }); } }

  call(what, more = {}) {
    const id = ++this.id;
    this.ch.send({ t: 'do', id, do: what, ...more });
    return new Promise((done, fail) => { this.waiting.set(id, { done, fail }); setTimeout(() => { if (this.waiting.delete(id)) fail(new Error('The phone did not answer. Is its screen on?')); }, 12000); });
  }
  close() { this.ch.close(); }

  actions = {
    arm: () => this.call('arm'),
    handover: (name) => { this.app.session.know(name); return this.call('handover', { name }); },
    openWith: (digits) => this.call('openWith', { digits }),
    disarm: () => this.call('disarm'),
  };
}

// ---------------------------------------------------------------- the real board over Wi-Fi and a message broker
export class WifiSource {
  kind = 'wifi';
  actions = {};                                          // the network can only ask for records, never change the seal

  static async create(app, id) {
    const device = saved.get(id);
    if (!device?.hmac_key) throw new Error('This browser does not have the key of this seal. Enrol it under Build it, or add its key file.');
    const s = new WifiSource(), topic = `sealsense/${id}/`; s.label = 'Seal ' + id + ' over Wi-Fi';
    const text = (b) => { try { return JSON.parse(new TextDecoder().decode(b)); } catch { return {}; } };
    app.session.clear(device, s);
    s.links = await everyBroker((mqtt) => {
      mqtt.subscribe(topic + 'rec', (b) => { const m = text(b); if (m.rec) try { app.session.add(parseRecord(unhex(m.rec), unhex(m.tag))); } catch { /* not a record */ } });
      mqtt.subscribe(topic + 'ckpt', (b) => { const m = text(b); if (/^[0-9a-f]{128}$/.test(m.sig ?? '')) app.session.sign(m.ctr, unhex(m.sig)); });
      mqtt.subscribe(topic + 'live', (b) => { const m = text(b); if (!m.st) return; app.session.setLive({ ...m, last: app.session.recs.at(-1)?.code }); if (app.session.missing <= m.n && Date.now() - (s.asked ?? 0) > 4000) { s.asked = Date.now(); mqtt.publish(topic + 'cmd', 'SYNC ' + app.session.missing); } });
    });
    return s;
  }
  close() { this.links?.close(); }
}

// ---------------------------------------------------------------- a log file
export class FileSource {
  kind = 'file';
  actions = {};
  static open(app, text, name, device) {
    const s = new FileSource(), log = parseLog(text);
    if (!log.recs.length) throw new Error('There are no signed records in this file.');
    s.label = name;
    const d = device ?? saved.get(log.device);
    if (!d) throw new Error(`This browser does not have the key of seal ${log.device}. Add its key file first.`);
    app.session.clear(d, s);
    for (const r of log.recs) app.session.add(r, { live: false });
    for (const [c, sig] of log.ckpts) app.session.ckpts.set(c, sig);
    app.session.lastSeen = null; app.session.refresh();
    return s;
  }
  close() {}
}

export const keyFile = (d) => JSON.stringify({ [d.device]: { device: d.device, pubkey: d.pubkey, hmac_key: d.hmac_key } }, null, 1);
// Accepts the file of the Python tools (one entry per seal) or a single seal.
export function readKeyFile(text) {
  const j = JSON.parse(text), list = j.device ? [j] : Object.values(j), good = list.filter((d) => /^[0-9a-f]{8}$/i.test(d?.device ?? '') && /^[0-9a-f]{64}$/i.test(d.hmac_key ?? ''));
  if (!good.length) throw new Error('This is not a key file of a seal.');
  for (const d of good) saved.put({ device: d.device.toLowerCase(), hmac_key: d.hmac_key, pubkey: d.pubkey ?? '' });
  return good;
}
