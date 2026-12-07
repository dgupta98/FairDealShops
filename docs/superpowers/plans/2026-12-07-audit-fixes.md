# Audit Fixes (5 Dec 2026 audit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Fix the five audit findings on fairdealshop.in: wrong domain in SEO tags, dead contact email, unprotected enquiry form, SEO basics, Netlify security headers.

**Architecture:** Static site, Netlify publishes the repo root. Checks are node:test files under `tests/` (no dependencies). Form hardening is a pure ES module (`assets/js/enquiry-guard.js`) unit-tested in Node and used by `enquiry.js`; the server-side copy lives in `server/apps-script/Code.gs` for Harsh to paste into Apps Script. Headers/redirects are verified by a small Python server (`tools/serve_netlify.py`) that applies `netlify.toml` rules, driven by Playwright.

**Tech Stack:** HTML, vanilla ES modules, Netlify `netlify.toml`, Google Apps Script, Node 22 `node:test`, Python 3 `tomllib`, Playwright.

**Spec:** Coordinator brief + audit https://claude.ai/artifact/GfaNdFBtnE14SLNMfqEzDn

## Global Constraints
- Production origin: `https://fairdealshop.in` (no www, no trailing path beyond `/`).
- No commit / push / PR without Harsh's explicit approval.
- Contact email unknown: use placeholder `REPLACE-WITH-REAL-EMAIL@fairdealshop.in` marked with `TODO(harsh)` comments; never invent an address.
- No new runtime dependencies; no inline JS (CSP `script-src 'self'`).
- Don't change visual design.

## Review Focus
1. Real user with autofill submits fast → must not be silently dropped (time trap ≤ 2 s).
2. Phone typed as `+91 98300 12345`, `098300-12345`, `(033) 2400 1234` → accepted; junk like `abc` → rejected.
3. Name/message starting with `=`, `+`, `-`, `@`, tab or CR → stored as text in the Sheet, WhatsApp text unchanged.
4. CSP must not block: self fonts, map iframe (maps.google.com → www.google.com), Apps Script POST (script.google.com → script.googleusercontent.com redirect), WhatsApp popup.
5. Blocking internal files must not block `/`, `/privacy-policy`, `/terms`, `/assets/*`, `/sitemap.xml`, `/robots.txt`, `/site.webmanifest`.

---

### Task 1: Canonical domain → fairdealshop.in
**Files:** Modify `index.html`, `privacy-policy.html`, `terms.html`, `sitemap.xml`, `robots.txt`, `assets/img/ui/og-image.svg`. Test: `tests/site.test.mjs`.
- [ ] Test `no published file references fairdealinternational.in`; test `each page canonical equals https://fairdealshop.in/<page>`; test `sitemap locs all start with https://fairdealshop.in/`; test `robots Sitemap line = https://fairdealshop.in/sitemap.xml`.
- [ ] Run → FAIL. Replace domain. Run → PASS.

### Task 2: Contact email placeholder
**Files:** same HTML pages + JSON-LD. Test: `no page references fairdeal.com`; `every mailto uses the single placeholder constant`.
- [ ] Red → replace (visible text, mailto, JSON-LD `email`) with placeholder + `TODO(harsh)` comment → green.

### Task 3: Enquiry form hardening
**Files:** Create `assets/js/enquiry-guard.js`, `server/apps-script/Code.gs`, `tests/enquiry-guard.test.mjs`. Modify `assets/js/enquiry.js`, `index.html` (honeypot field, button id, no `onclick`), `assets/css/components.css` (`.hp-field`).
**Interfaces (enquiry-guard.js):**
- `sanitizeText(value: string, maxLen: number): string` — strip control chars except `\n`, collapse >2 newlines, trim, cap length.
- `escapeForSheet(value: string): string` — prefix `'` when first char is one of `= + - @ \t \r`.
- `normalizePhone(value: string): string | null` — keep digits and a leading `+`; valid when 10–13 digits; else `null`.
- `isLikelyBot({ honeypot: string, elapsedMs: number }): boolean` — true if honeypot non-empty or elapsedMs < `MIN_FILL_MS` (2000).
- `createThrottle({ storage, now, key, minIntervalMs, maxPerWindow, windowMs })` → `{ check(): { allowed: boolean, retryAfterMs: number }, record(): void }`; storage failures fail-open.
- `FIELD_LIMITS = { name: 80, phone: 20, email: 120, product: 80, showroom: 40, message: 1000 }`.
- [ ] Write tests for each export incl. Review Focus 1–3 → FAIL (module missing) → implement → PASS.
- [ ] Wire into `enquiry.js`: bot → fake success (no POST, no WhatsApp); throttled → alert with wait time; sheet payload escaped; WhatsApp text uses sanitized (unescaped) values.
- [ ] `Code.gs`: same checks server-side + CacheService rate limit (per phone 3/10 min, global 30/min) + LockService append + formula escaping on every cell.

### Task 4: SEO basics
**Files:** `index.html`, `privacy-policy.html`, `terms.html`, `assets/js/showroom-finder.js`, `sitemap.xml`, create `assets/img/ui/og-image.png` (1200×630, rendered from the SVG). Tests in `tests/site.test.mjs`.
- [ ] Tests: title ≤ 65 chars; meta description 70–160 chars; every `<img>` has non-empty alt (or `alt=""` + aria-hidden for decorative); og:image file exists locally and is 1200×630 PNG; JSON-LD parses; each LocalBusiness has `hasMap` = `https://maps.google.com/?cid=<verified CID>` and geo within 300 m of the verified Google Business pin; showroom-finder links for Garia/Sonarpur/Baruipur point to their CID URL.
- [ ] Red → implement → green.

### Task 5: Netlify security headers + hide internal files
**Files:** `netlify.toml`, create `404.html`, `tools/serve_netlify.py`, `tests/browser.check.mjs`. Modify `assets/js/hero-slider.js` + `index.html` (slider dots without `onclick`).
- [ ] Tests: no inline event handler attributes and no inline non-JSON-LD `<script>` in any page; `netlify.toml` `/*` block has CSP (with directives above), X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, COOP; redirects return 404 for `/AUDIT.md`, `/docs/*`, `/tools/*`, `/server/*`, `/tests/*`, `/Fairdeal*`.
- [ ] Browser check (Playwright against serve_netlify.py): zero CSP violations on load, tab switch, form submit; Apps Script POST attempted with escaped payload; WhatsApp popup opened; honeypot path posts nothing; blocked paths 404; public paths 200.
