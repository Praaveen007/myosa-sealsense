// The wiring guide, one part at a time. Pictures and texts are written by docs/diagrams/wiring.py.
import { a, btn, fill, h } from './dom.js';

export function wiring() {
  const el = h('div.wiring'), file = (f) => new URL('../../' + f, import.meta.url);
  (async () => {
    const steps = await (await fetch(file('data/wiring.json'))).json(), body = h('div.stack', { 'aria-live': 'polite' });
    let i = 1;
    const list = h('select', { 'aria-label': 'Step of the wiring', onchange: () => show(+list.value) }, steps.map((s, n) => h('option', { value: String(n) }, s.tab)));
    const back = btn('Back', () => show(i - 1), '.light'), next = btn('Next', () => show(i + 1));
    function show(n) {
      i = n; list.value = String(n); back.disabled = n === 0; next.disabled = n === steps.length - 1;
      const s = steps[n], src = file(`img/wiring/${s.id}.webp`).href;
      fill(body, h('h3', s.title), h('p', s.sub),
        h('div.scroll', { tabindex: 0, role: 'group', 'aria-label': 'Picture of the breadboard' }, h('a', { href: src, target: '_blank', rel: 'noopener' }, h('img', { src, width: 1240, height: s.h, alt: s.rows.length ? s.title + '. The table below lists every wire.' : 'The breadboard with all parts and wires.' }))),
        s.rows.length > 0 && h('div.scroll', h('table.form', h('thead', h('tr', ['From', 'To', 'Wire'].map((x) => h('th', x)))), h('tbody', s.rows.map(([from, to, w, c]) => h('tr', h('th', c && { style: 'white-space:nowrap' }, h('i.lead-in', { style: `background:${c ?? 'none'}` }), from), h('td', h('b', to)), h('td', w)))))),
        s.notes.map((t) => h('p.small', t)), h('div.note', s.check.map((t) => h('p', t))));
    }
    show(i);
    fill(el, h('div.row.steps', back, list, next), body, h('p.pdf', a('docs/wiring-guide.pdf', 'The whole guide as a PDF'), ', to print or to keep on the phone'));
  })().catch(() => fill(el, h('p', 'The pictures did not load. ', a('docs/wiring-guide.pdf', 'Open the guide as a PDF'), '.')));
  return el;
}
