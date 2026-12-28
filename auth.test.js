'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN_USERNAME, verifyAdminCredentials } = require('../auth');
test('initial administrator credentials are accepted', () => {
  assert.equal(ADMIN_USERNAME, '寒人德州');
  assert.equal(verifyAdminCredentials('寒人德州', 'wobudubo'), true);
});
test('wrong administrator name or password is rejected', () => {
  assert.equal(verifyAdminCredentials('寒人德州', 'wrong'), false);
  assert.equal(verifyAdminCredentials('guest', 'wobudubo'), false);
  assert.equal(verifyAdminCredentials('寒人德州', ''), false);
});
