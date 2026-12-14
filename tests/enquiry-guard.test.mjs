// Audit item 3: unit tests for the enquiry form's client-side guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_LIMITS, MIN_FILL_MS, sanitizeText, escapeForSheet, normalizePhone, isLikelyBot, createThrottle,
} from '../assets/js/enquiry-guard.js';

test('sanitizeText trims, strips control characters and keeps single newlines', () => {
  assert.equal(sanitizeText('  Ravi\u0000 Das\u0007  ', 80), 'Ravi Das');
  assert.equal(sanitizeText('line1\r\nline2', 80), 'line1\nline2');
  assert.equal(sanitizeText('a\n\n\n\n\nb', 80), 'a\n\nb');
  assert.equal(sanitizeText('tab\there', 80), 'tab here');
});

test('sanitizeText caps length and tolerates non-strings', () => {
  assert.equal(sanitizeText('x'.repeat(500), 10), 'x'.repeat(10));
  assert.equal(sanitizeText(undefined, 10), '');
  assert.equal(sanitizeText(null, 10), '');
});

test('escapeForSheet neutralises values a spreadsheet would treat as a formula', () => {
  for (const evil of ['=HYPERLINK("http://x")', '+1+2', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
    assert.equal(escapeForSheet(evil), `'${evil}`, JSON.stringify(evil));
  }
});

test('escapeForSheet leaves normal text alone', () => {
  for (const ok of ['Ravi Das', 'Need a 1.5 ton AC', '', 'a=b']) assert.equal(escapeForSheet(ok), ok);
});

test('normalizePhone accepts common Indian formats', () => {
  assert.equal(normalizePhone('+91 98300 12345'), '+919830012345');
  assert.equal(normalizePhone('098300-12345'), '09830012345');
  assert.equal(normalizePhone('(033) 2400 1234'), '03324001234');
  assert.equal(normalizePhone('9830012345'), '9830012345');
});

test('normalizePhone rejects junk', () => {
  for (const bad of ['', 'abc', '12345', '1'.repeat(14), '=1+9830012345', '98300 12345 ext 4']) {
    assert.equal(normalizePhone(bad), null, JSON.stringify(bad));
  }
});

test('isLikelyBot flags a filled honeypot or an inhumanly fast submit', () => {
  assert.equal(isLikelyBot({ honeypot: 'http://spam', elapsedMs: 60_000 }), true);
  assert.equal(isLikelyBot({ honeypot: '', elapsedMs: MIN_FILL_MS - 1 }), true);
});

test('isLikelyBot lets a fast autofill user through', () => {
  assert.ok(MIN_FILL_MS <= 2000, 'time trap must not block autofill users');
  assert.equal(isLikelyBot({ honeypot: '', elapsedMs: MIN_FILL_MS }), false);
  assert.equal(isLikelyBot({ honeypot: '   ', elapsedMs: 5000 }), false, 'whitespace-only honeypot is not a bot');
});

test('FIELD_LIMITS covers every submitted field', () => {
  assert.deepEqual(Object.keys(FIELD_LIMITS).sort(), ['email', 'message', 'name', 'phone', 'product', 'showroom']);
});

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test('throttle enforces a minimum gap between submissions', () => {
  let t = 1_000_000;
  const throttle = createThrottle({
    storage: memoryStorage(), now: () => t, key: 'k', minIntervalMs: 30_000, maxPerWindow: 5, windowMs: 3_600_000,
  });
  assert.deepEqual(throttle.check(), { allowed: true, retryAfterMs: 0 });
  throttle.record();
  t += 10_000;
  assert.deepEqual(throttle.check(), { allowed: false, retryAfterMs: 20_000 });
  t += 20_000;
  assert.equal(throttle.check().allowed, true);
});

test('throttle caps submissions per window and frees up as old ones expire', () => {
  let t = 0;
  const throttle = createThrottle({
    storage: memoryStorage(), now: () => t, key: 'k', minIntervalMs: 0, maxPerWindow: 3, windowMs: 1000,
  });
  for (let i = 0; i < 3; i += 1) { assert.equal(throttle.check().allowed, true); throttle.record(); t += 100; }
  assert.deepEqual(throttle.check(), { allowed: false, retryAfterMs: 700 });
  t = 1001;
  assert.equal(throttle.check().allowed, true);
});

test('throttle fails open when storage is unavailable or corrupt', () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  const a = createThrottle({ storage: broken, now: () => 0, key: 'k', minIntervalMs: 1, maxPerWindow: 1, windowMs: 1 });
  assert.equal(a.check().allowed, true);
  assert.doesNotThrow(() => a.record());
  const corrupt = { getItem: () => '{not json', setItem: () => {} };
  const b = createThrottle({ storage: corrupt, now: () => 0, key: 'k', minIntervalMs: 1, maxPerWindow: 1, windowMs: 1 });
  assert.equal(b.check().allowed, true);
});
