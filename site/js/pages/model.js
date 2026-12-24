// 3D model: the real CAD box, with every part and every wire.
import { a, btn, fill, h, part, pick, wrap } from '../ui/dom.js';

const PRINTS = [['body.stl', 1, 'PLA or PETG, black', '190 g'], ['lid.stl', 1, 'PLA or PETG, black', '87 g'], ['bar.stl', 1, 'PETG, any colour', '12 g'], ['strap.stl', 1, 'PLA or PETG, any colour', '5 g'], ['hinge_pin.stl', 2, 'PLA or PETG, any colour', '1 g'], ['plug.stl', 1, 'PLA or PETG, black', '1 g'], ['cable_plug.stl', 1, 'PLA or PETG, any colour', '1 g']];

export default function model(app) {
  const s = app.session, view = h('div.view', h('div.wait', 'Loading the box…')), info = h('div.stack', { 'aria-live': 'polite' }), list = h('ol.partlist'), nets = h('div.nets');
  let stage, mode = 'glass', NETS = [], PARTS = {}, on = null;
  const modes = pick([['closed', 'Closed'], ['open', 'Open'], ['glass', 'See through'], ['table', 'Laid out']], mode, (m) => setMode(m), 'View');

  const el = h('div.page',
    h('section.part', wrap(h('h2', 'Look inside the box'), h('p.lead', 'This is the model that we print from. Turn it with a finger or the mouse, and tap a part or a number.'),
      h('div', { style: 'margin-top:18px' }, modes), h('div.model', h('div', view, h('div', { style: 'margin-top:14px' }, nets)), h('div', info, list)))),
    part(h('div.two', h('div.stack', h('h2', 'Print it'), h('p', 'Seven files, eight pieces, about 300 g of filament and no supports. Measure your own boards first: modules from different shops differ by a few millimetres.'),
      h('div.row', a('cad/print-order.pdf', 'Order for the print lab (PDF)'), a('cad/sealsense-labels.pdf', 'Labels (PDF)'), a('https://github.com/Praaveen007/myosa-sealsense/tree/main/cad', 'STEP files for editing'))),
      h('div.scroll', h('table.form', h('thead', h('tr', ['File', 'Pieces', 'Material', 'Weight'].map((x) => h('th', x)))), h('tbody', PRINTS.map(([f, n, m, g]) => h('tr', h('td', a('cad/stl/' + f, f)), h('td', n), h('td', m), h('td', g)))))))),
    part(h('h2', 'Why it is built like this'), h('div.two', { style: 'margin-top:16px; row-gap:16px' }, [['The front leans back', 'so that you can read the screen from above, on a table or in a van.'], ['Everything is dark inside', 'because the light sensor waits for light. Pale plastic glows, and the seal would think it was opened.'], ['The motion sensor sits on a stiff bar', 'and not on the loose breadboard, so that it feels what the box feels.'], ['A wall up to the lid', 'is meant to keep loose contents away from the charger and the battery when the box tips over.'], ['The battery has a switch and a fuse', 'and sits in a pocket of its own. Charge it with the switch off and the lid open.'], ['Two loops beside the strap', 'take a numbered plastic seal or a cable tie, for people who trust their eyes more.']].map(([k, v]) => h('p', h('b', k), ' ', v)))));

  function setMode(m) {
    mode = m; modes.set(m); if (!stage) return;
    stage.setNumbers(m !== 'closed'); stage.setMode(m); stage.look({ closed: 'hero', open: 'inside', glass: 'glass', table: 'table' }[m]);
    if (m === 'closed') choose(null); nets.hidden = m === 'closed' || m === 'open';
  }
  function choose(k) {
    on = k === on ? null : k; stage?.select(on);
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.k === on));
    const p = PARTS[on]; fill(info, p ? [h('h3', p.name), h('p', p.role), h('p.small', h('b', p.link))] : h('p', 'Tap a part to see what it does and which wires go to it.'));
    for (const b of nets.children) b.setAttribute('aria-pressed', 'true');
  }
  function onlyNet(id) {
    const was = [...nets.children].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.n), all = was.length === NETS.length, next = all ? [id] : was.includes(id) && was.length === 1 ? NETS.map((n) => n.id) : was.includes(id) ? was.filter((x) => x !== id) : [...was, id];
    on = null; for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
    for (const b of nets.children) b.setAttribute('aria-pressed', String(next.includes(b.dataset.n)));
    stage.showNets(next.length === NETS.length ? null : next);
  }

  s.addEventListener('live', () => { if (el.isConnected) stage?.show(s.live); });
  return {
    el,
    async show(arg) {
      if (arg?.mode) mode = arg.mode;
      try {
        const m = await import('../ui/stage.js'); ({ NETS, PARTS } = m); stage = await app.stage();
        if (!list.children.length) { fill(list, Object.entries(PARTS).map(([k, p]) => h('li', h('button', { type: 'button', 'data-k': k, 'aria-pressed': 'false', onclick: () => { if (mode === 'closed') setMode('glass'); choose(k); } }, p.name)))); fill(nets, NETS.map((n) => h('button', { type: 'button', 'data-n': n.id, 'aria-pressed': 'true', style: '--c:' + n.color, onclick: () => onlyNet(n.id) }, n.name))); stage.addEventListener('pick', (e) => { if (el.isConnected) choose(e.detail); }); }
      } catch (e) { console.error(e); fill(view, h('div.wait', 'This browser can\'t show the 3D model.')); return; }
      if (!el.isConnected) return;
      view.querySelector('.wait')?.remove(); stage.leanTo(0); stage.attach(view, 'glass'); on = 'x'; choose(null); on = null; setMode(mode); stage.setMode(mode, true); stage.look({ closed: 'hero', open: 'inside', glass: 'glass', table: 'table' }[mode], true); stage.show(s.live);
      if (arg?.nets) { for (const b of nets.children) b.setAttribute('aria-pressed', String(arg.nets.includes(b.dataset.n))); stage.showNets(arg.nets); }
    },
  };
}
