// Audit item 4: SEO basics — titles, descriptions, alt text, share image and
// the Google Business profile of each showroom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT, ORIGIN, PAGES, read, exists, titleOf, metaContent, jsonLdBlocks, decodeEntities,
} from './helpers.mjs';

const MAX_TITLE = 65;
const DESCRIPTION_RANGE = [70, 160];
const MAX_PIN_DISTANCE_M = 300;

// Verified on Google Maps, 7 Dec 2026 (place "Fairdeal International <Area>").
const GOOGLE_BUSINESS = {
  behala: { cid: '7468175822094962792', lat: 22.5001935, lng: 88.3180229 },
  tollygunge: { cid: '985773161493942571', lat: 22.504358, lng: 88.345672 },
  santoshpur: { cid: '1350349521214186528', lat: 22.4930332, lng: 88.3793444 },
  garia: { cid: '1562624142747121849', lat: 22.4644204, lng: 88.3793506 },
  sonarpur: { cid: '7218180004862106948', lat: 22.4428363, lng: 88.427567 },
  baruipur: { cid: '5044711944781821746', lat: 22.3716802, lng: 88.4250207 },
};
const cidUrl = (cid) => `https://maps.google.com/?cid=${cid}`;

function metres(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

test(`page titles are at most ${MAX_TITLE} characters`, () => {
  for (const page of PAGES) {
    const title = decodeEntities(titleOf(read(page)));
    assert.ok(title.length <= MAX_TITLE, `${page}: ${title.length} chars — "${title}"`);
    assert.match(title, /Fairdeal/);
  }
});

test(`meta descriptions are ${DESCRIPTION_RANGE.join('–')} characters`, () => {
  for (const page of PAGES) {
    const description = decodeEntities(metaContent(read(page), 'name', 'description'));
    const [min, max] = DESCRIPTION_RANGE;
    assert.ok(description.length >= min && description.length <= max, `${page}: ${description.length} chars`);
  }
});

test('every image has alt text', () => {
  for (const page of [...PAGES, '404.html'].filter(exists)) {
    for (const img of read(page).match(/<img\b[^>]*>/g) ?? []) {
      assert.match(img, /\balt="[^"]+"/, `${page}: ${img.slice(0, 120)}`);
    }
  }
});

test('share image exists as a 1200×630 PNG', () => {
  const png = readFileSync(join(ROOT, 'assets/img/ui/og-image.png'));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

test('every share-image URL in pages and sitemap points to a file that exists', () => {
  const files = [...PAGES, 'sitemap.xml'];
  for (const file of files) {
    for (const [, path] of read(file).matchAll(new RegExp(`${ORIGIN}/(assets/[^"<\\s]+)`, 'g'))) {
      assert.ok(exists(path), `${file} references missing ${path}`);
    }
  }
});

test('all JSON-LD blocks parse', () => {
  for (const page of PAGES) assert.doesNotThrow(() => jsonLdBlocks(read(page)), page);
});

test('each showroom in JSON-LD links its Google Business profile and sits on its pin', () => {
  const graph = jsonLdBlocks(read('index.html')).find((b) => b['@graph'])['@graph'];
  assert.equal(graph.length, 6);
  for (const shop of graph) {
    const area = shop['@id'].split('#')[1];
    const gbp = GOOGLE_BUSINESS[area];
    assert.ok(gbp, `unknown showroom ${area}`);
    assert.equal(shop.hasMap, cidUrl(gbp.cid), `${area} hasMap`);
    assert.ok(shop.sameAs?.includes(cidUrl(gbp.cid)), `${area} sameAs`);
    assert.equal(shop.url, `${ORIGIN}/#locations`, `${area} url`);
    assert.equal(shop.parentOrganization?.['@id'], `${ORIGIN}/#organization`, `${area} parent`);
    const distance = metres({ lat: shop.geo.latitude, lng: shop.geo.longitude }, gbp);
    assert.ok(distance <= MAX_PIN_DISTANCE_M, `${area} geo is ${Math.round(distance)} m from its Google pin`);
  }
});

test('organisation JSON-LD no longer points at a generic Maps search', () => {
  const org = jsonLdBlocks(read('index.html')).find((b) => b['@type'] === 'Organization');
  for (const link of org.sameAs ?? []) assert.ok(!link.includes('/maps/place/Fairdeal+International'), link);
});

test('showroom finder "Get Directions" opens the exact Google Business profile', () => {
  const js = read('assets/js/showroom-finder.js');
  const html = read('index.html');
  // The three short links Harsh supplied stay; the three generic searches are replaced.
  for (const area of ['garia', 'sonarpur', 'baruipur']) {
    assert.ok(js.includes(cidUrl(GOOGLE_BUSINESS[area].cid)), `${area} map link`);
  }
  assert.ok(!js.includes('/maps/search/'), 'no generic Maps search links remain');
  assert.match(html, /id="sfMap" href="https:\/\/maps\.app\.goo\.gl\//, 'initial Behala link unchanged');
});

test('Behala uses its current phone line, 9836 582 244 (old 9051 812 244 is dead)', () => {
  for (const file of ['index.html', 'assets/js/showroom-finder.js']) {
    const text = read(file);
    assert.ok(!/9051\s?812\s?244|919051812244|90518-12244/.test(text), `${file} still has the old Behala number`);
    assert.ok(text.includes('919836582244'), `${file} missing the new Behala tel: link`);
  }
});
