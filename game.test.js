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
