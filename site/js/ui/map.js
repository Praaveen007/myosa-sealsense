// The map: road line, the box, and an evidence marker where something happened.
import { h, stampClass } from './dom.js';
import { TITLES } from '../core/seal.js';

let L;
async function leaflet() {
  if (!document.querySelector('link[data-map]')) document.head.append(h('link', { rel: 'stylesheet', 'data-map': '', href: new URL('../../vendor/leaflet/leaflet.css', import.meta.url).href }));
  return (L ??= await import('../../vendor/leaflet/leaflet.js'));
}

export class BoxMap {
  static async create(el) { await leaflet(); return new BoxMap(el); }
  constructor(el) {
    const m = this.m = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, zoomSnap: 0.25 });
    m.attributionControl.setPrefix('');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: 'Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
    m.setView([11.26, 77.1], 9);
    m.createPane('towns').style.zIndex = 590;                 // names under the markers
    this.plan = L.polyline([], { color: '#000', weight: 3, dashArray: '2 8', opacity: 0.55 }).addTo(m); this.path = L.polyline([], { color: '#2340c8', weight: 5 }).addTo(m);
    this.marks = L.layerGroup().addTo(m); this.seen = new Map(); this.follow = true;
    m.on('dragstart zoomstart', (e) => { if (!this.moving) this.follow = e.type === 'dragstart' ? false : this.follow; });
    new ResizeObserver(() => m.invalidateSize()).observe(el);
  }

  // The planned road, with the names of both ends (also readable when no map tiles load).
  setPlan(line, from, to) {
    this.plan.setLatLngs(line ?? []); this.ends ??= L.layerGroup().addTo(this.m); this.ends.clearLayers();
    if (!line?.length) return;
    for (const [p, name, direction] of [[line[0], from, 'right'], [line.at(-1), to, 'left']]) if (name) this.ends.addLayer(L.circleMarker(p, { radius: 6, color: '#000', weight: 3, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(name, { permanent: true, direction, offset: [direction === 'right' ? 12 : -12, 0], className: 'town', pane: 'towns' }));
    this.fit(line);
  }
  fit(points) { this.moving = true; this.m.fitBounds(L.latLngBounds(points), { animate: false, paddingTopLeft: [104, 50], paddingBottomRight: [150, 44] }); this.moving = false; }
  clear() { this.marks.clearLayers(); this.seen.clear(); this.path.setLatLngs([]); this.box?.remove(); this.box = null; this.follow = true; this.setPlan(null); }

  // points: signed places in order. here: the newest place, maybe unsigned.
  show(points, here, verdict) {
    this.path.setLatLngs(points.map((p) => [p.lat, p.lon]));
    if (!here) return;
    const at = [here.lat, here.lon];
    if (!this.box) { this.box = L.marker(at, { icon: L.divIcon({ className: '', html: '<div class="boxdot"></div>', iconSize: [0, 0] }), zIndexOffset: 500 }).addTo(this.m); if (!this.plan.getLatLngs().length) this.m.setView(at, 15); } else this.box.setLatLng(at);
    const d = this.box.getElement()?.firstChild; if (d) d.className = 'boxdot ' + stampClass(verdict);
    if (this.follow && !this.m.getBounds().pad(this.plan.getLatLngs().length ? 0 : -0.12).contains(at)) this.m.panTo(at);
  }

  mark(r, place, red) {
    if (this.seen.has(r.ctr) || !place) return;
    const n = [...this.seen.values()].filter((p) => Math.abs(p.lat - place.lat) < 1e-4 && Math.abs(p.lon - place.lon) < 1e-4).length;
    this.seen.set(r.ctr, place);
    const m = L.marker([place.lat, place.lon], { icon: L.divIcon({ className: '', html: `<span class="tent${red ? ' red' : ''}" style="margin-left:${n * 30}px">${r.ctr}</span>`, iconSize: [0, 0] }), zIndexOffset: red ? 400 : 0, title: `#${r.ctr} ${TITLES[r.code] ?? ''}` });
    this.marks.addLayer(m);
  }
}
