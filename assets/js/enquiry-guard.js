// Enquiry form guards: input cleaning, spreadsheet formula escaping, bot
// detection and client-side throttling. Pure functions with no DOM access so
// they can be unit-tested in Node (tests/enquiry-guard.test.mjs).
//
// These checks only slow down casual abuse. The Apps Script web app repeats
// them server-side (server/apps-script/Code.gs), which is the real guard.

/** Maximum characters kept per field, before anything reaches the Sheet. */
export const FIELD_LIMITS = Object.freeze({
  name: 80,
  phone: 20,
  email: 120,
  product: 80,
  showroom: 40,
  message: 1000,
});

/** Submits faster than this after page load are treated as bots. Kept low
 *  so a person using browser autofill is never blocked. */
export const MIN_FILL_MS = 2000;

const MIN_PHONE_DIGITS = 10;
const MAX_PHONE_DIGITS = 13;
const MAX_CONSECUTIVE_NEWLINES = 2;

// Characters that make Google Sheets / Excel evaluate a cell as a formula.
const FORMULA_TRIGGERS = new Set(['=', '+', '-', '@', '\t', '\r']);

// C0 control characters other than \n, plus DEL. Tabs become spaces first.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0009\u000B-\u001F\u007F]/g;

/** Trim, normalise newlines, drop control characters and cap the length. */
export function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const tooManyNewlines = new RegExp(`\\n{${MAX_CONSECUTIVE_NEWLINES + 1},}`, 'g');
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(CONTROL_CHARS, '')
    .replace(tooManyNewlines, '\n'.repeat(MAX_CONSECUTIVE_NEWLINES))
    .trim()
    .slice(0, maxLen);
}

/** Prefix an apostrophe so a spreadsheet stores the value as plain text. */
export function escapeForSheet(value) {
  return value && FORMULA_TRIGGERS.has(value[0]) ? `'${value}` : value;
}

/**
 * Keep digits (and one leading "+"); return null unless the result looks like
 * a real phone number. Accepts "+91 98300 12345", "098300-12345",
 * "(033) 2400 1234".
 */
export function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS) return null;
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

/** True when the hidden honeypot was filled or the form was submitted
 *  faster than a person could fill it. */
export function isLikelyBot({ honeypot, elapsedMs }) {
  return (typeof honeypot === 'string' && honeypot.trim() !== '') || elapsedMs < MIN_FILL_MS;
}

/**
 * Rate-limit submissions from this browser. History is a list of timestamps
 * kept in `storage` (localStorage in the page). Any storage error fails open:
 * a private-mode browser must still be able to send an enquiry.
 */
export function createThrottle({ storage, now, key, minIntervalMs, maxPerWindow, windowMs }) {
  function loadRecent() {
    try {
      const parsed = JSON.parse(storage.getItem(key) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      const cutoff = now() - windowMs;
      return parsed.filter((t) => Number.isFinite(t) && t > cutoff);
    } catch {
      return [];
    }
  }

  function check() {
    const recent = loadRecent();
    const t = now();
    const last = recent.length ? Math.max(...recent) : -Infinity;
    const gapWait = last + minIntervalMs - t;
    const windowWait = recent.length >= maxPerWindow ? Math.min(...recent) + windowMs - t : 0;
    const retryAfterMs = Math.max(0, gapWait, windowWait);
    return { allowed: retryAfterMs === 0, retryAfterMs };
  }

  function record() {
    try {
      storage.setItem(key, JSON.stringify([...loadRecent(), now()]));
    } catch {
      // Storage unavailable (private mode, quota): skip throttling silently.
    }
  }

  return { check, record };
}
