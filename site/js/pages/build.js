// Build it: from a bag of parts to a seal that is watching.
import { a, btn, code3, fill, h, save, tell, toast, wrap, pick } from '../ui/dom.js';
import { UsbLink } from '../links/usb.js';
import { BROKERS } from '../links/channel.js';
import { BoardSource, keyFile } from '../source.js';
import { saved } from '../session.js';
import { authenticatorLink, phoneSecret } from '../core/otp.js';
import { hmacKey } from '../core/sha256.js';
import { unhex } from '../core/bytes.js';
import { qr } from '../ui/qr.js';
import { carrier } from '../ui/carrier.js';
import { wiring } from '../ui/wiring.js';

const SHOP = [['ESP32 board with 38 pins', 'NodeMCU-32S with an ESP-WROOM-32'], ['MPU6050 (GY-521)', 'Motion'], ['BMP180 (GY-68)', 'Temperature. A BMP280 will not work'], ['APDS9960', 'Light'], ['0.96 inch OLED, SSD1306', 'With 7 pins (SPI) or 4 pins (I²C). 27 to 28 mm wide'], ['Micro switch with lever, KW10 or KW12', 'Notices the lid'], ['Active buzzer module, red LED, 220 Ω resistor', 'Sound and light'], ['Breadboard with 830 holes, jumper wires', '25 male to female, 6 male to male'], ['3.7 V Li-Po battery, 1000 mAh, with protection', 'At most 50 x 34 x 10 mm'], ['TP4056 charger with protection, USB-C', 'With a 2.4 kΩ resistor to replace R3'], ['MT3608 booster', 'Set to 5.0 V'], ['Rocker switch KCD11, resettable fuse 1.1 A, Kapton tape', 'For the battery'], ['Four M3 x 8 mm screws, cable tie, glue', 'For the box'], ['DS3231 clock module', 'Not needed. It keeps the time through a power cut']];
const PINS = [['MPU6050', 'VCC, AD0', 'GND', '21', '22', ''], ['BMP180', 'VIN', 'GND', '21', '22', ''], ['APDS9960', 'VCC', 'GND', '21', '22', ''], ['Screen, 7 pins', 'VCC', 'GND', '', '', 'D0 to 19, D1 to 18, RES to 17, DC to 16, CS to 4'], ['or screen, 4 pins', 'VCC', 'GND', '21', '22', ''], ['Lid switch', '', 'COM', '', '', 'NO to GPIO 33'], ['Buzzer', 'VCC', 'GND', '', '', 'I/O to GPIO 25'], ['LED', '', 'short leg', '', '', 'long leg through 220 Ω to GPIO 2']];

export default function build(app) {
  let link = null;
  const usbOnly = UsbLink.supported ? null : h('p.note.bad', 'The steps with a cable need Chrome or Edge on a computer. This browser can\'t reach the USB port.');
  const step = (n, title, ...kids) => h('li#step' + n, h('span.tent.big', n), h('div', h('h2', title), h('div.stack', ...kids)));
  const term = h('div.term', { tabindex: 0, 'aria-label': 'What the board says' }), checks = h('div.checks'), keyOut = h('div.stack'), netOut = h('div.stack');
  const say = () => h('p.say', { role: 'status' });
  const m4 = say(), m5 = say(), m6 = say(), m8 = say();

  const el = h('div.page', h('section.part', wrap(h('h2', 'Build your own'), h('p.lead', 'Eight steps from a bag of parts to a seal that is watching. Do steps 1 to 6 on the table first, and the box last.'), usbOnly, h('ol.guide',
    step(1, 'Collect the parts', h('div.sheet', SHOP.map(([k, v]) => h('div', h('span', k), h('span', v))))),
    step(2, 'Wire it on the table', h('p', 'Go through the pictures step by step. Every wire has its hole. Give all boards 3.3 V, never 5 V, and unplug the USB cable while you change a wire.'), wiring(),
      h('h3', 'All connections in one table'),
      h('div.scroll', h('table.form.wide', h('thead', h('tr', ['Board', 'to 3V3', 'to GND', 'SDA to GPIO', 'SCL to GPIO', 'Signal'].map((x) => h('th', x)))), h('tbody', PINS.map((r) => h('tr', r.map((c, i) => h(i ? 'td' : 'th', c))))))),
      h('div.row', btn('See the wires in 3D', () => app.go('model', { mode: 'table', nets: ['3v3', 'gnd', 'sda', 'scl', 'lid', 'buz', 'led'] })), a('sealsense-circuit.png', 'Circuit diagram')), h('p.small', 'The 3D model shows the screen with 4 pins. Leave the battery out for now: the USB cable gives the board its power.')),
    step(3, 'Put the program on the chip', h('p', 'Connect the board to this computer and press the button. Nothing has to be installed. Choose the port that is called CP2102 or CH340, and if it doesn\'t connect, hold the BOOT button, press EN once, and click Install again.'), h('div#installer'), h('p.small', 'Would you rather use the Arduino IDE? ', a('https://github.com/Praaveen007/myosa-sealsense/blob/main/docs/deployment-guide.md', 'The guide shows how'), '.')),
    step(4, 'Check every sensor', h('p', 'This asks the board which parts it can hear. Cover the light sensor, press the lid switch and shake the board: the values must follow.'), h('div.row', btn('Connect and check', tell(m4, check)), pick([['2 8', 'Medicine, 2 to 8 °C'], ['15 40', 'Demo in a warm room, 15 to 40 °C']], null, (v) => tell(m4, async () => { await (await usb()).band(...v.split(' ')); return 'Temperature limits saved in the seal.'; })(), 'Temperature limits')), m4, checks, h('details', h('summary', 'What the board says'), term)),
    step(5, 'Meet the seal and take its key', h('p', 'The seal made its keys at its first start. It hands the signing key out once, over the cable, to this browser. Save the key file too: without it, nobody can check this seal\'s logs.'), h('div.row', btn('Enrol this seal', tell(m5, enrol))), m5, keyOut),
    step(6, 'Give it Wi-Fi, if you like', h('p', 'With Wi-Fi, the seal sends every record live and sets its own clock. It works without, too. Only 2.4 GHz networks will do, and a phone hotspot is fine. The password goes to the board only.'), wifiForm(), m6, netOut),
    step(7, 'Put it in the box', h('p', 'Print the parts, then follow the building steps. Test everything on the table once more before you close the bar.'), h('div.row', btn('Look at the box', () => app.go('model', { mode: 'glass' }), '.light'), a('cad/print-order.pdf', 'Print order'), a('https://github.com/Praaveen007/myosa-sealsense/blob/main/docs/box-guide.md', 'Building steps')), h('p.note', 'Do the battery part together with someone in your lab who knows Li-Po batteries. Without a battery, the box runs from a USB cable through the slot in its side.')),
    step(8, 'Seal it', h('p', 'Press the BOOT button for a moment, or use the button here, and close the lid. After three dark seconds the seal starts watching.'), h('div.row', btn('Start watching', tell(m8, async () => { await (await usb()).arm(); return 'Close the lid now.'; })), btn('Follow it live', tell(m8, async () => { const l = await usb(); await app.use(() => BoardSource.create(app, l)); app.go('track', { tab: 'usb' }); }), '.light')), m8)))), carrier());

  // ---------------------------------------------------------------- the cable
  async function usb() {
    if (link && !link.closed) return link;
    if (app.source?.kind === 'usb' && !app.source.gone) return (link = app.source.link);
    if (!UsbLink.supported) throw new Error('This needs Chrome or Edge on a computer.');
    const l = new UsbLink(); term.textContent = '';
    l.addEventListener('text', (e) => { term.append(h('span', { class: e.detail.out ? 'out' : '' }, (e.detail.out ? '> ' : '') + e.detail.text + '\n')); while (term.childNodes.length > 300) term.firstChild.remove(); term.scrollTop = 1e6; });
    l.addEventListener('close', () => { if (link === l) link = null; });
    await l.open(); return (link = l);
  }

  async function check() {
    const l = await usb(), c = await l.check(), line = (ok, t) => h('div', h('span', { class: ok ? 'y' : 'n' }), h('span', t));
    const draw = (v) => fill(checks, line(c.oled, c.oled === 2 ? 'Screen: none with 4 pins answered. One with 7 pins can’t answer, so look at it: does it show text?' : c.oled ? 'Screen' : 'Screen not found. Check VCC, GND, SDA and SCL.'), line(c.imu, c.imu ? `Motion sensor: ${v?.g?.toFixed(2) ?? '…'} g, leaning ${v ? Math.round(v.tilt) : '…'}°` : 'Motion sensor not found. AD0 must go to 3.3 V.'), line(c.bmp, c.bmp ? `Temperature sensor: ${v?.t != null ? v.t.toFixed(1) + ' °C' : '…'}` : 'Temperature sensor not found. Is it really a BMP180?'), line(c.apds, c.apds ? `Light sensor: ${v ? Math.round(v.lux) : '…'} lux` : 'Light sensor not found.'),
      line(true, `Lid switch: ${v ? (v.lid ? 'open' : 'pressed') : c.lid ? 'open' : 'pressed'}. Press its lever and look here.`), c.rtc ? line(true, 'Clock module') : null, line(true, `Firmware ${c.fw}, temperature limits ${c.band[0]} to ${c.band[1]} °C`));
    draw(l.state); await l.setTime().catch(() => {}); await l.follow();
    l.addEventListener('live', (e) => { if (el.isConnected) draw(e.detail); });
    const missing = [c.oled, c.imu, c.bmp, c.apds].filter((x) => !x).length;
    return missing ? `${missing} of 4 boards did not answer. Fix the wires, then check again.` : c.oled === 2 ? 'All three sensors answer. Look at the screen yourself.' : 'All four boards answer.';
  }

  async function enrol() {
    const l = await usb(), d = await l.enrol(), old = saved.get(d.device);
    if (!d.hmac_key && !old?.hmac_key) throw new Error('This seal has already given its key to another computer. Load that key file under Track, Log file. If the file is lost, type FACTORY in the Serial Monitor to make new keys. That also deletes the log.');
    const full = { device: d.device, pubkey: d.pubkey, hmac_key: d.hmac_key ?? old.hmac_key };
    if (!saved.put(full)) toast('This browser can\'t store the key. Save the key file now.');
    await l.setTime().catch(() => {});
    fill(keyOut, h('dl.sheet', h('div', h('dt', 'Seal'), h('dd.mono', { style: 'margin:0' }, full.device)), h('div', h('dt', 'Public key'), h('dd.hex', { style: 'margin:0' }, full.pubkey))), h('div.row', btn('Save the key file', () => save('devices.json', keyFile(full), 'application/json'))), h('p.note.bad', 'Whoever has this file can forge records of this seal. Don\'t put it into the repository or a chat.'),
      h('h3', { style: 'margin-top:22px' }, 'Opening codes for your phone'), h('p', 'Scan this with Google Authenticator. Then hold the BOOT button for a second, twice, until the screen shows “Opening code”. Phone and screen must show the same 6 digits.'), qr(authenticatorLink(phoneSecret(hmacKey(unhex(full.hmac_key)), parseInt(full.device, 16)), full.device), 'QR code for the authenticator app'));
    return d.hmac_key ? 'Enrolled. This browser can now check the seal.' : 'This browser already knew this seal.';
  }

  function wifiForm() {
    const ssid = h('input', { type: 'text', autocomplete: 'off', maxlength: 32 }), pass = h('input', { type: 'password', autocomplete: 'off', maxlength: 63 }), broker = h('select', Object.entries(BROKERS).map(([k, b]) => h('option', { value: k }, b.name)));
    const show = (n) => fill(netOut, h('dl.sheet', h('div', h('dt', 'Wi-Fi'), h('dd', { style: 'margin:0' }, n.wifi ? `connected to ${n.ssid}, signal ${n.rssi} dBm` : 'not connected yet')), h('div', h('dt', 'Broker'), h('dd', { style: 'margin:0' }, `${n.host}, ${n.mqtt ? 'connected' : 'not connected yet'}`))));
    return h('form.stack', { style: 'max-width:460px', onsubmit: (e) => { e.preventDefault(); tell(m6, async () => {
      if (!ssid.value) return 'Type the name of the network.';
      const l = await usb(), b = BROKERS[broker.value]; await l.broker(b.tcp, b.port); await l.wifi(ssid.value, pass.value); pass.value = '';
      for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 1500)); const n = await l.net(); show(n); if (n.wifi && n.mqtt) return 'Connected. The seal now reports live under Track, Wi-Fi.'; }
      return 'Not connected after 18 seconds. Check the name and the password, and that the network is a 2.4 GHz one.';
    })(); } }, h('label.field', 'Name of the network', ssid), h('label.field', 'Password', pass), h('label.field', 'Message broker', broker), h('div', h('button.btn', { type: 'submit' }, 'Save it in the seal')));
  }

  let installer;
  return {
    el,
    async show() {
      if (installer) return;
      const box = el.querySelector('#installer');
      if (!UsbLink.supported) { fill(box, h('p.quiet', 'The installer appears here in Chrome or Edge on a computer.')); return; }
      installer = true;
      try {
        await import('../../vendor/esp-web-tools/install-button.js');
        fill(box, h('esp-web-install-button', { manifest: new URL('../../../firmware/release/manifest.json', import.meta.url).href }, h('button.btn', { slot: 'activate', type: 'button', onclick: () => { if (link) { link.close(); link = null; } } }, 'Install SealSense')));
      } catch { fill(box, h('p.note.bad', 'The installer could not be loaded. Use the Arduino IDE instead.')); }
    },
    hide() { if (link && app.source?.link !== link) link.follow(false).catch(() => {}); },     // unless the other pages follow it now
  };
}
