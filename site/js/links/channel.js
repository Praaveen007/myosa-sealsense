// The private line between the courier's phone and the control room.
//
// Both sides know one 128-bit trip secret: it is in the QR code, after the #,
// so it is never sent to a web server. From it both derive the same topic name
// and the same AES-256-GCM key (HKDF-SHA256). The public MQTT broker only sees
// a random-looking topic and encrypted bytes: not the place, not the events.
import { b64, concat, fromUtf8, hex, random, unb64, utf8 } from '../core/bytes.js';
import { Mqtt } from './mqtt.js';

export const BROKERS = {
  emqx: { name: 'EMQX public broker', url: 'wss://broker.emqx.io:8084/mqtt', tcp: 'broker.emqx.io', port: 1883 },
  hivemq: { name: 'HiveMQ public broker', url: 'wss://broker.hivemq.com:8884/mqtt', tcp: 'broker.hivemq.com', port: 1883 },
  mosquitto: { name: 'Mosquitto test broker', url: 'wss://test.mosquitto.org:8081/mqtt', tcp: 'test.mosquitto.org', port: 1883 },
};
export const brokerUrl = (b) => BROKERS[b]?.url ?? b;      // a wss:// address also works

// Try the brokers in turn until one answers.
export async function anyBroker(first) {
  const order = [first, ...Object.keys(BROKERS)].filter((b, i, a) => b && a.indexOf(b) === i);
  let why;
  for (const b of order) { try { return { broker: b, mqtt: await new Mqtt(brokerUrl(b)).connect() }; } catch (e) { why = e; } }
  throw new Error(`No message broker could be reached (${why?.message}). Check the internet connection.`);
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

  async open(first) {
    const { topic, key } = await deriveKeys(this.secret);
    Object.assign(this, await anyBroker(first), { key });
    const [up, down] = [topic + '/up', topic + '/down'];
    [this.out, this.in] = this.role === 'phone' ? [up, down] : [down, up];
    this.queue = Promise.resolve();
    this.mqtt.subscribe(this.in, (b) => { this.queue = this.queue.then(() => this.receive(b)); });
    for (const e of ['up', 'down']) this.mqtt.addEventListener(e, () => this.dispatchEvent(new Event(e)));
    return this;
  }

  async receive(b) {
    let m;
    try { m = await unlock(this.key, this.in, b); } catch { this.rejected++; this.dispatchEvent(new Event('rejected')); return; }
    if (m.n <= (this.seen.get(m.from) ?? -1)) { this.rejected++; return; }     // an old message sent again
    this.seen.set(m.from, m.n); this.received++; this.last = b;
    this.dispatchEvent(new CustomEvent('message', { detail: m }));
  }

  // Messages leave in order, also when several are sent at once.
  send(obj) {
    const m = { ...obj, from: this.me, n: this.n++ };
    return (this.outq = (this.outq ?? Promise.resolve()).then(async () => { const b = await lock(this.key, this.out, m); this.last = b; if (this.mqtt.publish(this.out, b)) { this.sent++; return true; } return false; }));
  }

  get up() { return !!this.mqtt?.up; }
  close() { this.mqtt?.close(); }
}
