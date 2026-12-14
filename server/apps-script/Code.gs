/**
 * Fairdeal website enquiry endpoint (Google Apps Script web app).
 *
 * HOW TO INSTALL: see the step-by-step guide sent with this file. In short:
 * open the Apps Script project behind the website form, replace the code with
 * this file, then Deploy → Manage deployments → edit (pencil) → Version: New
 * version → Deploy. Editing the existing deployment keeps the same /exec URL,
 * so the website needs no change.
 *
 * CONFIG below already matches the "fairdeal website leads" Sheet
 * (tab "Sheet1": Timestamp, Name, Phone, Email, Product Interested,
 * Preferred Showroom, Message, Authorized), checked 7 Dec 2026.
 *
 * Protection added (audit 5 Dec 2026):
 *   - honeypot field and required-field / phone checks (bots are dropped quietly)
 *   - rate limits: max PER_PHONE_LIMIT per phone per 10 min, GLOBAL_LIMIT per minute
 *   - length caps and control-character stripping on every field
 *   - formula-injection escaping: cells starting with = + - @ tab CR get a ' prefix
 *   - a script lock so simultaneous submissions can't race the rate limit
 * Mirrors assets/js/enquiry-guard.js on the website. Keep the two in step.
 */

var CONFIG = {
  SPREADSHEET_ID: '1NF8o6ZwWwttO0uFxTkHxNvRIU0vzF3AzbmIu9ZwM3Ck', // "fairdeal website leads"
  SHEET_NAME: 'Sheet1',
  // Same order as the Sheet's header row. Add 'source' or 'page' here (and a
  // matching header) if you want to record them too.
  COLUMNS: ['submittedAt', 'name', 'phone', 'email', 'product', 'showroom', 'message', 'authorize'],
  FIELD_LIMITS: { name: 80, phone: 20, email: 120, product: 80, showroom: 40, message: 1000, source: 60, page: 200 },
  MAX_BODY_CHARS: 5000,
  MIN_PHONE_DIGITS: 10,
  MAX_PHONE_DIGITS: 13,
  MAX_CONSECUTIVE_NEWLINES: 2,
  PER_PHONE_LIMIT: 3,
  PER_PHONE_WINDOW_SECONDS: 600,
  GLOBAL_LIMIT: 30,
  GLOBAL_WINDOW_SECONDS: 60,
  LOCK_WAIT_MS: 10000,
};

var FORMULA_TRIGGERS = ['=', '+', '-', '@', '\t', '\r'];

function doPost(e) {
  try {
    var data = parseBody_(e);
    if (!data) return respond_('rejected', 'bad_request');

    // Bot filled the hidden field: pretend success so it learns nothing.
    if (sanitize_(data.website, 200) !== '') return respond_('ok');

    var entry = cleanEntry_(data);
    if (!entry.name || !entry.phone) return respond_('rejected', 'invalid_fields');
    if (data.authorize !== true) return respond_('rejected', 'no_consent');

    return recordEntry_(entry) ? respond_('ok') : respond_('rejected', 'rate_limited');
  } catch (err) {
    console.error('Enquiry not saved: ' + (err && err.stack ? err.stack : err));
    return respond_('error', 'server_error');
  }
}

/** Parse the JSON body; null if missing, oversized or not an object. */
function parseBody_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw || raw.length > CONFIG.MAX_BODY_CHARS) return null;
  try {
    var data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch (parseError) {
    return null;
  }
}

function cleanEntry_(data) {
  var limits = CONFIG.FIELD_LIMITS;
  return {
    submittedAt: new Date(),
    name: sanitize_(data.name, limits.name),
    phone: normalizePhone_(sanitize_(data.phone, limits.phone)),
    email: sanitize_(data.email, limits.email),
    product: sanitize_(data.product, limits.product),
    showroom: sanitize_(data.showroom, limits.showroom),
    message: sanitize_(data.message, limits.message),
    authorize: data.authorize === true ? 'Yes' : 'No',
    source: sanitize_(data.source, limits.source),
    page: sanitize_(data.page, limits.page),
  };
}

/** Strip the formula-escape prefix the website adds, then clean like the site does. */
function sanitize_(value, maxLen) {
  if (typeof value !== 'string') return '';
  var text = value.charAt(0) === "'" ? value.slice(1) : value;
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .replace(new RegExp('\\n{' + (CONFIG.MAX_CONSECUTIVE_NEWLINES + 1) + ',}', 'g'), repeat_('\n', CONFIG.MAX_CONSECUTIVE_NEWLINES))
    .trim()
    .slice(0, maxLen);
}

/** Digits with an optional leading +; '' unless 10–13 digits. */
function normalizePhone_(value) {
  if (!/^\+?[\d\s\-().]+$/.test(value)) return '';
  var digits = value.replace(/\D/g, '');
  if (digits.length < CONFIG.MIN_PHONE_DIGITS || digits.length > CONFIG.MAX_PHONE_DIGITS) return '';
  return (value.charAt(0) === '+' ? '+' : '') + digits;
}

function escapeForSheet_(value) {
  if (typeof value !== 'string' || value === '') return value;
  return FORMULA_TRIGGERS.indexOf(value.charAt(0)) !== -1 ? "'" + value : value;
}

/** Under one script lock: check the rate limits, count, then append. False if limited. */
function recordEntry_(entry) {
  var lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_WAIT_MS);
  try {
    if (isRateLimited_(entry.phone)) return false;

    countSubmission_(entry.phone);
    appendRow_(entry);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function phoneCacheKey_(phone) {
  return 'phone:' + phone;
}

function globalCacheKey_() {
  return 'global:' + Math.floor(Date.now() / (CONFIG.GLOBAL_WINDOW_SECONDS * 1000));
}

function cachedCount_(cache, key) {
  return Number(cache.get(key) || 0);
}

/** Query only: has this phone, or the whole site, hit its limit? */
function isRateLimited_(phone) {
  var cache = CacheService.getScriptCache();

  return cachedCount_(cache, phoneCacheKey_(phone)) >= CONFIG.PER_PHONE_LIMIT
    || cachedCount_(cache, globalCacheKey_()) >= CONFIG.GLOBAL_LIMIT;
}

/** Command only: add this submission to both counters. */
function countSubmission_(phone) {
  var cache = CacheService.getScriptCache();
  var phoneKey = phoneCacheKey_(phone);
  var globalKey = globalCacheKey_();

  cache.put(phoneKey, String(cachedCount_(cache, phoneKey) + 1), CONFIG.PER_PHONE_WINDOW_SECONDS);
  // Twice the window, so the key outlives the minute it counts.
  cache.put(globalKey, String(cachedCount_(cache, globalKey) + 1), CONFIG.GLOBAL_WINDOW_SECONDS * 2);
}

function appendRow_(entry) {
  var sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('Sheet tab "' + CONFIG.SHEET_NAME + '" not found');
  sheet.appendRow(CONFIG.COLUMNS.map(function (column) { return escapeForSheet_(entry[column]); }));
}

function repeat_(text, times) {
  return new Array(times + 1).join(text);
}

function respond_(status, reason) {
  var body = { status: status };
  if (reason) body.reason = reason;
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
