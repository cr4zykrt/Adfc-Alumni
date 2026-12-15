/* =========================================================
   Connection layer: the PHP/MySQL server (see /api) and the live chat (Firebase Firestore).
   People sign in with their ADFC enrollment account (email + password); the server answers with our own login token.
   Firebase is used ONLY for the live chat: the server hands approved members a pass (GET /room/pass).
   The page asks the server for fresh data every few seconds ("polling"), so approvals still update by themselves.
   ========================================================= */


/* email + password accounts: the session is saved in this browser, so people stay logged in even offline */
const LS = "adfc-local-session";
let localSession = null, authCb = null;
try { localSession = JSON.parse(localStorage.getItem(LS) || "null"); } catch {}
const localUser = () => localSession && { uid: localSession.user.uid, email: localSession.user.email, displayName: localSession.user.name };
async function getToken() {
  if (localSession) return localSession.token;      // one login for everyone: Google and email both end up as our own token
  throw new Error("Not signed in");
}
async function localPost(path, body) {
  let res;
  try { res = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { const e = new Error("Cannot reach the server"); e.code = "api/offline"; throw e; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || res.statusText); e.status = res.status; throw e; }
  return data;
}
function setLocal(d) {
  localSession = { token: d.token, user: d.user };
    clearOfflineData();
  try { localStorage.setItem(LS, JSON.stringify(localSession)); } catch {}
  if (authCb) authCb(localUser());
  return d;
}

// The API lives in the "api" folder next to this page (works at http://localhost/alumni/ and at the real site's root).
const API = location.pathname.replace(/[^/]*$/, "").replace(/\/$/, "") + "/api";

let offline = false;
let lastToken = null;
/* ===== offline outbox: changes made without internet wait here and are sent when the connection is back ===== */
const QUEUEABLE = [["POST", /^\/boards$/], ["POST", /^\/boards\/\d+\/comments$/], ["PATCH", /^\/me$/],
  ["POST", /^\/me\/work-history$/], ["PATCH", /^\/me\/work-history\/\d+$/], ["DELETE", /^\/me\/work-history\/\d+$/]];
const queueable = (m, p) => QUEUEABLE.some(([mm, re]) => mm === m && re.test(p));
const boxKey = () => "adfc-outbox-" + (localSession ? localSession.user.uid : "");
const readBox = () => { try { return JSON.parse(localStorage.getItem(boxKey()) || "[]"); } catch { return []; } };
const writeBox = list => { try { localStorage.setItem(boxKey(), JSON.stringify(list)); } catch {} };
function enqueue(method, path, body) {
  const list = readBox(); list.push({ method, path, body, at: Date.now() }); writeBox(list);
  window.dispatchEvent(new CustomEvent("api-queued", { detail: list.length }));
}
const clearOfflineData = () => { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage("clear-data"); };
let flushing = false;
async function flushOutbox() {
  if (flushing || !localSession) return;
  flushing = true; let sent = 0;
  try {
    for (;;) {
      const list = readBox(); if (!list.length) break;
      const it = list[0]; let res;
      try { res = await fetch(API + it.path, { method: it.method, cache: "no-store", headers: { Authorization: "Bearer " + localSession.token, "Content-Type": "application/json" }, body: JSON.stringify(it.body) }); }
      catch { break; }                                           // still offline: try again later
      if (res.status === 401 || res.status === 429 || res.status >= 500) break;
      writeBox(readBox().slice(1));                              // sent, or refused for good (4xx): either way it leaves the queue
      if (res.ok) sent++;
    }
  } finally { flushing = false; }
  if (sent) { window.dispatchEvent(new CustomEvent("api-synced", { detail: sent })); refreshAll(); }
}
window.addEventListener("online", flushOutbox);
/* back online: reconnect everything without the person having to reload */
window.addEventListener("online", () => {
  offline = false;
  setTimeout(() => {
    flushOutbox();             // send anything saved while offline
    refreshAll();              // pull fresh data right now
    window.dispatchEvent(new Event("viewchange"));   // wakes the live chat so it reconnects
  }, 800);
});
window.addEventListener("focus", flushOutbox);
setTimeout(flushOutbox, 3000);
async function call(method, path, body) {
  const token = await getToken();
    lastToken = token;
  let res;
  try {
    res = await fetch(API + path, {
      method, cache: "no-store",
      headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
        if (localSession && queueable(method, path)) { enqueue(method, path, body); return { ok: true, queued: true }; }
    if (!offline) { offline = true; window.dispatchEvent(new Event("api-offline")); }
    const err = new Error("Cannot reach the server"); err.code = "api/offline"; throw err;
  }
  offline = false;
  if (!res.ok) {
    if (res.status === 401 && localSession) { localSession = null; try { localStorage.removeItem(LS); } catch {} if (authCb) authCb(null); }   // saved email login expired
    let msg = ""; try { msg = (await res.json()).error; } catch {}
    const err = new Error(msg || res.statusText); err.status = res.status; throw err;
  }
  return res.json();
}

/* ===== LIVE CHAT (local: messages are in MySQL, fetched every 2 seconds) ===== */
const roomWatchers = new Set();
let chatLimit = 50;
const CHAT_PAGE = 50, CHAT_MAX = 500;
const hiddenKey = () => "adfc-hidden-" + (localSession ? localSession.user.uid : "");
const hiddenIds = () => { try { return new Set(JSON.parse(localStorage.getItem(hiddenKey()) || "[]")); } catch { return new Set(); } };

/* ----- polling helper: asks the server for fresh data now and then ----- */
// The free host allows only 50,000 requests a day for the whole site, so this is careful:
//  - a page that is not on screen is not refreshed (views = the pages that need this data)
//  - a hidden browser tab is not refreshed at all
//  - when nothing changes the waiting time slowly grows (up to 4x); when something changes it goes back to normal
//  - after an error it waits longer and longer (up to 60 seconds) instead of hammering the server
const loops = new Set();
const currentView = () => {
  const el = document.querySelector(".view:not([hidden])");
  return el && el.id.startsWith("view-") ? el.id.slice(5) : (location.hash.replace("#", "") || "overview");
};
function poll(fetcher, cb, err, every, views) {
  const base = every, ceiling = Math.max(base, Math.min(base * 4, 60000));
  let last = null, stopped = false, busy = false, again = false, timer = null, wait = base;
  const active = () => !document.hidden && (!views || views.includes(currentView()));
  const run = async () => {
    if (stopped) return;
    clearTimeout(timer);
    if (!active()) { timer = setTimeout(run, 1000); return; }   // not on screen yet: check again in a second (no request is sent)
    if (busy) { again = true; return; }
    busy = true;
    try {
      const data = await fetcher();
      const s = JSON.stringify(data);
      if (!stopped && s !== last) { last = s; wait = base; cb(data); } else wait = Math.min(Math.round(wait * 1.25), ceiling);
    } catch (e) { wait = Math.min(Math.max(wait, base) * 2, 60000); if (!stopped) err(e); }
    busy = false;
    if (stopped) return;
    if (again) { again = false; run(); } else timer = setTimeout(run, wait);
  };
  const loop = { run, reset: () => { wait = base; } };
  loops.add(loop); run();
  return () => { stopped = true; clearTimeout(timer); loops.delete(loop); };
}
const refreshAll = () => loops.forEach(l => { l.reset(); l.run(); });       // after I change something: update now
// coming back to this tab, clicking into the window, or opening another page: refresh what is on screen right away
let lastWake = 0;
const wakeUp = () => { const n = Date.now(); if (n - lastWake > 800) { lastWake = n; refreshAll(); } };
document.addEventListener("visibilitychange", () => { if (!document.hidden) wakeUp(); });
window.addEventListener("focus", wakeUp);
window.addEventListener("hashchange", wakeUp);
window.addEventListener("viewchange", wakeUp);

/* ----- "me" (my profile + am I an admin) is shared by watchProfile and watchAdmin ----- */
const meSubs = new Set();
let meStop = null, meLast = null;
function subscribeMe(pick, cb, err) {
  const sub = { pick, cb, err, last: undefined };
  const push = () => { const v = sub.pick(meLast); const s = JSON.stringify(v); if (s !== sub.last) { sub.last = s; sub.cb(v); } };
  meSubs.add(sub);
  if (!meStop) meStop = poll(() => call("GET", "/me"), d => { meLast = d; [...meSubs].forEach(s => s.push()); }, e => [...meSubs].forEach(s => s.err(e)), 20000);
  sub.push = push;
  if (meLast) Promise.resolve().then(() => meSubs.has(sub) && push());
  return () => {
    meSubs.delete(sub);
    if (!meSubs.size && meStop) { meStop(); meStop = null; meLast = null; }
  };
}

const noop = () => {};

export const fb = {
  onAuth: cb => {
    authCb = cb;
    cb(localSession ? localUser() : null);                      // the login saved in this browser (or nobody)
  },

  localLogin: async (email, password) => setLocal(await localPost("/auth/login", { email, password })),
    studentLogin: async studentNumber => setLocal(await localPost("/auth/student-login", { studentNumber })),
  signOutUser: async () => {
    localSession = null; try { localStorage.removeItem(LS); } catch {}
    clearOfflineData();
    if (authCb) authCb(null);
  },
  // my own profile (null while it does not exist yet)
  watchProfile: (uid, cb, err = noop) => subscribeMe(m => m.profile, cb, err),
  createProfile: async (uid, data) => { await call("POST", "/me", data); refreshAll(); },
  updateProfile: async (uid, data) => { await call("PATCH", "/me", data); refreshAll(); },
  myWork:   () => call("GET", "/me/work-history"),
  addWork:  async d => { const r = await call("POST", "/me/work-history", d); refreshAll(); return r; },
  editWork: async (id, d) => { const r = await call("PATCH", "/me/work-history/" + id, d); refreshAll(); return r; },
  delWork:  async id => { const r = await call("DELETE", "/me/work-history/" + id); refreshAll(); return r; },
  pendingWork: () => readBox().filter(i => /^\/me\/work-history/.test(i.path)),   // work changes still waiting to be sent
  adminWork: uid => call("GET", "/admin/alumni/" + encodeURIComponent(uid) + "/work-history"),
  adminGraduates: () => call("GET", "/admin/graduates"),
adminRecord: id => call("GET", "/admin/graduates/" + encodeURIComponent(id) + "/record"),
  // everyone (members only get the approved ones; admins with all = true get everybody)
  watchAlumni: (cb, err = noop, all = false) => poll(async () => {
    const list = await call("GET", "/alumni" + (all ? "?all=1" : ""));
    return { list, stats: all ? null : await call("GET", "/alumni/stats") };
  }, d => cb(d.list, d.stats), err, all ? 15000 : 60000),
  acceptConsent: async d => { const r = await call("POST", "/me/consent", d); refreshAll(); return r; },
  setPrivacy: async d => { const r = await call("PATCH", "/me/privacy", d); refreshAll(); return r; },
    confirmProfile: async () => { const r = await call("POST", "/me/confirm", {}); refreshAll(); return r; },
  // live chat: asks our own server every 2 seconds
  watchChat: (cb, err = noop) => {
    chatLimit = CHAT_PAGE;
    let stopped = false, busy = false, lastJson = "", failed = false;
    const w = { last: null, push: () => { if (w.last) { const h = hiddenIds(); cb(w.last.filter(m => !h.has(m.id)), { hasMore: !!w.hasMore }); } } };
    const run = async () => {
      if (stopped || busy || document.hidden || !localSession) return;
      busy = true;
      try {
        const d = await call("GET", "/chat?limit=" + chatLimit);
        const s = JSON.stringify(d); failed = false;
        if (!stopped && s !== lastJson) { lastJson = s; w.last = d.messages; w.hasMore = d.hasMore; w.push(); }
      } catch (e) { if (!failed && !stopped) { failed = true; err(e); } }
      busy = false;
    };
    w.restart = run;
    roomWatchers.add(w);
    const timer = setInterval(run, 2000);
    run();
    return () => { stopped = true; clearInterval(timer); roomWatchers.delete(w); };
  },
  sendChat: async m => {
    await call("POST", "/chat", { text: m.text || "", image: m.image || "", replyTo: m.replyTo || null });
    roomWatchers.forEach(w => w.restart());
  },
  unsendChat: async id => {
    await call("POST", "/chat/" + encodeURIComponent(id) + "/unsend", {});
    roomWatchers.forEach(w => w.restart());
  },
  hideChat: async id => {                                                        // "unsend for me": remembered in this browser only
    const h = hiddenIds(); h.add(String(id));
    try { localStorage.setItem(hiddenKey(), JSON.stringify([...h].slice(-500))); } catch {}
    roomWatchers.forEach(w => w.push());
  },
  watchOnline: (cb, err = noop) => poll(() => call("GET", "/online"), cb, err, 30000, ["community", "directory"]),
    goOffline: () => call("POST", "/offline"),
  leave: () => { if (lastToken) fetch(API + "/offline", { method: "POST", keepalive: true, headers: { Authorization: "Bearer " + lastToken } }).catch(() => {}); },
  watchBoards: (cb, err = noop) => poll(() => call("GET", "/boards"), cb, err, 15000, ["community", "admin"]),
  watchNotifications: (cb, err = noop) => poll(() => call("GET", "/notifications"), cb, err, 15000),
  markNotifRead: async id => { await call("POST", "/notifications/" + (id ? encodeURIComponent(id) + "/read" : "read")); refreshAll(); },
  postBoard: async p => { await call("POST", "/boards", { topic: p.topic, title: p.title, body: p.body }); refreshAll(); },
    editBoard: async (id, p) => { await call("PATCH", "/boards/" + encodeURIComponent(id), p); refreshAll(); },
  likeBoard: async id => { await call("POST", "/boards/" + encodeURIComponent(id) + "/like"); refreshAll(); },
  commentBoard: async (id, text, parentId) => { await call("POST", "/boards/" + encodeURIComponent(id) + "/comments", { text, parentId: parentId || null }); refreshAll(); },
  editComment: async (id, text) => { await call("PATCH", "/boards/comments/" + encodeURIComponent(id), { text }); refreshAll(); },
  deleteComment: async id => { await call("DELETE", "/boards/comments/" + encodeURIComponent(id)); refreshAll(); },

  // admin tools (the server only allows these for admins)
  watchAdmin: (email, cb) => subscribeMe(m => m.isAdmin, cb, () => {}),
  watchAdminLog: (cb, err = noop) => poll(() => call("GET", "/admin/log"), cb, err, 20000, ["admin"]),
  adminSetApproval: async (uid, approval) => { await call("POST", "/admin/alumni/" + encodeURIComponent(uid) + "/approval", { approval }); refreshAll(); },
  adminRemove: async uid => { await call("DELETE", "/admin/alumni/" + encodeURIComponent(uid)); refreshAll(); },
    getPrograms: () => call("GET", "/programs"),
  adminAddProgram: async name => { await call("POST", "/admin/programs", { name }); refreshAll(); },
  adminDeleteProgram: async id => { await call("DELETE", "/admin/programs/" + encodeURIComponent(id)); refreshAll(); },
  adminDeleteLog: async ids => { await call("POST", "/admin/log/delete", { ids }); refreshAll(); },
  deleteChat: async id => {
    await call("DELETE", "/chat/" + encodeURIComponent(id));
    roomWatchers.forEach(w => w.restart()); refreshAll();
  },
  deleteBoard: async id => { await call("DELETE", "/boards/" + encodeURIComponent(id)); refreshAll(); },
  
  // ---- mute, contact admin (support), Excel export ----
  watchSupport: (cb, err = noop) => poll(() => call("GET", "/support/me"), cb, err, 20000),
  sendSupport: async p => { const r = await call("POST", "/support/tickets", p); refreshAll(); return r; },
    chatReported: id => call("GET", "/support/reported/" + encodeURIComponent(id)),
      // ---- unread messages and older messages ----
  chatLoadOlder: () => { if (chatLimit >= CHAT_MAX) return false; chatLimit = Math.min(CHAT_MAX, chatLimit + CHAT_PAGE); roomWatchers.forEach(w => w.restart && w.restart()); return true; },
  chatReadGet: () => call("GET", "/chat/read"),
  chatReadSet: upTo => call("POST", "/chat/read", { upTo }),
      // ---- pinned announcements ----
  watchPins: (cb, err = noop) => poll(() => call("GET", "/pins"), cb, err, 20000, ["community"]),
  watchAdminPins: (cb, err = noop) => poll(() => call("GET", "/admin/pins"), cb, err, 15000, ["admin"]),
  adminCreatePin: async p => { const r = await call("POST", "/admin/pins", p); refreshAll(); return r; },
  adminUnpin: async id => { await call("POST", "/admin/pins/" + encodeURIComponent(id) + "/unpin", {}); refreshAll(); },
    watchMyPins: (cb, err = noop) => poll(() => call("GET", "/pins/mine"), cb, err, 20000, ["community"]),
  requestPin: async p => { const r = await call("POST", "/pins/request", p); refreshAll(); return r; },
  removePin: async id => { await call("POST", "/pins/" + encodeURIComponent(id) + "/remove", {}); refreshAll(); },
  adminApprovePin: async id => { await call("POST", "/admin/pins/" + encodeURIComponent(id) + "/approve", {}); refreshAll(); },
  adminRejectPin: async id => { await call("POST", "/admin/pins/" + encodeURIComponent(id) + "/reject", {}); refreshAll(); },
    // ---- events and reunions (RSVP) ----
  watchEvents: (cb, err = noop) => poll(() => call("GET", "/events"), cb, err, 20000, ["community"]),
  watchMyEvents: (cb, err = noop) => poll(() => call("GET", "/events/mine"), cb, err, 30000, ["community"]),
  watchAdminEvents: (cb, err = noop) => poll(() => call("GET", "/admin/events"), cb, err, 15000, ["admin"]),
  rsvpEvent: async (id, answer) => { const r = await call("POST", "/events/" + encodeURIComponent(id) + "/rsvp", { answer }); refreshAll(); return r; },
  requestEvent: async p => { const r = await call("POST", "/events/request", p); refreshAll(); return r; },
  removeEvent: async id => { await call("POST", "/events/" + encodeURIComponent(id) + "/remove", {}); refreshAll(); },
  adminCreateEvent: async p => { const r = await call("POST", "/admin/events", p); refreshAll(); return r; },
  adminUpdateEvent: async (id, p) => { await call("PATCH", "/admin/events/" + encodeURIComponent(id), p); refreshAll(); },
  adminCancelEvent: async id => { await call("POST", "/admin/events/" + encodeURIComponent(id) + "/cancel", {}); refreshAll(); },
  adminApproveEvent: async id => { await call("POST", "/admin/events/" + encodeURIComponent(id) + "/approve", {}); refreshAll(); },
  adminRejectEvent: async id => { await call("POST", "/admin/events/" + encodeURIComponent(id) + "/reject", {}); refreshAll(); },
  adminExportEvent: async id => {                          // the attendee list comes back as an Excel download
    const token = await getToken();
    let res;
    try { res = await fetch(API + "/admin/events/" + encodeURIComponent(id) + "/attendees", { method: "POST", cache: "no-store", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: "{}" }); }
    catch { const e = new Error("Cannot reach the server"); e.code = "api/offline"; throw e; }
    if (!res.ok) { let msg = ""; try { msg = (await res.json()).error; } catch {} throw new Error(msg || res.statusText); }
    return res.blob();
  },
  replySupport: async (id, message) => { await call("POST", "/support/tickets/" + encodeURIComponent(id) + "/messages", { message }); refreshAll(); },
  watchAdminSupport: (cb, err = noop) => poll(() => call("GET", "/admin/support"), cb, err, 15000, ["admin"]),
  adminReplySupport: async (id, message) => { await call("POST", "/admin/support/" + encodeURIComponent(id) + "/reply", { message }); refreshAll(); },
  adminSupportStatus: async (id, status) => { await call("POST", "/admin/support/" + encodeURIComponent(id) + "/status", { status }); refreshAll(); },
    adminDeleteSupport: async ids => { await call("POST", "/admin/support/delete", { ids }); refreshAll(); },
  watchAdminMutes: (cb, err = noop) => poll(() => call("GET", "/admin/mutes"), cb, err, 20000, ["admin"]),
  adminSetMute: async (uid, { posts, comments }, reason) => {
    await call("POST", "/admin/alumni/" + encodeURIComponent(uid) + "/mute", { posts: !!posts, comments: !!comments, reason });
    refreshAll();
    return { ok: true };
  },
  adminExportAlumni: async (year, program) => {          // the Excel file comes back as a download, not as JSON
    const token = await getToken();
    let res;
    try { res = await fetch(API + "/admin/export/alumni", { method: "POST", cache: "no-store", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ year: year || null, program: program || null }) }); }
    catch { const e = new Error("Cannot reach the server"); e.code = "api/offline"; throw e; }
    if (!res.ok) { let msg = ""; try { msg = (await res.json()).error; } catch {} throw new Error(msg || res.statusText); }
    return res.blob();
  },
};
