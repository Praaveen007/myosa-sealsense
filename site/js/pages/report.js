// Report: the blog post for MYOSA, straight from the repository.
import { h, wrap } from '../ui/dom.js';
import { marked } from '../../vendor/marked.js';

export default async function report() {
  const base = new URL('../../../', import.meta.url), r = await fetch(new URL('myosa-sealsense.md', base));
  let md = await r.text(); const head = md.match(/^---\n([\s\S]*?)\n---\n/), title = head?.[1].match(/title: "(.*)"/)?.[1] ?? 'SealSense';
  if (head) md = md.slice(head[0].length);
  md = md.replaceAll('/assets/images/myosa-sealsense/', '').replace(/<!--[\s\S]*?-->/g, '');
  const doc = h('article.doc', h('h1', title), h('div', { html: marked.parse(md) }));
  for (const i of doc.querySelectorAll('img')) { i.loading = 'lazy'; i.src = new URL(i.getAttribute('src'), base).href; i.addEventListener('error', () => { const p = i.closest('p'); (p ?? i).replaceWith(h('p.quiet.small', `Photo to come: ${p?.querySelector('i')?.textContent ?? 'the real box'}`)); }); }
  for (const v of doc.querySelectorAll('video')) { const s = v.querySelector('source'), own = (u) => new URL(u.replace(/^\//, ''), base).href; if (s) s.src = own(s.getAttribute('src')); if (v.poster) v.poster = own(v.getAttribute('poster')); v.addEventListener('error', () => v.replaceWith(h('p.quiet.small', 'The demo video follows when the box is built.')), true); }
  for (const l of doc.querySelectorAll('a[href^=http]')) { l.target = '_blank'; l.rel = 'noopener'; }
  return { el: h('div.page', h('section.part', wrap(doc))) };
}
