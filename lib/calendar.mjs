// Fetching a linked calendar (.ics) without letting the server reach this PC or the local network.
import { safeFetch } from "../../../shared/node/safe-fetch.mjs";

const httpError = (status, message) => Object.assign(new Error(message), { status });

export function calendarUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim().replace(/^webcal:/i, "https:")); } catch { throw httpError(400, "That is not a link. Paste the full https:// link."); }
  if (u.protocol !== "https:") throw httpError(400, "Use an https:// link.");
  return u;
}

/** The calendar text. Every address the host resolves to is checked, and the body is capped. @param {string} raw @param {object} [opts] test hooks (resolve, fetchImpl) */
export async function fetchCalendar(raw, opts = {}) {
  const u = calendarUrl(raw);
  let r;
  try {
    r = await safeFetch(u.href, { allow: [u.hostname.toLowerCase()], maxBytes: 5_000_000, timeoutMs: 15000, headers: { accept: "text/calendar" }, ...opts });
  } catch (e) {
    if (/private or loopback/.test(e.message)) throw httpError(400, "That link points inside this network.");
    if (/byte cap/.test(e.message)) throw httpError(502, "That calendar is too big (over 5 MB).");
    throw httpError(502, "The calendar could not be reached.");
  }
  if (!r.ok) throw httpError(502, r.status === 404 ? "The calendar link no longer works. Make a new share link." : `The calendar answered ${r.status}.`);
  const text = r.text();
  if (!/BEGIN:VCALENDAR/.test(text)) throw httpError(502, "That link did not return a calendar (.ics).");
  return text;
}
