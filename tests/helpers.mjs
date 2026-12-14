// Shared helpers for the static-site checks. No dependencies: Node 22 only.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ORIGIN = 'https://fairdealshop.in';

/** Pages that Netlify serves and search engines index. */
export const PAGES = ['index.html', 'privacy-policy.html', 'terms.html'];

/** Every published text file the SEO / contact checks must cover. */
export const PUBLISHED_TEXT_FILES = [
  ...PAGES,
  '404.html',
  'sitemap.xml',
  'robots.txt',
  'site.webmanifest',
  'assets/img/ui/og-image.svg',
  'assets/js/enquiry.js',
  'assets/js/showroom-finder.js',
];

export const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
export const exists = (rel) => existsSync(join(ROOT, rel));

/** Attribute value of the first tag matching `tagPattern` that has `attr`. */
export function metaContent(html, selectorAttr, selectorValue) {
  const re = new RegExp(`<meta[^>]*${selectorAttr}="${selectorValue}"[^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  return tag?.match(/content="([^"]*)"/i)?.[1];
}

export function canonicalOf(html) {
  return html.match(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/i)?.[1];
}

export function titleOf(html) {
  return html.match(/<title>([\s\S]*?)<\/title>/i)?.[1].trim();
}

export function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1]));
}

/** Decode the handful of HTML entities used in titles/descriptions. */
export function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
}
