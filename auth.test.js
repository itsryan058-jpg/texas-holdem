'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyAdminCredentials } = require('../auth');
test('administrator password is verified independently of player name', () => {
  assert.equal(verifyAdminCredentials('wobudubo'), true);
  assert.equal(verifyAdminCredentials('wrong'), false);
  assert.equal(verifyAdminCredentials(''), false);
});
