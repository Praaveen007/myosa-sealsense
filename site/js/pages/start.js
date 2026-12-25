// Start: open the box, then try to hide it.
import { a, btn, code3, fill, h, logLine, part, stamp, tell, wrap, RED } from '../ui/dom.js';
import { headline, verify, EV } from '../core/seal.js';
import { LOG_ATTACKS } from '../core/attacks.js';

const CASES = [
  ['Narcotics evidence, India, 2026', ['The Supreme Court ', a('https://www.livelaw.in/supreme-court/ndps-act-unexplained-5-day-gap-in-custody-of-samples-breach-of-s52a-supreme-court-acquits-two-men-after-20-years-550495', 'set aside two convictions'), '. For five days, nobody could say where the samples had been on their way to the laboratory.']],
  ['Excise evidence, India, 2026', ['The Supreme Court ', a('https://supremetoday.ai/supreme-court-restores-acquittal-improper-sealing-20261216089', 'restored an acquittal'), '. One official had carried both the seal and the sample, so an intact seal proved nothing.']],
  ['Stolen insulin, USA, 2009', [a('https://www.dotmed.com/news/story/10033', '129,000 vials were stolen'), ', stored badly, and some reached patients in Houston.']],
  ['Stolen medicine, worldwide, 2024 to 2026', ['BSI ', a('https://www.bsigroup.com/en-GB/insights-and-media/insights/whitepapers/global-pharmaceutical-cargo-theft-trends-risks-and-outlook/', 'counted 166 thefts of pharmaceutical cargo'), '. The 56 with a known value add up to about 42 million US dollars.']],
];
const OTHERS = [
  ['Paper, wax or plastic seal', 'Cheap and simple', 'Shows no time, place or cause, and can be replaced'],
  [a('https://www.sensitech.com/es/media/TTUItra_LS_060820_Web_tcm966-133104.pdf', 'Temperature logger'), 'A checked temperature record', 'Does not notice an opening'],
  [['Live tracker, such as ', a('https://www.tive.com/disposable-trackers/solo-pro-tracker', 'Tive')], 'Place, temperature, light and shock, live', 'You have to trust the maker\'s cloud'],
  [a('https://www.pharmaceutical-technology.com/contractors/supply-chain/sensified-io/', 'Signed logger'), 'Signs its data', 'A cloud server checks the signature'],
  [h('b', 'SealSense'), 'Signs openings, falls, temperature and hand-overs on the seal itself', 'Is a prototype: no calibration, no GPS of its own'],
];
const STATUS = [
  ['The seal\'s program', 'Compiles for the ESP32, and passes 50 checks in Espressif\'s ESP32 emulator, with sensor values typed in.'],
  ['The cryptography', 'Agrees with the published test values. Two programs, written separately in C and JavaScript, check each other.'],
  ['This website', 'Works without the box. The simulated seal runs the real C code.'],
  ['The box', 'Drawn, checked by computer and ready to print. Not printed yet.'],
  ['The electronics', 'All parts are here. Not yet tested together on the table, so sensor limits, battery life and radio range are still unmeasured.'],
];

const FILM = [
  'A box of medicine is on its way to a hospital. At night, somebody opens it, and closes it again. In the morning it looks untouched. And nobody can say what happened on the road.',
  'It happens to evidence, too. In September 2026, India\'s Supreme Court set aside two convictions. Nobody could explain where the samples had been for five days.',
  'SealSense is a small electronic seal. It travels inside the box, and writes down what happens to it. A light sensor looks into the closed box. It should be dark. A motion sensor notices knocks, falls, and tilting. A temperature sensor watches the 2 to 8 °C that many medicines need. A switch feels the moment the lid lifts. And an ESP32 reads them all, and shows the result on the screen.',
  'On the road, the box falls. The seal notes the time, and the height. Later, somebody lifts the lid. Light comes in, the switch opens, and the alarm sounds.',
  'Now the cryptography. Every event becomes a record. The seal signs it with a secret key, and links it to the record before. Change one number, and the signature no longer fits. Take a record out, and the chain is broken. And when the box changes hands, the seal signs with a second key that never leaves it.',
  'The right person can still open the box. The phone and the seal work out the same six digits, without any internet. On arrival, the receiver sees the whole trip. What happened, when, and where.',
  'For medicine makers and hospitals, that is a signed temperature record. For police and laboratories, it shows who had the box, and when. And for transport companies, it shows where things went wrong.',
  'SealSense. A seal that keeps its own proof.',
];

export default function start(app) {
  const view = h('div.view', h('div.wait', 'Loading the box…')), list = h('ol.log', { reversed: true, 'aria-live': 'polite' }), said = h('div.stack'), hide = h('div.stack', { style: 'margin-top:18px' }), msg = h('p.say');
  let stage, twin, seen = 0, opened = false;
  const b = {};
  const act = (id, text, fn, cls) => (b[id] = btn(text, fn, cls));

  const again = async () => { await app.demo(); };
  const acts = h('div.acts',
    act('lid', 'Open the lid', () => { twin.lidOpen ? twin.closeLid() : twin.openLid(); buttons(); }, '.red'),
    act('drop', 'Drop it', () => twin.drop(40), '.light'), act('knock', 'Knock on it', () => twin.knock(4), '.light'),
    act('lean', 'Lay it on its side', () => { twin.leanTo(twin.lean ? 0 : 78); buttons(); }, '.light'),
    act('warm', 'Leave it in the sun', () => { twin.climate(twin.outside > 20 ? 4.6 : 34, 12); if (twin.outside > 20) { app.source.skip(62e3); } buttons(); }, '.light'),
    act('power', 'Pull the battery', () => { twin.powered ? twin.cutPower() : twin.restorePower(); buttons(); }, '.light'));
  const buttons = () => {
    if (!twin) return;
    b.lid.textContent = twin.lidOpen ? 'Close the lid' : 'Open the lid'; b.lean.textContent = twin.lean ? 'Put it upright' : 'Lay it on its side';
    b.warm.textContent = twin.outside > 20 ? 'Back into the cool box' : 'Leave it in the sun'; b.power.textContent = twin.powered ? 'Pull the battery' : 'Put the battery back';
    b.drop.disabled = b.knock.disabled = !!twin.lean;
  };

  const el = h('div.page',
    h('section.hero', wrap(
      h('div.words', h('h1', 'Open the box.', h('br'), 'Then try to hide it.'),
        h('p', 'SealSense is an electronic seal for evidence and medicine boxes. It notices when the box is opened, dropped or warmed, and signs every event. After that, nobody can quietly change the story.'),
        acts, h('p.small', 'This seal is simulated, but it runs the same C code as the real one. ', h('button.link', { type: 'button', onclick: again }, 'Start again')),
        h('p.small', a('#start/film', 'Watch the film'), ', 2 minutes')),
      view)),
    part(h('div.two', h('div', h('h2', 'What the seal wrote down'), h('p.quiet.small', { style: 'margin:.5em 0 14px' }, 'Every line is signed with a key that was made inside the seal.'), list), said)),
    part(h('h2', 'Now try to hide it'), h('p', 'You are the thief, and you have the log file. Change it any way you like, and let the control room check it again.'), hide),
    h('section#film.part', wrap(h('h2', 'The film'), h('p', 'What goes wrong on the road, what each part of the seal does, how the cryptography protects the log, and who can use it. This is a computer animation made from our 3D model. The real box is still being built.'),
      h('video.film', { controls: true, preload: 'none', playsinline: '', poster: 'site/img/film.webp', width: 1920, height: 1080, 'aria-label': 'The SealSense film, 2 minutes, with captions' },
        h('source', { src: 'sealsense-film-720.mp4', type: 'video/mp4', media: '(max-width: 800px)' }), h('source', { src: 'sealsense-film.mp4', type: 'video/mp4' })),
      h('details.spoken', h('summary', 'Read the words of the film'), FILM.map((t) => h('p', t))))),
    part(h('h2', 'It happens to real boxes'), h('p', 'Often the opening is not even the main problem. It is that nobody can prove what happened.'),
      h('table.form.cards', { style: 'margin-top:20px' }, h('tbody', CASES.map(([k, v]) => h('tr', h('th', { scope: 'row' }, k), h('td', v)))))),
    part(h('h2', 'How the seal works'), h('div.steps4',
      [['Shut the lid', 'A screw in the lid holds a switch down, and it is dark inside. If the switch opens or light comes in, somebody opened the box.'],
        ['Make a key from noise', 'At its first start, the chip makes its own secret key from electrical noise. Nobody chose it, and nobody typed it in.'],
        ['Sign every event', 'Each event gets a number, a time and a signature that also covers the event before it. Take one out, and the rest no longer fits.'],
        ['Read the code', 'The screen shows 6 digits, worked out from the whole log. The website works them out again. If they match, the log is genuine.']]
        .map(([t, d], i) => h('div', h('span.tent.big', i + 1), h('h3', t), h('p', d)))), h('p', { style: 'margin-top:22px' }, a('#crypto', 'See the real numbers behind each step'))),
    part(h('h2', 'What others do, and what is still missing'),
      h('table.form.cards', { style: 'margin-top:20px' }, h('thead', h('tr', ['Solution', 'Does well', 'Leaves open'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', OTHERS.map(([k, x, y]) => h('tr', h('th', { scope: 'row' }, k), h('td', { 'data-t': 'Does well' }, x), h('td', { 'data-t': 'Leaves open' }, y))))),
      h('p.small.quiet', { style: 'margin-top:12px' }, 'Taken from public product pages in December 2026. The sources and the rules the industry has to follow are in ', a('#report', 'the report'), '.')),
    part(h('h2', 'What is ready, and what isn\'t'), h('div.sheet', { style: 'margin-top:20px' }, STATUS.map(([k, v]) => h('div', h('span', k), h('span', v))))),
    part(h('h2', 'Go on from here'), h('div.row', { style: 'margin-top:18px' }, btn('Follow a box on the map', () => app.go('track')), btn('Look inside the box', () => app.go('model'), '.light'), btn('Build one', () => app.go('build'), '.light'))));

  // ---------------------------------------------------------------- the log and the verdict
  const s = app.session;
  function draw() {
    const rep = s.report, rows = rep?.rows ?? [];
    fill(list, rows.slice(-9).reverse().map(({ r, state }) => logLine(r, { people: s.people, state, fresh: r.ctr >= seen })), rows.length > 9 && h('li', h('span'), h('div', `and ${rows.length - 9} earlier`)));
    seen = s.recs.length;
    if (!rep) return;
    opened = rows.some((x) => x.state === 'tamper');
    fill(said, h('h2', 'What the control room sees'), h('p', { style: 'margin-top:16px' }, stamp(rep.verdict)), h('p', headline(rep)),
      h('dl.sheet', h('div', h('dt', 'Code on the screen'), h('dd.digits', { style: 'margin:0' }, code3(s.live?.code))), h('div', h('dt', 'Worked out here'), h('dd.digits', { style: 'margin:0' }, code3(rep.code))), h('div', h('dt', 'Signatures checked'), h('dd', { style: 'margin:0' }, `${rows.filter((x) => x.ok.tag).length} of ${rows.length} correct`))),
      h('p.small.quiet', 'Two programs work out the 6 digits separately: the seal in C, this page in JavaScript.'));
    drawHide();
  }

  // ---------------------------------------------------------------- hiding it
  let tried = null;
  function drawHide() {
    if (tried) return;
    const need = s.recs.length < 3;
    const go = (id, text) => btn(text, tell(msg, async () => { const x = LOG_ATTACKS[id].run({ recs: s.recs, ckpts: s.ckpts, device: s.device }), rep = await verify(s.device, x.recs, x.ckpts, { lastSeen: s.lastSeen }); tried = id; result(LOG_ATTACKS[id], x, rep); }), '.light');
    fill(hide, need ? h('p.note', 'First do something to the box: open it, drop it, or knock on it.') : h('div.row', opened && go('remove', 'Delete the opening'), go('edit', 'Change a reading'), go('shorten', 'Cut off the end'), go('forge', 'Write a new, clean log')), msg);
  }
  function result(plan, x, rep) {
    fill(hide, h('div.two', h('div.stack', h('p', stamp(rep.verdict)), h('p', h('b', x.did + '. '), headline(rep)), h('p', plan.why), h('div.row', btn('Try something else', () => { tried = null; drawHide(); }), btn('All attacks', () => app.go('attack'), '.light'))),
      h('ol.log', rep.rows.slice(Math.max(0, rep.firstBad - 1), Math.max(0, rep.firstBad - 1) + 4).map(({ r, state }) => logLine(r, { people: s.people, state, note: state === 'forged' ? '(caught here)' : '' })))));
  }

  // ---------------------------------------------------------------- the box itself
  const onMotion = (e) => { const m = e.detail; if (m.drop) stage?.drop(m.drop, m.ms); if (m.knock) stage?.knock(); if ('lean' in m) stage?.leanTo(m.lean); };
  const onLid = (e) => { stage?.setLid(e.detail); stage?.look(e.detail ? 'open' : 'hero'); buttons(); };
  function join() {
    if (app.source?.kind !== 'demo' || app.source.trip) { twin = null; return; }
    if (twin === app.source.twin) return;
    twin = app.source.twin; tried = null; seen = s.recs.length;
    twin.addEventListener('motion', onMotion); twin.addEventListener('lid', onLid);
    stage?.setLid(twin.lidOpen); stage?.leanTo(twin.lean); buttons();
  }
  const live = () => stage?.show(s.live);
  let busy = false;
  s.addEventListener('report', () => { if (!busy && el.isConnected) { busy = true; requestAnimationFrame(() => { busy = false; draw(); }); } });
  s.addEventListener('live', () => { if (el.isConnected) live(); });
  app.addEventListener('source', () => { if (el.isConnected) { join(); draw(); live(); } });

  return {
    el,
    async show() {
      if (app.source?.kind !== 'demo' || app.source.trip) await app.demo();
      join(); draw();
      try { stage = await app.stage(); } catch { fill(view, h('div.wait', 'This browser can\'t show the 3D box. Everything else still works.')); return; }
      if (!el.isConnected) return;
      view.querySelector('.wait')?.remove(); stage.setNumbers(false); stage.select(null); stage.setMode('closed', true); stage.attach(view, twin?.lidOpen ? 'open' : 'hero'); stage.setLid(twin?.lidOpen); stage.leanTo(twin?.lean ?? 0); live();
    },
  };
}
