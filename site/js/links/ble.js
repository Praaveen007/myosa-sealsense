// The seal over Bluetooth Low Energy (Web Bluetooth: Chrome on Android, or
// Chrome and Edge on a computer). No cable, so it never restarts the board.
// The answers are described above serviceBle() in sealsense.ino.
import { be32, concat, hex, random, rd32, same, utf8 } from '../core/bytes.js';
import { REC, TAG, challengeAnswer, parseRecord, EV } from '../core/seal.js';
import { parseStatus } from './usb.js';

const uuid = (n) => `5ea15e00-000${n}-4c3e-9b6a-5ea15e5e0000`;

export class BleLink extends EventTarget {
  static get supported() { return typeof navigator !== 'undefined' && 'bluetooth' in navigator; }
  kind = 'ble';
  queue = Promise.resolve();
  next = 0;                    // first record not read yet
  signatures = 0;              // hand-over signatures already read

  async open() {
    this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [uuid(0)] }] });
    this.dev.addEventListener('gattserverdisconnected', () => {
      clearInterval(this.timer);
      if (!this.closed) this.emit('close', 'Bluetooth connection lost. Move closer to the box and connect again.');
    });
    const s = await (await this.dev.gatt.connect()).getPrimaryService(uuid(0));
    [this.stat, this.chal, this.resp, this.cmd] = await Promise.all([1, 2, 3, 4].map((n) => s.getCharacteristic(uuid(n))));
    this.resp.addEventListener('characteristicvaluechanged', () => this.ready?.());
    await this.resp.startNotifications();
    this.state = await this.status();
    return this;
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // One radio operation at a time.
  turn(fn) { const p = this.queue.then(fn, fn); this.queue = p.catch(() => {}); return p; }

  // Write a request, wait for the "answer ready" signal, read the whole answer.
  request(bytes, to = this.cmd, ms = 9000) {
    return this.turn(async () => {
      const signal = new Promise((done, fail) => { const t = setTimeout(() => fail(new Error('The seal did not answer. Move closer and try again.')), ms); this.ready = () => { clearTimeout(t); this.ready = null; done(); }; });
      await to.writeValueWithResponse(bytes);
      await signal;
      const v = await this.resp.readValue();
      return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();
    });
  }
  async letter(l, rest = []) { const a = await this.request(concat(utf8(l), rest)); if (a[0] !== l.charCodeAt(0) || !a[1]) throw new Error(l === 'D' || l === 'A' ? 'The seal refused the token: it is wrong or already used.' : 'The seal refused this. Is it switched on and watching?'); return a; }

  async status() { const v = await this.turn(() => this.stat.readValue()); return (this.state = parseStatus(new TextDecoder().decode(v))); }

  // Is this really the enrolled seal? Only the key holder can answer.
  async prove(key, dev) {
    const c = random(16), a = await this.request(c, this.chal), ctr = rd32(a, 2), tag = a.slice(38, 70);
    return same(a.slice(6, 38), challengeAnswer(key, dev, ctr, tag, c));
  }

  // Read every record from this number on, five at a time.
  async sync(from = this.next) {
    this.next = from;
    const last = (await this.status()).n;
    let signed = false;
    while (this.next <= last) {
      const a = await this.request(concat(utf8('R'), be32(this.next), [5]));
      if (!a[1]) break;
      for (let i = 0, o = 2; i < a[1]; i++, o += REC + TAG) { const r = parseRecord(a.slice(o, o + REC), a.slice(o + REC, o + REC + TAG)); signed ||= r.code === EV.HANDOVER; this.emit('record', r); this.next++; }
      this.emit('progress', { read: this.next, of: last + 1 });
    }
    if (signed) await this.readSignatures();
  }
  async readSignatures() {
    for (;;) { const a = await this.request(concat(utf8('C'), be32(this.signatures))); if (!a[1]) return; this.signatures++; this.emit('ckpt', { ctr: rd32(a, 2), sig: a.slice(6, 70) }); }
  }

  follow(on = true) {
    clearInterval(this.timer);
    if (on) this.timer = setInterval(async () => {
      if (this.busy) return;
      this.busy = true;
      try { const s = await this.status(); this.emit('live', s); if (s.n >= this.next && s.n + 1 > this.next) await this.sync(); } catch { /* next round */ } finally { this.busy = false; }
    }, 1200);
  }

  async handover(hash) { await this.letter('H', hash ?? []); await this.sync(); }
  async locate(lat, lon) { await this.letter('L', concat(be32(Math.round(lat * 1e7)), be32(Math.round(lon * 1e7)))); await this.sync(); }
  async authorise(token) { await this.letter('A', token); await this.sync(); }
  async disarm(token) { await this.letter('D', token); await this.sync(); }
  async arm() { await this.letter('S'); }
  async openWith(digits) { const a = await this.request(utf8('O' + digits)); if (a[1]) await this.sync(); return new TextDecoder().decode(a.slice(2)); }
  async noise(restart) { const a = await this.request(concat(utf8('N'), [restart ? 1 : 0])); return { bytes: a.slice(11, 75), total: rd32(a, 3), ones: rd32(a, 7), bad: a[2], source: 'radio' }; }
  async page(n) { await this.request(concat(utf8('P'), [n])); }
  async setTime() { return !!(await this.request(concat(utf8('T'), be32(Math.floor(Date.now() / 1000)))))[1]; }

  async close() { this.closed = true; clearInterval(this.timer); this.dev?.gatt?.disconnect(); }
}
