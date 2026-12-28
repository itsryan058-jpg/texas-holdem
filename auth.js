'use strict';
const crypto = require('crypto');
const ADMIN_USERNAME = '寒人德州';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'wobudubo';
function verifyAdminCredentials(username, password) {
  if (String(username || '') !== ADMIN_USERNAME || typeof password !== 'string') return false;
  const expected = Buffer.from(ADMIN_PASSWORD, 'utf8');
  const supplied = Buffer.from(password, 'utf8');
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}
module.exports = { ADMIN_USERNAME, verifyAdminCredentials };
