// The 3D view of the box. The shapes come from the same CAD model as the print
// files (tools/box_mesh.py), the wires from its building steps. One stage is
// shared by all pages and follows the seal: display, LED, lid and falls.
import * as T from '../../vendor/three.js';
import { drawOled } from './oled.js';

const DATA = new URL('../../data/', import.meta.url), IMG = new URL('../../img/', import.meta.url);
const HINGE = [0, 144.8, 54], OPEN = 1.815;                 // 104 degrees
const METAL = new Set(['#c9ced4', '#d8dce0', '#b6bbc2', '#d9b25a']);

export const NETS = [
  { id: '3v3', name: '3.3 V', color: '#d3122a' }, { id: 'gnd', name: 'GND', color: '#1b1d20' }, { id: 'sda', name: 'SDA, GPIO 21', color: '#1f66d6' },
  { id: 'scl', name: 'SCL, GPIO 22', color: '#f0b400' }, { id: 'lid', name: 'Lid switch, GPIO 33', color: '#1f9d55' }, { id: 'buz', name: 'Buzzer, GPIO 25', color: '#8b46c7' },
  { id: 'led', name: 'LED, GPIO 2', color: '#f07b1a' }, { id: 'bat', name: 'Battery, 3.7 V and 5 V', color: '#a3001b' },
];

export const PARTS = {
  esp32: { name: 'ESP32 board', role: 'The brain. It reads the sensors, signs every event, keeps the keys and the log, and talks over Wi-Fi and Bluetooth.', link: 'NodeMCU-32S with 38 pins' },
  motion: { name: 'Motion sensor MPU6050', role: 'Finds knocks above 3 g, falls and their height, and leaning beyond 45°.', link: 'I²C address 0x69, because AD0 goes to 3.3 V' },
  heat: { name: 'Temperature sensor BMP180', role: 'Reports when the box is outside 2 to 8 °C for more than a minute.', link: 'I²C address 0x77' },
  light: { name: 'Light sensor APDS9960', role: 'A closed box is dark. More than 5 lux inside means that somebody opened it.', link: 'I²C address 0x39' },
  oled: { name: 'Screen', role: 'Shows INTACT, ALERT or TAMPERED and the 6-digit code through the window in the front.', link: 'SSD1306. With 4 pins: I²C address 0x3C. With 7 pins: SPI' },
  lid_switch: { name: 'Lid switch', role: 'A screw in the lid holds its lever down. The moment the lid lifts, it opens. It works in the dark too.', link: 'GPIO 33 and GND' },
  buzzer: { name: 'Buzzer', role: 'One beep for rough handling, three for an opening.', link: 'GPIO 25' },
  led: { name: 'LED', role: 'Steady while the seal is watching, blinking after an alarm.', link: 'GPIO 2 through 220 Ω' },
  battery: { name: 'Battery', role: 'Keeps the seal awake on the road. Pulling it out is noticed too: the seal signs a power-loss record when it wakes up again.', link: '3.7 V, 1000 mAh, with a fuse in its red wire' },
  charger: { name: 'Charger TP4056', role: 'Charges the battery over USB-C. Only with the power switch off and the lid open.', link: 'R3 changed to 2.4 kΩ, so it charges with 0.5 A' },
  power: { name: 'Power switch', role: 'Cuts the battery off for charging, travelling and storage.', link: 'Between the charger and the booster' },
  booster: { name: 'Booster MT3608', role: 'Lifts the battery voltage to 5 V for the ESP32.', link: 'Set it to 5.0 V before you connect the ESP32' },
};
export const ORDER = Object.keys(PARTS);

// Laid out on a table: position in mm (the breadboard's middle is 0, 0) and a turn about x.
const TABLE = {
  breadboard: [0, 0, 0], esp32: [-12.7, 0, 9], buzzer: [64, 3.2, 9.1], heat: [6, 58, 8.8], motion: [36, 58, 8.8], light: [68, 58, 8.8],
  oled: [44, -72, 11.4], led: [78, -52, 12.2], lid_switch: [-104, 10, 8.4], lever: [-108.8, 7.1, 14.3], charger: [-44, 84, 0.4], power: [-86, 60, 13.2], booster: [-96, 88, 0.4], battery: [-20, 104, 6.2, -Math.PI / 2],
};
const HIDE_ON_TABLE = ['body', 'lid', 'strap', 'pins[0]', 'pins[1]', 'bar', 'plug', 'cable_plug', 'bar_screws[0]', 'bar_screws[1]', 'bar_screws[2]', 'press_screw', 'tubes[0]', 'tubes[1]', 'tubes[2]'];
const SHELL = ['body', 'lid', 'strap', 'plug'];

// The way a wire leaves each part, in the part's own axes: in the box, and on the table.
const EXIT = {
  breadboard: [[0, 0, 1], [0, 0, 1]], motion: [[0, 0, -1], [0, -1, 0.15]], heat: [[0, 0, -1], [0, -1, 0.15]], light: [[0, 0, -1], [0, -1, 0.15]], oled: [[0, -0.5, -1], [0, 1, 0.1]], led: [[0, -0.3, -1], [0, 1, 0.1]],
  buzzer: [[0.25, 0, 1], [1, 0, 0.4]], battery: [[0, -1, 0.4], [0, 0.6, 1]], charger: [[0, 0, -1], [1, 0, 0.5]], power: [[0, -0.3, -1], [0, -1, 0.1]], booster: [[0, 0, 1], [0, 0, 1]], lid_switch: [[0, -0.5, -1], [0, -1, 0.1]],
};

const VIEWS = {                                               // camera and target, in cm
  hero: [[17, 15, 35], [0, 3.6, 0.2]], open: [[15, 24, 43], [0, 7.4, -1.6]], inside: [[4, 27, 21], [0, 3, -0.6]], front: [[0, 8, 40], [0, 3.6, 0]],
  glass: [[15, 19, 29], [0, 3, 0]], table: [[2, 34, 26], [-0.6, 0, -1.2]],
};

const mat = (color, o = {}) => new T.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o });
const V3 = T.Vector3, easeOut = (x) => 1 - (1 - x) ** 3;

async function load() {
  const r = await fetch(new URL('box.bin.gz', DATA));
  if (!r.ok) throw new Error('The 3D model could not be loaded.');
  const raw = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), n = new DataView(raw).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 8, n))), at = 8 + n;
  return { bodies: head.bodies, raw, at, wires: await (await fetch(new URL('wires.json', DATA))).json() };
}

function canvasTexture(w, h, px, draw) {
  const c = document.createElement('canvas'); c.width = w * px; c.height = h * px;
  draw(c.getContext('2d'), w * px, h * px, px);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const write = (g, s, x, y, size, o = {}) => { g.fillStyle = o.color ?? '#000'; g.font = `${o.italic ? 'italic ' : ''}${o.weight ?? 700} ${size}px ${o.font ?? 'Archivo, Arial, sans-serif'}`; g.textAlign = o.align ?? 'left'; g.textBaseline = 'alphabetic'; g.fillText(s, x, y); };

export class Stage extends EventTarget {
  static async create() { const s = new Stage(await load()); await document.fonts?.load('700 20px Archivo').catch(() => {}); s.paper(); return s; }

  constructor(data) {
    super();
    const r = this.r = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
    r.toneMapping = T.NeutralToneMapping; r.toneMappingExposure = 1;
    this.el = document.createElement('div'); this.el.className = 'stage';
    this.canvas = r.domElement; this.pins = document.createElement('div'); this.pins.className = 'stage-pins'; this.el.append(this.canvas, this.pins);
    this.canvas.setAttribute('role', 'img'); this.canvas.setAttribute('aria-label', '3D model of the SealSense evidence box');
    const s = this.scene = new T.Scene(), pm = new T.PMREMGenerator(r);
    s.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.5; pm.dispose();
    this.cam = new T.PerspectiveCamera(28, 1, 1, 300);
    this.ctl = new T.OrbitControls(this.cam, this.canvas);
    Object.assign(this.ctl, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 14, maxDistance: 110, maxPolarAngle: Math.PI * 0.495 });
    this.ctl.addEventListener('change', () => this.touch());
    const sun = new T.DirectionalLight(0xffffff, 1.75); sun.position.set(-13, 26, 15); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 80 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.025; sun.shadow.radius = 4;
    const fill = new T.DirectionalLight(0xffffff, 0.45); fill.position.set(14, 9, 22);
    s.add(sun, fill, new T.HemisphereLight(0xffffff, 0xb9bdc6, 0.4));
    const floor = new T.Mesh(new T.PlaneGeometry(300, 300), new T.ShadowMaterial({ opacity: 0.3 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; s.add(floor);

    this.body = new T.Group(); s.add(this.body);              // everything that falls and leans
    this.box = new T.Group(); this.box.rotation.x = -Math.PI / 2; this.box.scale.setScalar(0.1); this.box.position.z = 7; this.body.add(this.box);   // mm with z up, as in the CAD model
    this.oled = document.createElement('canvas'); this.oled.width = 512; this.oled.height = 256;
    this.oledTex = new T.CanvasTexture(this.oled); this.oledTex.colorSpace = T.SRGBColorSpace;
    this.mats = new Map(); this.b = {}; this.apart = this.apartWant = 0; this.nets = null; this.mode = 'closed'; this.selected = null;
    this.build(data);
    this.lidAngle = this.lidWant = 0; this.fall = null; this.lean = this.leanWant = 0; this.shake = 0; this.led = 'off'; this.status = null;
    this.t = performance.now(); this.dirty = 3; this.loop = this.loop.bind(this);
    this.canvas.addEventListener('pointerdown', (e) => { this.down = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', (e) => { if (this.down && Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) < 6) this.pick(e); });
    new ResizeObserver(() => this.size()).observe(this.el);
    document.addEventListener('visibilitychange', () => this.touch());
  }

  // ---------------------------------------------------------------- shapes
  colour(c, name) {
    const shell = SHELL.includes(name), key = shell ? 'shell' + c : name === 'led' && c === '#e8322a' ? 'glow' : c;
    if (!this.mats.has(key)) {
      const m = key === 'glow' ? new T.MeshStandardMaterial({ color: 0xc4121c, emissive: 0xff1c10, emissiveIntensity: 0, roughness: 0.3 })
        : METAL.has(c) ? mat(c, { metalness: 0.85, roughness: 0.34 }) : mat(c, { roughness: shell ? 0.48 : 0.6 });
      m.userData.shell = shell; this.mats.set(key, m);
    }
    return this.mats.get(key);
  }

  build({ bodies, raw, at, wires }) {
    const geo = {}, lid = this.lid = new T.Group(); lid.position.set(...HINGE); this.box.add(lid);
    const onLid = new Set(['lid', 'strap', 'press_screw']);
    for (const d of bodies) {
      const from = d.same ? bodies.find((x) => x.name === d.same) : d;
      if (!geo[from.name]) {
        const g = geo[from.name] = new T.BufferGeometry(), p16 = new Int16Array(raw, at + from.pos, from.verts * 3), pos = new Float32Array(p16.length);
        for (let i = 0; i < p16.length; i++) pos[i] = p16[i] / 100;
        const n8 = new Int8Array(raw, at + from.nor, from.verts * 4), nor = new Int8Array(from.verts * 3);
        for (let i = 0; i < from.verts; i++) { nor[3 * i] = n8[4 * i]; nor[3 * i + 1] = n8[4 * i + 1]; nor[3 * i + 2] = n8[4 * i + 2]; }
        g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3, true)); g.setIndex(new T.BufferAttribute(new Uint16Array(raw, at + from.idx, from.count), 1));
        from.groups.forEach(([, a, n], i) => g.addGroup(a, n, i));
      }
      const m = new T.Mesh(geo[from.name], from.groups.map(([c]) => this.colour(c, d.name))); m.name = d.name; m.castShadow = m.receiveShadow = true;
      const M = new T.Matrix4().fromArray(d.matrix); if (onLid.has(d.name)) M.premultiply(new T.Matrix4().makeTranslation(-HINGE[0], -HINGE[1], -HINGE[2]));
      M.decompose(m.position, m.quaternion, m.scale);
      m.userData.home = { p: m.position.clone(), q: m.quaternion.clone() };
      (onLid.has(d.name) ? lid : this.box).add(m); this.b[d.name] = m;
    }
    for (const k of ORDER) for (const n of k === 'lid_switch' ? ['lid_switch', 'lever'] : [k]) this.b[n].userData.part = k;
    // the picture on the display
    const pic = new T.Mesh(new T.PlaneGeometry(21.8, 10.9), new T.MeshBasicMaterial({ map: this.oledTex, toneMapped: false })); pic.position.set(0, 15.6, 0.08); pic.userData.part = 'oled'; this.b.oled.add(pic);
    this.glow = this.mats.get('glow');
    this.wireDefs = wires; this.wires = new T.Group(); this.box.add(this.wires);
    this.wireMats = Object.fromEntries(NETS.map((n) => [n.id, mat(n.color, { roughness: 0.45 })])); this.dim = mat(0xaab2bf, { transparent: true, opacity: 0.16 });
    // numbers beside the parts, as buttons over the picture
    this.tags = ORDER.map((k, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = i + 1; b.title = PARTS[k].name; b.setAttribute('aria-label', PARTS[k].name); b.onclick = () => this.dispatchEvent(new CustomEvent('pick', { detail: k })); this.pins.append(b); return { k, b }; });
    this.pins.hidden = true;
    this.place();
  }

  // The evidence label on the front and the card in the lid are pictures.
  paper() {
    const label = canvasTexture(56, 39, 18, (g, w, h, k) => {
      const put = (t, x, y, size, o) => write(g, t, x * k, y * k, size * k, o);
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); put('Evidence', 3, 9.2, 7.6, { weight: 760 });
      for (const y of [10.8, 17.6, 24.4, 31.2]) { g.fillStyle = '#000'; g.fillRect(3 * k, y * k, 50 * k, 0.4 * k); }
      [['Case number', 'SS/2027/0017'], ['Contents', '3 sample tubes'], ['Sealed by', 'ByteForge, Lab 2']].forEach(([n, v], i) => { put(n, 3, 16 + 6.8 * i, 2.7, { weight: 600 }); put(v, 21, 16 + 6.8 * i, 3.8, { color: '#2340c8', weight: 500, italic: true, font: 'Georgia, serif' }); });
      put('Do not open. This box keeps a log.', 3, 35.6, 2.7);
    });
    const a = 18 * Math.PI / 180, lab = this.label = new T.Mesh(new T.PlaneGeometry(56, 39), mat(0xffffff, { map: label, roughness: 0.8 }));
    lab.position.set(-53, 24.5 * Math.sin(a) + 0.2 * Math.cos(a), 6 + 24.5 * Math.cos(a) - 0.2 * Math.sin(a)); lab.rotation.x = Math.PI / 2 - a; lab.receiveShadow = true; this.box.add(lab);
    const tex = new T.TextureLoader().load(new URL('lid-card.webp', IMG).href, () => this.touch()); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
    const card = this.card = new T.Mesh(new T.PlaneGeometry(158, 92), mat(0xffffff, { map: tex, roughness: 0.85 }));
    card.position.set(0 - HINGE[0], 78 - HINGE[1], 65.35 - HINGE[2]); card.rotation.x = Math.PI; this.lid.add(card);
    this.setMode(this.mode, true); this.touch();
  }

  // Put every part between "in the box" and "on the table", then draw the wires.
  place() {
    const a = this.apart, L = T.MathUtils.lerp, q = new T.Quaternion(), X = new V3(1, 0, 0);
    for (const [k, t] of Object.entries(TABLE)) {
      const m = this.b[k], h = m.userData.home; q.setFromAxisAngle(X, t[3] ?? 0);
      m.position.set(L(h.p.x, t[0], a), L(h.p.y, t[1] + 62, a), L(h.p.z, t[2], a) + Math.sin(a * Math.PI) * 24); m.quaternion.copy(h.q).slerp(q, a);
    }
    for (const w of this.wires.children) w.geometry.dispose();
    this.wires.clear();
    const seen = {};
    const end = (k, p) => { const m = this.b[k]; m.updateMatrix(); const [d0, d1] = EXIT[k] ?? EXIT.breadboard, d = new V3(...d0).lerp(new V3(...d1), a); if (k === 'booster') d.x += Math.sign(p[0]) * 0.8; d.normalize().applyQuaternion(m.quaternion); return [new V3(...p).applyMatrix4(m.matrix), d]; };
    this.wireDefs.forEach(([net, ka, pa, kb, pb], i) => {
      const [p, dp] = end(ka, pa), [s, ds] = end(kb, pb), far = p.distanceTo(s), n = (seen[ka] = (seen[ka] ?? 0) + 1), fan = (n % 5) * 2.2, inBox = 1 - a;
      const c1 = p.clone().addScaledVector(dp, Math.min(18, 6 + far * 0.16)), c2 = s.clone().addScaledVector(ds, Math.min(16, 7 + far * 0.12) + fan * (0.6 + 0.5 * a)), mid = c1.clone().lerp(c2, 0.5);
      if (ka === 'breadboard') mid.z = Math.max(c1.z, c2.z) + 2 + fan; else mid.z += a * (3 + fan) - inBox * 1.5;
      const curve = new T.CatmullRomCurve3([p, c1, mid, c2, s], false, 'centripetal'), t = new T.Mesh(new T.TubeGeometry(curve, 30, net === 'bat' || ka === 'charger' || ka === 'booster' ? 0.75 : 0.7, 6), this.wireMats[net]);
      t.userData = { net, ends: [ka, kb], i }; t.castShadow = true; this.wires.add(t);
    });
    this.paintWires(); this.touch();
  }

  // closed, open, glass (see through) or table (parts only)
  setMode(mode, now = false) {
    const table = mode === 'table', glass = mode === 'glass';
    this.mode = mode;
    for (const m of this.mats.values()) if (m.userData.shell) { Object.assign(m, { transparent: glass, opacity: glass ? 0.12 : 1, depthWrite: !glass }); m.needsUpdate = true; }
    for (const n of HIDE_ON_TABLE) this.b[n].visible = !table;
    for (const n of ['tubes[0]', 'tubes[1]', 'tubes[2]', 'cable_plug']) this.b[n].visible = !table && !glass;
    for (const n of SHELL) this.b[n].castShadow = !glass;
    if (this.label) this.label.visible = this.card.visible = !table && !glass;
    this.setLid(mode === 'open'); this.apartWant = table ? 1 : 0;
    this.pins.hidden = mode === 'closed' || !this.numbers;
    if (now) { this.apart = this.apartWant; this.lidAngle = this.lidWant; this.place(); }
    this.touch();
  }
  // With the lid open, only the parts that can be seen from above get a number.
  shown(k) { return this.mode !== 'open' || !['esp32', 'buzzer', 'battery', 'booster'].includes(k); }
  setNumbers(on) { this.numbers = on; this.pins.hidden = !on || this.mode === 'closed'; this.touch(); }

  // ---------------------------------------------------------------- what the pages use
  attach(el, view = 'hero') { if (this.el.parentNode !== el) el.prepend(this.el); this.view = view; this.size(); this.look(view, true); this.start(); }
  detach() { this.el.remove(); this.running = false; }
  look(name, now = false) {
    const V = VIEWS[name], far = Math.max(1, 1.28 / this.cam.aspect), target = new V3(...V[1]), pos = new V3(...V[0]).sub(target).multiplyScalar(far).add(target);
    this.view = name;
    if (now) { this.cam.position.copy(pos); this.ctl.target.copy(target); this.ctl.update(); this.flight = null; } else this.flight = { t: 0, p0: this.cam.position.clone(), q0: this.ctl.target.clone(), p1: pos, q1: target };
    this.touch();
  }
  setLid(open) { this.lidWant = open ? OPEN : 0; this.touch(); }
  drop(cm, ms) { this.fall = { t0: performance.now(), h: cm, ms, spin: Math.random() * 0.1 - 0.05 }; this.touch(); }
  knock() { this.shake = 1; this.touch(); }
  leanTo(deg) { this.leanWant = deg * Math.PI / 180; this.touch(); }
  setLed(mode) { this.led = mode; this.touch(); }
  showNets(ids) { this.nets = ids; this.selected = null; this.paintWires(); }
  select(k) { this.selected = k; this.paintWires(); for (const t of this.tags) t.b.classList.toggle('on', t.k === k); }
  paintWires() {
    for (const w of this.wires.children) { const { net, ends } = w.userData, on = this.selected ? ends.includes(this.selected) : !this.nets || this.nets.includes(net); w.material = on ? this.wireMats[net] : this.dim; }
    this.touch();
  }

  pick(e) {
    const r = this.canvas.getBoundingClientRect(), ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.cam);
    const seen = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const hit = ray.intersectObject(this.box, true).find((h) => seen(h.object) && !h.object.userData.net && !(this.mode === 'glass' && SHELL.includes(h.object.name)));
    this.dispatchEvent(new CustomEvent('pick', { detail: hit?.object.userData.part ?? null }));
    if (hit && ['lid', 'strap'].includes(hit.object.name)) this.dispatchEvent(new Event('lid'));
  }

  // the live state of the seal: what drawOled() needs, plus power
  show(status) {
    const key = JSON.stringify(status, (k, v) => (k === 'noise' ? v?.total : v));
    if (key === this.status) return;
    this.status = key;
    drawOled(this.oled.getContext('2d'), status, { scale: 4, power: status?.power !== false });
    this.oledTex.needsUpdate = true;
    this.setLed(!status || status.power === false || status.st === 'DISARMED' ? 'off' : status.st === 'INTACT' || status.st === 'ARMING' ? 'on' : 'blink');
  }

  // ---------------------------------------------------------------- drawing
  size() {
    const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return;
    const was = this.cam.aspect;
    this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (Math.abs(was - this.cam.aspect) > 0.05 && this.view) this.look(this.view, true);
    this.touch();
  }
  touch() { this.dirty = 3; this.start(); }
  start() { if (!this.running && this.el.isConnected && !document.hidden) { this.running = true; this.t = performance.now(); requestAnimationFrame(this.loop); } }

  loop(now) {
    if (!this.el.isConnected || document.hidden) { this.running = false; return; }
    const dt = Math.min(0.05, (now - this.t) / 1000); this.t = now;
    let busy = false;
    const ease = (v, want, k) => { const d = want - v; if (Math.abs(d) < 0.0015) return want; busy = true; return v + d * (1 - Math.exp(-k * dt)); };
    this.lidAngle = ease(this.lidAngle, this.lidWant, 5.5); this.lid.rotation.x = -this.lidAngle;
    this.lean = ease(this.lean, this.leanWant, 6);
    const ap = this.apart; this.apart = ease(ap, this.apartWant, 4.5); if (this.apart !== ap) this.place();
    const lv = this.b.lever; if (this.apart === 0) { lv.quaternion.copy(lv.userData.home.q); lv.rotateZ(0.375 * Math.min(1, this.lidAngle / 0.1)); }
    let y = 0, rx = 0;
    if (this.fall) {
      const { t0, h, ms, spin } = this.fall, up = 260, t = now - t0, H = Math.min(h, 24); busy = true;
      if (t < up) y = H * easeOut(t / up);                             // lifted quickly, then let go
      else if (t < up + ms) { const s = (t - up) / ms; y = H * (1 - s * s); rx = spin * s * 2; }
      else { const s = (t - up - ms) / 420; if (s >= 1) this.fall = null; else { y = Math.abs(Math.sin(s * Math.PI * 2)) * H * 0.09 * (1 - s) ** 2; rx = spin * 2 * (1 - s); } }
    }
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 2.2); busy = true; }
    const q = this.shake * Math.sin(now * 0.07) * 0.35;
    this.body.position.set(q, y + Math.abs(Math.sin(this.lean)) * 8.8 * 0.98, 0); this.body.rotation.set(rx, 0, -this.lean + q * 0.03);
    if (this.flight) { const f = this.flight; f.t = Math.min(1, f.t + dt / 0.9); const s = f.t * f.t * (3 - 2 * f.t); this.cam.position.lerpVectors(f.p0, f.p1, s); this.ctl.target.lerpVectors(f.q0, f.q1, s); if (f.t === 1) this.flight = null; busy = true; }
    const lit = this.led === 'on' || (this.led === 'blink' && Math.floor(now / 450) % 2); if (this.led === 'blink') busy = true;
    this.glow.emissiveIntensity = lit ? 1.6 : 0;
    if (this.ctl.update()) busy = true;
    if (busy) this.dirty = 2;
    if (this.dirty > 0) { this.dirty--; this.r.render(this.scene, this.cam); if (!this.pins.hidden) this.moveTags(); }
    if (this.dirty > 0 || busy) requestAnimationFrame(this.loop); else this.running = false;
  }

  moveTags() {
    const w = this.el.clientWidth, h = this.el.clientHeight, v = new V3();
    for (const { k, b } of this.tags) {
      b.hidden = !this.shown(k); if (b.hidden) continue;
      const m = this.b[k]; if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      m.geometry.boundingBox.getCenter(v); v.z = m.geometry.boundingBox.max.z;
      if (k === 'battery' && !this.apart) v.set(-14, -6, 12);              // its top is under the bar
      m.localToWorld(v).project(this.cam);
      b.style.transform = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px,${((1 - v.y) / 2 * h).toFixed(1)}px)`;
    }
  }
}
