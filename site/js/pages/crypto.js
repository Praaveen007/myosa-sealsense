// Cryptography: every calculation of the seal, live, with the real numbers.
import { a, btn, code3, fill, h, part, pick, plural, tell, toast, wrap } from '../ui/dom.js';
import { be32, concat, hex, random, rd32, same, unhex, utf8, b64 } from '../core/bytes.js';
import { counter, hmac, hmacKey, sha256 } from '../core/sha256.js';
import { EV, HOW, TITLES, buildRecord, checkCode, checkpointMessage, describe, timeText, verifySignature } from '../core/seal.js';
import { STEP, authenticatorLink, base32, codeAt, hmacSha1, openingCode, phoneSecret, secondsLeft, sha1, stepOf } from '../core/otp.js';
import { deriveKeys, lock, newSecret, unlock } from '../links/channel.js';
import { drawOled } from '../ui/oled.js';
import { qr } from '../ui/qr.js';

const FIELDS = [
  [0, 4, 'Seal number', (r) => hex(be32(r.dev))], [4, 4, 'Record number', (r) => '#' + r.ctr], [8, 4, 'Time', (r) => timeText(r.time)], [12, 1, 'Event', (r) => TITLES[r.code] ?? r.event],
  [13, 8, 'Four values', (r) => describe(r)], [21, 32, 'Tag of the record before', (r) => (r.ctr ? 'ties this record to #' + (r.ctr - 1) : 'zeros, because this is the first record')],
];
const COLOURS = ['#d6e0ff', '#ffe7a0', '#cfeedd', '#ffd0cc', '#e2d8fb', '#dfe3ea'];
const fieldOf = (i) => FIELDS.findIndex(([o, n]) => i >= o && i < o + n);
const lab = (id, title, ...kids) => h('section#' + id + '.lab', h('h2', title), ...kids);
const bytes = (b, cls) => h('span.bytes', [...b].map((x, i) => h('button', { type: 'button', tabindex: -1, class: cls?.(i) ?? '' }, hex([x]))));
const countBits = (x) => { let n = 0; for (const v of x) for (let k = v; k; k &= k - 1) n++; return n; };

export default function crypto_(app) {
  const s = app.session;
  const key = () => (s.device?.hmac_key ? hmacKey(unhex(s.device.hmac_key)) : null), dev = () => parseInt(s.device.device, 16);
  const timers = [], redraws = [], every = (ms, fn) => timers.push([ms, fn, 0]);
  const el = h('div.page', h('section.part', wrap(h('h2', 'The cryptography, with real numbers'), h('p.lead', 'Everything here is worked out now, in your browser, from the seal in the top right corner. Change something and watch what breaks.'),
    h('ul.toc', [['record', 'One signed record, byte by byte'], ['chain', 'The chain that holds the records together'], ['code', 'The 6 digits on the screen'], ['handover', 'The hand-over signature'], ['noise', 'A key made from noise'], ['opening', 'Opening codes with Google Authenticator'], ['line', 'The private line from the phone'], ['keys', 'Who holds which key'], ['selftest', 'Check the calculations yourself']].map(([id, t]) => h('li', a('#crypto/' + id, t)))),
    recordLab(), chainLab(), codeLab(), handLab(), noiseLab(), openingLab(), lineLab(), keysLab(), selfLab())));

  // ---------------------------------------------------------------- one record
  function recordLab() {
    const choose = h('select', { 'aria-label': 'Record', style: 'max-width:420px', onchange: () => { ctr = +choose.value; flip = null; draw(); } }), row = h('div.bytes', { 'aria-label': 'The 53 bytes of the record' }), info = h('p', { 'aria-live': 'polite' }), tag = h('div.bits'), words = h('div.stack');
    let ctr = null, flip = null, on = 4;
    function draw() {
      const recs = s.recs; if (!recs.length || !key()) return;
      if (ctr == null || !recs.some((r) => r.ctr === ctr)) ctr = recs.at(-1).ctr;
      fill(choose, recs.slice(-60).map((r) => h('option', { value: r.ctr, selected: r.ctr === ctr }, `#${r.ctr} ${TITLES[r.code]}`)));
      const r = recs.find((x) => x.ctr === ctr), raw = r.raw.slice(); if (flip != null) raw[flip] ^= 1;
      fill(row, [...raw].map((x, i) => h('button.f' + fieldOf(i) + (i === flip ? '.hit' : ''), { type: 'button', 'aria-label': `Byte ${i}, ${FIELDS[fieldOf(i)][2]}, change one bit`, onclick: () => { flip = flip === i ? null : i; on = fieldOf(i); draw(); }, onpointerenter: () => { on = fieldOf(i); say(r); } }, hex([x]))));
      const t = hmac(key(), raw), d = t.map((x, i) => x ^ r.tag[i]), n = countBits(d);
      fill(tag, [...Array(256)].map((_, i) => h('i' + (d[i >> 3] >> (7 - (i & 7)) & 1 ? '.on' : ''))));
      fill(words, h('p', h('b', 'Tag: '), h('span.hex', hex(t))), flip == null ? h('p', 'Now click any byte above. That changes one single bit of the record.') : h('p', h('b', `One bit changed in “${FIELDS[fieldOf(flip)][2].toLowerCase()}”, and ${n} of the 256 bits of the tag are different. `), 'The old tag no longer fits, and nobody can work out the new one without the key.'));
      say(r);
    }
    const say = (r) => { const [, n, name, val] = FIELDS[on]; fill(info, h('b', name), ` (${plural(n, 'byte')}): `, val(r)); };
    redraws.push(draw);
    return lab('record', 'One signed record, byte by byte', h('p', 'An event is 53 bytes. The seal calculates a 32-byte tag from them with HMAC-SHA256 and its secret key.'),
      h('div.stack', { style: 'margin-top:16px' }, choose, row, h('div.keyrow', FIELDS.map(([, , n], i) => h('span', { style: '--c:' + COLOURS[i] }, n))), info),
      h('div.two', { style: 'margin-top:16px' }, tag, words), h('p.small.quiet', { style: 'margin-top:14px' }, 'The 53 bytes and their padding fill exactly one 64-byte block. With the key prepared at start-up, each record costs the chip just two runs of SHA-256.'));
  }

  // ---------------------------------------------------------------- the chain
  function chainLab() {
    const row = h('div.chain'), words = h('p'), b = btn('Take one out', () => { out = !out; draw(); }, '.light');
    const twin = (fn) => () => { out = false; fn(app.source.twin); }, acts = h('div.row', btn('Knock on the box', twin((t) => t.knock(4)), '.light'), btn('Drop it', twin((t) => t.drop(40)), '.light'), btn('Open or close it', twin((t) => (t.lidOpen ? t.closeLid() : t.openLid())), '.light'));
    let out = false;
    function draw() {
      const recs = s.recs.slice(-5); b.disabled = recs.length < 3; if (recs.length < 3) out = false;
      const gone = recs.length >> 1, shown = out ? recs.filter((_, i) => i !== gone) : recs; b.textContent = out ? 'Put it back' : 'Take one out';
      fill(row, shown.map((r, i) => { const before = shown[i - 1], fits = !before || same(r.prev, before.tag), next = shown[i + 1], cut = next && !same(next.prev, r.tag); return h('div' + (fits ? '' : '.bad') + (cut ? '.cut' : ''), h('b', `#${r.ctr} ${TITLES[r.code]}`), h('span.small', 'before'), h('span.hex', { style: fits ? '' : 'color:var(--tape)' }, hex(r.prev).slice(0, 16)), h('span.small', 'own tag'), h('span.hex', hex(r.tag).slice(0, 16))); }));
      acts.hidden = !app.source?.twin || app.source.trip; b.hidden = recs.length < 3;
      fill(words, recs.length < 3 ? ['A chain needs a few links. Give the seal something to write down', app.source?.twin ? ':' : [': ', a('#start', 'open or drop the box'), '.']] : out ? h('b', `#${recs[gone].ctr} is gone. Now #${recs[gone + 1].ctr} points at a tag that isn't there, and the numbers jump.`) : 'Each record holds the tag of the one before it. The first 8 bytes of each tag are shown here.');
    }
    redraws.push(draw);
    return lab('chain', 'The chain that holds the records together', words, h('div', { style: 'margin:16px 0 12px' }, row), h('div.row', b, acts));
  }

  // ---------------------------------------------------------------- the 6 digits
  function codeLab() {
    const cv = h('canvas', { width: 384, height: 192, style: 'width:288px;max-width:100%;display:block', role: 'img', 'aria-label': 'The screen of the seal' }), steps = h('div.stack');
    let was = '';
    function draw() {
      const r = s.recs.at(-1), k = key(); if (!r || !k) return;
      const m = hmac(k, concat(utf8('SSC1'), be32(dev()), be32(r.ctr), r.tag)), o = m[31] & 15, n = rd32(m, o) & 0x7fffffff, c = checkCode(k, dev(), r.ctr, r.tag), id = r.ctr + c; if (id === was) return; was = id;
      fill(steps, h('p', '1. HMAC over the newest record number and its tag:'), bytes(m, (i) => (i === 31 ? 'f1' : i >= o && i < o + 4 ? 'hit' : '')), h('p', `2. The last hex digit is ${(o).toString(16)}, so take the 4 bytes from place ${o}: `, h('span.mono', hex(m.slice(o, o + 4))), `. As a number, without the first bit, that is ${n.toLocaleString('en-US')}.`), h('p', '3. Its last six digits are the code: ', h('b.digits', code3(c))));
    }
    const screen = () => { if (s.live) drawOled(cv.getContext('2d'), { ...s.live, page: 0 }, { scale: 3, power: s.live.power !== false }); };
    redraws.push(draw); every(300, screen);
    return lab('code', 'The 6 digits on the screen', h('p', 'The receiver has no laptop and no internet, only eyes. So the seal squeezes its whole log into 6 digits. The control room reads them out over the phone, and they must match the screen.'),
      h('div.two', h('div', cv, h('p.small.quiet', { style: 'margin-top:8px' }, 'This is what the seal shows right now, pixel for pixel.')), steps));
  }

  // ---------------------------------------------------------------- ECDSA
  function handLab() {
    const box = h('div.stack', { style: 'margin-top:16px' }), msg = h('p.say');
    let spoiled = false, seen = '';
    async function draw(force) {
      const last = [...s.ckpts].at(-1), id = last?.[0] + '/' + spoiled + s.version; if (id === seen && !force) return; seen = id;
      const sign = btn(last ? 'Sign another hand-over' : 'Sign a hand-over', tell(msg, async () => { const act = app.source?.actions?.handover; if (!act) return 'This source can\'t sign.'; if (s.live?.st === 'DISARMED') return 'The seal is not watching.'; await act('Inspector, ID 21'); spoiled = false; return ''; }));
      if (!last) { fill(box, h('p', 'Nobody has taken the box over yet.'), sign); return; }
      const [ctr, sig0] = last, r = s.byCtr.get(ctr), sig = sig0.slice(); if (!r) return; if (spoiled) sig[7] ^= 1;
      const ok = await verifySignature(s.device.pubkey, dev(), ctr, r.tag, sig);
      fill(box, h('dl.sheet', [['Signed text', h('span.hex', hex(checkpointMessage(dev(), ctr, r.tag)).slice(0, 56) + '…')], ['Signature, first half (r)', h('span.hex', hex(sig.slice(0, 32)))], ['Signature, second half (s)', h('span.hex', hex(sig.slice(32)))], ['Public key of the seal', h('span.hex', s.device.pubkey.slice(0, 44) + '…')], ['Your browser says', h('b', { class: ok ? 'INTACT' : 'TAMPERED' }, ok ? 'The signature is valid' : 'The signature is not valid')]].map(([k, v]) => h('div', h('dt', k), h('dd', { style: 'margin:0' }, v)))),
        h('div.row', btn(spoiled ? 'Repair the signature' : 'Change one bit of the signature', () => { spoiled = !spoiled; draw(); }, '.light'), sign), msg);
    }
    redraws.push(() => draw());
    return lab('handover', 'The hand-over signature', h('p', 'The control room knows the seal\'s first key, because it has to check the tags. So an insider there could also make tags. That is why each hand-over is signed with a second key, by ECDSA P-256. Its private half is made in the chip and never leaves it. This page has only the public half: enough to check a signature, useless for making one.'), box);
  }

  // ---------------------------------------------------------------- noise
  function noiseLab() {
    const cv = h('canvas.noise', { width: 128, height: 64, role: 'img', 'aria-label': 'Picture of random bits' }), from = h('p.small'), stats = h('div.checks'), flow = h('div.flow'), msg = h('p.say');
    const KINDS = { good: 'Working', stuck: 'Stuck', lean: 'Leaning', loop: 'Repeating' };
    let kind = 'good', on = true, test, busy = false, last = new Uint8Array(1024);
    const kinds = pick(Object.entries(KINDS), kind, (v) => { kind = v; test = null; }, 'State of the generator'), go = btn('Stop', () => { on = !on; go.textContent = on ? 'Stop' : 'Go on'; }, '.light.slim');
    const make = () => { const b = random(1024); if (kind === 'stuck') b.fill(0x5a, 300); if (kind === 'lean') for (let i = 0; i < b.length; i++) b[i] |= Math.random() < 0.4 ? 1 << Math.floor(Math.random() * 8) : 0; if (kind === 'loop') for (let i = 64; i < b.length; i++) b[i] = b[i % 4]; return b; };
    async function step() {
      if (!on || busy) return; busy = true;
      try {
        const link = app.source?.link, real = link?.noise && s.live?.st === 'DISARMED';
        kinds.hidden = !!link;
        if (link && !real) { fill(from, h('b', 'From the real chip: '), 'only while the seal is not watching. Switch it off first, or look at its own screen.'); return; }
        if (real) {
          const b = new Uint8Array(1024); let r; for (let o = 0; o < 1024; o += 64) { r = await link.noise(!test && !o); b.set(r.bytes, o); if (!cv.isConnected) return; }
          last = b; test = { total: r.total, ones: r.ones, bad: r.bad, real: true }; fill(from, h('b', 'From the real chip'), `, fed by its ${r.source === 'adc' ? 'voltage converter' : 'radio'}. Every dot is one bit.`);
        } else { last = make(); test ??= app.fw.noiseTest(); if (test.total > 4e6) test = app.fw.noiseTest(); test.feed(last); fill(from, h('b', 'From this browser\'s own generator'), ', because this seal is simulated. Connect the real board under ', a('#track', 'Track'), ' and the bits come from its chip.'); }
        const g = cv.getContext('2d'), im = g.createImageData(128, 64); for (let i = 0; i < 8192; i++) { const v = last[i >> 3] >> (i & 7) & 1 ? 0 : 255; im.data.set([v, v, v, 255], i * 4); } g.putImageData(im, 0, 0);
        const c = (bit, t) => h('div', h('span', { class: test.bad & bit ? 'n' : 'y' }), h('span', t));
        fill(stats, h('div', h('span'), h('span', `${(test.total * 8).toLocaleString('en-US')} bits read, `, h('b', (test.ones / test.total / 0.08).toFixed(2) + ' % are ones'))), c(1, 'No value comes 5 times in a row'), c(2, 'No value comes up far too often'), c(4, 'None of the 8 bits leans to one side'));
        const raw = last.slice(0, 96), k = sha256(raw);
        fill(flow, h('div', h('small', '768 bits of noise'), h('span.hex', hex(raw).slice(0, 30) + '…')), h('div', h('small', 'SHA-256 mixes them'), h('b', test.bad ? 'stopped' : '2 blocks')), h('div', h('small', test.bad ? 'No key is made' : 'A 256-bit key, only shown here'), test.bad ? h('b.TAMPERED', 'The seal refuses to start') : h('span.hex', hex(k).slice(0, 30) + '…')));
      } catch (e) { on = false; go.textContent = 'Go on'; msg.textContent = e.message; } finally { busy = false; }
    }
    every(420, step);
    return lab('noise', 'A key made from noise', h('p', 'A key must be something nobody can guess, not even we. A calculation can\'t deliver that, so the chip listens to physics: electrical noise in its radio and its voltage converter flips bits in a register, millions of times a second. This is a true random number generator (TRNG).'),
      h('div.two', h('div.stack', cv, from, h('div.row', go, kinds)), h('div.stack', stats, flow, h('p.small', 'Before it makes a key, the seal reads 1,024 bytes and runs these three tests on them. Try “Stuck” or “Leaning” to see a broken generator being caught. The tests find a generator that has failed. They can\'t prove that a good one is random.'), msg)),
      h('p.note', { style: 'margin-top:18px' }, 'On the real box: while it isn\'t watching, hold the BOOT button for a second. The screen shows this picture, live. Hold it again for the opening code.'));
  }

  // ---------------------------------------------------------------- opening codes
  function openingLab() {
    const left = h('div.stack'), ring = h('div.ring', h('span')), big = h('div.digits', { style: 'font-size:clamp(2.6rem,7vw,4rem);line-height:1' }), steps = h('dl.sheet'), input = h('input.code-in', { type: 'text', inputmode: 'numeric', maxlength: 6, placeholder: '000000', 'aria-label': 'Code from your phone', autocomplete: 'off' }), msg = h('p.say', { role: 'status' });
    let id = '', was = 0;
    const answer = { ok: 'Right. The box may be opened for 2 minutes.', wrong: 'Wrong, too old, or already used.', wait: 'Too many wrong codes. The seal makes you wait a minute, and has signed that.', 'not armed': 'The seal is not watching, so it can simply be opened.', 'clock not set': 'The seal has no time yet.', 'needs 6 digits': 'Type all 6 digits.' };
    const open = btn('Open the lid now', () => { const t = app.source?.twin; if (!t) return; t.openLid(); setTimeout(() => t.closeLid(), 1800); msg.textContent = t.authorised ? 'Opened with permission. The log says so, and nothing is TAMPERED.' : 'Opened without permission. Look at the top right corner.'; }, '.light');
    function draw() {
      const k = key(); if (!k) { fill(left, h('p.note', 'This browser does not have the key of this seal.')); return; }
      const sec = phoneSecret(k, dev()), now = Date.now() / 1000, step = stepOf(now), c = openingCode(sec, now), l = secondsLeft(now);
      if (id !== s.device.device + s.device.hmac_key) { id = s.device.device + s.device.hmac_key; fill(left, h('p', h('b', '1. Scan this with Google Authenticator'), ' or any other authenticator app. That gives the phone a secret, once.'), qr(authenticatorLink(sec, s.device.device), 'QR code for the authenticator app'), h('p.small', 'No camera? Type this key into the app: ', h('span.mono', { style: 'word-break:break-all' }, base32(sec).replace(/(.{4})/g, '$1 ')))); }
      ring.style.setProperty('--p', l / STEP); ring.firstChild.textContent = l; big.textContent = code3(c); open.hidden = !app.source?.twin;
      if (was !== step) { was = step; const m = hmacSha1(sec, concat(be32(0), be32(step))), o = m[19] & 15; fill(steps, [['Both know the time', `${Math.floor(now).toLocaleString('en-US')} seconds since 1970, divided by 30 is ${step.toLocaleString('en-US')}`], ['HMAC-SHA-1 with the secret', h('span.hex', hex(m))], ['4 bytes from place ' + o, h('span.hex', hex(m.slice(o, o + 4)))], ['Last six digits', h('b', code3(c))]].map(([x, y]) => h('div', h('dt', x), h('dd', { style: 'margin:0' }, y)))); }
    }
    every(250, draw); redraws.push(() => { id = ''; });
    const send = tell(msg, async () => { const act = app.source?.actions?.openWith; if (!act) return 'This source can\'t open the box.'; const r = await act(input.value.replace(/\D/g, '')); input.value = ''; return answer[r] ?? r; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    return lab('opening', 'Opening codes with Google Authenticator', h('p', 'Sometimes the box has to be opened, by the right person. That person types the 6 digits from their phone. The seal works out the same 6 digits by itself. They change every 30 seconds.'),
      h('div.two', left, h('div.stack', h('p', h('b', '2. Compare.'), ' The seal has worked out this code. Your phone must show the same:'), h('div.row', big, ring), h('p', { style: 'margin-top:22px' }, h('b', '3. Type it in'), ' and open the box.'), h('div.row', input, btn('Allow the opening', send), open), msg)),
      h('h3', { style: 'margin:26px 0 8px' }, 'How the 6 digits are made'), steps,
      h('div.two.pairs', { style: 'margin-top:26px' }, [['How does the phone talk to the seal?', 'It doesn\'t. Both got the same secret once, from the QR code, and both have a clock. So both reach the same result.'], ['And without internet?', 'It still works. The app needs no network, and the chip keeps counting. The seal also accepts the code before and after, so its clock may be half a minute off.'], ['And after a power cut?', 'The chip has forgotten the time. A laptop or a phone sets it again, or a small clock module (DS3231) with its own coin cell keeps it. The log and the alarm never depend on the clock.'], ['What if the phone is stolen?', 'The thief could open the box for 2 minutes without an alarm, but the log would show it. They still can\'t change a record: the phone\'s secret is worked out from the seal\'s key, but not the other way round.']].map(([q, t]) => h('div', h('h4', q), h('p', t)))),
      h('p.note', { style: 'margin-top:20px' }, 'On the real box, the screen shows this code only while the seal is not watching, so that you can compare it with the phone. Once it is watching, the code is hidden.'));
  }

  // ---------------------------------------------------------------- the phone's line
  function lineLab() {
    const text = h('input', { type: 'text', value: 'Box opened at the petrol station', maxlength: 80, 'aria-label': 'Message' }), out = h('div.stack');
    const secret = newSecret(); let k, spoiled = false;
    const draw = async () => {
      k ??= await deriveKeys(secret); const m = await lock(k.key, k.topic, { text: text.value }), x = m.slice(); if (spoiled) x[20] ^= 1;
      let back; try { back = (await unlock(k.key, k.topic, x)).text; } catch { back = null; }
      fill(out, h('dl.sheet', [['The broker sees the topic', h('span.hex', k.topic)], ['and these bytes', h('span.hex', hex(x))], ['The control room reads', back == null ? h('b.TAMPERED', 'Nothing: the message was changed on the way, so it is thrown away') : h('b', back)]].map(([a1, b1]) => h('div', h('dt', a1), h('dd', { style: 'margin:0' }, b1)))), btn(spoiled ? 'Leave the message alone' : 'Change one bit on the way', () => { spoiled = !spoiled; draw(); }, '.light'));
    };
    text.addEventListener('input', draw); redraws.push(draw);
    return lab('line', 'The private line from the phone', h('p', 'A courier\'s phone sends its records through a public message broker, which anyone can listen to. So they are encrypted with AES-256-GCM. The key comes out of the QR code that the phone scanned, and no server ever sees it. Records are signed as well, so even the broker couldn\'t slip in a false one.'), h('div.stack', { style: 'margin-top:16px;max-width:820px' }, h('label.field', 'A message', text), out));
  }

  // ---------------------------------------------------------------- the keys
  function keysLab() {
    const rows = [['Signing key, 256 bits (HMAC-SHA256)', 'The seal and the control room', 'Makes and checks the tag of every record, the 6 digits on the screen and the commands', 'Leaves the seal once, over the USB cable'], ['Hand-over key, private half (ECDSA P-256)', 'Only the seal', 'Signs hand-overs', 'Never leaves the seal'], ['Hand-over key, public half', 'Everybody', 'Checks hand-overs', 'Is no secret'], ['Opening secret, 160 bits (TOTP)', 'The seal, the control room and the officer\'s phone', 'Makes the 6-digit opening codes', 'Is worked out from the signing key. The way back is impossible'], ['Trip secret, 128 bits (AES-256-GCM)', 'The courier\'s phone and the control room', 'Hides the messages from the broker', 'Is made new for every trip, and lives in a QR code']];
    return lab('keys', 'Who holds which key', h('table.form.cards', { style: 'margin-top:14px' }, h('thead', h('tr', ['Key', 'Who has it', 'What it does', 'Remember'].map((x) => h('th', x)))), h('tbody', rows.map(([k, w, d, r]) => h('tr', h('th', { scope: 'row' }, k), h('td', { 'data-t': 'Who has it' }, w), h('td', { 'data-t': 'What it does' }, d), h('td', { 'data-t': 'Remember' }, r))))),
      h('p.small.quiet', { style: 'margin-top:12px' }, 'On the prototype, the keys lie in the chip\'s normal flash memory. Someone who opens the box and has a laboratory could read them out. A product needs encrypted flash or a secure key chip.'));
  }

  // ---------------------------------------------------------------- self-test
  function selfLab() {
    const out = h('div.checks', { hidden: true }), msg = h('p.say');
    const run = async () => {
      out.hidden = false; out.replaceChildren(); let bad = 0; const t0 = performance.now(), fw = await app.fw.copy();
      const check = async (name, fn) => { let ok = false; try { ok = await fn(); } catch { ok = false; } bad += !ok; out.append(h('div', h('span', { class: ok ? 'y' : 'n' }), h('span', name))); await new Promise((r) => setTimeout(r)); };
      const A = (x, y) => hex(x) === y, seq = Uint8Array.from({ length: 32 }, (_, i) => i);
      await check('SHA-256 of “abc” and of a million letters a (FIPS 180-4)', () => A(sha256(utf8('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') && A(sha256(new Uint8Array(1e6).fill(97)), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'));
      await check('HMAC-SHA256 (RFC 4231, cases 1, 2 and 6)', () => A(hmac(hmacKey(new Uint8Array(20).fill(11)), utf8('Hi There')), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7') && A(hmac(hmacKey(utf8('Jefe')), utf8('what do ya want for nothing?')), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843') && A(hmac(hmacKey(new Uint8Array(131).fill(170)), utf8('Test Using Larger Than Block-Size Key - Hash Key First')), '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54'));
      await check('SHA-1 of “abc” (FIPS 180-4)', () => A(sha1(utf8('abc')), 'a9993e364706816aba3e25717850c26c9cd0d89d'));
      await check('Opening codes: all six examples of RFC 6238', () => [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']].every(([t, c]) => openingCode(utf8('12345678901234567890'), t) === c));
      await check('300 random records: the seal\'s C code and this page\'s JavaScript get the same tag', () => { const k = random(32), J = hmacKey(k), C = fw.open(7, k); for (let i = 0; i < 300; i++) { const r = C.append(1.8e9 + i, i % 17, [i, -i, i * 7, 0]); if (!same(hmac(J, r.raw), r.tag)) return false; } return true; });
      await check('Your browser\'s built-in cryptography agrees too', async () => { const k = random(32), w = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); for (let n = 0; n < 60; n++) { const m = random(n * 3); if (!same(hmac(hmacKey(k), m), new Uint8Array(await crypto.subtle.sign('HMAC', w, m)))) return false; } return true; });
      await check('One record costs exactly two runs of SHA-256', () => { const k = hmacKey(seq), n = counter.compressions; hmac(k, new Uint8Array(53)); return counter.compressions - n === 2; });
      await check('60 opening codes: C and JavaScript agree', () => { for (let i = 0; i < 60; i++) { const k = random(32); if (codeAt(phoneSecret(hmacKey(k), i), 6e7 + i) !== fw.open(i, k).otp(6e7 + i)) return false; } return true; });
      await check('A log signed by the real firmware in Espressif\'s ESP32 emulator', async () => { const [t, d] = await Promise.all(['emulator.log', 'emulator_device.json'].map((f) => fetch(new URL('../../data/' + f, import.meta.url)).then((r) => r.text()))), S = await import('../core/seal.js'), l = S.parseLog(t), r = await S.verify(JSON.parse(d), l.recs, l.ckpts); return r.firstBad < 0 && r.checkpoints.length > 0 && r.checkpoints.every((c) => c.ok); });
      msg.textContent = bad ? `${plural(bad, 'check')} failed.` : `All ${out.children.length} checks passed in ${((performance.now() - t0) / 1000).toFixed(1)} seconds.`;
    };
    return lab('selftest', 'Check the calculations yourself', h('p', 'These checks compare our code with the published examples of each standard, and the seal\'s C code with this page\'s JavaScript. We wrote the two separately, so a mistake in one shows up here.'), h('div.stack', { style: 'margin-top:14px' }, btn('Run the checks', run), msg, out));
  }

  const redraw = () => { for (const f of redraws) f(); };
  let busy = false, clock;
  s.addEventListener('report', () => { if (!busy && el.isConnected) { busy = true; setTimeout(() => { busy = false; redraw(); }, 80); } });
  s.addEventListener('reset', () => { if (el.isConnected) setTimeout(redraw, 60); });
  return {
    el,
    show() { redraw(); clearInterval(clock); clock = setInterval(() => { if (!el.isConnected) { clearInterval(clock); return; } const n = performance.now(); for (const t of timers) if (n - t[2] >= t[0]) { t[2] = n; t[1](); } }, 60); },
    hide() { clearInterval(clock); },
  };
}
