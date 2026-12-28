'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePlayerName, fallbackPlayerName, resolveRoomIdentity, validDeviceId } = require('../identity');

test('player names accept only Chinese, Latin letters and digits', () => {
  assert.equal(normalizePlayerName('Ryan123'), 'Ryan123');
  assert.equal(normalizePlayerName('玩家一号'), '玩家一号');
  for (const value of ['Ryan🙂', '玩家-1', '玩家 1', '玩家_1', '你好!', '', '123456789']) assert.equal(normalizePlayerName(value), '');
});

test('invalid player names receive the next available numbered fallback', () => {
  assert.equal(fallbackPlayerName([]), '玩家1');
  assert.equal(fallbackPlayerName(['玩家1', 'Ryan']), '玩家2');
  assert.equal(fallbackPlayerName(['玩家1', '玩家2', '玩家3']), '玩家4');
});

test('device identity tokens are stable hex identifiers', () => {
  assert.equal(validDeviceId('0123456789abcdef0123456789abcdef'), '0123456789abcdef0123456789abcdef');
  assert.equal(validDeviceId('not-a-device-id'), '');
});

test('a device reconnects with its bound player ID and cannot switch IDs in the same room', () => {
  const room = { devices: new Map([['device-a', 'Ryan']]), nameDevices: new Map([['Ryan', 'device-a']]), game: { S: { players: [{ name: 'Ryan' }] } } };
  assert.deepEqual(resolveRoomIdentity(room, 'device-a', 'Ryan'), { name: 'Ryan' });
  assert.match(resolveRoomIdentity(room, 'device-a', 'Other').error, /已绑定昵称/);
  assert.match(resolveRoomIdentity(room, 'device-b', 'Ryan').error, /另一台设备/);
});

test('a new device with an invalid name receives the next free fallback ID', () => {
  const room = { devices: new Map(), nameDevices: new Map(), game: { S: { players: [{ name: '玩家1' }] } } };
  assert.deepEqual(resolveRoomIdentity(room, 'device-b', ''), { name: '玩家2' });
});
