// Enquiry form → posts to Google Sheets (via Apps Script web app) AND opens WhatsApp.
//
// Protection (audit 5 Dec 2026, item 3):
//   - hidden honeypot field + minimum fill time  → bots get a fake success
//   - per-browser throttle (localStorage)         → stops accidental/abusive repeats
//   - sanitised, length-capped fields             → no control chars or huge payloads
//   - formula escaping on the Sheet payload       → no "=HYPERLINK(...)" injection
// The Apps Script repeats all of this server-side (server/apps-script/Code.gs).
import {
  FIELD_LIMITS, sanitizeText, escapeForSheet, normalizePhone, isLikelyBot, createThrottle,
} from './enquiry-guard.js?v=1';

// The Apps Script Web App URL (ends in /exec). If it is ever blanked out the
// form still works: it skips the sheet write and goes straight to WhatsApp.
const SHEETS_ENDPOINT = 'https://script.google.com/macros/s/AKfycby2-NnARyFvb3C8QZNXPm17roXd8AR9CT8xz_QtRIZ0Uupw2VWWuwVitzBNOYF1rU3kZQ/exec';
const WHATSAPP_NUMBER = '917003364494';

const THROTTLE = createThrottle({
  storage: safeLocalStorage(),
  now: () => Date.now(),
  key: 'fd-enquiry-sent',
  minIntervalMs: 30 * 1000,
  maxPerWindow: 5,
  windowMs: 60 * 60 * 1000,
});

const pageLoadedAt = Date.now();

function safeLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
}

const valueOf = (id) => document.getElementById(id)?.value ?? '';

function readForm() {
  return {
    name: sanitizeText(valueOf('fname'), FIELD_LIMITS.name),
    phoneRaw: sanitizeText(valueOf('fphone'), FIELD_LIMITS.phone),
    email: sanitizeText(valueOf('femail'), FIELD_LIMITS.email),
    product: sanitizeText(valueOf('fproduct'), FIELD_LIMITS.product),
    showroom: sanitizeText(valueOf('fshowroom'), FIELD_LIMITS.showroom),
    message: sanitizeText(valueOf('fmessage'), FIELD_LIMITS.message),
    authorize: document.getElementById('fauthorize')?.checked === true,
    honeypot: valueOf('fwebsite'),
  };
}

/** Return an error message for the visitor, or null when the form is valid. */
function validationError(form, phone) {
  if (!form.name || !form.phoneRaw) return 'Please enter your name and phone number.';
  if (!phone) return 'Please enter a valid phone number (10 digits, with or without +91).';
  if (!form.authorize) {
    return 'Please authorize Fairdeal to send notifications via SMS / RCS / Call / Email / Whatsapp to continue.';
  }
  return null;
}

function sheetPayload(form, phone) {
  const cells = {
    name: form.name,
    phone,
    email: form.email,
    product: form.product,
    showroom: form.showroom,
    message: form.message,
  };
  const escaped = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, escapeForSheet(v)]));
  return {
    ...escaped,
    authorize: form.authorize,
    website: '', // honeypot, always empty from a real visitor
    source: 'Website Enquiry Form',
    page: location.origin + location.pathname,
    submittedAt: new Date().toISOString(),
  };
}

// Sent as text/plain so the browser doesn't issue a CORS preflight (Apps
// Script web apps don't reply to OPTIONS). Apps Script reads the raw body via
// e.postData.contents and parses it as JSON.
function postToSheet(payload) {
  if (!SHEETS_ENDPOINT) return;
  fetch(SHEETS_ENDPOINT, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

function whatsappText(form, phone) {
  const lines = ['Hi Fairdeal! I would like to enquire about a product.', '', `*Name:* ${form.name}`, `*Phone:* ${phone}`];
  if (form.email) lines.push(`*Email:* ${form.email}`);
  if (form.product) lines.push(`*Interested in:* ${form.product}`);
  if (form.showroom) lines.push(`*Preferred showroom:* ${form.showroom}`);
  if (form.message) lines.push(`*Message:* ${form.message}`);
  return `${lines.join('\n')}\n`;
}

function minutesUntil(ms) {
  const minutes = Math.ceil(ms / 60000);
  return minutes <= 1 ? 'a minute' : `${minutes} minutes`;
}

function submitEnquiry() {
  const form = readForm();

  // Bots get no feedback that they were caught: nothing is sent anywhere.
  if (isLikelyBot({ honeypot: form.honeypot, elapsedMs: Date.now() - pageLoadedAt })) return;

  const phone = normalizePhone(form.phoneRaw);
  const error = validationError(form, phone);
  if (error) {
    alert(error);
    return;
  }

  const { allowed, retryAfterMs } = THROTTLE.check();
  if (!allowed) {
    alert(`We've received your enquiry. To send another, please wait ${minutesUntil(retryAfterMs)} or message us directly on WhatsApp.`);
    return;
  }
  THROTTLE.record();

  // Fire-and-forget the sheet write; WhatsApp must open within the click.
  postToSheet(sheetPayload(form, phone));
  window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappText(form, phone))}`, '_blank', 'noopener');
}

document.getElementById('enquirySubmit')?.addEventListener('click', submitEnquiry);
