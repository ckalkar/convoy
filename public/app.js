'use strict';
const $ = id => document.getElementById(id);
const COLORS = ['#ffc72c', '#ff7a59', '#5fd0a5', '#7db7ff', '#d79bff', '#ff9ec7', '#c5e063', '#ffb066', '#7de3e8', '#cfd6de'];
const color = i => COLORS[i % COLORS.length];
const store = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const rid = (n, abc) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => abc[b % abc.length]).join('');
const newCode = () => rid(8, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
const miles = /^en-(US|GB)$|^en$/.test(navigator.language) && /^(America\/(?!Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina)|Europe\/London|Pacific\/Honolulu)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
function far(m) {
  if (miles) { const mi = m / 1609.34; return mi < .19 ? Math.max(50, Math.round(m * 3.281 / 50) * 50) + ' ft' : (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + ' mi'; }
  return m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m < 9950 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + ' km';
}
const spoken = m => far(m).replace(/ m$/, ' metres').replace(' km', ' kilometres').replace(' ft', ' feet').replace(' mi', ' miles');
const mins = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' min' : `${Math.floor(m / 60)} h ${m % 60} min`; };
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const btn = (txt, fn, cls) => { const b = el('button', cls, txt); b.type = 'button'; b.onclick = fn; return b; };
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
const EMERGENCY = [[/^Australia/, '000'], [/Auckland/, '111'], [/Europe\/London|Hong_Kong/, '999'], [/Tokyo/, '119'], [/Shanghai/, '120'], [/Singapore/, '995'],
  [/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit|Anchorage|Boise|Indiana|Kentucky|Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Regina|St_Johns|Mexico_City)|Honolulu/, '911']].find(([r]) => r.test(ZONE))?.[1] || '112';

const S = {
  code: null, key: null, name: '', share: true, id: null, dest: null, stop: null, talker: null, cars: new Map(),
  me: null, route: null, along: 0, target: null, off: 0, follow: true, voice: true, sos: false, sim: false,
  ws: null, open: false, skipped: new Set(), tried: new Set(), wantTalk: false, said: {}, skew: 0,
};
let map, radio = new Radio(slice);

/* ---------- start and join ---------- */
const invited = location.pathname.match(/^\/c\/([A-Za-z0-9]{8})$/)?.[1].toUpperCase();
const saved = store.get('convoy') || {};
let picked = null, near = null;
{ let n = ''; try { n = localStorage.getItem('name') || ''; } catch {} $('name').value = saved.name || n; }
if (invited) {
  $('title').textContent = 'Join the convoy'; $('destbox').hidden = true; $('go').textContent = saved.code === invited ? 'Rejoin' : 'Join';
  $('lead').textContent = 'You will see the shared route and any car that chooses to be visible. No login.';
  if (saved.code === invited) $('share0').checked = saved.share !== false;
}
$('trysim').onclick = () => { $('simrow').hidden = false; $('sim').checked = true; $('trysim').hidden = true; };

function placePicker(input, button, out, choose) {
  let n = 0;
  const go = async () => {
    const q = input.value.trim(); if (!q) return input.focus();
    const k = ++n; choose(null); out.replaceChildren(el('p', 'msg', 'Searching')); button.disabled = true;
    try {
      const list = await searchPlaces(q, near); if (k !== n) return;
      out.replaceChildren(...list.map(p => {
        const b = btn(p.name, () => { for (const x of out.children) x.setAttribute('aria-pressed', x === b); choose(p); }, 'res');
        if (p.sub) b.append(el('small', '', p.sub)); b.setAttribute('aria-pressed', false); return b;
      }));
      if (!list.length) out.replaceChildren(el('p', 'msg', 'Nothing found. Try adding the town, or type coordinates such as 28.6129, 77.2295.'));
      else if (list.length === 1) out.firstChild.click();
    } catch (e) {
      if (k === n) out.replaceChildren(el('p', 'msg', e.message === 'link' ? 'That short link hides its coordinates. Open it, then copy the long address from the browser bar, or type the place name.' : 'Search is not responding. Try again in a moment.'));
    } finally { button.disabled = false; }
  };
  button.onclick = go; input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
}
placePicker($('q'), $('find'), $('results'), p => { picked = p; $('err').textContent = ''; });

$('form').onsubmit = e => {
  e.preventDefault();
  const fail = t => { $('err').textContent = t; };
  if (!$('name').value.trim()) return fail('Enter your name so the others know which car is yours.');
  if (!invited && !picked) return fail($('results').querySelector('.res') ? 'Pick your destination from the results.' : 'Search for your destination first.');
  fail('');
  const same = invited && saved.code === invited;
  S.code = invited || newCode(); S.key = same && saved.key || rid(32, 'abcdefghijklmnopqrstuvwxyz0123456789');
  S.name = $('name').value.trim(); S.share = $('share0').checked; S.dest = invited ? (same ? saved.dest : null) : picked; S.sim = $('sim').checked; S.sos = !!(same && saved.sos);
  try { localStorage.setItem('name', S.name); } catch {}
  radio.unlock(); hush(); speak('');
  $('go').disabled = true; connect();
};
function save() { store.set('convoy', { code: S.code, key: S.key, name: S.name, share: S.share, dest: S.dest, sos: S.sos }); }

/* ---------- connection ---------- */
let retry = 0, timer = 0, ended = false;
function connect() {
  clearTimeout(timer);
  const ws = S.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', room: S.code, key: S.key, name: S.name, share: S.share, sos: S.sos, dest: S.dest }));
  ws.onmessage = e => { if (typeof e.data === 'string') receive(JSON.parse(e.data)); else if (!S.wantTalk) radio.play(e.data); };
  ws.onclose = () => {
    if (S.ws !== ws || ended) return;
    S.open = false; S.talker = null; if (S.wantTalk) endTalk(); if (map) { $('offline').hidden = false; paintTalk(); }
    timer = setTimeout(connect, Math.min(8000, 700 * 2 ** retry++));
    if (!map && retry > 4) { $('err').textContent = 'Cannot reach the server. Still trying.'; }
  };
}
const tell = m => { if (S.ws?.readyState === 1) { S.ws.send(JSON.stringify(m)); return true; } return false; };
function receive(m) {
  if (m.t === 'welcome') { S.id = m.id; S.open = true; retry = 0; $('offline').hidden = true; sent = 0; if (S.me) report(); }
  else if (m.t === 'state') applyState(m);
  else if (m.t === 'pos') { const c = S.cars.get(m.id); if (c) { c.pos = m.pos; S.skew = Date.now() - m.pos.at; if (S.rescue === m.id && c.sos) { retarget(); if (S.route && dist(S.route.ll(S.route.pts.length - 1), c.pos) > 200) plan(true); } paintCars(); } }
  else if (m.t === 'talk') { const was = S.talker; S.talker = m.id; if (m.id && m.id !== S.id) { hush(); radio.beep([[880, .07]]); } else if (!m.id && was && was !== S.id) radio.beep([[600, .07]]); if (!m.id && S.wantTalk && S.granted) { endTalk(); toast('Your turn ended.'); } if (m.id === S.id) S.granted = true; paintTalk(); paintCars(); }
  else if (m.t === 'talkbusy') { endTalk(); radio.beep([[220, .2]]); toast(`${nameOf(m.id)} is talking. Wait for the beep.`); }
  else if (m.t === 'note') toast(m.text);
  else if (m.t === 'error') {
    ended = true; S.ws.close();
    const t = { gone: 'This convoy has ended, or the link is incomplete. Ask for a new link, or start your own from the home page.', full: 'This convoy already has 20 cars.', moved: 'You opened this convoy in another tab. Continue there.', busy: 'The server is full right now. Try again later.' }[m.code] || 'That link does not work.';
    if (map) { $('offline').hidden = false; $('offline').textContent = t; } else { $('err').textContent = t; $('go').disabled = false; ended = false; S.ws = null; }
  }
}
const nameOf = id => S.cars.get(id)?.name || 'Someone';
function applyState(m) {
  S.skew = Date.now() - m.now;
  const before = S.cars, oldStop = S.stop?.id, oldDest = S.dest;
  S.cars = new Map(m.cars.map(c => [c.id, c])); S.dest = m.dest; S.talker = m.talker; S.stop = m.stop;
  const mine = S.cars.get(S.id); if (mine) { S.share = mine.share; S.sos = mine.sos; }
  if (S.rescue && S.cars.has(S.rescue) && !S.cars.get(S.rescue).sos) S.rescue = null;
  save();
  for (const c of S.cars.values()) {
    if (c.id === S.id) continue; const b = before.get(c.id);
    if (c.sos && !b?.sos) { alarm(c); } else if (b?.sos && !c.sos) { toast(`${c.name} is OK now.`); say_(`${c.name} is OK now.`); }
    if (before.size && !b) toast(`${c.name} joined.`);
  }
  if (S.stop && S.stop.id !== oldStop && S.stop.by !== S.id) { radio.beep([[660, .12], [880, .16]]); navigator.vibrate?.(200); say_(`${nameOf(S.stop.by)} suggests ${KINDS[S.stop.kind].a}: ${S.stop.name}.`); }
  if (!S.stop && oldStop) S.tried.clear();
  if (oldDest && (oldDest.lat !== m.dest.lat || oldDest.lng !== m.dest.lng)) { S.route = null; S.target = null; S.main = null; }
  if (!map) startDrive();
  retarget(); paint();
}

/* ---------- driving ---------- */
let sent = 0, watch = null;
function startDrive() {
  $('home').hidden = true; $('drive').hidden = false; history.replaceState(null, '', '/c/' + S.code);
  map = new MiniMap($('map')); map.onmove = () => { S.follow = false; $('follow').hidden = false; };
  if (S.dest) map.view(S.dest.lat, S.dest.lng, 12);
  wake(); S.sim ? simulate() : locate(); setInterval(tick, 5000);
}
let lock; async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !map) return;
  wake(); radio.ctx?.resume?.(); if (!S.sim) locate();
  if (!ended && S.ws?.readyState > 1) { retry = 0; connect(); }
});
function locate() {
  if (!navigator.geolocation) return nav('', 'This browser has no location support.', null);
  if (watch != null) navigator.geolocation.clearWatch(watch);
  watch = navigator.geolocation.watchPosition(p => { const c = p.coords; moved({ lat: c.latitude, lng: c.longitude, acc: c.accuracy, s: c.speed, h: c.heading }); },
    e => { if (e.code === 1) { S.denied = true; nav('', 'Location is blocked. Allow it for this site in your browser settings, then reload.', null); } else if (!S.me) nav('', 'Waiting for a GPS signal', null); },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
async function simulate() {
  const D = S.dest, a = Math.random() * 6.28; let r = null, m = 0;
  nav('', 'Planning a simulated drive', null);
  for (let i = 0; i < 4 && !r; i++) try { r = await fetchRoute({ lat: D.lat + .07 * Math.cos(a + i), lng: D.lng + .1 * Math.sin(a + i) }, D); } catch {}
  if (!r) return nav('', 'Could not plan a simulated drive. Reload to try again.', null);
  setInterval(() => {
    const t = S.route && S.off < 80 && S.target ? S.route : r; if (t !== r) { r = t; m = S.along; }
    if (!S.sos) m = Math.min(r.len, m + 17); const p = r.point(m); moved({ lat: p.lat, lng: p.lng, acc: 5, s: S.sos || m >= r.len ? 0 : 17, h: p.h });
  }, 1000);
}
function moved(p) {
  const old = S.me;
  if (p.h == null || isNaN(p.h) || (p.s != null && p.s < 1)) p.h = old && dist(old, p) > 8 ? bearing(old, p) : old?.h ?? null;
  if (!old) near = p;
  S.me = p;
  if (S.route) {
    const l = S.route.locate(p); S.along = l.along; S.off = l.off;
    S.stray = l.off > Math.max(50, Math.min(150, p.acc || 0)) ? (S.stray || 0) + 1 : 0;
    if (S.stray >= 3) { S.stray = 0; plan(true); }
  }
  if (S.follow) map.view(p.lat, p.lng, old ? map.z : 15);
  if (!S.route) plan();
  guide(); report(); paintCars();
}
const bearing = (a, b) => (Math.atan2((b.lng - a.lng) * Math.cos(a.lat * rad), b.lat - a.lat) / rad + 360) % 360;
let lastSent = null;
function report() {
  const p = S.me; if (!p || !(S.share || S.sos)) return;
  const now = Date.now(); if (now - sent < 2000 || (now - sent < 12000 && lastSent && dist(lastSent, p) < 10)) return;
  if (tell({ t: 'pos', lat: p.lat, lng: p.lng, h: p.h, s: p.s, rem: S.route && S.target === 'dest' ? S.route.len - S.along : null })) { sent = now; lastSent = p; }
}
function tick() { if (S.me) { if (!S.route) plan(); report(); } paintCars(); paintAlerts(); }

/* ---------- route and guidance ---------- */
let planning = 0, planAt = 0, planFail = 0;
const going = () => S.rescue && S.cars.get(S.rescue)?.sos && S.cars.get(S.rescue).pos ? { key: 'sos' + S.rescue, ...S.cars.get(S.rescue).pos, name: S.cars.get(S.rescue).name }
  : S.stop?.yes.includes(S.id) ? { key: S.stop.id, ...S.stop } : S.dest && { key: 'dest', ...S.dest };
function retarget() { const g = going(); if (g && g.key !== S.target) { S.target = g.key; S.route = null; S.along = 0; S.said = {}; planAt = 0; planning++; map.setLine([]); guide(); plan(); } }
async function plan(force) {
  const g = going(); if (!S.me || !g) return;
  const now = Date.now(); if (now - planAt < (planFail ? 15000 : force ? 10000 : 6000)) return; planAt = now;
  const k = ++planning;
  try {
    const r = await fetchRoute(S.me, g, S.me.s > 3 ? S.me.h : null); if (k !== planning) return;
    S.route = r; S.target = g.key; if (g.key === 'dest') S.main = r; S.said = {}; planFail = 0; const l = r.locate(S.me); S.along = l.along; S.off = l.off; map.setLine(r.pts);
    if (force) say_('New route.'); guide(); sent = 0; report();
  } catch { if (k === planning) { planFail++; guide(); } }
}
function nav(d, t, ang) { $('navdist').textContent = d; $('navtext').textContent = t; $('arrow').style.display = ang == null ? 'none' : ''; $('arrow').style.transform = `rotate(${ang || 0}deg)`; }
function guide() {
  const g = going(); if (!g || !S.me) return;
  const r = S.target === g.key ? S.route : null, when = new Date();
  if (!r) { const d = dist(S.me, g); nav(far(d), planFail ? `Directions are not responding. ${g.name} is this way.` : 'Finding the route', planFail ? bearing(S.me, g) : null); $('eta').textContent = far(d); $('etasub').textContent = `Straight line to ${g.name}`; return; }
  const left = r.len - S.along, secs = r.secsLeft(S.along); when.setSeconds(when.getSeconds() + secs);
  $('eta').textContent = `${mins(secs)} · ${far(left)}`; $('etasub').textContent = `${g.name}, around ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  if (left < 60 || dist(S.me, g) < 50) { nav('', `You have reached ${g.name}`, null); if (!S.said.end) { S.said.end = 1; say_(`You have reached ${g.name}.`); } return; }
  const n = r.next(S.along); if (!n) return nav(far(left), `Continue to ${g.name}`, 0);
  const d = n.at - S.along, text = n.type === 'arrive' ? `Arrive at ${g.name}` : n.text; nav(far(d), text, n.ang);
  const v = S.me.s || 10, soon = Math.max(60, v * 7), early = Math.max(350, v * 30), key = n.at;
  if (d < soon && !S.said[key + 'b']) { S.said[key + 'b'] = S.said[key + 'a'] = 1; say_(text); }
  else if (d < early && d > soon + 80 && !S.said[key + 'a']) { S.said[key + 'a'] = 1; say_(`In ${spoken(d)}, ${text[0].toLowerCase() + text.slice(1)}`); }
}
function speak(t) { if (!('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(t); u.lang = 'en'; speechSynthesis.speak(u); }
const hush = () => window.speechSynthesis?.cancel();
const say_ = t => { if (S.voice && !S.wantTalk && !S.talker) speak(t); };

/* ---------- drawing ---------- */
const GLYPH = '<svg viewBox="0 0 24 24"><path d="M12 2l8 19-8-4.500L4 21z" fill="currentColor"/></svg>';
const PIN = c => `<svg viewBox="0 0 38 48"><path d="M19 47S36 30 36 18A17 17 0 002 18c0 12 17 29 17 29z" fill="${c}" stroke="#fff" stroke-width="3"/><circle cx="19" cy="18" r="6" fill="#fff"/></svg>`;
function paint() { paintCars(); paintAlerts(); paintTalk(); paintShare(); }
const age = c => c.pos ? Math.max(0, Date.now() - S.skew - c.pos.at) / 1000 : 0;
const ago = s => s < 90 ? Math.round(s / 10) * 10 + ' s ago' : s < 5400 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
let shown = new Set();
function paintCars() {
  if (!map) return; const live = new Set(), chips = [];
  for (const c of S.cars.values()) {
    const me = c.id === S.id, pos = me ? S.me : c.pos, a = me ? 0 : age(c), old = !me && (a > 40 || !c.online);
    if (pos) {
      live.add(c.id);
      const m = map.mark(c.id, pos.lat, pos.lng, () => { const d = el('div'); d.innerHTML = `<div class="dot">${GLYPH}</div><div class="tag"></div>`; return d; });
      m.className = `car${me ? ' me' : ''}${old ? ' old' : ''}${c.sos ? ' sos' : ''}`; m.style.setProperty('--c', color(c.color));
      m.querySelector('svg').style.transform = `rotate(${pos.h || 0}deg)`; m.querySelector('.tag').textContent = (me ? 'You' : c.name) + (old ? ', ' + ago(a) : '');
    }
    let sub;
    if (me) sub = S.share ? 'Visible to others' : c.sos ? 'Visible during SOS' : 'Hidden';
    else if (!c.share && !c.sos) sub = c.online ? 'Location hidden' : 'Offline'; else if (!pos) sub = c.online ? 'No position yet' : 'Offline';
    else { const d = S.me ? dist(S.me, pos) : null; sub = d == null ? 'On the map' : d < 60 ? 'With you' : far(d) + ' ' + where(c, pos); if (old) sub = `${far(d || 0)} away, ${ago(a)}`; }
    const b = btn(me ? 'You' : c.name, () => { if (pos) { S.follow = me; $('follow').hidden = me; map.view(pos.lat, pos.lng, Math.max(map.z, 14)); } else toast(`${c.name} is not sharing a location.`); }, `chip${c.sos ? ' sos' : ''}${S.talker === c.id ? ' talking' : ''}`);
    const w = el('span', '', b.textContent); b.replaceChildren(w); w.append(el('small', '', S.talker === c.id ? 'Talking' : c.sos ? 'SOS, ' + sub : sub)); b.style.setProperty('--c', color(c.color));
    chips.push([me ? 0 : c.sos ? -1 : 1, b]);
  }
  for (const id of shown) if (!live.has(id)) map.unmark(id); shown = live;
  const box = $('cars'), sc = box.scrollLeft; box.replaceChildren(...chips.sort((a, b) => a[0] - b[0]).map(x => x[1])); box.scrollLeft = sc;
  if (S.dest) map.mark('dest', S.dest.lat, S.dest.lng, () => { const d = el('div', 'pin'); d.innerHTML = PIN('#10151c'); return d; });
  if (S.stop) map.mark('stop', S.stop.lat, S.stop.lng, () => { const d = el('div', 'pin'); d.innerHTML = PIN('#b26a00'); return d; }); else map.unmark('stop');
}
// "ahead" or "behind", judged by distance left to the shared destination.
function where(c, p) { if (!S.route || S.target !== 'dest' || p.rem == null) return 'away'; const d = (S.route.len - S.along) - p.rem; return Math.abs(d) < 60 ? 'away' : d > 0 ? 'ahead' : 'behind'; }
let alertKey = '';
function paintAlerts() {
  if (!map) return; const out = [], key = [];
  const card = (id, cls, title, sub, ...acts) => { const d = el('div', 'alert ' + cls), r = el('div'); d.append(el('b', '', title), el('span', '', sub)); r.append(...acts); d.append(r); out.push(d); key.push(id, title, sub, acts.map(a => a.textContent).join()); };
  const call = () => { const a = el('a', '', `Call ${EMERGENCY}`); a.href = 'tel:' + EMERGENCY; return a; };
  if (S.sos) { const o = [...S.cars.values()].filter(c => c.id !== S.id && c.online).length; card('me', 'red', !S.open ? 'SOS not sent yet' : o ? `SOS sent to ${o} car${o > 1 ? 's' : ''}` : 'No other car is connected', `${S.open ? (S.me ? 'They can see where you are.' : 'Your location is not available yet.') : 'No connection. It will send when you are back online.'} Emergency services are not alerted: call them if you need them.`, call(), btn('I’m OK', () => sos(false))); }
  for (const c of S.cars.values()) if (c.sos && c.id !== S.id) {
    const d = c.pos && S.me ? far(dist(c.pos, S.me)) + ' away' : 'Location not available', a = c.pos && age(c) > 40 ? `, seen ${ago(age(c))}` : '', on = S.rescue === c.id;
    card(c.id, 'red', `${c.name} needs help`, d + a, ...(c.pos ? [btn(on ? 'Stop going there' : 'Go to them', () => { S.rescue = on ? null : c.id; retarget(); paintAlerts(); guide(); })] : []), call());
  }
  if (S.stop && !S.skipped.has(S.stop.id)) {
    const s = S.stop, inn = s.yes.includes(S.id), n = `${s.yes.length} of ${S.cars.size} cars stopping`, h = s.hours ? ` Hours listed: ${s.hours}.` : '', d = S.me ? far(dist(S.me, s)) + ' away. ' : '';
    const quit = () => { S.skipped.add(s.id); tell({ t: 'stopjoin', id: s.id, yes: false }); paintAlerts(); };
    if (inn) card(s.id, '', s.name, `${KINDS[s.kind].label} stop. ${n}.${h}`, ...(s.by === S.id ? [btn('Next one', () => stop(s.kind))] : []), btn('Back to trip', quit));
    else card(s.id, '', `${nameOf(s.by)} suggests ${s.name}`, `${KINDS[s.kind].label} stop, ${d}${n}.${h}`, btn('Join stop', () => tell({ t: 'stopjoin', id: s.id, yes: true }), 'yes'), btn('Keep driving', quit));
  }
  const k = key.join('|'); if (k !== alertKey) { alertKey = k; $('alerts').replaceChildren(...out); }
  for (const b of document.querySelectorAll('[data-kind]')) b.classList.toggle('on', S.stop?.kind === b.dataset.kind && S.stop.yes.includes(S.id));
}
function paintShare() { const b = $('share'); b.setAttribute('aria-pressed', S.share); b.lastElementChild.textContent = S.share ? 'Visible' : 'Hidden'; }
function paintTalk() {
  const b = $('talk'), other = S.talker && S.talker !== S.id; b.className = S.wantTalk ? 'live' : other ? 'busy' : '';
  b.firstChild.textContent = S.wantTalk ? (S.granted ? 'On air' : 'Opening mic') : other ? nameOf(S.talker) : 'Talk';
  b.lastChild.textContent = S.wantTalk ? 'Tap again when done' : other ? 'is talking' : 'Tap to speak to every car';
}
let toastT; function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').className = ''; }, 4500); }

/* ---------- one-tap buttons ---------- */
function slice(buf) { if (S.wantTalk && S.granted && S.ws?.readyState === 1 && S.ws.bufferedAmount < 48000) S.ws.send(buf); }
$('talk').onclick = async () => {
  if (S.wantTalk) return endTalk();
  if (S.talker) return toast(`${nameOf(S.talker)} is talking. Wait for the beep.`);
  if (!S.open) return toast('No connection. Try again when you are back online.');
  hush(); S.wantTalk = true; S.granted = false; paintTalk();
  try { if (await radio.start() && S.wantTalk) { tell({ t: 'talk', on: true }); radio.beep([[1040, .06]]); navigator.vibrate?.(40); } }
  catch (e) { endTalk(); toast(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site in your browser settings.' : 'Could not open the microphone.'); }
};
function endTalk() { radio.stop(); if (S.granted) tell({ t: 'talk', on: false }); S.wantTalk = S.granted = false; paintTalk(); }

let siren; function alarm(c) {
  navigator.vibrate?.([500, 200, 500, 200, 500]); clearInterval(siren); let n = 0;
  const go = () => { if (!S.cars.get(c.id)?.sos || n++ > 2) return clearInterval(siren); radio.beep([[960, .25], [700, .25], [960, .25], [700, .25]]); }; go(); siren = setInterval(go, 2500);
  setTimeout(() => say_(`${c.name} needs help.`), 1200);
}
function sos(on) {
  S.sos = on; const c = S.cars.get(S.id); if (c) c.sos = on; save();
  tell({ t: 'sos', on }); if (on) { sent = 0; lastSent = null; report(); navigator.vibrate?.(300); }
  paint();
}
$('sos').onclick = () => { if (!S.sos) sos(true); };
$('share').onclick = () => {
  S.share = !S.share; const c = S.cars.get(S.id); if (c) c.share = S.share; save(); tell({ t: 'share', on: S.share });
  if (S.share) { sent = 0; lastSent = null; report(); } toast(S.share ? 'The other cars can see you.' : S.sos ? 'You stay visible until you end the SOS.' : 'You are hidden from the other cars.'); paintShare(); paintCars();
};
let looking = false;
async function stop(kind) {
  if (looking) return; if (!S.me) return toast('Waiting for your location first.');
  looking = true; toast(`Looking for the next ${KINDS[kind].generic.toLowerCase()} ahead`);
  try {
    if (S.stop) S.tried.add(S.stop.lat.toFixed(4) + S.stop.lng.toFixed(4));
    // Look along the whole trip, not just the leg to a stop we are already driving to.
    let r = S.target === 'dest' ? S.route : S.main;
    if (!r || r.locate(S.me).off > 300) try { r = S.main = await fetchRoute(S.me, S.dest); } catch { r = null; }
    const p = await nextStop(kind, S.me, r, r ? r.locate(S.me).along : 0, S.tried);
    if (!p) toast(`No ${KINDS[kind].generic.toLowerCase()} found nearby or ahead.`);
    else if (tell({ t: 'stop', stop: { kind, lat: p.lat, lng: p.lng, name: p.name, hours: p.hours } })) toast(`${p.name} suggested to every car.`); else toast('No connection. Try again when you are back online.');
  } catch { toast('Place search is not responding. Try again in a moment.'); } finally { looking = false; }
}
for (const b of document.querySelectorAll('[data-kind]')) b.onclick = () => stop(b.dataset.kind);
$('follow').onclick = () => { S.follow = true; $('follow').hidden = true; if (S.me) map.view(S.me.lat, S.me.lng, 15); };
$('all').onclick = () => { S.follow = false; $('follow').hidden = false; const p = [...S.cars.values()].map(c => c.id === S.id ? S.me : c.pos).filter(Boolean); map.fit(p.length > 1 ? p : [...p, S.dest], 56, 90); };
$('voice').onclick = e => { S.voice = !S.voice; if (!S.voice) hush(); e.target.textContent = S.voice ? 'Voice on' : 'Voice off'; e.target.setAttribute('aria-pressed', S.voice); };
$('invite').onclick = async () => {
  const url = location.origin + '/c/' + S.code;
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Join my convoy', text: `Join my convoy to ${S.dest.name}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Invite link copied. Send it to the other drivers.'); } catch { toast(url); }
};
$('more').onclick = () => { const m = $('menu'); m.hidden = !m.hidden; $('more').setAttribute('aria-expanded', !m.hidden); const g = going(); if (g) $('gmaps').href = `https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lng}&travelmode=driving`; };
$('leave').onclick = () => { ended = true; tell({ t: 'leave' }); try { sessionStorage.removeItem('convoy'); } catch {} setTimeout(() => { location.href = '/'; }, 150); };
$('chdest').onclick = () => { $('menu').hidden = true; $('results2').replaceChildren(); $('q2').value = ''; $('dlg').showModal(); };
placePicker($('q2'), $('find2'), $('results2'), p => { if (p) { near = S.me; tell({ t: 'dest', dest: p }); $('dlg').close(); toast(`Destination changed to ${p.name}.`); } });
