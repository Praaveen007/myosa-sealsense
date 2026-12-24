// The private line between the courier's phone and the control room.
//
// Both sides know one 128-bit trip secret: it is in the QR code, after the #,
// so it is never sent to a web server. From it both derive the same topic name
// and the same AES-256-GCM key (HKDF-SHA256). The public MQTT broker only sees
// a random-looking topic and encrypted bytes: not the place, not the events.
import { b64, concat, fromUtf8, hex, random, unb64, utf8 } from '../core/bytes.js';
import { Mqtt } from './mqtt.js';

export const BROKERS = {
  hivemq: { name: 'HiveMQ public broker', url: 'wss://broker.hivemq.com:8884/mqtt', tcp: 'broker.hivemq.com', port: 1883 },
  mosquitto: { name: 'Mosquitto test broker', url: 'wss://test.mosquitto.org:8081/mqtt', tcp: 'test.mosquitto.org', port: 1883 },
  emqx: { name: 'EMQX public broker', url: 'wss://broker.emqx.io:8084/mqtt', tcp: 'broker.emqx.io', port: 1883 },
};
export const FIRST = 'hivemq';
const address = (b) => BROKERS[b]?.url ?? b;               // a wss:// address also works

// Try the brokers in turn until one answers. A slow one gets 2.5 seconds before
// the next is tried as well.
export function anyBroker(first) {
  const order = [first ?? FIRST, ...Object.keys(BROKERS)].filter((b, i, a) => a.indexOf(b) === i);
  return new Promise((done, fail) => {
    let i = 0, open = 0, won = false;
    const next = () => {
      if (won || i >= order.length) return;
      const broker = order[i++], mqtt = new Mqtt(address(broker));
      let went = false;
      const go = () => { if (!went) { went = true; next(); } }, t = setTimeout(go, 2500);
      open++;
      mqtt.connect().then(() => { clearTimeout(t); if (won) mqtt.close(); else { won = true; done({ broker, mqtt }); } }, (e) => {
        clearTimeout(t); open--; go();
        if (!won && !open) fail(new Error(`No message broker could be reached (${e.message}). Check the internet connection.`));
      });
    };
    next();
  });
}

// Listen on every broker that answers, because a network may block some of them,
// and the other side may have found a different one. add() is called for each.
export async function everyBroker(add, first) {
  const { broker, mqtt } = await anyBroker(first), all = [mqtt];
  let closed = false;
  add(mqtt, broker);
  for (const b of Object.keys(BROKERS)) if (b !== broker) {
    const m = new Mqtt(address(b));
    m.connect().then(() => { if (closed) m.close(); else { all.push(m); add(m, b); } }, () => {});
  }
  return { broker, mqtt, all, close() { closed = true; for (const m of all) m.close(); } };
}

export const newSecret = () => b64(random(16));

export async function deriveKeys(secret) {
  const base = await crypto.subtle.importKey('raw', unb64(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const kdf = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8('SealSense trip v1 ' + info) });
  const topic = hex(new Uint8Array(await crypto.subtle.deriveBits(kdf('topic'), base, 128)));
  const key = await crypto.subtle.deriveKey(kdf('key'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { topic: 'sealsense/trip/' + topic, key };
}

export async function lock(key, topic, obj) {
  const iv = random(12);
  return concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(topic) }, key, utf8(JSON.stringify(obj)))));
}
export async function unlock(key, topic, bytes) {
  return JSON.parse(fromUtf8(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: utf8(topic) }, key, bytes.slice(12)))));
}

// role 'phone' or 'room'. Messages arrive as 'message' events.
export class Channel extends EventTarget {
  constructor(secret, role) { super(); Object.assign(this, { secret, role, me: b64(random(6)), n: 0, seen: new Map(), rejected: 0, sent: 0, received: 0, last: null }); }

  // The phone uses the first broker that answers. The control room listens on
  // all of them, and answers where it heard the phone last.
  async open(first) {
    const { topic, key } = await deriveKeys(this.secret), [up, down] = [topic + '/up', topic + '/down'];
    this.key = key; this.queue = Promise.resolve();
    [this.out, this.in] = this.role === 'phone' ? [up, down] : [down, up];
    const add = (mqtt) => {
      this.mqtt ??= mqtt;
      mqtt.subscribe(this.in, (b) => { this.queue = this.queue.then(() => this.receive(b, mqtt)); });
      for (const e of ['up', 'down']) mqtt.addEventListener(e, () => { if (mqtt === this.mqtt) this.dispatchEvent(new Event(e)); });
      if (mqtt !== this.mqtt && !this.heard) this.dispatchEvent(new Event('another'));
    };
    if (this.role === 'phone') { const l = await anyBroker(first); this.broker = l.broker; this.links = { all: [l.mqtt], close: () => l.mqtt.close() }; add(l.mqtt); }
    else { this.links = await everyBroker(add, first); this.broker = this.links.broker; }
    return this;
  }

  async receive(b, mqtt) {
    let m;
    try { m = await unlock(this.key, this.in, b); } catch { this.rejected++; this.dispatchEvent(new Event('rejected')); return; }
    if (m.n <= (this.seen.get(m.from) ?? -1)) { this.rejected++; return; }     // an old message sent again
    this.seen.set(m.from, m.n); this.received++; this.last = b; this.heard = true; this.mqtt = mqtt;
    this.dispatchEvent(new CustomEvent('message', { detail: m }));
  }

  // Messages leave in order, also when several are sent at once.
  send(obj) {
    const m = { ...obj, from: this.me, n: this.n++ };
    return (this.outq = (this.outq ?? Promise.resolve()).then(async () => { 
      const b = await lock(this.key, this.out, m);
      this.last = b;
      const ok = (this.heard ? [this.mqtt] : this.links?.all ?? []).map((q) => q.publish(this.out, b)).some(Boolean);
      if (ok) this.sent++;
      return ok;
    }));
  }

  get up() { return !!this.mqtt?.up; }
  close() { this.links?.close(); }
}
