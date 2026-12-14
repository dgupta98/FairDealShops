// End-to-end check in Chromium against tools/serve_netlify.py, which applies
// netlify.toml exactly as Netlify would. Verifies the CSP blocks nothing the
// site needs and the enquiry form guards behave. Not part of `node --test`
// (needs Playwright); run: node tests/browser.check.mjs
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { ROOT } from './helpers.mjs';

const require = createRequire(`${execSync('npm root -g').toString().trim()}/`);
const { chromium } = require('playwright');

const PORT = 8899;
const BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
};

const server = spawn('python3', ['tools/serve_netlify.py', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();

async function openPage(path, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const log = { violations: [], errors: [], posts: [], popups: [], dialogs: [] };
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on('pageerror', (e) => log.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
  page.on('dialog', async (d) => { log.dialogs.push(d.message()); await d.dismiss(); });
  // The sandbox has no internet: stand in for Google and WhatsApp. CSP is
  // enforced by the browser before these handlers ever see the request.
  await context.route('https://script.google.com/**', async (route) => {
    log.posts.push(JSON.parse(route.request().postData()));
    await route.fulfill({ status: 200, body: '{"status":"ok"}' });
  });
  await context.route(/https:\/\/(maps|www)\.google\.com\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>map</p>' }));
  await context.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'wa' }));
  context.on('page', (p) => { if (p !== page) log.popups.push(p.url()); });
  const response = await page.goto(BASE + path, { waitUntil: 'load' });
  log.violationsNow = () => page.evaluate(() => window.__cspViolations);
  return { page, log, response, context };
}

await check('home page: CSP header present, no CSP violations or JS errors on load', async () => {
  const { page, log, response } = await openPage('/');
  assert.match(response.headers()['content-security-policy'], /script-src 'self'/);
  await page.mouse.wheel(0, 20000);
  await page.waitForTimeout(1500);
  assert.deepEqual(await log.violationsNow(), []);
  assert.deepEqual(log.errors, []);
  const fontsOk = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
  assert.ok(fontsOk.some((f) => f.includes('Fraunces')) && fontsOk.some((f) => f.includes('DM Sans')), `fonts: ${fontsOk}`);
});

await check('showroom tabs swap the map and use the Google Business link', async () => {
  const { page, log } = await openPage('/');
  await page.click('.sf-tab[data-i="3"]');
  assert.equal(await page.getAttribute('#sfMap', 'href'), 'https://maps.google.com/?cid=1562624142747121849');
  assert.match(await page.getAttribute('#sfGmapFrame', 'src'), /Garia/);
  await page.waitForTimeout(800);
  assert.deepEqual(await log.violationsNow(), []);
});

await check('hero slider dots work without inline onclick', async () => {
  const { page } = await openPage('/');
  await page.click('.slider-dot[data-slide="2"]');
  assert.equal(await page.getAttribute('.slider-dot[data-slide="2"]', 'aria-current'), 'true');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.hero-slide')].findIndex((s) => s.classList.contains('active'))), 2);
});

async function fillForm(page, { name = 'Ravi Das', phone = '+91 98300 12345', message = 'Need a 1.5 ton AC' } = {}) {
  await page.fill('#fname', name);
  await page.fill('#fphone', phone);
  await page.fill('#fmessage', message);
  await page.check('#fauthorize');
}

await check('enquiry: valid submit posts escaped data to Sheet and opens WhatsApp unescaped', async () => {
  const { page, log } = await openPage('/');
  await page.waitForTimeout(2200);
  await fillForm(page, { name: '=HYPERLINK("http://x","y")', message: 'line1\n\n\n\nline2' });
  await page.click('#enquirySubmit');
  await page.waitForTimeout(800);
  assert.equal(log.posts.length, 1, 'one POST');
  assert.equal(log.posts[0].name, `'=HYPERLINK("http://x","y")`);
  assert.equal(log.posts[0].phone, `'+919830012345`);
  assert.equal(log.posts[0].message, 'line1\n\nline2');
  assert.equal(log.popups.length, 1, 'WhatsApp opened');
  const text = new URL(log.popups[0]).searchParams.get('text');
  assert.match(text, /\*Name:\* =HYPERLINK/);
  assert.deepEqual(await log.violationsNow(), []);
  // Second submit straight away is throttled.
  await page.click('#enquirySubmit');
  await page.waitForTimeout(300);
  assert.equal(log.posts.length, 1, 'throttled: no second POST');
  assert.match(log.dialogs.at(-1), /please wait/);
});

await check('enquiry: honeypot or instant submit sends nothing and shows nothing', async () => {
  const { page, log } = await openPage('/');
  await fillForm(page);
  await page.click('#enquirySubmit'); // < 2 s after load
  await page.waitForTimeout(2200);
  await page.evaluate(() => { document.getElementById('fwebsite').value = 'http://spam'; });
  await page.click('#enquirySubmit');
  await page.waitForTimeout(500);
  assert.equal(log.posts.length, 0);
  assert.equal(log.popups.length, 0);
  assert.equal(log.dialogs.length, 0);
});

await check('enquiry: bad phone is rejected with a message', async () => {
  const { page, log } = await openPage('/');
  await page.waitForTimeout(2200);
  await fillForm(page, { phone: '12345' });
  await page.click('#enquirySubmit');
  await page.waitForTimeout(300);
  assert.equal(log.posts.length, 0);
  assert.match(log.dialogs[0], /valid phone/);
});

await check('honeypot is invisible and unreachable by keyboard', async () => {
  const { page } = await openPage('/', { width: 390, height: 844 });
  const box = await page.locator('.hp-field').boundingBox();
  assert.ok(box.x + box.width < 0, `visible at x=${box.x}`);
  assert.equal(await page.getAttribute('#fwebsite', 'tabindex'), '-1');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'no horizontal scroll on mobile');
});

for (const path of ['/privacy-policy', '/terms', '/404.html']) {
  await check(`${path}: loads with no CSP violations or errors`, async () => {
    const { log } = await openPage(path);
    assert.deepEqual(await log.violationsNow(), []);
    assert.deepEqual(log.errors, []);
  });
}

await check('internal files 404, public files 200', async () => {
  const ctx = await browser.newContext();
  const status = async (p) => (await ctx.request.get(BASE + p)).status();
  for (const p of ['/AUDIT.md', '/docs/drafts/Fairdeal%20v2.html', '/tools/serve_netlify.py', '/server/apps-script/Code.gs', '/tests/helpers.mjs', '/.gitignore']) {
    assert.equal(await status(p), 404, p);
  }
  for (const p of ['/', '/privacy-policy', '/terms', '/sitemap.xml', '/robots.txt', '/site.webmanifest', '/assets/img/ui/og-image.png', '/assets/js/enquiry-guard.js']) {
    assert.equal(await status(p), 200, p);
  }
});

await check('screenshots for review', async () => {
  const { page } = await openPage('/');
  await page.locator('#enquiry').scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await page.locator('#enquiry').screenshot({ path: '/tmp/fd-enquiry.png' });
  const notFound = await openPage('/docs/drafts/x');
  await notFound.page.screenshot({ path: '/tmp/fd-404.png' });
});

await browser.close();
server.kill();
console.log(results.join('\n'));
process.exitCode = results.some((r) => r.startsWith('FAIL')) ? 1 : 0;
