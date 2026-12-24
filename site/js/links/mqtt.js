// A small MQTT 3.1.1 client over WebSocket (QoS 0), enough to publish and
// subscribe. It reconnects by itself and subscribes again.
import { concat, utf8, fromUtf8 } from '../core/bytes.js';

const str = (s) => { const b = utf8(s); return concat([b.length >> 8, b.length & 255], b); };

function packet(type, ...parts) {
  const body = concat(...parts), len = [];
  let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n);
  return concat([type], len, body);
}

export class Mqtt extends EventTarget {
  constructor(url, { id = 'ss-' + Math.random().toString(36).slice(2, 12), user, pass, keepalive = 30 } = {}) {
    super();
    Object.assign(this, { url, id, user, pass, keepalive, subs: new Map(), rx: new Uint8Array(0), up: false, stopped: true, tries: 0, pid: 1 });
  }

  // Resolves on the first successful connection, rejects if that fails.
  connect(timeout = 9000) {
    this.stopped = false;
    return new Promise((done, fail) => {
      const t = setTimeout(() => { this.close(); fail(new Error('no answer from the broker')); }, timeout);
      this.first = { ok: () => { clearTimeout(t); this.first = null; done(this); }, no: (m) => { clearTimeout(t); this.first = null; this.close(); fail(new Error(m)); } };
      this.dial();
    });
  }

  dial() {
    let ws;
    try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch (e) { this.lost(e.message); return; }
    ws.binaryType = 'arraybuffer';
    this.rx = new Uint8Array(0);
    ws.onopen = () => {
      const flags = 2 | (this.user ? 128 : 0) | (this.pass ? 64 : 0);
      ws.send(packet(0x10, str('MQTT'), [4, flags, this.keepalive >> 8, this.keepalive & 255], str(this.id), ...(this.user ? [str(this.user)] : []), ...(this.pass ? [str(this.pass)] : [])));
    };
    ws.onmessage = (e) => { if (ws === this.ws) this.read(new Uint8Array(e.data)); };
    ws.onclose = () => { if (ws === this.ws) this.lost('connection closed'); };
  }

  read(chunk) {
    this.rx = concat(this.rx, chunk);
    for (;;) {
      let len = 0, mul = 1, i = 1, d;
      do { if (i >= this.rx.length) return; d = this.rx[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
      if (this.rx.length < i + len) return;
      const type = this.rx[0], body = this.rx.slice(i, i + len);
      this.rx = this.rx.slice(i + len);
      this.handle(type, body);
    }
  }

  handle(type, b) {
    if (type >> 4 === 2) {                                   // CONNACK
      if (b[1]) { const why = ['', 'wrong protocol', 'name refused', 'broker unavailable', 'wrong user or password', 'not allowed'][b[1]] ?? 'refused'; this.first ? this.first.no(why) : this.close(); return; }
      this.up = true; this.tries = 0;
      for (const topic of this.subs.keys()) this.sendSub(topic);
      clearInterval(this.pinger);
      this.pinger = setInterval(() => {
        if (this.waiting) { this.ws?.close(); return; }      // no answer to the last ping
        this.waiting = true; this.raw(new Uint8Array([0xc0, 0]));
      }, this.keepalive * 700);
      this.first?.ok();
      this.dispatchEvent(new Event('up'));
    } else if (type >> 4 === 3) {                            // PUBLISH
      const n = (b[0] << 8) | b[1], topic = fromUtf8(b.slice(2, 2 + n)), qos = (type >> 1) & 3;
      const payload = b.slice(2 + n + (qos ? 2 : 0));
      if (qos === 1) this.raw(concat([0x40, 2], b.slice(2 + n, 4 + n)));
      for (const [f, fn] of this.subs) if (matches(f, topic)) fn(payload, topic);
    } else if (type >> 4 === 13) this.waiting = false;       // PINGRESP
  }

  lost(why) {
    const was = this.up;
    this.up = false; this.waiting = false; clearInterval(this.pinger); this.ws = null;
    if (this.first) { this.first.no(why); return; }
    if (this.stopped) return;
    if (was) this.dispatchEvent(new Event('down'));
    clearTimeout(this.again);
    this.again = setTimeout(() => this.dial(), Math.min(15000, 1000 * 2 ** this.tries++));
  }

  raw(b) { if (this.ws?.readyState === 1) { this.ws.send(b); return true; } return false; }
  sendSub(topic) { this.pid = (this.pid % 65535) + 1; this.raw(packet(0x82, [this.pid >> 8, this.pid & 255], str(topic), [0])); }
  subscribe(topic, fn) { this.subs.set(topic, fn); if (this.up) this.sendSub(topic); }
  publish(topic, payload) { return this.up && this.raw(packet(0x30, str(topic), typeof payload === 'string' ? utf8(payload) : payload)); }

  close() {
    this.stopped = true; this.up = false; clearInterval(this.pinger); clearTimeout(this.again);
    if (this.ws) { const ws = this.ws; this.ws = null; if (ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0])); ws.close(); }
  }
}

export function matches(filter, topic) {
  const f = filter.split('/'), t = topic.split('/');
  for (let i = 0; i < f.length; i++) { if (f[i] === '#') return true; if (f[i] !== '+' && f[i] !== t[i]) return false; }
  return f.length === t.length;
}
