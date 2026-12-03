'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createGame } = require('./game');

const PORT = process.env.PORT || 3000;
const TURN_MS = 45000;          // 每次行动的时间上限，超时自动过牌/弃牌
const ROOM_IDLE_MS = 60 * 60 * 1000; // 无人在线超过 1 小时的房间会被清理

const INDEX = path.join(__dirname, 'index.html');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  fs.readFile(INDEX, (err, data) => {
    if (err) { res.writeHead(500); res.end('server error'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map(); // code -> { game, clients: Map(name -> ws), timer, timerFor, deadline, last }

const cleanName = s => String(s || '').replace(/[\s\/\\'"%:<>&]/g, '').slice(0, 8);
const cleanRoom = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const err = (ws, msg) => send(ws, { t: 'err', msg });

function broadcast(r) {
  r.last = Date.now();
  const left = Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000));
  const online = n => r.clients.has(n);
  for (const [name, ws] of r.clients) {
    send(ws, { t: 'state', s: r.game.viewFor(name, online), left });
  }
}

function schedule(r) {
  const S = r.game.S;
  if (S.phase !== 'playing') { clearTimeout(r.timer); r.timerFor = -1; r.deadline = 0; return; }
  if (r.timerFor === S.turnId) return;
  clearTimeout(r.timer);
  r.timerFor = S.turnId;
  r.deadline = Date.now() + TURN_MS;
  const id = S.turnId;
  r.timer = setTimeout(() => {
    if (S.turnId !== id || S.phase !== 'playing') return;
    const p = S.players[S.turn];
    if (!p) return;
    r.game.applyAction(S.turn, p.bet >= S.currentBet ? 'call' : 'fold');
    push(r);
  }, TURN_MS);
}
function push(r) { schedule(r); broadcast(r); }

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'join') {
      const name = cleanName(m.name), code = cleanRoom(m.room);
      if (!name || !code) return err(ws, '请填写昵称和房间号。');
      let r = rooms.get(code);
      if (m.create) {
        if (r && r.game.S.host !== name) return err(ws, '这个房间号已被占用，请换一个。');
        if (!r) {
          r = { game: createGame(name), clients: new Map(), timer: null, timerFor: -1, deadline: 0, last: Date.now() };
          rooms.set(code, r);
          r.game.addPlayer(name);
        }
      } else if (!r) {
        return err(ws, '房间不存在，请检查房间号，或自己创建一个。');
      }
      const old = r.clients.get(name);
      if (old && old !== ws && old.readyState === 1) return err(ws, '这个昵称已经在房间里了，请换一个。');
      if (!r.game.S.players.some(p => p.name === name)) {
        if (!r.game.addPlayer(name)) return err(ws, '牌桌已满（最多 8 人）。');
      }
      r.clients.set(name, ws);
      ws.ctx = { code, name };
      send(ws, { t: 'joined', room: code, name });
      push(r);
      return;
    }

    if (!ws.ctx) return;
    const r = rooms.get(ws.ctx.code);
    if (!r) return;
    const name = ws.ctx.name;
    const g = r.game, S = g.S;
    const isHost = S.host === name;
    let changed = false;

    if (m.t === 'start' && isHost) changed = g.startGame();
    else if (m.t === 'next' && isHost) changed = g.nextHand();
    else if (m.t === 'restart' && isHost) changed = g.restartAll();
    else if (m.t === 'act') changed = g.applyAction(g.indexOf(name), String(m.type), m.amount);

    if (changed) push(r);
  });

  ws.on('close', () => {
    if (!ws.ctx) return;
    const r = rooms.get(ws.ctx.code);
    if (!r) return;
    if (r.clients.get(ws.ctx.name) === ws) {
      r.clients.delete(ws.ctx.name);
      broadcast(r);
    }
  });
});

// 保活 + 清理断线连接
setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) { ws.terminate(); return; }
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

// 清理长期无人的房间
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (r.clients.size === 0 && now - r.last > ROOM_IDLE_MS) {
      clearTimeout(r.timer);
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000);

server.listen(PORT, () => console.log(`德州扑克服务已启动：http://localhost:${PORT}`));
