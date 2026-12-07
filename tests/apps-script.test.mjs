// Audit item 3 (server side): run server/apps-script/Code.gs in a sandbox with
// fake Google services and check what reaches the Sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { read } from './helpers.mjs';

function loadScript() {
  const rows = [];
  const cache = new Map();
  const context = {
    console: { error: () => {} },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: {
      openById: (id) => ({ getSheetByName: (n) => (id === context.CONFIG.SPREADSHEET_ID && n === 'Sheet1' ? { appendRow: (r) => rows.push(r) } : null) }),
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }),
    },
  };
  vm.createContext(context);
  vm.runInContext(read('server/apps-script/Code.gs'), context);
  const post = (body) => context.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
  return { post, rows, columns: context.CONFIG.COLUMNS };
}

const valid = { name: 'Ravi Das', phone: '+919830012345', authorize: true, website: '', message: 'Need an AC' };
const cell = (s, row, column) => row[s.columns.indexOf(column)];

test('a valid enquiry is appended once in column order', () => {
  const s = loadScript();
  assert.deepEqual(s.post(valid), { status: 'ok' });
  assert.equal(s.rows.length, 1);
  assert.equal(cell(s, s.rows[0], 'name'), 'Ravi Das');
  assert.equal(cell(s, s.rows[0], 'phone'), "'+919830012345", 'leading + stored as text');
  assert.equal(cell(s, s.rows[0], 'authorize'), 'Yes');
});

test('formula payloads are stored as text, whether or not the site escaped them', () => {
  const s = loadScript();
  s.post({ ...valid, name: '=HYPERLINK("http://evil")', message: "'@SUM(A1)" });
  assert.equal(cell(s, s.rows[0], 'name'), `'=HYPERLINK("http://evil")`);
  assert.equal(cell(s, s.rows[0], 'message'), "'@SUM(A1)");
});

test('honeypot submissions look successful but write nothing', () => {
  const s = loadScript();
  assert.deepEqual(s.post({ ...valid, website: 'http://spam' }), { status: 'ok' });
  assert.equal(s.rows.length, 0);
});

test('missing fields, bad phone, no consent, junk and oversized bodies are rejected', () => {
  const s = loadScript();
  assert.equal(s.post({ ...valid, name: '' }).reason, 'invalid_fields');
  assert.equal(s.post({ ...valid, phone: 'abc' }).reason, 'invalid_fields');
  assert.equal(s.post({ ...valid, authorize: false }).reason, 'no_consent');
  assert.equal(s.post('not json').reason, 'bad_request');
  assert.equal(s.post('[1,2]').reason, 'bad_request');
  assert.equal(s.post({ ...valid, message: 'x'.repeat(6000) }).reason, 'bad_request');
  assert.equal(s.rows.length, 0);
});

test('long fields are capped', () => {
  const s = loadScript();
  s.post({ ...valid, message: 'y'.repeat(2000) });
  assert.equal(cell(s, s.rows[0], 'message').length, 1000);
});

test('the same phone is limited to 3 enquiries per window', () => {
  const s = loadScript();
  const statuses = [1, 2, 3, 4].map(() => s.post(valid).status);
  assert.deepEqual(statuses, ['ok', 'ok', 'ok', 'rejected']);
  assert.equal(s.rows.length, 3);
});

test('a global burst is capped at 30 per minute', () => {
  const s = loadScript();
  const results = Array.from({ length: 35 }, (_, i) => s.post({ ...valid, phone: `98300${String(i).padStart(5, '0')}` }));
  assert.equal(results.filter((r) => r.status === 'ok').length, 30);
});
