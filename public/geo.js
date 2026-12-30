// Directions, place search and "next stop ahead", all from free OpenStreetMap services with no key or login.
const rad = Math.PI / 180;
function dist(a, b) {
  const x = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
}
async function getJSON(url, opt = {}, ms = 12000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { ...opt, signal: c.signal }); if (!r.ok) throw Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const OSRM = 'https://router.project-osrm.org';

class Route {
  constructor(r) {
    this.pts = r.geometry.coordinates; this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) this.cum.push(this.cum[i - 1] + dist(this.ll(i - 1), this.ll(i)));
    this.len = this.cum[this.cum.length - 1];
    const k = r.distance ? this.len / r.distance : 1; let at = 0, sec = 0;
    this.steps = r.legs.flatMap(l => l.steps).map(s => { const o = { ...say(s), at, sec, type: s.maneuver.type }; at += s.distance * k; sec += s.duration; return o; });
    this.secs = sec;
  }
  ll(i) { return { lat: this.pts[i][1], lng: this.pts[i][0] }; }
  // Nearest point on the line: how far along it is, and how far off it p is.
  locate(p) {
    const kx = 111320 * Math.cos(p.lat * rad), ky = 110574; let best = { off: Infinity, along: 0 };
    for (let i = 1; i < this.pts.length; i++) {
      const ax = (this.pts[i - 1][0] - p.lng) * kx, ay = (this.pts[i - 1][1] - p.lat) * ky, bx = (this.pts[i][0] - p.lng) * kx, by = (this.pts[i][1] - p.lat) * ky;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      const off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < best.off) best = { off, along: this.cum[i - 1] + t * (this.cum[i] - this.cum[i - 1]) };
    }
    return best;
  }
  point(m) {
    m = Math.max(0, Math.min(this.len, m)); let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const k = (lo + hi) >> 1; if (this.cum[k] <= m) lo = k; else hi = k; }
    const t = (m - this.cum[lo]) / ((this.cum[hi] - this.cum[lo]) || 1), a = this.pts[lo], b = this.pts[hi];
    return { lat: a[1] + t * (b[1] - a[1]), lng: a[0] + t * (b[0] - a[0]), h: (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * rad), b[1] - a[1]) / rad + 360) % 360 };
  }
  secsLeft(along) {
    let i = this.steps.length - 1; while (i > 0 && this.steps[i].at > along) i--;
    const s = this.steps[i], e = this.steps[i + 1] || { at: this.len, sec: this.secs };
    return Math.max(0, this.secs - s.sec - (e.sec - s.sec) * Math.min(1, (along - s.at) / ((e.at - s.at) || 1)));
  }
  next(along) { return this.steps.find(s => s.text && s.at > along + 8); }
}
const TURN = { 'uturn': 180, 'sharp right': 135, 'right': 90, 'slight right': 45, 'straight': 0, 'slight left': -45, 'left': -90, 'sharp left': -135 };
function say(s) {
  const { type, modifier: m = 'straight', exit } = s.maneuver, road = s.name || s.ref || '', onto = road ? ' onto ' + road : '';
  const side = m.includes('left') ? 'left' : m.includes('right') ? 'right' : '', ang = TURN[m] ?? 0;
  const turn = m === 'uturn' ? 'Make a U-turn' : m === 'straight' ? 'Continue straight' : m.startsWith('s') ? `${m[0].toUpperCase() + m.slice(1)}` : `Turn ${m}`;
  const o = (text, a = ang) => ({ text, ang: a });
  switch (type) {
    case 'depart': case 'new name': case 'notification': case 'exit roundabout': case 'exit rotary': return o('');
    case 'arrive': return { text: 'Arrive', ang: null };
    case 'roundabout': case 'rotary': return o(`At the roundabout, take exit ${exit || 1}${onto}`);
    case 'on ramp': return o(`Take the ramp${side ? ' on the ' + side : ''}${onto}`);
    case 'off ramp': return o(`Take the exit${side ? ' on the ' + side : ''}${s.destinations ? ' towards ' + s.destinations.replace(/^[^:]*: /, '') : onto}`);
    case 'fork': return o(side ? `Keep ${side}${onto}` : `Continue straight${onto}`);
    case 'merge': return o(`Merge${side ? ' ' + side : ''}${onto}`);
    case 'continue': return m === 'straight' ? o('') : o(turn + onto);
    default: return o(turn + onto);
  }
}
async function fetchRoute(a, b, heading) {
  // Prefer setting off the way the car already faces, so a re-route doesn't begin with a U-turn.
  const q = `${OSRM}/route/v1/driving/${a.lng.toFixed(5)},${a.lat.toFixed(5)};${b.lng.toFixed(5)},${b.lat.toFixed(5)}?overview=full&geometries=geojson&steps=true`;
  const load = async u => { const j = await getJSON(u); if (j.code !== 'Ok') throw Error(j.code); return new Route(j.routes[0]); };
  if (heading == null) return load(q);
  try { return await load(`${q}&bearings=${Math.round(heading) % 360},60;`); } catch { return load(q); }
}

// "51.5, -0.12", or a full Google Maps link that carries coordinates.
function parsePlace(s) {
  let t = s; try { t = decodeURIComponent(s); } catch {}
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|destination|ll)=(-?\d+\.?\d*),\s*(-?\d+\.?\d*)/) || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/^\s*(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)\s*$/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2]; if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const n = t.match(/\/place\/([^/@]+)/);
  return { lat, lng, name: n ? n[1].replace(/\+/g, ' ') : `${lat.toFixed(4)}, ${lng.toFixed(4)}` };
}
async function searchPlaces(q, near) {
  const hit = parsePlace(q); if (hit) return [hit];
  if (/^https?:/.test(q)) throw Error('link');
  try {
    const box = near ? `&viewbox=${near.lng - 1},${near.lat + 1},${near.lng + 1},${near.lat - 1}` : '';
    const j = await getJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}${box}`);
    return j.map(r => { const p = r.display_name.split(', '); return { lat: +r.lat, lng: +r.lon, name: r.name || p[0], sub: p.slice(1).join(', ') }; });
  } catch {
    const j = await getJSON(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q)}${near ? `&lat=${near.lat}&lon=${near.lng}` : ''}`);
    return j.features.map(f => { const p = f.properties; return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], name: p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || q, sub: [p.street, p.city, p.state, p.country].filter(Boolean).join(', ') }; });
  }
}

const KINDS = {
  food: { label: 'Food', a: 'a food stop', generic: 'Restaurant', q: ['[amenity~"^(restaurant|fast_food)$"]'], nom: 'restaurant' },
  fuel: { label: 'Fuel', a: 'a fuel stop', generic: 'Fuel station', q: ['[amenity=fuel]'], nom: 'fuel' },
  wc: { label: 'Washroom', a: 'a washroom stop', generic: 'Public washroom', q: ['[amenity=toilets][access!~"^(private|no)$"]', '[highway~"^(rest_area|services)$"]', '[amenity=fuel][toilets=yes]'], nom: 'toilets' },
};
async function poisNear(kind, line, r) {
  const K = KINDS[kind], around = `(around:${r},${line.map(p => p.lat.toFixed(4) + ',' + p.lng.toFixed(4)).join(',')})`;
  const body = 'data=' + encodeURIComponent(`[out:json][timeout:15];(${K.q.map(f => `nwr${f}${around};`).join('')});out center 200;`);
  for (const host of ['https://overpass.private.coffee', 'https://overpass-api.de']) try {
    const j = await getJSON(host + '/api/interpreter', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 14000);
    if (j.remark && !j.elements.length) throw Error(j.remark);
    return j.elements.map(e => ({ lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, name: e.tags?.name || e.tags?.brand || K.generic, hours: e.tags?.opening_hours || '' })).filter(p => p.lat != null);
  } catch {}
  const la = line.map(p => p.lat), lo = line.map(p => p.lng), m = r / 100000;
  const j = await getJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=40&bounded=1&amenity=${K.nom}&viewbox=${Math.min(...lo) - m},${Math.max(...la) + m},${Math.max(...lo) + m},${Math.min(...la) - m}`);
  return j.map(e => ({ lat: +e.lat, lng: +e.lon, name: e.name || K.generic, hours: '' }));
}
// The next place of this kind ahead on the route, or the nearest one if there is no route yet.
async function nextStop(kind, me, route, along, skip) {
  const seen = p => skip.has(p.lat.toFixed(4) + p.lng.toFixed(4));
  let list = [];
  if (route) {
    for (const [from, to, gap, r] of [[0, 25000, 500, 600], [25000, 90000, 1300, 1000]]) {
      if (along + from >= route.len) break;
      const line = []; for (let m = along + from; m <= Math.min(route.len, along + to); m += gap) line.push(route.point(m));
      const last = route.point(Math.min(route.len, along + to)); line.push(last);
      list = (await poisNear(kind, line, r)).map(p => ({ ...p, ...route.locate(p) }))
        .filter(p => !seen(p) && p.along > along + 250 && p.off < r + 200).sort((a, b) => a.along - b.along);
      if (list.length) break;
    }
  }
  if (!list.length) for (const r of [3000, 15000]) {
    list = (await poisNear(kind, [me], r)).filter(p => !seen(p) && dist(me, p) < r * 1.5).sort((a, b) => dist(me, a) - dist(me, b));
    if (list.length) break;
  }
  if (!list.length) return null;
  list = list.slice(0, 5);
  // Compare real driving distance, so a place on the far carriageway doesn't win.
  try {
    const j = await getJSON(`${OSRM}/table/v1/driving/${[me, ...list].map(p => p.lng.toFixed(5) + ',' + p.lat.toFixed(5)).join(';')}?sources=0&annotations=duration`, {}, 6000);
    const d = j.durations[0].slice(1); list = list.map((p, i) => ({ ...p, d: d[i] ?? Infinity })).sort((a, b) => a.d - b.d);
  } catch {}
  return list[0];
}
