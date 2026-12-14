// Audit item 5: security headers in netlify.toml, no inline script that the
// CSP would block, and internal files kept off the public site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ROOT, PAGES, read, exists } from './helpers.mjs';

/** netlify.toml parsed by Python's tomllib (Node has no TOML parser). */
function netlifyConfig() {
  const script = 'import json,sys,tomllib;print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))';
  return JSON.parse(execFileSync('python3', ['-c', script, `${ROOT}/netlify.toml`], { encoding: 'utf8' }));
}

const htmlHeaders = () => netlifyConfig().headers.find((h) => h.for === '/*').values;

function cspDirectives() {
  return Object.fromEntries(
    htmlHeaders()['Content-Security-Policy'].split(';').map((d) => d.trim()).filter(Boolean)
      .map((d) => { const [name, ...sources] = d.split(/\s+/); return [name, sources]; }),
  );
}

test('site-wide security headers are set', () => {
  const h = htmlHeaders();
  assert.equal(h['X-Frame-Options'], 'SAMEORIGIN');
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(h['Cross-Origin-Opener-Policy'], 'same-origin');
  for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
    assert.match(h['Permissions-Policy'], new RegExp(`${feature}=\\(\\)`));
  }
});

test('CSP allows only what the site needs', () => {
  const csp = cspDirectives();
  assert.deepEqual(csp['default-src'], ["'self'"]);
  assert.deepEqual(csp['script-src'], ["'self'"], 'no inline or third-party scripts');
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
  assert.deepEqual(csp['frame-ancestors'], ["'self'"]);
  assert.deepEqual(csp['font-src'], ["'self'"]);
  assert.ok(csp['connect-src'].includes('https://script.google.com'), 'enquiry POST');
  assert.ok(csp['connect-src'].includes('https://script.googleusercontent.com'), 'Apps Script redirect');
  assert.ok(csp['frame-src'].includes('https://maps.google.com'), 'map embed');
  assert.ok(csp['frame-src'].includes('https://www.google.com'), 'map embed redirect');
  assert.ok('upgrade-insecure-requests' in csp);
});

test('pages have no inline event handlers or inline executable scripts', () => {
  for (const page of [...PAGES, '404.html'].filter(exists)) {
    const html = read(page);
    assert.doesNotMatch(html, /\son[a-z]+="/i, `${page} has an inline on…= handler`);
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
      assert.ok(/\bsrc="/.test(tag) || /type="application\/ld\+json"/.test(tag), `${page}: inline script ${tag}`);
    }
  }
});

test('versioned asset URLs change whenever a long-cached script changes', () => {
  // /assets/* is cached for a year, so a changed file needs a new ?v=.
  const html = read('index.html');
  for (const script of ['hero-slider.js', 'enquiry.js', 'showroom-finder.js']) {
    assert.match(html, new RegExp(`assets/js/${script.replace('.', '\\.')}\\?v=\\d+`), script);
  }
});

const INTERNAL_PATHS = ['/AUDIT.md', '/docs/*', '/tools/*', '/server/*', '/tests/*', '/.gitignore'];

test('internal files are answered with 404', () => {
  const rules = netlifyConfig().redirects;
  for (const path of INTERNAL_PATHS) {
    const rule = rules.find((r) => r.from === path);
    assert.ok(rule, `no rule for ${path}`);
    assert.equal(rule.status, 404, path);
    assert.equal(rule.force, true, `${path} must override existing files`);
    assert.equal(rule.to, '/404.html');
  }
  assert.ok(exists('404.html'));
});
