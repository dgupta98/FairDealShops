// Audit items 1 and 2: every SEO signal points at fairdealshop.in and the
// dead fairdeal.com mailbox is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORIGIN, PAGES, PUBLISHED_TEXT_FILES, read, exists, canonicalOf, metaContent, jsonLdBlocks,
} from './helpers.mjs';

const CONTACT_EMAIL = 'contact@fairdealshop.in';
const pageUrl = (page) => (page === 'index.html' ? `${ORIGIN}/` : `${ORIGIN}/${page}`);

test('no published file references the unrelated fairdealinternational.in domain', () => {
  for (const file of PUBLISHED_TEXT_FILES.filter(exists)) {
    assert.ok(!read(file).includes('fairdealinternational.in'), `${file} still references fairdealinternational.in`);
  }
});

test('each page canonical and og:url is its fairdealshop.in URL', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.equal(canonicalOf(html), pageUrl(page), `${page} canonical`);
    assert.equal(metaContent(html, 'property', 'og:url'), pageUrl(page), `${page} og:url`);
  }
});

test('og:image and twitter:image are absolute fairdealshop.in URLs', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.equal(metaContent(html, 'property', 'og:image'), `${ORIGIN}/assets/img/ui/og-image.png`, page);
    assert.equal(metaContent(html, 'name', 'twitter:image'), `${ORIGIN}/assets/img/ui/og-image.png`, page);
  }
});

test('every JSON-LD URL is on fairdealshop.in or a known third party', () => {
  const allowedHosts = new Set(['fairdealshop.in', 'schema.org', 'maps.google.com', 'www.google.com']);
  for (const page of PAGES) {
    const urls = JSON.stringify(jsonLdBlocks(read(page))).match(/https?:\/\/[^"\\]+/g) ?? [];
    for (const url of urls) {
      assert.ok(allowedHosts.has(new URL(url).host), `${page}: unexpected URL ${url}`);
    }
  }
});

test('sitemap locations and robots Sitemap line use fairdealshop.in', () => {
  const locs = [...read('sitemap.xml').matchAll(/<(?:image:)?loc>([^<]+)</g)].map((m) => m[1]);
  assert.ok(locs.length >= 3);
  for (const loc of locs) assert.ok(loc.startsWith(`${ORIGIN}/`), loc);
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/fairdealshop\.in\/sitemap\.xml$/m);
});

test('the parked fairdeal.com mailbox is no longer published', () => {
  for (const file of PUBLISHED_TEXT_FILES.filter(exists)) {
    assert.ok(!/@fairdeal\.com/i.test(read(file)), `${file} still references @fairdeal.com`);
  }
});

test('every mailto link and JSON-LD email uses contact@fairdealshop.in', () => {
  for (const page of PAGES) {
    const html = read(page);
    const mailtos = [...html.matchAll(/mailto:([^"?]+)/g)].map((m) => m[1]);
    assert.ok(mailtos.length > 0, `${page} should still offer an email link`);
    for (const addr of mailtos) assert.equal(addr, CONTACT_EMAIL, page);
  }
  const org = jsonLdBlocks(read('index.html')).find((b) => b['@type'] === 'Organization');
  assert.equal(org.email, CONTACT_EMAIL);
});
