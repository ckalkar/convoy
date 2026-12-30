// Convoy server: serves the app and relays live state between cars.
// Everything is held in memory. Nothing is written to disk or logged.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_CARS = 20;
const MAX_ROOMS = 5000;
const ROOM_IDLE_MS = 6 * 3600e3;   // forget a convoy 6 h after the last car disconnects
const CAR_IDLE_MS = 30 * 60e3;     // forget a disconnected car after 30 min
const TALK_MAX_MS = 60e3;          // one turn on the radio
const TALK_SILENT_MS = 4e3;        // free the channel if the talker's phone goes quiet

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const name = p === '/' || /^\/c\/[A-Za-z0-9]{1,12}$/.test(p) ? 'index.html' : p.slice(1);
  if (!/^[\w-]+\.[a-z]+$/.test(name)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(PUBLIC, name), (err, body) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      // Map servers need to see which site is asking, but must never see the convoy code.
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'geolocation=(self), microphone=(self), screen-wake-lock=(self), camera=()',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
});

/** code -> { dest, stop, cars: Map(id -> car), talker, talkSince, talkLast, emptySince } */
const rooms = new Map();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, n);
function place(p) {
  const lat = num(p?.lat, -90, 90), lng = num(p?.lng, -180, 180);
  return lat === null || lng === null ? null : { lat, lng, name: text(p.name, 80) || 'Pinned place' };
}
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function cast(room, m, except) {
  const s = JSON.stringify(m);
  for (const c of room.cars.values()) if (c.ws && c.ws !== except && c.ws.readyState === 1) c.ws.send(s);
}
const visible = c => c.share || c.sos;   // SOS always shows the car's position
const view = c => ({ id: c.id, name: c.name, color: c.color, share: c.share, sos: c.sos, online: !!c.ws, pos: visible(c) ? c.pos : null });
const state = r => ({ t: 'state', now: Date.now(), dest: r.dest, stop: r.stop, talker: r.talker, cars: [...r.cars.values()].map(view) });
const sync = r => cast(r, state(r));

function endTalk(room) {
  if (!room.talker) return;
  room.talker = null;
  cast(room, { t: 'talk', id: null });
}
function dropFromStop(room, id) {
  if (!room.stop) return;
  room.stop.yes = room.stop.yes.filter(x => x !== id);
  if (!room.stop.yes.length) room.stop = null;
}

function hello(ws, m) {
  const code = text(m.room, 12).toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code) || typeof m.key !== 'string' || m.key.length < 16) return send(ws, { t: 'error', code: 'bad' });
  let room = rooms.get(code);
  if (!room) {
    // A new convoy, or one being rebuilt by its cars after the server restarted.
    const dest = place(m.dest);
    if (!dest) return send(ws, { t: 'error', code: 'gone' });
    if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'error', code: 'busy' });
    room = { dest, stop: null, cars: new Map(), talker: null, emptySince: null };
    rooms.set(code, room);
  }
  // The key stays secret between phone and server; other cars only ever see its hash.
  const id = crypto.createHash('sha256').update(m.key).digest('hex').slice(0, 12);
  const name = text(m.name, 20) || 'Driver';
  let car = room.cars.get(id);
  if (!car) {
    for (const old of room.cars.values()) if (!old.ws && !old.sos && old.name === name) { room.cars.delete(old.id); dropFromStop(room, old.id); }
    if (room.cars.size >= MAX_CARS) return send(ws, { t: 'error', code: 'full' });
    const used = new Set([...room.cars.values()].map(c => c.color));
    let color = 0; while (used.has(color)) color++;
    car = { id, color, pos: null, sos: false };
    room.cars.set(id, car);
  } else if (car.ws && car.ws !== ws) { const old = car.ws; car.ws = null; send(old, { t: 'error', code: 'moved' }); old.close(); }
  car.name = name; car.share = !!m.share; car.ws = ws; car.gone = null;
  if (m.sos) car.sos = true;
  if (!visible(car)) car.pos = null;
  room.emptySince = null;
  ws.room = room; ws.car = car;
  send(ws, { t: 'welcome', id });
  sync(room);
}

function onMessage(ws, m) {
  if (m.t === 'hello') { if (!ws.car) hello(ws, m); return; }
  const { room, car } = ws;
  if (!room || car.ws !== ws) return;
  switch (m.t) {
    case 'pos': {
      const lat = num(m.lat, -90, 90), lng = num(m.lng, -180, 180);
      if (lat === null || lng === null || !visible(car)) return;   // never keep a hidden car's position
      car.pos = { lat, lng, h: num(m.h, 0, 360), s: num(m.s, 0, 150), rem: num(m.rem, 0, 5e7), at: Date.now() };
      return cast(room, { t: 'pos', id: car.id, pos: car.pos }, ws);
    }
    case 'share':
      car.share = !!m.on;
      if (!visible(car)) car.pos = null;
      return sync(room);
    case 'dest': {
      const d = place(m.dest);
      if (d) { room.dest = d; cast(room, { t: 'note', text: `${car.name} changed the destination to ${d.name}` }, ws); sync(room); }
      return;
    }
    case 'stop': {
      const s = place(m.stop);
      if (!s || !['food', 'fuel', 'wc'].includes(m.stop.kind)) return;
      room.stop = { ...s, kind: m.stop.kind, hours: text(m.stop.hours, 60), by: car.id, id: crypto.randomUUID(), yes: [car.id] };
      return sync(room);
    }
    case 'stopjoin':
      if (!room.stop || room.stop.id !== m.id) return;
      dropFromStop(room, car.id);
      if (m.yes && room.stop) room.stop.yes.push(car.id);
      return sync(room);
    case 'sos':
      car.sos = !!m.on;
      if (!visible(car)) car.pos = null;
      return sync(room);
    case 'talk':
      if (m.on) {
        if (room.talker && room.talker !== car.id) return send(ws, { t: 'talkbusy', id: room.talker });
        room.talker = car.id; room.talkSince = room.talkLast = Date.now();
        cast(room, { t: 'talk', id: car.id });
      } else if (room.talker === car.id) endTalk(room);
      return;
    case 'leave':
      room.cars.delete(car.id); dropFromStop(room, car.id);
      if (room.talker === car.id) endTalk(room);
      ws.car = ws.room = null;
      if (!room.cars.size) room.emptySince = Date.now();
      sync(room); return ws.close();
  }
}

wss.on('connection', ws => {
  ws.alive = true; ws.budget = 60;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (data, binary) => {
    if (--ws.budget < 0) return;         // simple flood guard, topped up every second
    if (binary) {                        // a slice of walkie-talkie audio
      const { room, car } = ws;
      if (!room || room.talker !== car.id || data.length > 4096) return;
      room.talkLast = Date.now();
      for (const c of room.cars.values())
        if (c.ws && c.ws !== ws && c.ws.readyState === 1 && c.ws.bufferedAmount < 64 * 1024) c.ws.send(data, { binary: true });
      return;
    }
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m && typeof m === 'object') onMessage(ws, m);
  });
  ws.on('close', () => {
    const { room, car } = ws;
    if (!room || car.ws !== ws) return;
    car.ws = null; car.gone = Date.now();
    if (room.talker === car.id) endTalk(room);
    if (![...room.cars.values()].some(c => c.ws)) room.emptySince = Date.now();
    sync(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) ws.budget = 60;
  for (const room of rooms.values())
    if (room.talker && (now - room.talkSince > TALK_MAX_MS || now - room.talkLast > TALK_SILENT_MS)) endTalk(room);
}, 1000).unref();
setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
  for (const [code, room] of rooms) {
    let changed = false;
    for (const c of room.cars.values())
      if (!c.ws && !c.sos && now - c.gone > CAR_IDLE_MS) { room.cars.delete(c.id); dropFromStop(room, c.id); changed = true; }
    if (changed) sync(room);
    if (room.emptySince && now - room.emptySince > ROOM_IDLE_MS) rooms.delete(code);
  }
}, 20e3).unref();

server.listen(PORT, () => console.log(`Convoy is running on http://localhost:${PORT}`));
