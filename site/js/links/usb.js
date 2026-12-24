// The seal on a USB cable (Web Serial: Chrome or Edge on a computer).
// Speaks the text commands listed at the top of sealsense.ino.
import { hex, unhex } from '../core/bytes.js';
import { parseRecord } from '../core/seal.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const secret = (s) => s.replace(/("hmac_key":")[0-9a-f]+/, '$1(hidden)').replace(/^(WIFI [^\t]*\t).*/, '$1(hidden)');

export class UsbLink extends EventTarget {
  static get supported() { return typeof navigator !== 'undefined' && 'serial' in navigator; }
  kind = 'usb';
  waiting = [];

  async open() {
    this.port = await navigator.serial.requestPort();
    try { await this.port.open({ baudRate: 115200, bufferSize: 8192 }); } catch (e) {
      throw new Error('The port is in use. Close the Arduino Serial Monitor and any other tab that is connected, then try again.', { cause: e });
    }
    this.writer = this.port.writable.getWriter();
    this.reading = this.read();
    // Opening the port can restart the board. While it starts, only listen.
    const t0 = Date.now();
    let hinted = false;
    await wait(700);
    while (Date.now() - t0 < 40000 && !this.closed) {
      if (this.booting && Date.now() - t0 < 30000) { await wait(150); continue; }
      const s = await this.ask('STATUS', /^STATUS (.+)/, 1000).catch(() => null);
      if (s) { this.state = parseStatus(s[1]); return this; }
      if (!hinted && Date.now() - t0 > 6000) { hinted = true; this.say('No answer yet. Press the EN button on the board once.'); }
    }
    await this.close();
    throw new Error('The board did not answer. Is the SealSense firmware on it? Step 3 installs it.');
  }

  async read() {
    const dec = new TextDecoder();
    let buf = '', ended = false;
    // A noisy byte ends one stream and Web Serial opens a new one: carry on
    // until the stream is really finished or the port is gone.
    while (this.port.readable && !this.closed && !ended) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) { ended = true; break; }
          buf += dec.decode(value, { stream: true });
          let n;
          while ((n = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, n).trim(); buf = buf.slice(n + 1); if (l) this.line(l); }
          if (buf.length > 4000) buf = '';
        }
      } catch { await wait(50); } finally { this.reader.releaseLock(); }
    }
    if (!this.closed) { this.closed = true; this.emit('close', 'The USB cable was unplugged.'); }
  }

  line(l) {
    this.say(l);
    if (/^(rst:0x|configsip|entry 0x)|^SealSense \S+ starts/.test(l)) this.booting = true;
    let m;
    try {
      if ((m = l.match(/\bREC ([0-9a-f]{106}) ([0-9a-f]{64})/))) this.emit('record', parseRecord(unhex(m[1]), unhex(m[2])));
      else if ((m = l.match(/^CKPT (\d+) ([0-9a-f]{128})/))) this.emit('ckpt', { ctr: +m[1], sig: unhex(m[2]) });
      else if ((m = l.match(/^LIVE (\{.*\})/))) this.emit('live', JSON.parse(m[1]));
      else if ((m = l.match(/ready, device ([0-9a-f]{8})/))) { this.booting = false; this.emit('restart', m[1]); }
    } catch { /* a line cut in half while the board restarts */ }
    for (const w of this.waiting.slice()) if ((m = l.match(w.re))) { this.waiting.splice(this.waiting.indexOf(w), 1); w.done(m); }
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  say(text, out = false) { this.emit('text', { text: secret(text), out }); }

  async send(line) { this.say(line, true); await this.writer.write(new TextEncoder().encode(line + '\n')); }

  ask(line, re, ms = 4000) {
    return new Promise((done, fail) => {
      const w = { re, done: (m) => { clearTimeout(t); done(m); } };
      const t = setTimeout(() => { const i = this.waiting.indexOf(w); if (i >= 0) this.waiting.splice(i, 1); fail(new Error(`The seal did not answer ${line.split(' ')[0]}.`)); }, ms);
      this.waiting.push(w);
      this.send(line).catch(fail);
    });
  }
  async json(line, word, ms) { return JSON.parse((await this.ask(line, new RegExp(`^${word} (\\{.*\\})`), ms))[1]); }

  // ---- the same actions as the Bluetooth link
  async status() { return (this.state = parseStatus((await this.ask('STATUS', /^STATUS (.+)/))[1])); }
  async sync(from = 0) { await this.ask(`DUMP ${from}`, /^END/, 60000); }
  async follow(on = true) { await this.send(on ? 'LIVE 1' : 'LIVE 0'); }
  async arm() { await this.ask('ARM', /ARMING|\[\d+\] ARMED/); }
  async armNow() { await this.ask('ARM NOW', /\[\d+\] ARMED/, 6000); }
  async handover(hash) { await this.ask('HANDOVER' + (hash ? ' ' + hex(hash) : ''), /^CKPT|refused/, 8000).then(refused); }
  async locate(lat, lon) { await this.ask(`LOC ${Math.round(lat * 1e7)} ${Math.round(lon * 1e7)}`, /LOCATION|LOC refused/).then(refused); }
  async authorise(token) { await this.ask('AUTH ' + hex(token), /AUTH OPEN|AUTH rejected/).then(refused); }
  async disarm(token) { await this.ask('DISARM ' + hex(token), /\] DISARMED|DISARM rejected/).then(refused); }
  async openWith(digits) { return (await this.ask('OTP ' + digits, /^OTP (.+)/))[1]; }
  async noise(restart) { const j = await this.json(restart ? 'TRNG NEW' : 'TRNG', 'TRNG'); return { bytes: unhex(j.hex), total: j.n, ones: j.ones, bad: j.bad, source: j.src }; }
  async page(n) { await this.send('PAGE ' + n); }
  setTime() { return this.ask(`TIME ${Math.floor(Date.now() / 1000)}`, /^OK|TIME refused/).then((m) => m[0] === 'OK'); }
  // ---- only over the cable
  check() { return this.json('CHECK', 'CHECK', 8000); }
  enrol() { return this.ask('ENROL', /^ENROL (\{.*\})|ENROL refused/).then(refused).then((m) => JSON.parse(m[1])); }
  band(lo, hi) { return this.ask(`BAND ${lo} ${hi}`, /^OK|BAND refused/).then(refused); }
  net() { return this.json('NET', 'NET'); }
  wifi(name, pass) { return this.json(`WIFI ${name}\t${pass}`, 'NET', 8000); }
  broker(host, port) { return this.json(`MQTT ${host} ${port}`, 'NET'); }
  bench() { return this.json('BENCH', 'BENCH', 60000); }

  async close() {
    this.closed = true;
    try { await this.reader?.cancel(); await this.reading; } catch { /* already gone */ }
    try { this.writer?.releaseLock(); await this.port?.close(); } catch { /* already gone */ }
    await wait(50);
  }
}

// The board says "... refused: seal is armed" or "... rejected".
function refused(m) {
  const l = m.input;
  if (/refused|rejected/.test(l)) throw new Error('The seal refused this. ' + (/not armed/.test(l) ? 'It is not watching yet: arm it first.' : /armed/.test(l) ? 'It is already watching.' : 'The token is wrong or was already used.'));
  return m;
}

// STATE,device,counter,code,tag,temp*100,lux,g*100,tilt*10,lid,time
export function parseStatus(s) {
  const [st, device, ctr, code, tag, t, lux, g, tilt, lid, time] = s.split(',');
  return { st, device, n: +ctr, code, tag: unhex(tag), t: +t === -32768 ? null : t / 100, lux: +lux, g: g / 100, tilt: tilt / 10, lid: +lid, time: +(time ?? 0) };
}
