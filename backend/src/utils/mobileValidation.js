'use strict';

const { Op } = require('sequelize');

const COUNTRY_CODE_RE = /^\+[1-9]\d{0,3}$/;
const MOBILE_DIGITS_RE = /^\d{7,15}$/;

/**
 * Normalizes and validates country_code + mobile_number.
 * Returns { ok: true, country_code, mobile_number } or { ok: false, error }.
 */
function validateMobileInput(rawCountryCode, rawMobile) {
  const cc = String(rawCountryCode || '+91').trim();
  const digits = String(rawMobile || '').replace(/[\s\-()]/g, '').trim();

  if (!digits) {
    return { ok: false, error: 'Mobile number is required' };
  }
  if (!COUNTRY_CODE_RE.test(cc)) {
    return { ok: false, error: 'Country code must start with + followed by 1-4 digits (e.g. +91)' };
  }
  if (!MOBILE_DIGITS_RE.test(digits)) {
    return { ok: false, error: 'Mobile number must be 7-15 digits' };
  }
  if (cc === '+91' && digits.length !== 10) {
    return { ok: false, error: 'Indian mobile number (+91) must be 10 digits' };
  }
  return { ok: true, country_code: cc, mobile_number: digits };
}

async function isMobileTaken(User, countryCode, mobileNumber, excludeUserId = null) {
  if (!countryCode || !mobileNumber) return false;
  const where = { country_code: countryCode, mobile_number: mobileNumber };
  if (excludeUserId) {
    where.id = { [Op.ne]: excludeUserId };
  }
  const existing = await User.findOne({ where, attributes: ['id'] });
  return Boolean(existing);
}

module.exports = { validateMobileInput, isMobileTaken };
