'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGame, best7, handName, START } = require('../game');

const card = (suit, rank) => suit * 13 + (rank - 2);

test('hand evaluator recognizes a royal flush', () => {
  const score = best7([card(0,10), card(0,11), card(0,12), card(0,13), card(0,14), card(1,2), card(2,3)]);
  assert.equal(handName(score), '皇家同花顺');
});

test('hand evaluator recognizes the wheel straight', () => {
  const score = best7([card(0,14), card(1,2), card(2,3), card(3,4), card(0,5), card(1,9), card(2,11)]);
  assert.equal(score[0], 4);
  assert.equal(score[1], 5);
});

test('host can start a game with at least two players without a ready phase', () => {
  const g = createGame('A');
  assert.equal(g.addPlayer('A'), true);
  assert.equal(g.addPlayer('B'), true);
  assert.equal(g.startGame(), true);
  assert.equal(g.S.phase, 'playing');
});

test('all-in side-pot runout preserves the total chip count', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B'); g.addPlayer('C');
  g.S.players[0].chips = 50;
  g.S.players[1].chips = 100;
  g.S.players[2].chips = 1000;
  assert.equal(g.startGame(), true);
  let guard = 0;
  while (g.S.phase === 'playing' && guard++ < 100) {
    const idx = g.S.turn;
    assert.ok(idx >= 0);
    assert.equal(g.applyAction(idx, 'allin'), true);
  }
  assert.ok(guard < 100, 'hand should finish');
  assert.equal(g.S.phase, 'showdown');
  const total = g.S.players.reduce((sum, p) => sum + p.chips, 0);
  assert.equal(total, 1150);
  assert.ok(g.S.players.every(p => p.chips >= 0));
});

test('short stacks cannot pay more than their remaining chips for blinds', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B');
  g.S.players[0].chips = 5;
  g.S.players[1].chips = 100;
  g.startGame();
  assert.ok(g.S.players.every(p => p.chips >= 0));
  assert.ok(g.S.players.every(p => p.totalBet <= (p.name === 'A' ? 5 : 100)));
});


test('players receive stable room IDs that are included in their private state view', () => {
  const g = createGame('A');
  g.addPlayer('A');
  g.addPlayer('B');
  const a = g.S.players[0];
  const firstId = a.pid;
  assert.match(firstId, /^[A-F0-9]{6}$/);
  assert.notEqual(firstId, g.S.players[1].pid);
  assert.equal(g.viewFor('A').players[0].pid, firstId);
  assert.equal(g.S.players[0].pid, firstId);
});


test('each private state identifies the receiving player by stable pid', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B');
  g.startGame();
  const a = g.viewFor('A');
  const b = g.viewFor('B');
  assert.equal(a.selfPid, g.S.players.find(p => p.name === 'A').pid);
  assert.equal(b.selfPid, g.S.players.find(p => p.name === 'B').pid);
  assert.notEqual(a.selfPid, b.selfPid);
  assert.ok(a.players.find(p => p.pid === a.selfPid).hand.every(c => c >= 0));
  assert.ok(b.players.find(p => p.pid === b.selfPid).hand.every(c => c >= 0));
});

test('each player sees their own two hole cards while opponents stay hidden', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B');
  g.startGame();
  const a = g.viewFor('A').players.find(p => p.name === 'A');
  const b = g.viewFor('A').players.find(p => p.name === 'B');
  assert.equal(a.hand.length, 2);
  assert.ok(a.hand.every(c => Number.isInteger(c) && c >= 0 && c < 52));
  assert.equal(b.hand.length, 2);
  assert.ok(b.hand.every(c => c === -1));
});

test('the latest player action is included in the shared game state', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B');
  g.startGame();
  const actor = g.S.turn;
  const actorName = g.S.players[actor].name;
  assert.equal(g.applyAction(actor, 'call'), true);
  assert.equal(g.S.lastAction.player, actorName);
  assert.ok(['CALL', 'CHECK'].includes(g.S.lastAction.label));
  assert.equal(g.viewFor('B').lastAction.player, actorName);
});

test('dealer, small blind and big blind positions are shared in game state', () => {
  const g = createGame('A');
  g.addPlayer('A'); g.addPlayer('B'); g.addPlayer('C');
  g.startGame();
  assert.notEqual(g.S.dealer, -1);
  assert.notEqual(g.S.sb, -1);
  assert.notEqual(g.S.bb, -1);
  assert.equal(g.viewFor('A').dealer, g.S.dealer);
  assert.equal(g.viewFor('B').sb, g.S.sb);
  assert.equal(g.viewFor('C').bb, g.S.bb);
});


test('pid-scoped views deliver each player their own cards and mask every opponent', () => {
  const g = createGame('Host');
  g.addPlayer('Host'); g.addPlayer('Guest'); g.addPlayer('Third');
  assert.equal(g.startGame(), true);
  for (const player of g.S.players) {
    const view = g.viewForPid(player.pid);
    assert.equal(view.selfPid, player.pid);
    const own = view.players.find(p => p.pid === player.pid);
    assert.equal(own.hand.length, 2);
    assert.ok(own.hand.every(c => Number.isInteger(c) && c >= 0));
    for (const other of view.players.filter(p => p.pid !== player.pid)) {
      assert.ok(other.hand.every(c => c === -1));
    }
  }
});
