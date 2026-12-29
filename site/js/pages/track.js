// Track: follow one box, live. The same page serves the simulated trip, a phone,
// the real board on a cable, over Bluetooth or Wi-Fi, and a saved log file.
import { a, btn, code3, fill, h, logLine, part, pick, plural, save, stamp, stampClass, tell, toast, wrap } from '../ui/dom.js';
import { earlierTrips, headline, EV, location as placeOf, timeText, TITLES, describe, personOf } from '../core/seal.js';
import { hex, utf8 } from '../core/bytes.js';
import { sha256 } from '../core/sha256.js';
import { BoardSource, FileSource, PhoneSource, WifiSource, readKeyFile } from '../source.js';
import { FIRST, newSecret } from '../links/channel.js';
import { UsbLink } from '../links/usb.js';
import { BleLink } from '../links/ble.js';
import { lineChart } from '../ui/chart.js';
import { qr } from '../ui/qr.js';
import { saved } from '../session.js';

const TABS = [['demo', 'Demo trip'], ['phone', 'A phone'], ['usb', 'USB cable'], ['ble', 'Bluetooth'], ['wifi', 'Wi-Fi'], ['file', 'Log file']];
const NOTICE = new Set([EV.SHOCK, EV.DROP, EV.TILT, EV.TEMP_HIGH, EV.TEMP_LOW, EV.LID_LIGHT, EV.LID_SWITCH, EV.POWER_LOSS, EV.HANDOVER, EV.AUTH_OPEN, EV.WRONG_CODE]);

export default function track(app) {
  const s = app.session, how = h('div.stack', { style: 'margin-top:18px' }), mapEl = h('div.map'), side = h('div.stack'), list = h('ol.log', { reversed: true }), custody = h('div'), msg = h('p.say', { role: 'status' });
  const chart = lineChart({ points: [], band: [2, 8], unit: '°C', label: 'Signed temperature readings over time' }), chartBox = h('div', chart);
  let map, tab = 'demo', all = false, route, phoneSays = null;
  const tabs = pick(TABS, tab, (v) => choose(v), 'Where the records come from');

  const el = h('div.page',
    h('section.part', wrap(h('h2', 'Follow the box'), h('p.lead', 'The control room checks every record the moment it arrives, and pins it to the place where it happened.'),
      h('div', { style: 'margin-top:20px' }, tabs), how, h('div.track', h('div', mapEl), side))),
    part(h('div.two', h('div', h('h2', 'Everything that happened'), h('div', { style: 'margin-top:14px' }, list)), h('div.stack', h('h2', 'Temperature'), chartBox, h('h2', { style: 'margin-top:38px' }, 'Who had the box'), custody))),
    part(h('div.two', h('div.stack', h('h2', 'Take the proof with you'), h('p', 'The log file holds every record and signature. Anyone with the seal\'s key can check it again later, also without internet.'),
      h('div.row', btn('Print the custody report', () => report()), btn('Save the log file', () => save(`sealsense-${s.device?.device ?? 'log'}.log`, s.logText), '.light'))), h('div.stack', h('h2', 'What this proves, and what it doesn\'t'), h('ul', [
      'A changed, missing or reordered record is found.', 'The place comes from the phone that carries it. The seal signs what the phone says, but it has no GPS of its own.', 'Over the internet, anyone could send a fake record. Its signature is wrong, so it is not even stored.'].map((x) => h('li', x)))))));

  // ---------------------------------------------------------------- choosing a source
  async function choose(v, now) {
    tab = v; tabs.set(v); msg.textContent = '';
    if (v === 'demo') return demo(now);
    if (v === 'phone') return phone();
    if (v === 'usb' || v === 'ble') return board(v);
    if (v === 'wifi') return wifi();
    file();
  }

  async function demo() {
    if (!app.source?.trip) { await app.demo({ trip: route }); }
    const src = app.source, t = src.twin, bar = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Progress of the trip', disabled: true }), what = h('span'), clock = h('b', { style: 'font-variant-numeric:tabular-nums' });
    const play = btn('Start the trip', () => { if (src.trip.finished) { again(); return; } src.speed = src.speed ? 0 : 90; draw(); });
    const again = async () => { await app.demo({ trip: route }); map?.clear(); demo(); };
    const thief = btn('Open the box on the way', () => { t.lidOpen ? t.closeLid() : t.openLid(); draw(); }, '.red'), power = btn('Pull the battery', () => { t.powered ? t.cutPower() : t.restorePower(); draw(); }, '.light');
    const draw = () => {
      play.textContent = src.trip.finished ? 'Drive it again' : src.speed ? 'Pause' : src.trip.minute > 1 ? 'Go on' : 'Start the trip';
      thief.textContent = t.lidOpen ? 'Close the box' : 'Open the box on the way'; power.textContent = t.powered ? 'Pull the battery' : 'Put the battery back'; thief.disabled = power.disabled = src.trip.finished;
      bar.value = src.trip.progress * 1000; what.textContent = src.trip.now ?? 'Ready to leave'; clock.textContent = `${Math.floor(Math.min(112, src.trip.minute))} min`;
    };
    fill(how, h('p.small', 'An evidence box goes from Sathyamangalam to a laboratory in Coimbatore. The seal is simulated, one second is a minute and a half. People, times and events are made up.'), h('div.row', play, thief, power), h('div', { style: 'max-width:640px' }, bar, h('div.row', { style: 'justify-content:space-between' }, what, clock)));
    clearInterval(how.timer); how.timer = setInterval(() => { if (app.source !== src || !el.isConnected) return; draw(); }, 200); draw();
    map?.setPlan(route.line, route.from, route.to); redraw();
  }

  async function phone() {
    clearInterval(how.timer);
    const src = app.source?.kind === 'phone' ? app.source : null, state = h('p.say', { role: 'status' }), box = h('div');
    fill(how, h('p.small', 'Scan the code with a phone. The phone becomes the seal: shake it, drop it on a cushion, or tip it over, and the signed records arrive here. It can also carry the records of the real box.'), box, state);
    const link = (secret, b) => `${new URL('courier/', document.baseURI)}#k=${secret}${b === FIRST ? '' : '&b=' + b}`;
    const showCode = (secret, b) => fill(box, h('div.row', { style: 'align-items:flex-start; gap:22px' }, qr(link(secret, b), 'QR code to open the phone page'), h('div.stack', { style: 'flex:1 1 260px' }, h('p', h('b', 'The secret is in the QR code, after the # sign.'), ' It never goes to a web server. Records travel through a public message broker, but encrypted, so the broker sees neither the place nor the events.'), h('p.small', 'No second device? ', a(link(secret, b), 'Open the phone page in a new window'), '.'))));
    phoneSays = state;
    if (src) { showCode(src.ch.secret, src.ch.broker); return; }
    fill(box, btn('Make a QR code', tell(state, async () => {
      state.textContent = 'Connecting to a message broker…';
      const secret = newSecret(); await app.use(() => PhoneSource.create(app, secret)); showCode(secret, app.source.ch.broker); state.textContent = 'Waiting for the phone.'; map?.clear();
    })));
  }

  function board(kind) {
    clearInterval(how.timer);
    const Link = kind === 'usb' ? UsbLink : BleLink, state = h('p.say', { role: 'status' }), on = app.source?.kind === kind;
    const text = kind === 'usb' ? ['Connect the seal to this computer with a USB cable. ', h('b', 'If the seal is already watching, use Bluetooth instead: '), 'opening the cable can restart the board, and the seal signs that as a power loss.'] : ['Bluetooth works from about 10 metres. It needs Chrome on an Android phone, or Chrome or Edge on a computer.'];
    fill(how, h('p.small', text), Link.supported ? btn(on ? 'Connect again' : kind === 'usb' ? 'Connect the cable' : 'Look for the seal', tell(state, async () => {
      state.textContent = 'Connecting…'; const link = new Link(); await link.open(); await app.use(() => BoardSource.create(app, link)); map?.clear();
      return s.device?.hmac_key ? 'Connected.' : 'Connected. This browser does not have the seal\'s key yet, so it can\'t check the records. Enrol the seal under Build it.';
    })) : h('p.note.bad', kind === 'usb' ? 'This browser can\'t use the USB cable. Open this page in Chrome or Edge on a computer.' : 'This browser can\'t use Bluetooth. Open this page in Chrome on Android, or in Chrome or Edge on a computer.'), state);
  }

  function wifi() {
    clearInterval(how.timer);
    const ids = Object.keys(saved.all()), state = h('p.say', { role: 'status' }), sel = h('select', { 'aria-label': 'Seal' }, ids.map((i) => h('option', { value: i }, 'Seal ' + i)));
    fill(how, h('p.small', 'The real seal sends its records over Wi-Fi to a public message broker, and this page picks them up anywhere in the world. Set the seal\'s Wi-Fi under ', a('#build', 'Build it'), '.'),
      ids.length ? h('div.row', h('div', sel), btn('Listen', tell(state, async () => { state.textContent = 'Connecting…'; await app.use(() => WifiSource.create(app, sel.value)); map?.clear(); return 'Listening. The seal reports every 3 seconds while it has Wi-Fi.'; }))) : h('p.note', 'No seal is enrolled in this browser yet.'), state);
  }

  function file() {
    clearInterval(how.timer);
    const state = h('p.say', { role: 'status' }), input = h('input', { type: 'file', accept: '.log,.txt,.json', multiple: true, 'aria-label': 'Log file and key file' });
    input.addEventListener('change', tell(state, async () => {
      let log; for (const f of input.files) { const t = await f.text(); if (t.trim().startsWith('{')) { const k = readKeyFile(t); toast(`Key of ${plural(k.length, 'seal')} added to this browser.`); } else log = [t, f.name]; }
      if (log) { await app.use(async () => FileSource.open(app, ...log)); map?.clear(); return 'Checked. See the verdict beside the map.'; }
    }));
    fill(how, h('p.small', 'Choose a log file that was saved here or read with the Python tool. If this browser doesn\'t know the seal yet, choose its key file (devices.json) as well.'), input, h('div.row', h('button.link', { type: 'button', onclick: tell(state, async () => {
      const [t, d] = await Promise.all(['emulator.log', 'emulator_device.json'].map((f) => fetch(new URL('../../data/' + f, import.meta.url)).then((r) => r.text())));
      await app.use(async () => FileSource.open(app, t, 'Log from the ESP32 emulator', JSON.parse(d))); map?.clear(); return 'This log was signed by the real firmware, running in Espressif\'s ESP32 emulator.';
    }) }, 'Use an example that the real firmware signed')), state);
  }

  const here = () => new Promise((done, fail) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((x) => done(x.coords), (e) => fail(new Error(e.code === 1 ? 'Allow the location in the browser first.' : 'This device doesn\'t know where it is.')), { enableHighAccuracy: true, timeout: 15000 }) : fail(new Error('This browser doesn\'t give its place to web pages.')));

  // ---------------------------------------------------------------- what the seal can be told to do
  function commands() {
    const act = app.source?.actions ?? {};
    if (!act.arm) return null;
    const l = s.live ?? {}, off = l.st === 'DISARMED' || l.st === 'ARMING', name = h('input', { type: 'text', placeholder: 'Name and ID of the person', 'aria-label': 'Who takes the box', maxlength: 60 }), code = h('input.code-in', { type: 'text', inputmode: 'numeric', maxlength: 6, placeholder: '000000', 'aria-label': 'Opening code from the phone' });
    const answer = { ok: 'Opening allowed for 2 minutes.', wrong: 'Wrong code.', wait: 'Too many wrong codes. Wait a minute.', 'not armed': 'The seal is not watching.', 'clock not set': 'The seal has no time yet. Connect it once, or wait for Wi-Fi.', 'needs 6 digits': 'Type all 6 digits.' };
    if (off) return h('div.stack', btn(l.st === 'ARMING' ? 'Close the lid now' : 'Start watching', tell(msg, async () => { await act.arm(); return 'Close the lid. It starts as soon as it is dark inside.'; })));
    return h('div.stack', h('label.field', 'Hand the box over', h('div.row', { style: 'flex-wrap:nowrap' }, name, btn('Sign', tell(msg, async () => { if (!name.value.trim()) return 'Type who takes the box.'; await act.handover(name.value.trim()); name.value = ''; return 'Hand-over signed.'; })))),
      act.locate && h('div', btn('Sign the place', tell(msg, async () => { const p = await here(); await act.locate(p.latitude, p.longitude); return `Place signed. This device knows it to about ${Math.round(p.accuracy)} m.`; }), '.light')),
      act.openWith && h('label.field', 'Open with the code from Google Authenticator', h('div.row', { style: 'flex-wrap:nowrap' }, code, btn('Allow', tell(msg, async () => { const r = await act.openWith(code.value.replace(/\D/g, '')); code.value = ''; return answer[r] ?? r; }), '.light'))),
      h('p.small', a('#crypto/opening', 'Get the code onto your phone')),
      act.disarm && !app.source.trip && h('div', btn('Switch the seal off', tell(msg, async () => { await act.disarm(); return 'The seal is off. The switching off is in its log too.'; }), '.light')));
  }

  // ---------------------------------------------------------------- drawing
  let commandsFor = '';
  const verdict = h('div.stack'), values = h('dl.vals', { style: 'margin:14px 0 0' }), cmdBox = h('div');
  fill(side, verdict, values, cmdBox, msg);

  function drawLive() {
    const l = s.live; if (!l) { values.replaceChildren(); return; }
    if (phoneSays && app.source?.kind === 'phone') { phoneSays.textContent = l.gone ? 'The phone has gone quiet.' : 'The phone is connected.'; }
    const v = (k, x) => h('div', h('span', k), h('b', x));
    fill(values, v('Temperature', l.t == null ? 'none' : l.t.toFixed(1) + ' °C'), v('Light inside', Math.round(l.lux) + ' lux'), v('Lid', l.lid === 1 ? 'open' : l.lid === 0 ? 'closed' : 'unknown'), v('Leaning', Math.round(l.tilt) + '°'), v('Force', l.g.toFixed(2) + ' g'), v('Last contact', l.gone ? 'lost' : 'now'));
    const key = [app.source?.kind, l.st === 'DISARMED', l.st === 'ARMING', !!app.source?.actions?.arm].join();
    if (key !== commandsFor) { commandsFor = key; fill(cmdBox, commands()); redraw(); }
    if (app.source?.trip && map) map.show(places(), { lat: app.source.trip.place()[0], lon: app.source.trip.place()[1] }, app.state);
  }
  const places = () => s.recs.filter((r) => r.code === EV.LOCATION).map(placeOf);

  function redraw() {
    const rep = s.report, rows = rep?.rows ?? [];
    fill(verdict, h('p', stamp(rep ? rep.verdict : s.recs.length ? 'KEY MISSING' : 'NO RECORDS')), h('p', rep ? headline(rep) : s.recs.length ? 'The records arrive, but without the seal\'s key they can\'t be checked.' : 'Nothing has arrived yet.'),
      rep && s.live?.st === 'DISARMED' && h('p.note', 'The seal is switched off now. This is the result of its last trip.'),
      rep?.earlier.length ? h('p.small', earlierTrips(rep).join('. ') + '.') : null,
      rep && h('p', 'The screen must show ', h('b.digits', { style: 'font-size:1.45rem' }, code3(rep.code))), s.rejected ? h('p.note.bad', `${plural(s.rejected, 'record')} with a wrong signature turned away.`) : null);
    const shown = all ? rows : rows.filter((x) => x.r.code !== EV.LOCATION && x.r.code !== EV.HEARTBEAT);
    fill(list, shown.slice(-(all ? 400 : 14)).reverse().map(({ r, state }) => logLine(r, { people: s.people, state })), !rows.length && s.recs.length ? s.recs.slice(-14).reverse().map((r) => logLine(r)) : null,
      rows.length ? h('li', h('span'), h('div', h('button.link', { type: 'button', onclick: () => { all = !all; redraw(); } }, all ? 'Hide heartbeats and places' : `Show all ${rows.length} records`))) : null);
    const pts = rows.filter(({ r }) => [EV.HEARTBEAT, EV.ARMED, EV.TEMP_HIGH, EV.TEMP_LOW, EV.TEMP_OK].includes(r.code)).map(({ r }) => { const v = r.code === EV.HEARTBEAT ? r.v[2] : r.code === EV.ARMED ? r.v[3] : r.v[0]; return { t: r.time, v: v / 100, raw: v, bad: r.code === EV.TEMP_HIGH || r.code === EV.TEMP_LOW, text: `record #${r.ctr}` }; }).filter((p) => p.raw !== -32768 && p.t > 1e9);
    chart.update(pts); chartBox.firstChild.hidden = pts.length < 2; if (pts.length < 2 && chartBox.children.length < 2) chartBox.append(h('p.quiet', 'The seal signs its temperature every 5 minutes. The line starts with the second reading.')); else if (pts.length > 1) chartBox.children[1]?.remove();
    const hand = rep?.checkpoints ?? [];
    fill(custody, hand.length ? h('ol.log', hand.map((c) => h('li', h('span.tent' + (c.ok ? '' : '.red'), c.ctr), h('div', h('b', (c.person && s.people.get(c.person)) || (c.person ? 'Person ' + c.person : 'No name given')), h('span.d', c.ok ? 'Signature of the seal is valid' : 'Signature is NOT valid')), h('time', timeText(c.time))))) : h('p.quiet', 'No hand-over yet. Each one is signed with a second key that never leaves the seal.'));
    if (map) {
      for (const { r, state } of rows) if (NOTICE.has(r.code)) map.mark(r, s.placeAt(r.ctr), state === 'tamper' || state === 'forged');
      if (!app.source?.trip) map.show(places(), s.gps, app.state);
    }
  }

  // ---------------------------------------------------------------- the custody report, for printing
  function report() {
    const rep = s.report; if (!rep) { toast('There is nothing to print yet.'); return; }
    const text = s.logText, sum = hex(sha256(utf8(text)));
    const sheet = h('div.paperwork', h('h1', 'Custody report'), app.source.kind === 'demo' || s.device.device === '5ea15e05' ? h('p', { style: 'margin-bottom:4mm' }, h('b', 'Example from the simulator. Not a real case.')) : null,
      h('dl.sheet', [['Seal', s.device.device], ['Source', app.source.label + (app.source.kind === 'demo' ? ' (simulated, not a real case)' : '')], ['Period', `${timeText(rep.rows[0].r.time)} to ${timeText(rep.rows.at(-1).r.time)}`], ['Result', rep.verdict], ['Reason', headline(rep)], ...(rep.earlier.length ? [['Earlier trips in this log', earlierTrips(rep).join('. ')]] : []), ['Records', `${rep.rows.length}, of which ${rep.rows.filter((x) => x.ok.tag && x.ok.link && x.ok.order).length} have a correct signature and place in the chain`], ['Code on the seal', code3(rep.code)], ['Printed', new Date().toLocaleString('en-IN')], ['SHA-256 of the log file', h('span.mono', { style: 'word-break:break-all' }, sum)]].map(([k, v]) => h('div', h('dt', k), h('dd', { style: 'margin:0' }, v)))),
      h('h2', 'Hand-overs'), rep.checkpoints.length ? h('table.form', h('thead', h('tr', ['Record', 'Time', 'Person', 'ECDSA signature'].map((x) => h('th', x)))), h('tbody', rep.checkpoints.map((c) => h('tr', h('td', '#' + c.ctr), h('td', timeText(c.time)), h('td', (c.person && s.people.get(c.person)) || c.person || 'no name'), h('td', c.ok ? 'valid' : 'NOT valid'))))) : h('p', 'None.'),
      h('h2', 'Findings'), rep.issues.length ? h('ul', rep.issues.map((i) => h('li', `${rep.earlier.length ? `Trip ${i.trip}, ` : ''}${i.level}: ${i.text}`))) : h('p', 'None.'),
      h('h2', 'All records'), h('table.form', h('thead', h('tr', ['No.', 'Time', 'Event', 'Details', 'First 8 digits of the tag'].map((x) => h('th', x)))), h('tbody', rep.rows.map(({ r }) => h('tr', h('td', r.ctr), h('td', timeText(r.time)), h('td', TITLES[r.code] ?? r.event), h('td', describe(r, s.people)), h('td.mono', hex(r.tag).slice(0, 8)))))),
      h('p', { style: 'margin-top:6mm' }, 'How to check it again: open the saved log file with the seal\'s key at praaveen007.github.io/myosa-sealsense, or run dump.py from the repository. The SHA-256 value above must match the file. This is a prototype\'s report, not a legal certificate.'),
      h('p', { style: 'margin-top:14mm' }, 'Name, signature, date: ______________________________________________'));
    document.querySelector('.paperwork')?.remove(); document.body.append(sheet); document.body.classList.add('printing');
    addEventListener('afterprint', () => { document.body.classList.remove('printing'); sheet.remove(); }, { once: true });
    setTimeout(() => print(), 60);
  }

  let busy = false;
  const soon = () => { if (!busy && el.isConnected) { busy = true; setTimeout(() => { busy = false; redraw(); }, 120); } };
  s.addEventListener('report', soon); s.addEventListener('gps', soon);
  s.addEventListener('live', () => { if (el.isConnected) { const n = performance.now(); if (n - (drawLive.t ?? 0) > 180) { drawLive.t = n; drawLive(); } } });
  s.addEventListener('reset', () => { commandsFor = ''; map?.clear(); if (app.source?.trip) map?.setPlan(route.line, route.from, route.to); });
  app.addEventListener('source', () => { commandsFor = ''; if (el.isConnected) { redraw(); drawLive(); } });

  return {
    el,
    async show(arg) {
      route ??= await (await fetch(new URL('../../data/route.json', import.meta.url))).json();
      if (!map) { try { const { BoxMap } = await import('../ui/map.js'); map = await BoxMap.create(mapEl); } catch { mapEl.append(h('p', { style: 'padding:14px' }, 'The map could not be loaded. The records still work.')); } }
      const kind = arg?.tab ?? (app.source?.trip ? 'demo' : app.source?.kind === 'demo' ? 'demo' : app.source?.kind ?? 'demo');
      await choose(kind); redraw(); drawLive();
    },
    hide() { if (app.source?.trip) app.source.speed = 0; },
  };
}
