// One line over time, with a shaded band for the allowed range. Hover or touch
// shows the reading. The same numbers are in the log under the chart.
import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, at, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); e.append(...kids); return e; };
const clock = (t) => new Date(t * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });

function ticks(lo, hi, n) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((x) => x * p).find((x) => x >= raw), out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

// points: [{ t (Unix s), v, bad, text }]
export function lineChart({ points, band, unit, height = 210, label }) {
  const box = h('div.chart'), tip = h('div.tip', { hidden: true });
  const draw = () => {
    const W = Math.max(280, box.clientWidth || 640), H = height, L = 40, R = 14, TOP = 12, B = 26;
    box.replaceChildren(tip);
    if (points.length < 2) return;
    const t0 = points[0].t, t1 = Math.max(points.at(-1).t, t0 + 60), vs = points.map((p) => p.v).concat(band ?? []);
    let lo = Math.min(...vs), hi = Math.max(...vs); const pad = Math.max(0.6, (hi - lo) * 0.12); lo -= pad; hi += pad;
    const X = (t) => L + (t - t0) / (t1 - t0) * (W - L - R), Y = (v) => TOP + (hi - v) / (hi - lo) * (H - TOP - B);
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label });
    if (band) {
      svg.append(s('rect', { x: L, y: Y(band[1]), width: W - L - R, height: Y(band[0]) - Y(band[1]), fill: '#d9f0e4' }));
      const t = s('text', { x: W - R - 6, y: Y(band[1]) + 15, 'text-anchor': 'end', fill: '#06563a' }); t.textContent = `allowed: ${band[0]} to ${band[1]} ${unit}`; svg.append(t);
    }
    for (const v of ticks(lo, hi, 4)) { svg.append(s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: '#d5dae3' })); const t = s('text', { x: L - 7, y: Y(v) + 4, 'text-anchor': 'end' }); t.textContent = v; svg.append(t); }
    const n = Math.max(2, Math.floor((W - L - R) / 110));
    for (let i = 0; i <= n; i++) { const tt = t0 + (t1 - t0) * i / n, t = s('text', { x: X(tt), y: H - 7, 'text-anchor': i === 0 ? 'start' : i === n ? 'end' : 'middle' }); t.textContent = clock(tt); svg.append(t); }
    svg.append(s('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join(''), fill: 'none', stroke: '#2340c8', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    for (const p of points) if (p.bad) svg.append(s('circle', { cx: X(p.t), cy: Y(p.v), r: 5, fill: '#d3122a', stroke: '#fff', 'stroke-width': 2 }));
    const cross = s('line', { y1: TOP, y2: H - B, stroke: '#000', visibility: 'hidden' }), dot = s('circle', { r: 5, fill: '#2340c8', stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' });
    svg.append(cross, dot);
    const move = (e) => {
      const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width, p = points.reduce((a, b) => (Math.abs(X(b.t) - x) < Math.abs(X(a.t) - x) ? b : a));
      for (const [k, v] of [['x1', X(p.t)], ['x2', X(p.t)], ['visibility', 'visible']]) cross.setAttribute(k, v);
      for (const [k, v] of [['cx', X(p.t)], ['cy', Y(p.v)], ['visibility', 'visible']]) dot.setAttribute(k, v);
      tip.hidden = false; tip.textContent = `${clock(p.t)}  ${p.v.toFixed(1)} ${unit}${p.text ? ', ' + p.text : ''}`;
      const k = r.width / W; tip.style.left = Math.max(70, Math.min(r.width - 70, X(p.t) * k)) + 'px'; tip.style.top = Y(p.v) * k + 'px';
    };
    const leave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', leave);
    box.append(svg);
  };
  new ResizeObserver(() => { if (box.clientWidth !== box.w) { box.w = box.clientWidth; draw(); } }).observe(box);
  box.update = (p) => { points = p; draw(); };
  return box;
}
