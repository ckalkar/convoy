// A small slippy map: OpenStreetMap tiles, pan, pinch, wheel zoom, markers and a route line.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE = 256, MINZ = 3, MAXZ = 18;
const merc = (lat, lng) => {
  const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
};
const unmerc = (x, y) => ({ lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI, lng: x * 360 - 180 });

class MiniMap {
  constructor(el) {
    this.el = el; this.c = merc(20, 10); this.z = MINZ; this.tiles = new Map(); this.markers = new Map(); this.lines = [];
    this.pane = el.appendChild(document.createElement('div')); this.pane.className = 'tiles';
    this.cv = el.appendChild(document.createElement('canvas'));
    this.mk = el.appendChild(document.createElement('div')); this.mk.className = 'marks';
    this.onmove = this.ontap = () => {};
    new ResizeObserver(() => { this.w = el.clientWidth; this.h = el.clientHeight; this.draw(); }).observe(el);
    this.w = el.clientWidth; this.h = el.clientHeight;
    this.gestures();
  }
  draw() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
  view(lat, lng, z = this.z) { this.c = merc(lat, lng); this.z = Math.max(MINZ, Math.min(MAXZ, z)); this.draw(); }
  fit(pts, pad = 60, top = 0) {      // top: extra space kept clear for the directions banner
    if (!pts.length) return;
    const m = pts.map(p => merc(p.lat, p.lng)), xs = m.map(p => p[0]), ys = m.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    this.c = [(x0 + x1) / 2, (y0 + y1) / 2];
    const zx = Math.log2(Math.max(40, this.w - 2 * pad) / TILE / Math.max(x1 - x0, 1e-7));
    const zy = Math.log2(Math.max(40, this.h - top - 2 * pad) / TILE / Math.max(y1 - y0, 1e-7));
    this.z = Math.max(MINZ, Math.min(16, zx, zy)); this.c[1] -= top / 2 / (TILE * 2 ** this.z); this.draw();
  }
  px(m) { const k = TILE * 2 ** this.z; return [(m[0] - this.c[0]) * k + this.w / 2, (m[1] - this.c[1]) * k + this.h / 2]; }
  at(x, y) { const k = TILE * 2 ** this.z; return [this.c[0] + (x - this.w / 2) / k, this.c[1] + (y - this.h / 2) / k]; }
  zoomAt(x, y, z) {
    z = Math.max(MINZ, Math.min(MAXZ, z)); const a = this.at(x, y); this.z = z; const b = this.at(x, y);
    this.c = [this.c[0] + a[0] - b[0], this.c[1] + a[1] - b[1]]; this.draw();
  }
  mark(id, lat, lng, make) {
    let m = this.markers.get(id);
    if (!m) { m = { el: this.mk.appendChild(make()) }; this.markers.set(id, m); }
    m.p = merc(lat, lng); this.draw(); return m.el;
  }
  unmark(id) { const m = this.markers.get(id); if (m) { m.el.remove(); this.markers.delete(id); } }
  setLine(pts) { this.lines = pts.map(p => merc(p[1], p[0])); this.draw(); }
  render() {
    if (!this.w || !this.h) return;
    this.c[1] = Math.max(0, Math.min(1, this.c[1]));
    const tz = Math.round(this.z), n = 2 ** tz, need = new Set();
    const a = this.at(0, 0), b = this.at(this.w, this.h);
    for (let x = Math.floor(a[0] * n); x <= Math.floor(b[0] * n); x++)
      for (let y = Math.max(0, Math.floor(a[1] * n)); y <= Math.min(n - 1, Math.floor(b[1] * n)); y++) {
        const k = `${tz}/${x}/${y}`; need.add(k);
        if (!this.tiles.has(k)) {
          const i = new Image(); i.alt = ''; i.draggable = false; i.decoding = 'async'; i.referrerPolicy = 'strict-origin-when-cross-origin';
          const t = { i, z: tz, x, y, ok: false };
          i.onload = () => { t.ok = true; i.style.opacity = 1; this.draw(); };
          i.onerror = () => { t.ok = true; t.bad = true; setTimeout(() => { if (this.tiles.get(k) === t) { i.remove(); this.tiles.delete(k); this.draw(); } }, 8000); };
          i.src = TILE_URL.replace('{z}', tz).replace('{x}', ((x % n) + n) % n).replace('{y}', y);
          this.tiles.set(k, t); this.pane.append(i);
        }
      }
    const ready = [...need].every(k => this.tiles.get(k).ok);
    for (const [k, t] of this.tiles) {
      if (!need.has(k) && (ready || t.z === tz || !t.ok)) { t.i.remove(); this.tiles.delete(k); continue; }
      const m = 2 ** t.z, p = this.px([t.x / m, t.y / m]), s = TILE * 2 ** (this.z - t.z);
      t.i.style.cssText = `opacity:${t.ok && !t.bad ? 1 : 0};z-index:${t.z === tz ? 1 : 0};width:${s + .6}px;height:${s + .6}px;transform:translate(${p[0]}px,${p[1]}px)`;
    }
    const d = devicePixelRatio || 1, cv = this.cv, g = cv.getContext('2d');
    if (cv.width !== Math.round(this.w * d) || cv.height !== Math.round(this.h * d)) { cv.width = Math.round(this.w * d); cv.height = Math.round(this.h * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, this.w, this.h);
    if (this.lines.length > 1) {
      g.beginPath(); let l = null;
      this.lines.forEach((q, i) => {
        const p = this.px(q);
        if (!l) g.moveTo(...p); else if (i < this.lines.length - 1 && Math.abs(p[0] - l[0]) + Math.abs(p[1] - l[1]) < 1.5) return; else g.lineTo(...p);
        l = p;
      });
      g.lineJoin = g.lineCap = 'round';
      g.strokeStyle = '#fff'; g.lineWidth = 11; g.stroke(); g.strokeStyle = '#0a4fa3'; g.lineWidth = 7; g.stroke();
    }
    for (const m of this.markers.values()) { const p = this.px(m.p); m.el.style.transform = `translate(${p[0]}px,${p[1]}px)`; }
  }
  gestures() {
    const el = this.el, ps = new Map(); let moved = 0, pinch = null, t0 = 0;
    const pos = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button,a')) return;
      el.setPointerCapture(e.pointerId); ps.set(e.pointerId, pos(e));
      if (ps.size === 1) { moved = 0; t0 = Date.now(); } else moved = 99;
      pinch = null;
    });
    el.addEventListener('pointermove', e => {
      if (!ps.has(e.pointerId)) return;
      const o = ps.get(e.pointerId), p = pos(e); ps.set(e.pointerId, p);
      if (ps.size === 1) {
        moved += Math.abs(p[0] - o[0]) + Math.abs(p[1] - o[1]); if (moved < 6) return;
        const k = TILE * 2 ** this.z; this.c = [this.c[0] - (p[0] - o[0]) / k, this.c[1] - (p[1] - o[1]) / k];
        this.onmove(); this.draw();
      } else if (ps.size === 2) {
        const [u, v] = [...ps.values()], d = Math.hypot(u[0] - v[0], u[1] - v[1]), mid = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
        if (pinch) {
          const k = TILE * 2 ** this.z; this.c = [this.c[0] - (mid[0] - pinch.mid[0]) / k, this.c[1] - (mid[1] - pinch.mid[1]) / k];
          this.zoomAt(mid[0], mid[1], this.z + Math.log2(d / pinch.d)); this.onmove();
        }
        pinch = { d, mid };
      }
    });
    const up = e => {
      if (!ps.delete(e.pointerId)) return; pinch = null;
      if (e.type === 'pointerup' && !ps.size && moved < 6 && Date.now() - t0 < 500) { const m = this.at(...pos(e)); this.ontap(unmerc(...m)); }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(...pos(e), this.z - Math.max(-1, Math.min(1, e.deltaY / 200))); }, { passive: false });
  }
}
