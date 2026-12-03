'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createGame } = require('./game');

const PORT = process.env.PORT || 3000;
const TURN_MS = 45000;
const READY_GRACE_MS = 20000;
const AUTO_START_MS = 5000;
const ROOM_IDLE_MS = 60 * 60 * 1000;
const RECONNECT_GRACE_MS = 2 * 60 * 1000;
const CHAT_HISTORY_LIMIT = 50;
const INDEX = path.join(__dirname, 'index.html');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  fs.readFile(INDEX, (err, data) => {
    if (err) { res.writeHead(500); res.end('server error'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const rooms = new Map();
const cleanName = s => String(s || '').replace(/[\s\/\\'"%:<>&]/g, '').slice(0, 8);
const cleanRoom = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const err = (ws, msg) => send(ws, { t: 'err', msg });

function broadcast(r) {
  r.last = Date.now();
  const left = r.deadline ? Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000)) : 0;
  const online = n => r.clients.has(n);
  const readyLeft = r.readyDeadline ? Math.max(0, Math.ceil((r.readyDeadline - Date.now()) / 1000)) : 0;
  const autoStartLeft = r.autoStartDeadline ? Math.max(0, Math.ceil((r.autoStartDeadline - Date.now()) / 1000)) : 0;
  for (const [name, ws] of r.clients) {
    send(ws, { t: 'state', s: r.game.viewFor(name, online), left, readyLeft, autoStartLeft });
  }
}
function clearReadyTimers(r) {
  clearTimeout(r.readyTimer); clearTimeout(r.autoStartTimer);
  r.readyTimer = null; r.autoStartTimer = null; r.readyTarget = '';
  r.readyDeadline = 0; r.autoStartDeadline = 0;
}
function syncReadyTimers(r) {
  const S = r.game.S;
  if (S.phase !== 'lobby' || S.players.length < 2) { clearReadyTimers(r); return; }
  const unready = S.players.filter(p => !p.ready);
  if (unready.length === 0) {
    clearTimeout(r.readyTimer); r.readyTimer = null; r.readyTarget = ''; r.readyDeadline = 0;
    if (!r.autoStartTimer) {
      r.autoStartDeadline = Date.now() + AUTO_START_MS;
      r.autoStartTimer = setTimeout(() => {
        r.autoStartTimer = null; r.autoStartDeadline = 0;
        if (r.game.S.phase === 'lobby' && r.game.S.players.length >= 2 && r.game.S.players.every(p => p.ready)) {
          r.game.startGame(); push(r);
        } else push(r);
      }, AUTO_START_MS);
    }
    return;
  }
  clearTimeout(r.autoStartTimer); r.autoStartTimer = null; r.autoStartDeadline = 0;
  if (unready.length === 1 && S.players.some(p => p.ready)) {
    const target = unready[0].name;
    if (r.readyTimer && r.readyTarget === target) return;
    clearTimeout(r.readyTimer);
    r.readyTarget = target;
    r.readyDeadline = Date.now() + READY_GRACE_MS;
    r.readyTimer = setTimeout(() => {
      r.readyTimer = null; r.readyDeadline = 0;
      const current = r.game.S;
      const last = current.players.find(p => p.name === target);
      if (current.phase === 'lobby' && last && !last.ready && current.players.filter(p => !p.ready).length === 1) {
        const socket = r.clients.get(target);
        if (socket) { r.clients.delete(target); socket.ctx = null; send(socket, { t: 'err', msg: '你未在 20 秒内准备，已自动退出房间。' }); try { socket.close(); } catch (_) {} }
        clearTimeout(r.offlineTimers.get(target)); r.offlineTimers.delete(target);
        r.game.removePlayer(target);
        electHost(r);
      }
      r.readyTarget = '';
      push(r);
    }, READY_GRACE_MS);
  } else {
    clearTimeout(r.readyTimer); r.readyTimer = null; r.readyTarget = ''; r.readyDeadline = 0;
  }
}
function electHost(r) {
  if (r.clients.has(r.game.S.host)) return;
  const successor = r.game.S.players.find(p => r.clients.has(p.name));
  if (successor) r.game.S.host = successor.name;
}
function cleanupPending(r) {
  if (r.game.S.phase !== 'showdown' && r.game.S.phase !== 'over') return;
  const pending = r.game.S.players.filter(p => p.pendingRemoval).map(p => p.name);
  for (const name of pending) {
    r.game.removePlayer(name);
    clearTimeout(r.offlineTimers.get(name)); r.offlineTimers.delete(name);
    electHost(r);
  }
}
function expireOffline(r, name) {
  const p = r.game.S.players.find(x => x.name === name);
  if (!p || r.clients.has(name)) return;
  if (r.game.S.phase === 'playing') { p.pendingRemoval = true; push(r); return; }
  r.game.removePlayer(name);
  electHost(r);
  push(r);
}

function schedule(r) {
  const S = r.game.S;
  if (S.phase !== 'playing') { clearTimeout(r.timer); r.timerFor = -1; r.deadline = 0; return; }
  if (r.timerFor === S.turnId) return;
  clearTimeout(r.timer); r.timerFor = S.turnId; r.deadline = Date.now() + TURN_MS;
  const id = S.turnId;
  r.timer = setTimeout(() => {
    if (S.turnId !== id || S.phase !== 'playing') return;
    const p = S.players[S.turn]; if (!p) return;
    r.game.applyAction(S.turn, p.bet >= S.currentBet ? 'call' : 'fold'); push(r);
  }, TURN_MS);
}
function push(r) { cleanupPending(r); syncReadyTimers(r); schedule(r); broadcast(r); }
function detach(ws, explicit = false) {
  if (!ws.ctx) return;
  const { code, name } = ws.ctx; ws.ctx = null;
  const r = rooms.get(code); if (!r) return;
  if (r.clients.get(name) === ws) {
    r.clients.delete(name);
    const p = r.game.S.players.find(x => x.name === name);
    if (p && r.game.S.phase === 'lobby') p.ready = false;
    if (r.game.S.host === name) {
      const successor = r.game.S.players.find(x => r.clients.has(x.name));
      if (successor) r.game.S.host = successor.name;
    }
    if (explicit) r.game.S.log.push(`${name} 离开了房间`);
    clearTimeout(r.offlineTimers.get(name));
    r.offlineTimers.set(name, setTimeout(() => {
      r.offlineTimers.delete(name);
      expireOffline(r, name);
    }, RECONNECT_GRACE_MS));
    push(r);
  }
}
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join') {
      const name = cleanName(m.name), code = cleanRoom(m.room);
      if (!name || !code) return err(ws, '请填写昵称和房间号。');
      let r = rooms.get(code);
      if (m.create) {
        if (r && r.game.S.host !== name) return err(ws, '这个房间号已被占用，请换一个。');
        if (!r) {
          r = { game: createGame(name), clients: new Map(), offlineTimers: new Map(), chatHistory: [], timer: null, timerFor: -1, deadline: 0, readyTimer: null, readyTarget: '', readyDeadline: 0, autoStartTimer: null, autoStartDeadline: 0, last: Date.now() };
          rooms.set(code, r); r.game.addPlayer(name);
        }
      } else if (!r) return err(ws, '房间不存在，请检查房间号，或自己创建一个。');
      const existing = r.game.S.players.find(p => p.name === name);
      if (!existing && !r.game.addPlayer(name)) return err(ws, '牌桌已满（最多 8 人）。');
      const old = r.clients.get(name);
      if (old && old !== ws) { old.ctx = null; try { old.close(); } catch (_) {} }
      clearTimeout(r.offlineTimers.get(name)); r.offlineTimers.delete(name);
      r.clients.set(name, ws); ws.ctx = { code, name };
      electHost(r);
      if (existing) {
        existing.pendingRemoval = false;
        if (r.game.S.phase === 'lobby') existing.ready = false;
      }
      send(ws, { t: 'joined', room: code, name });
      for (const item of r.chatHistory) send(ws, { t: 'chat', ...item });
      push(r); return;
    }
    if (!ws.ctx) return;
    const r = rooms.get(ws.ctx.code); if (!r) return;
    const name = ws.ctx.name, g = r.game, S = g.S;
    if (m.t === 'leave') { detach(ws, true); return; }
    if (m.t === 'ready') {
      if (g.setReady(name, !!m.ready)) push(r);
      return;
    }
    if (m.t === 'chat') {
      const text = Array.from(String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, 15).join('');
      if (text) {
        const item = { name, text, at: Date.now() };
        r.chatHistory.push(item); if (r.chatHistory.length > CHAT_HISTORY_LIMIT) r.chatHistory.shift();
        for (const client of r.clients.values()) send(client, { t: 'chat', ...item });
      }
      return;
    }
    const isHost = S.host === name;
    let changed = false;
    if (m.t === 'start' && isHost) changed = g.startGame();
    else if (m.t === 'next' && isHost) changed = g.nextHand();
    else if (m.t === 'restart' && isHost) changed = g.restartAll();
    else if (m.t === 'act') changed = g.applyAction(g.indexOf(name), String(m.type), m.amount);
    if (changed) push(r);
  });
  ws.on('close', () => detach(ws, false));
});
setInterval(() => {
  wss.clients.forEach(ws => { if (!ws.isAlive) { ws.terminate(); return; } ws.isAlive = false; ws.ping(); });
}, 25000);
setInterval(() => {
  for (const r of rooms.values()) if (r.readyDeadline || r.autoStartDeadline) broadcast(r);
}, 1000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (r.clients.size === 0 && now - r.last > ROOM_IDLE_MS) {
    clearTimeout(r.timer); clearReadyTimers(r);
    for (const timer of r.offlineTimers.values()) clearTimeout(timer);
    rooms.delete(code);
  }
}, 10 * 60 * 1000);
server.listen(PORT, () => console.log(`德州扑克服务已启动：http://localhost:${PORT}`));
