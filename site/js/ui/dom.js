// Tiny helpers for building the pages.
import { TITLES, describe, timeText, EV } from '../core/seal.js';

// h('button.btn.light', { onclick }, 'Text', node, ...)
export function h(what, ...rest) {
  const [, tag, id, cls] = what.match(/^([a-z0-9-]+)?(?:#([\w-]+))?((?:\.[\w-]+)*)$/i), e = document.createElement(tag || 'div');
  if (id) e.id = id;
  if (cls) e.className = cls.slice(1).replaceAll('.', ' ');
  const a = rest[0];
  if (a && typeof a === 'object' && !(a instanceof Node) && !Array.isArray(a)) {
    rest.shift();
    for (const [k, v] of Object.entries(a)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'style') e.style.cssText = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  e.append(...rest.flat(3).filter((x) => x != null && x !== false));
  return e;
}
export const fill = (e, ...kids) => { e.replaceChildren(...kids.flat(3).filter((x) => x != null && x !== false)); return e; };
export const btn = (text, onclick, cls = '') => h('button.btn' + cls, { type: 'button', onclick }, text);
export const wrap = (...kids) => h('div.wrap', ...kids);
export const part = (...kids) => h('section.part', wrap(...kids));
export const a = (href, text) => h('a', { href, ...(href.startsWith('http') && { target: '_blank', rel: 'noopener' }) }, text);
export const stampClass = (v) => (v === 'LOG FORGED' ? 'FORGED' : ['INTACT', 'ALERT', 'TAMPERED'].includes(v) ? v : 'NONE');
export const stamp = (v) => h('span.stamp.' + stampClass(v), v);
export const code3 = (c) => (c ? c.slice(0, 3) + ' ' + c.slice(3) : '--- ---');
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A row of buttons of which one is pressed.
export function pick(options, value, onpick, label) {
  const e = h('div.pick', { role: 'group', 'aria-label': label }, options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), 'data-v': v, onclick: () => { e.set(v); onpick(v); } }, text)));
  e.set = (v) => { for (const b of e.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
  return e;
}

export const RED = new Set([EV.LID_LIGHT, EV.LID_SWITCH, EV.POWER_LOSS]);

// One record as a line of the log, with its number on an evidence marker.
export function logLine(r, { people, state, fresh, note } = {}) {
  const red = state === 'tamper' || state === 'forged';
  return h('li' + (fresh ? '.new' : ''), h('span.tent' + (red ? '.red' : ''), { style: r.ctr > 99 ? 'font-size:.86rem' : '' }, r.ctr), h('div', h('b', TITLES[r.code] ?? r.event), h('span.d', describe(r, people), note && h('b', ' ' + note))), h('time', timeText(r.time)));
}

let gone;
export function toast(text, ms = 4200) {
  document.querySelector('.toast')?.remove(); clearTimeout(gone);
  const t = h('div.toast', { role: 'status' }, text); document.body.append(t); gone = setTimeout(() => t.remove(), ms);
}

export function save(name, text, type = 'text/plain') {
  const u = URL.createObjectURL(new Blob([text], { type })), l = h('a', { href: u, download: name }); document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}

// Runs an action and shows its error in plain words beside the button.
export function tell(where, fn) {
  return async (...x) => { where.classList.remove('bad'); where.textContent = ''; try { const t = await fn(...x); if (typeof t === 'string') where.textContent = t; } catch (e) { where.classList.add('bad'); where.textContent = e.name === 'NotFoundError' ? 'Nothing was chosen.' : e.message; } };
}
