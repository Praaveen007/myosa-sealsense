// The frame of the website: tabs, the shared session, and which page is open.
import { Session } from './session.js';
import { Firmware } from './core/firmware.js';
import { DemoSource } from './source.js';
import { h, stampClass, toast } from './ui/dom.js';

const PAGES = [['start', 'Start'], ['track', 'Track'], ['attack', 'Attack it'], ['crypto', 'Cryptography'], ['model', '3D model'], ['build', 'Build it'], ['report', 'Report']];

class App extends EventTarget {
  session = new Session();
  pages = {};
  toast = toast;

  async start() {
    const nav = document.querySelector('.tabs'), main = document.querySelector('main');
    for (const [id, name] of PAGES) nav.append(h('a', { href: '#' + id, 'data-id': id }, name));
    this.main = main;
    this.fw = await Firmware.load(new URL('../wasm/seal.wasm', import.meta.url));
    this.chip();
    for (const e of ['live', 'report', 'reset']) this.session.addEventListener(e, () => this.chip());
    await this.demo();
    addEventListener('hashchange', () => this.open());
    await this.open();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Which seal is everybody looking at?
  async use(make) { const old = this.source; this.source = null; old?.close(); try { this.source = await make(); } catch (e) { if (!this.source) await this.demo(); throw e; } this.changed(); return this.source; }
  async demo(o) {
    this.source?.close(); this.source = null;
    this.source = await DemoSource.create(this, o);
    if (o?.trip) this.source.speed = 0;
    this.source.arm(); this.source.skip(4000);
    this.changed();
    return this.source;
  }
  changed() { this.dispatchEvent(new Event('source')); this.chip(); }
  get state() { const s = this.session; return s.report?.verdict && s.report.verdict !== 'INTACT' ? s.report.verdict : s.live?.st ?? 'INTACT'; }

  chip() {
    const n = document.querySelector('.now'), s = this.state;
    n.replaceChildren(h('span.who', this.source?.label ?? ''), h('b.' + stampClass(s), s));
  }

  // The 3D view is large, so it is loaded when a page first needs it. One is shared.
  stage() { return (this.stageReady ??= import('./ui/stage.js').then((m) => m.Stage.create())); }

  go(id, arg) { this.arg = arg; if (location.hash === '#' + id) this.open(); else location.hash = id; }

  async open() {
    const [id, sub] = (location.hash.slice(1) || 'start').split('/'), known = PAGES.some(([p]) => p === id) ? id : 'start', turn = (this.turn = (this.turn ?? 0) + 1);
    for (const a of document.querySelectorAll('.tabs a')) { if (a.dataset.id === known) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'center' }); } else a.removeAttribute('aria-current'); }
    let page;
    try { page = this.pages[known] ??= await (await import(`./pages/${known}.js`)).default(this); } catch (e) { console.error(e); this.main.replaceChildren(h('div.wrap.part', h('h2', 'This page could not be loaded.'), h('p', 'Check the internet connection and load the page again.'))); return; }
    if (turn !== this.turn) return;                      // another tab was chosen meanwhile
    if (this.current !== page) { this.current?.hide?.(); this.main.replaceChildren(page.el); this.current = page; if (!sub) scrollTo(0, 0); }
    document.title = (known === 'start' ? '' : PAGES.find(([p]) => p === known)[1] + ': ') + 'SealSense, a seal that keeps its own proof';
    page.show?.(this.arg, sub); this.arg = null;
    if (sub) document.getElementById(sub)?.scrollIntoView();
  }
}

const app = new App();
window.sealsense = app;                                  // for tests and for the curious
app.start();
