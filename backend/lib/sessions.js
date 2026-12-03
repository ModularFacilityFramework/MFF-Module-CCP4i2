// Sign-in for the proxied CCP4i2 app (core's registerIdentifiedRoute), as in
// mff-desk: the MFF page asks for a one-use ticket (60 s, bound to the user),
// the frame opens <prefix>/...?mff_ticket=<ticket>, identify() takes the
// ticket, the route sets an HttpOnly SameSite=Strict cookie limited to the
// prefix and redirects to the same address without the ticket. Every later
// request (pages, scripts, API calls) is identified by that cookie.
const crypto = require('crypto');

const TICKET_MS = 60 * 1000;
const SESSION_MS = 12 * 3600 * 1000; // absolute limit; ended earlier by sign-out
const COOKIE = 'mff_ccp4i2';

function createSessions() {
  const tickets = new Map(); // hash -> { userId, expires }
  const sessions = new Map(); // hash -> { userId, expires }
  const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

  function sweep() {
    const now = Date.now();
    for (const [k, v] of tickets) if (v.expires < now) tickets.delete(k);
    for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
  }
  setInterval(sweep, 60000).unref();

  function newTicket(userId) {
    const ticket = crypto.randomBytes(32).toString('base64url');
    tickets.set(hash(ticket), { userId, expires: Date.now() + TICKET_MS });
    return ticket;
  }

  function readCookie(req) {
    const header = String(req.headers.cookie || '');
    for (const part of header.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }

  // identify(req) -> userId | null. Sets req.ccp4i2NewSession when a ticket
  // was used, for the route to turn into a cookie.
  function identify(req) {
    const url = new URL(req.originalUrl || req.url, 'http://x');
    const ticket = url.searchParams.get('mff_ticket');
    if (ticket) {
      const key = hash(ticket);
      const t = tickets.get(key);
      tickets.delete(key);
      if (!t || t.expires < Date.now()) return null;
      const sid = crypto.randomBytes(32).toString('base64url');
      sessions.set(hash(sid), { userId: t.userId, expires: Date.now() + SESSION_MS });
      req.ccp4i2NewSession = sid;
      return t.userId;
    }
    const sid = readCookie(req);
    if (!sid) return null;
    const s = sessions.get(hash(sid));
    if (!s || s.expires < Date.now()) return null;
    return s.userId;
  }

  function cookieHeader(sid, path, secure) {
    return `${COOKIE}=${sid}; Path=${path}/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_MS / 1000)}${secure ? '; Secure' : ''}`;
  }

  function endUser(userId) {
    for (const [k, v] of sessions) if (v.userId === userId) sessions.delete(k);
    for (const [k, v] of tickets) if (v.userId === userId) tickets.delete(k);
  }

  return { newTicket, identify, cookieHeader, endUser, count: () => sessions.size };
}

module.exports = { createSessions, COOKIE };
