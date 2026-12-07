const PHONE_REGEX = /^1[3-9]\d{9}$/

function sanitizePhone(raw) {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/\D/g, '')
    .slice(0, 11)
}

function isValidPhone(rawOrSanitized) {
  const s = sanitizePhone(rawOrSanitized)
  return s.length === 0 || PHONE_REGEX.test(s)
}

module.exports = { sanitizePhone, isValidPhone, PHONE_REGEX }