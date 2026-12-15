/* =========================================================
   ADFC Alumni Portal - enrollment-account login + MySQL database (see api.js and /server)
   Start the server (cd server, npm start) and open http://localhost:3000
   ========================================================= */

let fb = null;
try { ({ fb } = await import("./api.js")); } catch (err) { console.error("Sign-in service failed to load:", err); }

const INDUSTRIES = [
  "Education", "Engineering & Construction", "Hospitality & Tourism",
  "Information Technology", "Business & Finance", "Healthcare",
  "Government", "Other",
];
let PROGRAMS = [];   // comes from the server (the admin manages it in Admin > Programs)
async function loadPrograms() {
  try { PROGRAMS = (await fb.getPrograms()).map(p => p.name); } catch (e) { console.warn("Could not load programs", e); }
  return PROGRAMS;
}
const BOARD_TOPICS = ["Career Advice", "Job Openings", "Further Studies", "General"];
const PROTECTED = ["profile", "tracer", "community", "directory", "admin"];

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icons = () => window.lucide && lucide.createIcons();
const snip = (t, n) => (String(t).length > n ? String(t).slice(0, n) + "…" : String(t));
const fillSelect = (el, items, first) => {
  el.innerHTML = (first ? `<option value="">${first}</option>` : "") + items.map(i => `<option value="${esc(i)}">${esc(i)}</option>`).join("");
};

/* ---------- state ---------- */
// Everything below comes live from the MySQL database through the server (see api.js). Nothing is stored in this browser any more.
let authUser = null;      // the signed-in Google user (or null)
let myProfile = null;     // my alumni profile document (null until I finish sign-up)
let profileChecked = false;
let alumni = [];          // approved alumni (only loaded once I am approved)
let onlineIds = new Set();   // google ids of people who are online right now
let menuFor = null;          // id of the chat message whose "···" menu is open
let adminLog = [];        // what admins did (admins only)
let mySupport = { muted: false, reason: "", tickets: [] };   // me: am I muted, and my conversations with the admins
let adminSupport = [];                                        // admins: every support conversation
let mutedMap = new Map();                            
let mutedList = [];         // admins: uid -> reason, for every muted member
let pins = [];                                                // the pinned announcements this member may see
let adminPins = [];                                           // admins: every pin
let myPins = [];                                              // my own pin requests and live pins
let events = [];                                              // events this member may see
let adminEvents = [];                                         // admins: every waiting or live event
let myEvents = [];                                            // my own event proposals
let chatLastRead = 0, chatReadLoaded = false, chatDividerAt = null, chatWasVisible = false, chatReadBusy = false;   // unread tracking
let chatMore = false, chatOlderPending = null;                 // "Load older messages"
let allAlumni = [];       // everybody incl. pending / declined (admins only)
let statRows = [];        // anonymous {year, program, status, industry} rows behind the Overview numbers and Tracer Hub charts
let isAdmin = false;      // true when my Google email has a document in the "admins" collection
let adminChecked = false;
let adminJumped = false;
let prevApproval = null;
let chat = [];
let boards = [];
let notifs = [], notifSeen = null;   // notifications, and the ids I have already seen (for the pop-up toast)
const admHidden = new Set();         // admin Posts tab: posts whose comments are collapsed
let charts = {};
let tracerStatus = "Employed";
let unsubs = [];          // live listeners to stop on log out
let loginFlow = false;    // true between pressing "Continue with Google" and the profile being ready
let newAccount = false;   // true when this sign-in is creating a brand-new profile

/* small status helpers: full-screen "signing in" loader + a short toast message */
let toastTimer = null, toastHideTimer = null;
function showToastPlain(text, kind) {
  const t = $("#toast");
  clearTimeout(toastTimer); clearTimeout(toastHideTimer);       // a new message replaces the old one cleanly
  t.textContent = text; t.hidden = false;
    t.classList.remove("offline", "online"); if (kind) t.classList.add(kind);
  requestAnimationFrame(() => t.classList.add("show"));
  toastTimer = setTimeout(() => {
    t.classList.remove("show");
    toastHideTimer = setTimeout(() => { t.hidden = true; }, 300);
  }, 2800);
}
let busyTimer = null;
const BUSY_MIN = 1500;                                   // the loading screen stays at least this long (ms), so it never just flashes
let busyShownAt = 0, busyHideTimer = null;
const busyLeft = () => $("#busy").hidden ? 0 : Math.max(0, BUSY_MIN - (Date.now() - busyShownAt));
function setBusy(on, text = "Signing you in...") {
  clearTimeout(busyTimer); clearTimeout(busyHideTimer);
  if (on) {
    if ($("#busy").hidden) busyShownAt = Date.now();     // remember when it appeared
    $("#busyText").textContent = text; $("#busy").hidden = false;
    busyTimer = setTimeout(() => { $("#busy").hidden = true; loginFlow = false; showToast("Sign-in is taking too long. Please check your connection and try again."); }, 15000);
  } else if (!$("#busy").hidden) {
    busyHideTimer = setTimeout(() => { $("#busy").hidden = true; }, busyLeft());   // keep it on screen a little longer
  }
}

const me = () => (myProfile && myProfile.approval === "approved" && !myProfile.consentRequired ? myProfile : null);   // only APPROVED members count as logged in
const firstName = u => (u?.name || "").split(" ")[0] || "Alumni";
const shown = v => { const el = document.getElementById("view-" + v); return !!el && !el.hidden; };   // is this page really on screen?

/* ---------- routing ---------- */
function gateInfo(v) {
  if (authUser && (!profileChecked || (v === "admin" && !adminChecked))) return ["Please wait", "Loading your profile..."];
  if (!authUser) return ["Please log in", "This section is only for ADFC graduates. Log in with your enrollment account."];
  if (v === "admin") return ["Admins only", "This section is only for ADFC administrators."];
  if (!myProfile) return ["Almost there", "Finish creating your alumni profile to continue."];
    if (myProfile.consentRequired) return ["Privacy notice", "Please read and accept the Data Privacy Notice to continue."];
  if (me()) return ["Admins only", "This section is only for ADFC administrators."];
  if (myProfile.approval === "rejected") return ["Access declined", "Your alumni access was not approved. Please contact the ADFC alumni office if you think this is a mistake."];
  return ["Waiting for approval", "Your enrollment account is signed in. An ADFC administrator needs to confirm that you graduated and approve your alumni access. This page updates by itself as soon as you are approved."];
}
function currentView() {
  if (isAdmin) return "admin";                       // admins only ever see the dashboard
  const v = location.hash.replace("#", "") || "overview";
  return ["overview", ...PROTECTED].includes(v) ? v : "overview";
}
let shownView = null;
function route() {
  const v = currentView();
  const from = shownView;
  shownView = v;
  $$(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === v));   // highlight the tab right away
  if (from === v && transitionActive()) return;                                   // a swap to this page is already pending
  if (from && from !== v) playTransition(from, v, () => applyRoute(v));
  else applyRoute(v);
}
function applyRoute(v) {
  const waiting = PROTECTED.includes(v) && authUser && !profileChecked;           // signed in, still loading the profile
  const gated = PROTECTED.includes(v) && (v === "admin" ? !isAdmin : !me());
  $$(".view").forEach(s => s.hidden = true);
  $(gated ? "#view-gate" : `#view-${v}`).hidden = false;
  const g = gateInfo(v);
  $("#gateTitle").textContent = g[0]; $("#gateText").textContent = g[1];
  $$("#gateActions [data-open-auth]").forEach(b => { b.hidden = !!authUser; });
  $("#gateLogout").hidden = !authUser;
  $$(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === v));
  closeMenu();
  $$(".menu-link[href]").forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + v));
  window.scrollTo({ top: 0, behavior: "instant" });
  if (!gated) renderView(v);
    renderFreshBanner();
    window.dispatchEvent(new Event("viewchange"));
  const active = $(".tab.active");
  if (active) active.scrollIntoView({ inline: "center", block: "nearest" });
  icons();
}
function renderView(v) {
  if (v === "overview") renderOverview();
  if (v === "profile") renderProfile();
  if (v === "tracer") { renderWorkHistory(); renderTracerStats(); }
  if (v === "community") renderCommunity();
  if (v === "directory") renderDirectory();
  if (v === "admin") renderAdmin();
 if (!$("#admPaneDashboard").hidden) renderDashboard();
}
/* ---------- work history (alumni) + shared timeline ---------- */
const WSTAT = { Employed: "employed", Unemployed: "unemployed", "Further Studies": "further" };
function workTimelineHTML(list, editable) {
  if (!list.length) return `<p class="empty-state">No work history yet.</p>`;
  return `<ol class="work-timeline">` + list.map(w => `
    <li class="work-item${w.pending ? " is-pending" : ""}">
      <div class="work-years">${w.start} – ${w.end == null ? "Present" : w.end}</div>
      <div class="work-main">
        <span class="badge ${WSTAT[w.status]}">${esc(w.status)}</span>
        <h4>${esc(w.title || w.status)}</h4>
        <p>${esc([w.company, w.industry].filter(Boolean).join(" · "))}</p>
        ${w.pending ? `<small class="work-sync"><i data-lucide="clock"></i> Waiting to sync</small>` : ""}
      </div>
      ${editable && !w.pending ? `<div class="adm-actions"><button type="button" class="btn-link" data-w-edit="${w.id}">Edit</button><button type="button" class="btn-link" data-w-del="${w.id}">Delete</button></div>` : ""}
    </li>`).join("") + `</ol>`;
}
let myWork = [], editingWork = null, historyOpen = false;
/* the form changes its labels and fields to match the chosen status */
const WCFG = {
  Employed: {
    hint: "Add a job you hold or have held. Your newest entry becomes your current status.",
    job: true, industry: true,
    title: ["Position", "e.g. Administrative Assistant"], company: ["Company", "e.g. Department of Education"],
    start: "Year started", end: "Year ended", present: "I currently work here",
  },
  Unemployed: {
    hint: "Tell us when you have been without work. No job details are needed.",
    job: false, industry: false,
    start: "Unemployed since (year)", end: "Until (year)", present: "I'm still looking for work",
  },
  "Further Studies": {
    hint: "Add a course or degree you are taking or have taken.",
    job: true, industry: false,
    title: ["Course / degree", "e.g. Bachelor of Science in Accountancy"], company: ["School", "e.g. Asian Development Foundation College"],
    start: "Year enrolled", end: "Year finished (or expected)", present: "I'm still studying",
  },
};
function syncWorkForm() {
  const st = $("#wStatus").value, c = WCFG[st] || WCFG.Employed;
  $("#wHint").textContent = c.hint;
  $("#wJobFields").hidden = !c.job;
  $("#wIndustryWrap").hidden = !c.industry;
  $("#wOtherWrap").hidden = !c.industry || $("#wIndustry").value !== "Other";
  if (c.job) {
    $("#wTitleLbl").textContent = c.title[0];     $("#wTitle").placeholder = c.title[1];
    $("#wCompanyLbl").textContent = c.company[0]; $("#wCompany").placeholder = c.company[1];
  }
  $("#wStartLbl").textContent = c.start;
  $("#wEndLbl").textContent = c.end;
  $("#wPresentLbl").textContent = c.present;
  $("#wEnd").disabled = $("#wPresent").checked;
  if ($("#wPresent").checked) $("#wEnd").value = "";
  $("#wFormTitle").textContent = editingWork ? "Edit work entry" : "Set up my work";
}
function resetWorkForm() {
  editingWork = null; $("#workForm").reset(); $("#wCancel").hidden = true; syncWorkForm();
}
function syncHistoryToggle() {
  $("#workHistoryPanel").hidden = !historyOpen;
  $("#wToggle").setAttribute("aria-expanded", String(historyOpen));
  $("#wToggleText").textContent = historyOpen ? "Hide work history" : "View work history" + (myWork.length ? " (" + myWork.length + ")" : "");
}
async function renderWorkHistory() {
  $("#wIndustry").innerHTML = `<option value="">Select your industry</option>` + INDUSTRIES.map(i => `<option value="${esc(i)}">${esc(i)}</option>`).join("");
  resetWorkForm(); $("#workMsg").textContent = "";
  try { myWork = await fb.myWork(); } catch (e) { console.error(e); }          // offline: keep what we already have
  $("#workList").innerHTML = workTimelineHTML(workWithPending(myWork), true);
  syncHistoryToggle();
  icons();
}
/* work changes saved offline: shown in the list right away, marked "Waiting to sync" */
function workWithPending(list) {
  let out = list.slice(), n = 0;
  fb.pendingWork().forEach(p => {
    const id = (p.path.match(/(\d+)$/) || [])[1];
    if (p.method === "DELETE") out = out.filter(w => String(w.id) !== id);
    else if (p.method === "PATCH") out = out.map(w => String(w.id) === id ? { ...w, ...p.body, pending: true } : w);
    else out.unshift({ id: "q" + (n++), ...p.body, pending: true });
  });
  return out;
}
async function refreshWorkList() {                 // reloads only the list, so a form you are typing in is left alone
  try { myWork = await fb.myWork(); } catch { return; }
  $("#workList").innerHTML = workTimelineHTML(workWithPending(myWork), true);
  syncHistoryToggle(); icons();
}
window.addEventListener("api-synced", refreshWorkList);
$("#wToggle").addEventListener("click", () => {
  historyOpen = !historyOpen; syncHistoryToggle();
  if (historyOpen) $("#workHistoryPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("#wStatus").addEventListener("change", syncWorkForm);
$("#wIndustry").addEventListener("change", syncWorkForm);
$("#wPresent").addEventListener("change", syncWorkForm);
$("#wCancel").addEventListener("click", resetWorkForm);

$("#workForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("#workMsg"), st = $("#wStatus").value, c = WCFG[st] || WCFG.Employed;
  const data = {
    status: st,
    title: c.job ? $("#wTitle").value.trim() : "",
    company: c.job ? $("#wCompany").value.trim() : "",
    industry: !c.industry ? "" : $("#wIndustry").value === "Other" ? ($("#wOther").value.trim() || "Other") : $("#wIndustry").value,
    start: parseInt($("#wStart").value, 10),
    end: $("#wPresent").checked || !$("#wEnd").value ? null : parseInt($("#wEnd").value, 10),
  };
  const fail = t => { msg.className = "form-msg error"; msg.textContent = t; };
  if (c.job && (!data.title || !data.company)) { fail("Please fill in the " + c.title[0].toLowerCase() + " and the " + c.company[0].toLowerCase() + "."); return; }
  if (!data.start) { fail("Enter the " + c.start.toLowerCase().replace(" (year)", "") + " year."); return; }
  if (data.end !== null && data.end < data.start) { fail("The end year cannot be before the start year."); return; }
  try {
    const r = editingWork ? await fb.editWork(editingWork, data) : await fb.addWork(data);
    await renderWorkHistory();
    $("#workMsg").className = "form-msg";
    $("#workMsg").textContent = r && r.queued ? "Saved on this device. It will sync when you're back online." : "Saved. Thank you!";
  } catch (err) { fail(err.message || "Could not save. Please try again."); }
});

$("#workList").addEventListener("click", async e => {
  const ed = e.target.closest("[data-w-edit]"), del = e.target.closest("[data-w-del]");
  if (ed) {
    const w = myWork.find(x => String(x.id) === ed.dataset.wEdit); if (!w) return;
    editingWork = w.id;
    $("#wStatus").value = w.status; $("#wTitle").value = w.title; $("#wCompany").value = w.company; $("#wIndustry").value = INDUSTRIES.includes(w.industry) ? w.industry : (w.industry ? "Other" : ""); $("#wOther").value = w.industry && !INDUSTRIES.includes(w.industry) ? w.industry : "";
    $("#wStart").value = w.start; $("#wEnd").value = w.end == null ? "" : w.end; $("#wPresent").checked = w.end == null;
    syncWorkForm(); $("#wCancel").hidden = false; $("#workMsg").textContent = ""; $("#workCard").scrollIntoView({ behavior: "smooth" });
  }
  if (del && await uiConfirm("Delete this entry?", { title: "Delete entry", ok: "Delete" })) {
    try { await fb.delWork(del.dataset.wDel); await renderWorkHistory(); } catch (err) { console.error(err); }
  }
});
/* ---------- menu ---------- */
function renderMenu() {
  const u = myProfile || (isAdmin && authUser ? { name: authUser.displayName || "Admin", approval: "approved" } : null);
  const link = (v, label, cls = "") => `<a class="menu-link ${cls}${v === currentView() ? " active" : ""}" href="#${v}">${label}</a>`;
  $("#menuLinks").innerHTML =
    (isAdmin ? link("admin", "Admin Dashboard")
      : link("overview", "Overview") + link("profile", "My Profile") + link("tracer", "Tracer Hub") +
        link("community", "Community") + link("directory", "Directory")) +
    `<div class="menu-sep"></div>` + themeRow("menu") +
    (u
      ? `<div class="menu-user">${userAvatar(u)}<div class="adm-side-who"><strong>${esc(isAdmin ? "Alumni Admin" : u.name)}</strong><span>${isAdmin ? "Administrator" : "Alumni"}</span></div><button type="button" class="adm-side-out" id="logoutBtn" aria-label="Log out" title="Log out"><i data-lucide="log-out"></i></button></div>`
      : `<button class="menu-link primary" data-open-auth="login">Log in</button>
         `);
  const notifOK = !!u && !isAdmin && u.approval === "approved";
  const bell = notifOK ? `<button type="button" class="icon-btn notif-btn" data-notif aria-label="Notifications"><i data-lucide="bell"></i><span class="notif-badge" hidden></span></button>` : "";
  $("#navAuth").innerHTML = u
    ? `${bell}${isAdmin ? themeBtn() : ""}<div class="nav-account"><button type="button" class="nav-avatar" data-user-btn aria-label="Account menu" aria-expanded="false">${userAvatar(u)}</button><div class="nav-dropdown" hidden><strong>${esc(isAdmin ? "Alumni Admin" : u.name)}</strong><span>${u.approval === "approved" ? (isAdmin ? "Administrator" : "Alumni") : (u.approval === "rejected" ? "Declined" : "Pending")}</span>${themeRow()}<button type="button" class="dd-logout" data-logout><i data-lucide="log-out"></i> Log out</button></div></div>`
    : `<button type="button" class="icon-btn theme-btn" data-theme-toggle aria-label="Toggle dark mode"><i data-lucide="moon" class="ic-moon"></i><i data-lucide="sun" class="ic-sun"></i></button><button class="nav-link nav-link-accent" data-open-auth="login">Log in</button>`;
  $("#admSideUser").innerHTML = u && isAdmin
    ? `${userAvatar(u)}<div class="adm-side-who"><strong>${esc(isAdmin ? "Alumni Admin" : u.name)}</strong><span>${esc(u.email || "Administrator")}</span></div><button type="button" class="adm-side-out" data-logout aria-label="Log out" title="Log out"><i data-lucide="log-out"></i></button>`
    : "";
  $("#notifBtnM").hidden = !notifOK;
  if (!notifOK) $("#notifPanel").hidden = true;
  updateNotifBadge();
  icons();
}
function closeMenu() { document.body.classList.remove("menu-open"); $("#menuPanel").hidden = true; $("#menuBtn").setAttribute("aria-expanded", "false"); setMenuIcon("menu"); }
function setMenuIcon(name) { $("#menuBtn").innerHTML = `<i data-lucide="${name}"></i>`; icons(); }
const admPhone = () => isAdmin && window.matchMedia("(max-width: 959px)").matches;
function closeAdmDrawer() {
  if (!document.body.classList.contains("adm-drawer-open")) return;
  document.body.classList.remove("adm-drawer-open");
  $("#menuBtn").setAttribute("aria-expanded", "false"); setMenuIcon("menu");
}
document.addEventListener("click", e => {                     // tap the dark area outside the drawer to close it
  if (!document.body.classList.contains("adm-drawer-open")) return;
  const inside = e.composedPath().some(n => n.id === "menuBtn" || (n.classList && n.classList.contains("adm-side")));   // the path is recorded before the burger icon gets swapped
  if (!inside) closeAdmDrawer();
});
$("#admTabs").addEventListener("click", closeAdmDrawer);       // choosing a tab closes it
document.addEventListener("keydown", e => { if (e.key === "Escape") closeAdmDrawer(); });
window.addEventListener("resize", () => { if (!window.matchMedia("(max-width: 959px)").matches) closeAdmDrawer(); });
$("#menuBtn").addEventListener("click", () => {
  if (admPhone()) {                                           // admin on a phone: the burger opens the sidebar
    const open = !document.body.classList.contains("adm-drawer-open");
    document.body.classList.toggle("adm-drawer-open", open);
    $("#menuBtn").setAttribute("aria-expanded", String(open)); setMenuIcon(open ? "x" : "menu");
    return;
  }
  const open = $("#menuPanel").hidden;
  $("#menuPanel").hidden = !open; document.body.classList.toggle("menu-open", open);
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  setMenuIcon(open ? "x" : "menu");
});

/* ---------- overview ---------- */
function renderOverview() {
  const u = me();
  $("#heroActions").innerHTML = (!u && authUser && myProfile)
    ? `<span class="btn btn-ghost" style="pointer-events:none">${myProfile.approval === "rejected" ? "Access declined" : "Awaiting admin approval"}</span>`
    : u
    ? `<a class="btn" href="#profile"><i data-lucide="circle-user-round"></i> My Profile</a>
       <a class="btn btn-ghost" href="#tracer"><i data-lucide="chart-no-axes-column"></i> Tracer Hub</a>`
    : `<button class="btn" data-open-auth="login"><i data-lucide="log-in"></i> Log in</button>`;
  // the member list is only readable by signed-in alumni, so visitors see a dash
  const known = !!u;
  const employed = statRows.filter(a => a.status === "Employed").length;
  const further = statRows.filter(a => a.status === "Further Studies").length;
  const n = v => (known ? v : "—");
  $("#hcAlumni").textContent = n(alumni.length);
  $("#hcEmployed").textContent = n(employed);
  $("#hcStudies").textContent = n(further);
  $("#ovCount").textContent = n(alumni.length);
  const stats = [
    ["graduation-cap", "c-blue", n(alumni.length), "Alumni Registered"],
    ["briefcase", "c-green", n(employed), "Employed Graduates"],
    ["trending-up", "c-amber", n(further), "Pursuing Further Studies"],
    ["users", "c-blue", n(alumni.length), "Active Members"],
  ];
  $("#overviewStats").innerHTML = stats.map(([i, c, v, l]) =>
    `<div class="stat-card"><span class="ico ${c}" style="display:block;margin:0"><i data-lucide="${i}"></i></span><strong>${v}</strong><span>${l}</span></div>`).join("");
  icons();
}

/* ---------- profile ---------- */
function statusBadge(s) {
  const cls = s === "Employed" ? "employed" : s === "Unemployed" ? "unemployed" : s === "Further Studies" ? "further" : "unset";
  return `<span class="badge ${cls}">${esc(s || "No status")}</span>`;
}
/* ---------- profile freshness ---------- */
const FRESH_MS = 365 * 24 * 3600 * 1000;                        // a profile is "out of date" after 12 months
const isStale = p => !!p && !!p.freshAt && Date.now() - p.freshAt > FRESH_MS;
function renderFreshBanner() {
  const u = me();
  $("#freshBanner").hidden = !(u && !isAdmin && isStale(u));
}
function completeness(u) {
  const job = u.status === "Employed" || u.status === "Further Studies";
  const items = [["a profile photo", !!u.photo], ["your phone number", !!u.phone], ["your employment status", !!u.status]];
  if (job) items.push(["your job title or course", !!u.job], ["your company or school", !!u.company]);
  if (u.status === "Employed") items.push(["your industry", !!u.industry]);
  const done = items.filter(i => i[1]).length;
  return { pct: Math.round(done / items.length * 100), missing: items.filter(i => !i[1]).map(i => i[0]) };
}
$("#freshConfirm").addEventListener("click", async () => {
  const b = $("#freshConfirm"); b.disabled = true;
  try { const r = await fb.confirmProfile(); onProfile(r.profile); showToast("Thanks! Your profile is marked as up to date."); }
  catch (err) { console.error(err); showToast("Could not save. Please try again."); }
  finally { b.disabled = false; }
});
function renderProfile() {
  const u = me(); if (!u) return;
  $("#profName").textContent = u.name;
  $("#profSub").textContent = `Class of ${u.year} · ${u.program}`;
  setAvatar($("#profAvatar"), u);
  $("#photoRemove").hidden = !u.photo;
  const b = $("#profBadge");
  b.outerHTML = statusBadge(u.status).replace("<span", '<span id="profBadge"');
  const rows = [
    ["graduation-cap", "Graduation year", u.year],
    ["graduation-cap", "Degree program", u.program],
    ["briefcase", "Job title", u.job],
    ["building-2", "Company", u.company],
    ["chart-no-axes-column", "Industry", u.industry],
    ["phone", "Phone", /^\+639\d{9}$/.test(u.phone) ? phonePH(u.phone) : u.phone],
  ];
  $("#profInfo").innerHTML = rows.map(([i, l, v]) =>
    `<li><div class="info-ico"><i data-lucide="${i}"></i></div><div><small>${l}</small><span>${esc(v || "—")}</span></div></li>`).join("");
    const c = completeness(u);
  $("#profBarFill").style.width = c.pct + "%";
  $("#profBarPct").textContent = c.pct + "%";
  $("#profBarHint").textContent = c.missing.length ? "Still missing: " + c.missing.join(", ") + "." : "Your profile is complete.";
  $("#profFresh").textContent = "Last updated " + fmtDate(u.freshAt) + (isStale(u) ? " (over a year ago)" : "");
  $("#profFresh").classList.toggle("is-stale", isStale(u));
  $("#profShowDetails").checked = !!u.showDetails;
  $("#profConsentInfo").textContent = u.consentAt ? `(version ${u.consentVersion || "1.0"}) on ${fmtDate(u.consentAt)}.` : "";
  icons();
}

/* edit profile */

/* profile photo: shrunk to a small square JPEG and saved inside the profile (no extra storage service needed) */
const avatarHTML = (a, size = "avatar-md") => {
  const on = !a.id ? "" : onlineIds.has(a.id) ? " online" : " offline";     // green ring = online, grey ring = offline
  return a.photo && a.photo.startsWith("data:image/jpeg;base64,")
    ? `<div class="avatar ${size}${on} has-photo" style="background-image:url(${esc(a.photo)})"></div>`
    : `<div class="avatar ${size}${on}">${esc(a.name.charAt(0).toUpperCase())}</div>`;
};
function setAvatar(el, u) {
  const ok = u.photo && u.photo.startsWith("data:image/jpeg;base64,");
  el.textContent = ok ? "" : u.name.charAt(0).toUpperCase();
  el.style.backgroundImage = ok ? `url(${u.photo})` : "";
  el.classList.toggle("has-photo", !!ok);
}
function shrinkImage(file, side = 240) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.width, img.height), c = document.createElement("canvas");
      c.width = c.height = side;
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
      URL.revokeObjectURL(url);
      let q = 0.85, out = c.toDataURL("image/jpeg", q);
      while (out.length > 55000 && q > 0.4) { q -= 0.1; out = c.toDataURL("image/jpeg", q); }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}
$("#photoBtn").addEventListener("click", () => $("#photoInput").click());
$("#photoInput").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = ""; if (!file) return;
  const msg = $("#photoMsg"); msg.className = "form-msg";
  if (!file.type.startsWith("image/")) { msg.className = "form-msg error"; msg.textContent = "Please choose an image file."; return; }
  msg.textContent = "Uploading...";
  try {
    await fb.updateProfile(authUser.uid, { photo: await shrinkImage(file) });
    msg.textContent = "Photo updated.";
  } catch (err) { console.error(err); msg.className = "form-msg error"; msg.textContent = "Could not upload that photo. Try a different image."; }
});
$("#photoRemove").addEventListener("click", async () => {
  try { await fb.updateProfile(authUser.uid, { photo: "" }); $("#photoMsg").textContent = "Photo removed."; }
  catch (err) { console.error(err); }
});
/* Philippine mobile numbers: always +63 followed by 10 digits that start with 9 */
function phonePH(v) {
  if ("+63".startsWith(v)) return "+63";
  const rest = v.startsWith("+63") ? v.slice(3) : v;
  const d = rest.replace(/\D/g, "").replace(/^(63|0)+/, "").slice(0, 10);
  return ["+63", d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join(" ");
}
const phoneValue = id => { const v = $(id).value.replace(/\s/g, ""); return v === "+63" ? "" : v; };
const phoneOk = v => v === "" || /^\+639\d{9}$/.test(v);
["#ePhone", "#sPhone"].forEach(id => $(id).addEventListener("input", e => { e.target.value = phonePH(e.target.value); }));
$("#editProfileBtn").addEventListener("click", async () => {
  const u = me(); if (!u) return;
  await loadPrograms();
  fillSelect($("#eProgram"), PROGRAMS);
  $("#eName").value = u.name; $("#ePhone").value = phonePH(u.phone || "");
  $("#eYear").value = u.year; $("#eProgram").value = u.program;
  $("#editMsg").textContent = "";
  $("#editDialog").showModal();
});
$("#editForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("#eName").value.trim(), year = Number($("#eYear").value);
  if (!name || !year) { $("#editMsg").textContent = "Name and graduation year are required."; return; }
    const phone = phoneValue("#ePhone");
  if (!phoneOk(phone)) { $("#editMsg").textContent = "Enter a valid mobile number, like +639171234567."; return; }
  try {
    await fb.updateProfile(authUser.uid, { name, phone, year, program: $("#eProgram").value });
    $("#editDialog").close();
  } catch (err) { console.error(err); $("#editMsg").textContent = "Could not save. Please try again."; }
});

/* ---------- tracer hub ---------- */


function renderTracerStats() {                      // stats + charts - also refreshed live when others update
  const responses = statRows.filter(a => a.status);
  const employed = responses.filter(a => a.status === "Employed").length;
  $("#tsTotal").textContent = responses.length;
  $("#tsEmployed").textContent = (responses.length ? Math.round(employed / responses.length * 100) : 0) + "%";
  $("#tsIndustries").textContent = new Set(responses.map(a => a.industry).filter(Boolean).map(i => (INDUSTRIES.includes(i) ? i : "Other"))).size;
  drawCharts(responses);
}


function countBy(list, fn) {
  const m = {}; list.forEach(a => { const k = fn(a); if (k) m[k] = (m[k] || 0) + 1; }); return m;
}
function drawCharts(responses) {
  if (!window.Chart) return;
  Object.values(charts).forEach(c => c.destroy()); charts = {};
  Chart.defaults.font.family = '"Outfit", sans-serif';
  Chart.defaults.font.size = 13;
    Chart.defaults.color = currentTheme() === "dark" ? "#b6c6e3" : "#35507a";
  Chart.defaults.borderColor = currentTheme() === "dark" ? "rgba(255,255,255,.12)" : "rgba(14,42,73,.12)";

  const st = countBy(responses, a => a.status);
  charts.status = new Chart($("#chartStatus"), {
    type: "pie",
    data: { labels: Object.keys(st), datasets: [{ data: Object.values(st), backgroundColor: Object.keys(st).map(k => k === "Employed" ? "#1f56e0" : k === "Unemployed" ? "#f5a524" : "#8db3f3") }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
  });

  const by = countBy(responses, a => a.year);
  const years = Object.keys(by).sort();
  charts.batch = new Chart($("#chartBatch"), {
    type: "bar",
    data: { labels: years, datasets: [{ label: "Graduates", data: years.map(y => by[y]), backgroundColor: "#1f56e0", borderRadius: 8 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } },
  });

  const ind = countBy(responses, a => (INDUSTRIES.includes(a.industry) ? a.industry : "Other"));
  const colors = ["#1f56e0", "#0e2a49", "#8db3f3", "#3b82ff", "#5a43c9", "#f5a524", "#2f9a66", "#b3cdf3"];
  const labels = Object.keys(ind);
  charts.industry = new Chart($("#chartIndustry"), {
    type: "bar",
    data: { labels, datasets: [{ label: "Alumni", data: labels.map(l => ind[l]), backgroundColor: labels.map((_, i) => colors[i % colors.length]), borderRadius: 8 }] },
    options: { indexAxis: "y", responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { stepSize: 1 } } } },
  });
}

/* ---------- community ---------- */
function renderCommunity() {
  renderChat();
  fillSelect($("#bTopic"), BOARD_TOPICS);
  renderBoards();
    renderEvents();
}
$("#communityTabs").addEventListener("click", e => {
  const b = e.target.closest(".seg"); if (!b) return;
  $$(".seg").forEach(s => s.classList.toggle("active", s === b));
  $("#pane-chat").hidden = b.dataset.pane !== "chat";
  $("#pane-boards").hidden = b.dataset.pane !== "boards";
    $("#pane-events").hidden = b.dataset.pane !== "events";
});
const fmtTime = ts => new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
let replyTarget = null;      // the message I am replying to: { id, name, text }
let stickChat = true;
/* messages typed while offline wait here (saved in this browser) and are sent when the connection is back */
let chatOutbox = [], chatOutboxFor = null, chatFlushing = false;
const outKey = () => "adfc-chat-outbox-" + (authUser ? authUser.uid : "");
function outbox() {                           // loads this person's waiting messages the first time they are needed
  const k = outKey();
  if (chatOutboxFor !== k) { chatOutboxFor = k; try { chatOutbox = JSON.parse(localStorage.getItem(k) || "[]").map(p => ({ lid: p.lid, text: p.text, replyTo: p.replyTo })); } catch { chatOutbox = []; } }
  return chatOutbox;
}
const saveChatOutbox = () => { try { localStorage.setItem(outKey(), JSON.stringify(chatOutbox.map(p => ({ lid: p.lid, text: p.text, replyTo: p.replyTo })))); } catch {} };
async function flushChatOutbox() {
  if (chatFlushing || !authUser || !me()  || !outbox().length) return;
  chatFlushing = true; let sent = 0;
  try {
    while (outbox().length) {
      const p = chatOutbox[0];
      p.sending = true; renderChat();                              // hide its grey copy while it goes out, so it never shows twice
      try { await fb.sendChat({ uid: authUser.uid, name: me().name, text: p.text, replyTo: p.replyTo }); sent++; }
      catch (err) {
        if (err && err.code === "api/offline") { p.sending = false; break; }            // still offline: try again later
        console.error(err); showToast("A waiting message could not be sent");   // any other problem: drop it so it cannot block the rest
      }
      chatOutbox = chatOutbox.filter(x => x.lid !== p.lid); saveChatOutbox();
    }
  } finally { chatFlushing = false; renderChat(); if (sent) window.dispatchEvent(new CustomEvent("api-synced", { detail: sent })); }
}
const pendingChatHTML = () => outbox().filter(p => !p.sending).map(p => `<div class="msg-row me pending"><div class="msg-col">
  <div class="msg-line"><div class="msg me"><div class="msg-text">${esc(p.text)}</div></div></div>
  <div class="msg-tools"><span class="msg-time"><i data-lucide="clock"></i> Waiting for connection…</span><button type="button" class="msg-cancel" data-cancel-out="${p.lid}">Cancel</button></div>
</div></div>`).join("");
window.addEventListener("online", () => setTimeout(flushChatOutbox, 1500));
window.addEventListener("focus", flushChatOutbox);
setTimeout(flushChatOutbox, 4000);     // jump to the newest message after rendering
const who = n => (n || "").split(" ")[0];
function replyLabel(m) {
  const mine = m.uid === authUser?.uid, toMe = m.replyTo.uid === authUser?.uid, self = m.replyTo.uid === m.uid;
  if (mine) return self ? "You replied to yourself" : `You replied to ${who(m.replyTo.name)}`;
  return self ? `${who(m.name)} replied to themself` : toMe ? `${who(m.name)} replied to you` : `${who(m.name)} replied to ${who(m.replyTo.name)}`;
}
function chatAvatar(m) {
  const p = alumni.find(a => a.id === m.uid) || (m.uid === authUser?.uid ? myProfile : null);
return avatarHTML({ id: m.uid, name: m.name || "?", photo: p && p.photo }, "avatar-sm");
}
function renderChat() {
  applyMuteState();
  const body = $("#chatBody");
    const firstNewId = chatFirstNewId();                  // the first message that is new since the chat was opened
  const nearBottom = stickChat || body.scrollHeight - body.scrollTop - body.clientHeight < 90;
  $("#chatCount").textContent = `${chat.length}${chatMore || chat.length >= 500 ? "+" : ""} message${chat.length === 1 ? "" : "s"}`;
  body.innerHTML = chat.length
    ? olderBtnHTML() + chat.map(m => {
        const mine = m.uid === authUser?.uid;
        const bubble = m.unsent
          ? `<div class="msg unsent ${mine ? "me" : ""}" id="msg-${m.id}"><div class="msg-text">${mine ? "You unsent a message" : esc(who(m.name)) + " unsent a message"}</div></div>`
          : `<div class="msg ${mine ? "me" : ""}" id="msg-${m.id}">${chatImgHTML(m)}${m.text ? `<div class="msg-text">${esc(m.text)}</div>` : ""}</div>`;
        const menu = menuFor === m.id
          ? `<div class="msg-menu">${mine && !m.unsent ? `<button type="button" data-unsend="${m.id}">Unsend for everyone</button>` : ""}<button type="button" data-hide="${m.id}">Unsend for you</button>${mine || m.unsent ? "" : `<button type="button" data-report="${m.id}">Report to admin</button>`}</div>` : "";
        return `${m.id === firstNewId ? `<div class="chat-new"><span>New messages</span></div>` : ""}<div class="msg-row ${mine ? "me" : ""}">
          ${mine ? "" : `<div class="msg-ava">${chatAvatar(m)}</div>`}
          <div class="msg-col">
            ${mine ? "" : `<span class="msg-name">${esc(m.name)}</span>`}
            ${m.replyTo ? `<div class="reply-label"><i data-lucide="reply"></i>${esc(replyLabel(m))}</div>
              <button type="button" class="msg-quote" data-jump="${m.replyTo.id}">${esc(m.replyTo.text)}</button>` : ""}
            <div class="msg-line">${bubble}<span class="msg-more"><button type="button" class="msg-dots" data-more="${m.id}" title="More">&middot;&middot;&middot;</button>${menu}</span></div>
            <div class="msg-tools"><span class="msg-time">${fmtTime(m.ts)}</span>${m.unsent ? "" : `<button type="button" class="msg-reply" data-reply="${m.id}" title="Reply"><i data-lucide="reply"></i>Reply</button>`}${isAdmin ? `<button class="msg-del" data-del-chat="${m.id}" title="Delete message (admin)">&times;</button>` : ""}</div>
          </div>
        </div>`;
      }).join("")
    : (outbox().length ? "" : `<div class="chat-empty"><i data-lucide="message-square"></i>No messages yet. Start the conversation!</div>`);
  body.insertAdjacentHTML("beforeend", pendingChatHTML());
  if (chatOlderPending && chat.length > chatOlderPending.count) {        // older messages arrived: stay on the message that was on screen
    body.scrollTop = chatOlderPending.t + (body.scrollHeight - chatOlderPending.h); chatOlderPending = null;
  } else if (nearBottom && body.clientHeight) { body.scrollTop = body.scrollHeight; stickChat = false; }
    const openMenu = body.querySelector(".msg-menu");
  if (openMenu && openMenu.getBoundingClientRect().top < body.getBoundingClientRect().top) openMenu.classList.add("down");
  icons();
}
function setReply(m) {
  replyTarget = m;
  $("#replyBar").hidden = !m;
  if (m) { $("#replyName").textContent = "Replying to " + m.name; $("#replyText").textContent = m.text || "Photo"; $("#chatInput").focus(); }
}
$("#replyCancel").addEventListener("click", () => setReply(null));
$("#chatBody").addEventListener("click", e => {
    const dots = e.target.closest("[data-more]");
  if (dots) { menuFor = menuFor === dots.dataset.more ? null : dots.dataset.more; renderChat(); return; }
  const un = e.target.closest("[data-unsend]");
  if (un) {
    menuFor = null;
    uiConfirm("Unsend this message for everyone?", { title: "Unsend message", ok: "Unsend" }).then(ok => {
      if (ok) fb.unsendChat(un.dataset.unsend).catch(err => { console.error(err); showToast("Could not unsend that message"); });
      else renderChat();
    });
    return;
  }
  const hd = e.target.closest("[data-hide]");
  if (hd) {
    menuFor = null; chat = chat.filter(m => m.id !== hd.dataset.hide); renderChat();
    fb.hideChat(hd.dataset.hide).catch(err => { console.error(err); showToast("Could not remove that message"); });
    return;
  }
  const r = e.target.closest("[data-reply]");
  if (r) { const m = chat.find(x => x.id === r.dataset.reply); if (m) setReply({ id: m.id, name: m.name, text: m.text.length > 90 ? m.text.slice(0, 90) + "…" : m.text }); return; }
  const j = e.target.closest("[data-jump]");
  if (j) {
    const el = document.getElementById("msg-" + j.dataset.jump);
    if (!el) return showToast("That message is further up in the chat history");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }
});
document.addEventListener("click", e => {                      // click anywhere else closes the "···" menu
  if (menuFor && !e.composedPath().some(n => n.classList && n.classList.contains("msg-more"))) { menuFor = null; if (shown("community")) renderChat(); }
});
// emoji picker
const EMOJI = {
  "😀": "😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😛 😜 🤪 😎 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 😯 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 😷 🤒 🤕".split(" "),
  "👍": "👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 👋 🤝 🙏 👏 🙌 👐 🤲 💪 🙋 🤷 🤦 🙆 🙅 💁 🫶 🫡".split(" "),
  "❤️": "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✨ ⭐ 🌟 🔥 💯 🎉 🎊 💥 💫 🌈".split(" "),
  "🎓": "🎓 📚 ✏️ 📖 💼 🏆 🥇 🎯 💡 🚀 🌏 🏫 👨‍🎓 👩‍🎓 👨‍💻 👩‍💻 🧑‍🏫 📝 💻 📱 📅 ✅ ❌ ❓ ❗ 🔔 📢 🤝 🏢 ✈️ 🏖️ 🌴".split(" "),
  "🍕": "🍕 🍔 🍟 🌭 🍿 🍩 🍪 🎂 🍰 🍫 🍬 🍦 ☕ 🍵 🥤 🍺 🍎 🍌 🍉 🍇 🥭 🍍 🍜 🍣 🍱 🥗 🍳 🥞 🍞 🧀".split(" "),
  "⚽": "⚽ 🏀 🏐 🎾 🏸 🎱 🎮 🎵 🎶 🎤 🎧 🎬 📸 🎁 🎈 🌸 🌺 🌻 🌞 🌙 ⭐ ☀️ ⛅ 🌧️ ⚡ ❄️ 🐶 🐱 🐼 🦋 🐢 🐠".split(" "),
};
let emojiTab = "😀";
function renderEmoji() {
  $("#emojiTabs").innerHTML = Object.keys(EMOJI).map(k => `<button type="button" data-etab="${k}" class="${k === emojiTab ? "active" : ""}">${k}</button>`).join("");
  $("#emojiGrid").innerHTML = EMOJI[emojiTab].map(x => `<button type="button" data-emoji="${x}">${x}</button>`).join("");
}
function toggleEmoji(open) {
  const panel = $("#emojiPanel");
  const show = open === undefined ? panel.hidden : open;
  if (show) renderEmoji();
  panel.hidden = !show;
  $("#emojiBtn").setAttribute("aria-expanded", String(show));
}
$("#emojiBtn").addEventListener("click", () => toggleEmoji());
$("#emojiPanel").addEventListener("click", e => {
  const t = e.target.closest("[data-etab]");
  if (t) { emojiTab = t.dataset.etab; renderEmoji(); return; }
  const b = e.target.closest("[data-emoji]"); if (!b) return;
  const input = $("#chatInput"), s = input.selectionStart ?? input.value.length, en = input.selectionEnd ?? s;
  input.value = input.value.slice(0, s) + b.dataset.emoji + input.value.slice(en);
  const p = s + b.dataset.emoji.length; input.focus(); input.setSelectionRange(p, p);
});
document.addEventListener("click", e => {
  if ($("#emojiPanel").hidden) return;
  const inside = e.composedPath().some(n => n.id === "emojiPanel" || n.id === "emojiBtn");   // path is recorded before the tabs get re-drawn
  if (!inside) toggleEmoji(false);
});
document.addEventListener("keydown", e => { if (e.key === "Escape") { toggleEmoji(false); if (replyTarget) setReply(null); } });
$("#chatForm").addEventListener("submit", async e => {
  e.preventDefault();
  const text = $("#chatInput").value.trim(); if (!text && !chatImage) return;
  if (!me()) { showToast("Complete your profile first to join the chat"); return; }
    if (mySupport.mutedPosts && !isAdmin) { showToast("You are muted by an admin. Use Contact admin if you think this is a mistake."); return; }
  const reply = replyTarget;
  $("#chatInput").value = ""; toggleEmoji(false); setReply(null); stickChat = true;
  const queueIt = () => {                          // no connection: keep the message and send it when we are back online
    outbox();
    chatOutbox.push({ lid: "o" + Date.now() + Math.random().toString(36).slice(2, 6), text: text.slice(0, 500), replyTo: reply ? reply.id : null });
    saveChatOutbox(); renderChat();
    showToast("No connection. Your message will be sent when you're back online.", "offline");
  };
  try { await fb.sendChat({ uid: authUser.uid, name: me().name, text: text.slice(0, 500), replyTo: reply ? reply.id : null, image: chatImage }); setChatImage(""); }
  catch (err) {
    console.error(err);
    if (err.code === "api/offline") { queueIt(); return; }
    $("#chatInput").value = text; if (reply) setReply(reply);
    showToast(err.code === "permission-denied" ? "You cannot send messages right now. You may be muted by an admin: use Contact admin." : (err.message || "Could not send your message"));
  }
});
$("#chatBody").addEventListener("click", e => {    // Cancel on a waiting message
  const c = e.target.closest("[data-cancel-out]"); if (!c) return;
  chatOutbox = outbox().filter(p => p.lid !== c.dataset.cancelOut); saveChatOutbox(); renderChat();
});
let editingPost = null, editingCmt = null, replyingCmt = null;   // what is being edited / replied to right now
const openHist = new Set();                                       // expanded "edited" histories: "p:ID" or "c:ID"
const histHTML = (h, isPost) => `<div class="edit-history"><strong>Before the edits</strong>${h.length
  ? h.map((v, i) => `<div class="eh-item"><small>${i === 0 ? "Original" : "Version " + (i + 1)} · replaced ${fmtTime(v.ts)}</small>${isPost ? `<b>${esc(v.title)}</b>` : ""}<p>${esc(v.body)}</p></div>`).join("")
  : `<p class="eh-none">No earlier version was saved.</p>`}</div>`;
const focusKey = k => { const el = $(`#boardList [data-keep="${k}"]`); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch {} } };

function renderBoards() {
  const list = $("#boardList");
  const keep = {};           // remember what is being typed so the refresh does not wipe it
  $$("[data-keep]", list).forEach(el => { keep[el.dataset.keep] = el.value; });
  const act = document.activeElement, actKey = act && list.contains(act) ? act.dataset.keep : null;
  const selS = actKey ? act.selectionStart : 0, selE = actKey ? act.selectionEnd : 0;
  const mineId = authUser ? authUser.uid : null;
  const cmtMuted = !!mySupport.mutedComments && !isAdmin;

  const cmtHTML = (c, isReply) => {
    const own = c.uid === mineId, editing = editingCmt === c.id;
    return `
      <div class="cmt${isReply ? " cmt-reply" : ""}">
        <div class="cmt-head"><strong>${esc(c.name)}</strong><span>${fmtTime(c.ts)}</span>${c.edited ? `<button type="button" class="edited-tag" data-hist="c:${c.id}">edited</button>` : ""}</div>
        ${editing
          ? `<div class="cmt-form"><input class="input" data-keep="ec:${c.id}" maxlength="500" value="${esc(c.text)}" /><button type="button" class="btn btn-primary" data-save-cmt="${c.id}">Save</button><button type="button" class="btn-link" data-cancel-cmt="${c.id}">Cancel</button></div>`
          : `<p>${esc(c.text)}</p>`}
        ${openHist.has("c:" + c.id) ? histHTML(c.history, false) : ""}
        <div class="cmt-actions">
          ${cmtMuted ? "" : `<button type="button" class="btn-link" data-reply-cmt="${c.id}">Reply</button>`}
          ${own && !editing && !cmtMuted ? `<button type="button" class="btn-link" data-edit-cmt="${c.id}">Edit</button>` : ""}
          ${own || isAdmin ? `<button type="button" class="btn-link" data-cdel="${c.id}">Delete</button>` : ""}
        </div>
        ${replyingCmt === c.id && !cmtMuted ? `<div class="cmt-form"><input class="input" autocomplete="off" data-keep="r:${c.id}" maxlength="500" value="${isReply ? esc("@" + c.name + " ") : ""}" placeholder="Reply to ${esc(c.name)}…" /><button type="button" class="btn btn-primary" data-send-reply="${c.id}">Reply</button><button type="button" class="btn-link" data-cancel-reply="1">Cancel</button></div>` : ""}
      </div>`;
  };

  list.innerHTML = boards.length
    ? boards.map(b => {
      const own = b.uid === mineId, editing = editingPost === b.id;
      return `
      <article class="card board-item" id="post-${b.id}">
        <span class="chip"><i data-lucide="hash"></i> ${esc(b.topic)}</span>
        ${editing
          ? `<input class="input" data-keep="et:${b.id}" maxlength="120" value="${esc(b.title)}" />
             <textarea class="input" data-keep="eb:${b.id}" rows="3" maxlength="2000">${esc(b.body)}</textarea>
             <div class="board-actions"><button type="button" class="btn btn-primary" data-save-post="${b.id}">Save</button><button type="button" class="btn btn-outline" data-cancel-post="${b.id}">Cancel</button></div>`
          : `<h4>${esc(b.title)}</h4><p>${esc(b.body)}</p>`}
        <div class="board-meta"><span>${esc(b.name)}</span><span>${fmtTime(b.ts)}</span>
          ${b.edited ? `<button type="button" class="edited-tag" data-hist="p:${b.id}">edited</button>` : ""}
          ${own && !editing && !(mySupport.mutedPosts && !isAdmin) ? `<button type="button" class="btn-link" data-edit-post="${b.id}">Edit</button>` : ""}
          ${own || isAdmin ? `<button type="button" class="btn-link" data-bdel="${b.id}">Delete</button>` : ""}</div>
        ${openHist.has("p:" + b.id) ? histHTML(b.history, true) : ""}
        <div class="board-react">
          <button type="button" class="like-btn${b.liked ? " liked" : ""}" data-like="${b.id}"><i data-lucide="heart"></i><span>${b.likes}</span></button>
          <span class="cmt-count"><i data-lucide="message-circle"></i>${b.comments.length}</span>
        </div>
        <div class="board-comments">
          ${b.comments.filter(c => !c.parent).map(c => `<div class="cmt-thread">${cmtHTML(c, false)}<div class="cmt-replies">${b.comments.filter(r => r.parent === c.id).map(r => cmtHTML(r, true)).join("")}</div></div>`).join("")}
          ${cmtMuted
            ? `<div class="cmt-form is-muted"><p class="mute-note"><i data-lucide="volume-x"></i><span>You are muted from commenting by an admin. You can still post discussions.</span></p></div>`
            : `<div class="cmt-form"><input class="input" data-keep="n:${b.id}" maxlength="500" placeholder="Write a comment…" autocomplete="off" /><button type="button" class="btn btn-primary" data-send-cmt="${b.id}">Send</button></div>`}
        </div>
      </article>`;
    }).join("")
    : `<p class="muted result-count">No discussions yet. Be the first to post!</p>`;

  $$("[data-keep]", list).forEach(el => { if (keep[el.dataset.keep] !== undefined) el.value = keep[el.dataset.keep]; });
  if (actKey) { const el = list.querySelector(`[data-keep="${actKey}"]`); if (el) { el.focus(); try { el.setSelectionRange(selS, selE); } catch {} } }
  icons();
}

async function sendComment(postId) {
  const inp = $(`#boardList [data-keep="n:${postId}"]`), text = inp ? inp.value.trim() : "";
  if (!text || !me()) return;
  if (mySupport.mutedComments && !isAdmin) { showToast("You are muted from commenting by an admin. Use Contact admin if you think this is a mistake."); return; }
  inp.value = "";
  try { await fb.commentBoard(postId, text.slice(0, 500)); }
  catch (err) { console.error(err); inp.value = text; showToast("Could not post your comment"); }
}
async function sendReply(cmtId) {
  const inp = $(`#boardList [data-keep="r:${cmtId}"]`), text = inp ? inp.value.trim() : "";
  const post = boards.find(b => b.comments.some(c => c.id === cmtId));
  if (!text || !post || !me()) return;
  if (mySupport.mutedComments && !isAdmin) { showToast("You are muted from commenting by an admin. Use Contact admin if you think this is a mistake."); return; }
  try { await fb.commentBoard(post.id, text.slice(0, 500), cmtId); replyingCmt = null; renderBoards(); }
  catch (err) { console.error(err); showToast("Could not post your reply"); }
}
async function saveComment(cmtId) {
  const inp = $(`#boardList [data-keep="ec:${cmtId}"]`), text = inp ? inp.value.trim() : "";
  if (!text) return showToast("A comment cannot be empty");
  if (mySupport.mutedComments && !isAdmin) return showToast("You are muted from commenting by an admin. Use Contact admin if you think this is a mistake.");
  try {
    await fb.editComment(cmtId, text.slice(0, 500));
    boards.forEach(b => b.comments.forEach(c => {
      if (c.id === cmtId && c.text !== text) { c.history = [...c.history, { body: c.text, ts: Date.now() }]; c.text = text; c.edited = true; }
    }));
    editingCmt = null; renderBoards();
  } catch (err) { console.error(err); showToast("Could not save your comment"); }
}

$("#boardList").addEventListener("keydown", e => {
  const k = e.target.dataset && e.target.dataset.keep;
  if (e.key !== "Enter" || !k) return;
  if (k.startsWith("n:")) { e.preventDefault(); sendComment(k.slice(2)); }
  else if (k.startsWith("r:")) { e.preventDefault(); sendReply(k.slice(2)); }
  else if (k.startsWith("ec:")) { e.preventDefault(); saveComment(k.slice(3)); }
});
$("#boardList").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  try {
    if (d.like) {
      const b = boards.find(x => x.id === d.like); if (!b) return;
      b.liked = !b.liked; b.likes += b.liked ? 1 : -1; renderBoards();        // show the heart instantly
      try { await fb.likeBoard(b.id); }
      catch (err) { b.liked = !b.liked; b.likes += b.liked ? 1 : -1; renderBoards(); throw err; }
    }
    else if (d.hist) { openHist.has(d.hist) ? openHist.delete(d.hist) : openHist.add(d.hist); renderBoards(); }
    else if (d.editPost) { editingPost = d.editPost; renderBoards(); }
    else if (d.cancelPost) { editingPost = null; renderBoards(); }
    else if (d.savePost) {
      const b = boards.find(x => x.id === d.savePost); if (!b) return;
      const title = $(`#boardList [data-keep="et:${b.id}"]`).value.trim(), body = $(`#boardList [data-keep="eb:${b.id}"]`).value.trim();
      if (!title || !body) return showToast("Title and message cannot be empty");
      await fb.editBoard(b.id, { title, body });
      if (title !== b.title || body !== b.body) { b.history = [...b.history, { title: b.title, body: b.body, ts: Date.now() }]; b.title = title; b.body = body; b.edited = true; }
      editingPost = null; renderBoards(); showToast("Post updated");
    }
    else if (d.bdel) {
      if (!await uiConfirm("Delete this post?", { title: "Delete post", ok: "Delete" })) return;
      await fb.deleteBoard(d.bdel); boards = boards.filter(x => x.id !== d.bdel); renderBoards();
    }
    else if (d.cdel) {
      if (!await uiConfirm("Delete this comment?", { title: "Delete comment", ok: "Delete" })) return;
      await fb.deleteComment(d.cdel); boards.forEach(b => { b.comments = b.comments.filter(c => c.id !== d.cdel && c.parent !== d.cdel); }); renderBoards();
    }
    else if (d.replyCmt) { replyingCmt = d.replyCmt; editingCmt = null; renderBoards(); focusKey("r:" + d.replyCmt); }
    else if (d.cancelReply) { replyingCmt = null; renderBoards(); }
    else if (d.sendReply) { sendReply(d.sendReply); }
    else if (d.editCmt) { editingCmt = d.editCmt; replyingCmt = null; renderBoards(); focusKey("ec:" + d.editCmt); }
    else if (d.cancelCmt) { editingCmt = null; renderBoards(); }
    else if (d.saveCmt) { saveComment(d.saveCmt); }
    else if (d.sendCmt) { sendComment(d.sendCmt); }
  } catch (err) { console.error(err); showToast("That did not work. Please try again."); }
});

$("#boardForm").addEventListener("submit", async e => {
  e.preventDefault();
  const title = $("#bTitle").value.trim(), body = $("#bBody").value.trim();
  if (!title || !body) return;
  if (!me()) { showToast("Complete your profile first to post"); return; }
  if (mySupport.mutedPosts && !isAdmin) { showToast("You are muted from posting by an admin. Use Contact admin if you think this is a mistake."); return; }
  const form = e.target;
  try {
    await fb.postBoard({ uid: authUser.uid, name: me().name, topic: $("#bTopic").value, title: title.slice(0, 120), body: body.slice(0, 2000) });
    form.reset();
  } catch (err) {
    console.error(err);
    showToast(err.code === "api/offline" ? "Cannot reach the server. Check your connection." : (err.message || "Could not post your discussion"));
  }
});
function notifPopup(n) {                          // small white pop-up at the bottom-right when someone interacts with you
  let box = $("#notifToasts");
  if (!box) { box = document.createElement("div"); box.id = "notifToasts"; document.body.appendChild(box); }
  const el = document.createElement("div");
  el.className = "notif-toast";
  el.innerHTML = `<i data-lucide="bell"></i><div><strong>${esc(n.name)}</strong> ${notifMsg(n)} “${esc(snip(n.title, 40))}”<small>Just now</small></div><button type="button" class="notif-toast-x" aria-label="Close">×</button>`;
  el.addEventListener("click", e => {
    el.remove();
    if (e.target.closest(".notif-toast-x")) return;
    const m = notifs.find(x => x.id === n.id);
    if (m && !m.read) { m.read = true; updateNotifBadge(); fb.markNotifRead(n.id).catch(console.error); }
    openPost(n.postId);
  });
  box.appendChild(el); icons();
  setTimeout(() => el.remove(), 6000);
}
/* ---------- notifications (bell) ---------- */
const notifMsg = n => n.type === "like" ? "liked your post" : n.type === "reply" ? "replied to your comment on" : "commented on your post";
function updateNotifBadge() {
  const c = notifs.filter(n => !n.read).length;
  $$(".notif-badge").forEach(b => { b.textContent = c > 9 ? "9+" : String(c); b.hidden = !c; });
}
function renderNotifs() {
  const anyUnread = notifs.some(n => !n.read);
  $("#notifPanel").innerHTML =
    `<div class="notif-head"><span>Notifications</span>${anyUnread ? `<button type="button" class="btn-link" data-notif-all>Mark all as read</button>` : ""}</div>` +
    (notifs.length
      ? notifs.map(n => `<button type="button" class="notif-item${n.read ? "" : " unread"}" data-notif-item="${n.id}"><span class="notif-dot"></span><span><strong>${esc(n.name)}</strong> ${notifMsg(n)} “${esc(snip(n.title, 50))}”<small>${fmtTime(n.ts)}</small></span></button>`).join("")
      : `<p class="notif-empty">No notifications yet. Likes, comments and replies will show up here.</p>`);
}
function openPost(postId) {                       // jump to a post in Community > Discussion Boards and highlight it
  if (currentView() !== "community") location.hash = "community";
  let tries = 0;
  const go = () => {
    const seg = $('.seg[data-pane="boards"]'), el = document.getElementById("post-" + postId);
    if (shown("community") && seg && el) {
      if (!seg.classList.contains("active")) seg.click();
      requestAnimationFrame(() => {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2200);
      });
    } else if (++tries < 20) setTimeout(go, 150);
    else showToast("That post is no longer available");
  };
  go();
}
document.addEventListener("click", e => {
  const panel = $("#notifPanel");
  if (e.target.closest("[data-notif]")) { panel.hidden = !panel.hidden; if (!panel.hidden) renderNotifs(); return; }
  const item = e.target.closest("[data-notif-item]");
  if (item) {
    const n = notifs.find(x => x.id === item.dataset.notifItem);
    panel.hidden = true;
    if (n && !n.read) { n.read = true; updateNotifBadge(); fb.markNotifRead(n.id).catch(console.error); }
    if (n) openPost(n.postId);
    return;
  }
  if (e.target.closest("[data-notif-all]")) {
    notifs.forEach(n => { n.read = true; }); updateNotifBadge(); renderNotifs();
    fb.markNotifRead().catch(console.error);
    return;
  }
  if (!panel.hidden && !e.target.closest("#notifPanel")) panel.hidden = true;     // click anywhere else closes it
});
/* ---------- directory ---------- */
function renderDirectory() {
  const years = [...new Set(alumni.map(a => a.year))].sort((a, b) => b - a);
  const programs = [...new Set(alumni.map(a => a.program))].sort();
  const keepY = $("#dYear").value, keepP = $("#dProgram").value;
  fillSelect($("#dYear"), years, "All years"); fillSelect($("#dProgram"), programs, "All programs");
  $("#dYear").value = keepY; $("#dProgram").value = keepP;
  filterDirectory();
}
function filterDirectory() {
  const q = $("#dSearch").value.trim().toLowerCase();
  const y = $("#dYear").value, p = $("#dProgram").value;
  const list = alumni.filter(a =>
    (!y || String(a.year) === y) && (!p || a.program === p) &&
    (!q || [a.name, a.job, a.company, a.industry].some(f => (f || "").toLowerCase().includes(q))));
  $("#dCount").textContent = `${list.length} alumni found`;
  $("#dList").innerHTML = list.length ? list.map(a => `
    <article class="dir-card">
      <div class="dir-top">
        ${avatarHTML(a)}
        <div><h3>${esc(a.name)}</h3><p><i data-lucide="graduation-cap"></i> ${a.year} · ${esc(a.program)}</p></div>
      </div>
      ${a.detailsHidden ? `<div class="dir-private"><i data-lucide="lock"></i>Details are private</div>` : `${statusBadge(a.status)}
      <div class="dir-detail">
        ${a.job ? `<div><i data-lucide="briefcase"></i>${esc(a.job)}</div>` : ""}
        ${a.company ? `<div><i data-lucide="building-2"></i>${esc(a.company)}</div>` : ""}
        ${a.industry ? `<div><i data-lucide="users"></i>${esc(a.industry)}</div>` : ""}
      </div>`}
    </article>`).join("") : `<p class="empty-state">No alumni match your search.</p>`;
  icons();
}
["input", "change"].forEach(ev => {
  $("#dSearch").addEventListener(ev, filterDirectory);
  $("#dYear").addEventListener(ev, filterDirectory);
  $("#dProgram").addEventListener(ev, filterDirectory);
});

/* ---------- auth (enrollment account) ---------- */
/* ---------- admin panel ---------- */
const apOf = a => a.approval || "pending";
const fmtDate = ts => (ts ? new Date(ts).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "");
const studyBadge = a => !a.recordStatus ? ""
  : a.recordStatus === "Graduated" ? '<span class="badge approved">Graduated</span>'
  : a.recordStatus === "Active" ? '<span class="badge pending">Still studying</span>'
  : `<span class="badge declined">${esc(a.recordStatus)}</span>`;
const muteBadges = uid => {
  const m = mutedMap.get(uid); if (!m) return "";
  const b = t => `<span class="mute-tag">${t}</span>`;
  return m.posts && m.comments ? b("Muted") : m.posts ? b("No posting") : b("No commenting");
};
const muteBtnText = (uid, idle) => mutedMap.has(uid) ? "Edit mute" : idle;
function admRow(a) {
  const s = apOf(a), id = `data-id="${a.id}"`;
  const actionsBase = s === "pending"
    ? `<button class="btn btn-primary" data-adm="approve" ${id}>Approve</button><button class="btn btn-outline" data-adm="reject" ${id}>Decline</button>`
    : s === "approved"
      ? `<button class="btn btn-outline" data-adm="reject" ${id}>Revoke</button><button class="btn-link" data-adm="remove" ${id}>Remove</button>`
      : `<button class="btn btn-primary" data-adm="approve" ${id}>Approve</button><button class="btn-link" data-adm="remove" ${id}>Remove</button>`;
  const muteBtn = s === "approved" ? `<button class="btn btn-outline" data-mute="${esc(a.id)}">${muteBtnText(a.id, "Mute")}</button>` : "";
  const actions = actionsBase + muteBtn;
  const avatar = typeof avatarHTML === "function" ? avatarHTML(a) : `<div class="avatar avatar-md">${esc(a.name.charAt(0).toUpperCase())}</div>`;
  return `<article class="adm-row">${avatar}
    <div class="adm-info"><h3>${esc(a.name)}${muteBadges(a.id)}</h3><p>${esc(a.email)}</p>
      <p>Class of ${a.year} · ${esc(a.program)}${a.createdAt ? " · joined " + fmtDate(a.createdAt) : ""}</p></div>
    ${studyBadge(a)}
    <span class="badge ${s === "approved" ? "approved" : s === "rejected" ? "declined" : "pending"}">${s === "approved" ? "Approved" : s === "rejected" ? "Declined" : "Pending"}</span>
    <div class="adm-actions">${actions}</div></article>`;
}
const admSel = { chat: new Set(), posts: new Set(), log: new Set(), support: new Set() };   // what is ticked; kept here so a refresh doesn't untick things
const bulkCb = (k, id) => `<input type="checkbox" class="bulk-cb" data-bulk-cb="${k}" value="${esc(String(id))}" ${admSel[k].has(String(id)) ? "checked" : ""} aria-label="Select">`;
function renderAdmin() {
  renderAdminPins();
  if (!isAdmin) return;
  const by = s => allAlumni.filter(a => apOf(a) === s);
  const pending = by("pending");
  { const s = $("#view-admin .page-sub"); s.textContent = "Approve new alumni, manage members and keep the community tidy."; s.style.color = ""; }
  const STAT = { Pending: ["clock", "amber"], Approved: ["check", "green"], Declined: ["x", "red"], Total: ["users", "blue"] };
  $("#admStats").innerHTML = [["Pending", pending.length], ["Approved", by("approved").length], ["Declined", by("rejected").length], ["Total", allAlumni.length]]
    .map(([l, n]) => `<div class="card stat-mini sm-${STAT[l][1]}"><div class="sm-ico"><i data-lucide="${STAT[l][0]}"></i></div><div><strong>${n}</strong><span>${l}</span></div></div>`).join("");
  { const pc = $("#admPendingCount"); if (pc) pc.textContent = pending.length; }
  $("#admPending").innerHTML = pending.length
    ? [...pending].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).map(admRow).join("")
    : `<p class="empty-state">No pending requests. You are all caught up.</p>`;
  const q = $("#admSearch").value.trim().toLowerCase(), f = $("#admFilter").value;
  const list = allAlumni
    .filter(a => (!f || apOf(a) === f) && (!q || [a.name, a.email, a.program].some(x => (x || "").toLowerCase().includes(q))))
    .sort((a, b) => a.name.localeCompare(b.name));
  $("#admMembers").innerHTML = list.length ? list.map(admRow).join("") : `<p class="empty-state">No members match.</p>`;
  const snip = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);
  { // admin chat monitor: looks like the live chat, with a moderation twist
    const box = $("#admChat"), old = box.querySelector(".ac-thread");
    const wasBottom = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 80, oldTop = old ? old.scrollTop : 0;
    const acRow = m => {
      const mine = m.uid === authUser?.uid, muted = m.uid && mutedMap.has(m.uid);
      const ppl = allAlumni.find(a => a.id === m.uid) || alumni.find(a => a.id === m.uid);
      const body = m.unsent ? "This message was unsent" : `${chatImgHTML(m, "adm-img")}${m.text ? esc(m.text) : ""}`;
      return `<div class="ac-row${mine ? " me" : ""}${m.unsent ? " is-unsent" : ""}">${bulkCb("chat", m.id)}
        <div class="ac-ava">${avatarHTML({ id: m.uid, name: m.name || "?", photo: ppl && ppl.photo }, "avatar-sm")}</div>
        <div class="ac-col">
          <div class="ac-meta"><strong>${esc(m.name)}</strong>${muteBadges(m.uid)}<span>${fmtTime(m.ts)}</span></div>
          <div class="ac-bubble">${body}</div>
          <div class="ac-acts">${m.uid && !mine ? `<button type="button" data-mute="${esc(m.uid)}">${muted ? "Edit mute" : "Mute user"}</button>` : ""}<button type="button" data-del-chat="${m.id}">Delete</button></div>
        </div></div>`;
    };
    box.innerHTML = `<div class="ac-panel">
      <div class="ac-head"><i data-lucide="shield-check"></i><h3>Chat moderation</h3><span class="ac-live">Live</span><span class="ac-stats">${chat.length} message${chat.length === 1 ? "" : "s"} · ${mutedList.length} muted</span></div>
      <div class="ac-thread">${chat.length ? chat.map(acRow).join("") : '<p class="empty-state">No chat messages yet.</p>'}</div></div>`;
    const th = box.querySelector(".ac-thread");
    th.scrollTop = wasBottom ? th.scrollHeight : oldTop;
  }
  const admCmt = (c, isReply, postUid) => `<div class="adm-cmt${isReply ? " is-reply" : ""}">
      <div class="adm-cmt-main"><strong>${esc(c.name)}</strong>${c.uid !== postUid ? muteBadges(c.uid) : ""}<span>${fmtTime(c.ts)}</span>${c.edited ? "<em>edited</em>" : ""}<p>${esc(c.text)}</p></div>
      ${c.uid && c.uid !== authUser?.uid && c.uid !== postUid ? `<button type="button" class="btn-link" data-mute="${esc(c.uid)}">${muteBtnText(c.uid, "Mute user")}</button>` : ""}
      <button type="button" class="btn-link" data-adm-cdel="${c.id}">Delete</button></div>`;
  const postsHTML = boards.length
    ? boards.map(b => {
      const top = b.comments.filter(c => !c.parent), open = !admHidden.has(b.id), n = b.comments.length;
      return `<article class="adm-post">
        <div class="adm-post-head">${bulkCb("posts", b.id)}
          <div class="adm-info"><h3>${esc(b.title)}<span class="badge further">${esc(b.topic)}</span></h3><p>${esc(b.name)} ${muteBadges(b.uid)} · ${fmtTime(b.ts)}${b.edited ? " · edited" : ""}</p></div>
          <div class="adm-actions">${b.uid && b.uid !== authUser?.uid ? `<button class="btn btn-outline" data-mute="${esc(b.uid)}">${muteBtnText(b.uid, "Mute user")}</button>` : ""}<button class="btn btn-outline" data-del-board="${b.id}">Delete post</button></div>
        </div>
        <p class="adm-text">${esc(b.body)}</p>
        <div class="adm-post-stats">
          <span><i data-lucide="heart"></i>${b.likes} like${b.likes === 1 ? "" : "s"}</span>
          <button type="button" class="adm-toggle" data-adm-toggle="${b.id}"><i data-lucide="message-circle"></i>${n} comment${n === 1 ? "" : "s"}${n ? (open ? " · Hide" : " · Show") : ""}</button>
        </div>
        ${open && n ? `<div class="adm-cmts">${top.map(c => admCmt(c, false, b.uid) + b.comments.filter(r => r.parent === c.id).map(r => admCmt(r, true, b.uid)).join("")).join("")}</div>` : ""}
      </article>`;
    }).join("")
    : `<p class="empty-state">No board posts yet.</p>`;
  { // post moderation panel: same look as the chat moderation panel
    const oldList = $("#admPosts .ac-list"), oldTop = oldList ? oldList.scrollTop : 0;
    $("#admPosts").innerHTML = `<div class="ac-panel">
      <div class="ac-head"><i data-lucide="shield-check"></i><h3>Post moderation</h3><span class="ac-live">Live</span><span class="ac-stats">${boards.length} post${boards.length === 1 ? "" : "s"} · ${mutedList.length} muted</span></div>
      <div class="ac-list">${postsHTML}</div></div>`;
    const newList = $("#admPosts .ac-list"); if (newList) newList.scrollTop = oldTop;
  }
  const LOG = { add_program: "Added a program", remove_program: "Removed a program", approve: "Approved", reject: "Declined", revoke: "Revoked access", remove_user: "Removed member", delete_chat: "Deleted a chat message", delete_post: "Deleted a post", delete_comment: "Deleted a comment", view_record: "Opened a student record", mute: "Muted a member", unmute: "Unmuted a member", support_reply: "Replied to a support message", support_delete: "Deleted support messages", export_alumni: "Exported alumni to Excel", pin: "Pinned an announcement", unpin: "Unpinned an announcement", pin_approve: "Approved a member pin", pin_reject: "Declined a member pin", event_create: "Created an event", event_update: "Edited an event", event_cancel: "Cancelled an event", event_approve: "Approved a member event", event_reject: "Declined a member event", event_export: "Exported event attendees" };
  $("#admLog").innerHTML = adminLog.length
    ? adminLog.map(l => `<article class="adm-row">${bulkCb("log", l.id)}<div class="adm-info"><h3>${esc(LOG[l.action] || l.action)}</h3><p>${esc(l.note)}</p><p>by ${esc(l.admin)} · ${fmtTime(l.ts)}</p></div></article>`).join("")
    : `<p class="empty-state">No admin activity yet.</p>`;
  renderBatches();
  syncBulk();
  icons();
}

$("#admPosts").addEventListener("click", async e => {
  const tg = e.target.closest("[data-adm-toggle]"), cd = e.target.closest("[data-adm-cdel]");
  if (tg) { const id = tg.dataset.admToggle; admHidden.has(id) ? admHidden.delete(id) : admHidden.add(id); renderAdmin(); return; }
  if (cd && isAdmin) {
    if (!await uiConfirm("Delete this comment? Any replies under it will be deleted too.", { title: "Delete comment", ok: "Delete" })) return;
    const id = cd.dataset.admCdel;
    try {
      await fb.deleteComment(id);
      boards.forEach(b => { b.comments = b.comments.filter(c => c.id !== id && c.parent !== id); });
      renderAdmin();
    } catch (err) { console.error(err); showToast("Could not delete the comment"); }
  }
});
/* ---------- select all + delete selected (Chat, Posts, Activity) ---------- */
const BULK_IDS = { chat: () => chat.map(m => String(m.id)), posts: () => boards.map(b => String(b.id)), log: () => adminLog.map(l => String(l.id)), support: () => adminSupport.map(t => String(t.id)) };
function syncBulk() {
  ["chat", "posts", "log", "support"].forEach(k => {
    const all = BULK_IDS[k](), sel = admSel[k];
    [...sel].forEach(id => { if (!all.includes(id)) sel.delete(id); });   // forget things that no longer exist
    const box = document.querySelector(`[data-bulk-all="${k}"]`); if (!box) return;
    box.checked = all.length > 0 && sel.size === all.length;
    box.indeterminate = sel.size > 0 && sel.size < all.length;
    box.disabled = !all.length;
    document.querySelector(`[data-bulk-count="${k}"]`).textContent = sel.size + " selected";
    document.querySelector(`[data-bulk-del="${k}"]`).disabled = !sel.size;
  });
}
$("#view-admin").addEventListener("change", e => {
  const cb = e.target.closest("[data-bulk-cb]"), all = e.target.closest("[data-bulk-all]");
  if (cb) { const s = admSel[cb.dataset.bulkCb]; cb.checked ? s.add(cb.value) : s.delete(cb.value); syncBulk(); }
  if (all) {
    const k = all.dataset.bulkAll, s = admSel[k]; s.clear();
    if (all.checked) BULK_IDS[k]().forEach(id => s.add(id));
    $$(`[data-bulk-cb="${k}"]`).forEach(x => { x.checked = all.checked; });
    $({ chat: "#admChat", posts: "#admPosts", log: "#admLog", support: "#admSupport" }[k]).classList.toggle("bulk-on", all.checked);
    syncBulk();
  }
});
$("#view-admin").addEventListener("click", async e => {
  const b = e.target.closest("[data-bulk-del]"); if (!b || !isAdmin) return;
  const k = b.dataset.bulkDel, ids = [...admSel[k]]; if (!ids.length) return;
  const what = { chat: "chat message", posts: "post", log: "activity entry", support: "support conversation" }[k];
  if (!await uiConfirm(`Delete ${ids.length} ${what}${ids.length === 1 ? "" : "s"}? This cannot be undone.`, { title: "Delete selected", ok: "Delete" })) return;
  b.disabled = true;
  const done = [];
  if (k === "log") {
    try { await fb.adminDeleteLog(ids); done.push(...ids); } catch (err) { console.error(err); }
  } else if (k === "support") {
    try { await fb.adminDeleteSupport(ids); done.push(...ids); } catch (err) { console.error(err); }
  } else {
    for (const id of ids) {
      try { k === "chat" ? await fb.deleteChat(id) : await fb.deleteBoard(id); done.push(id); }
      catch (err) { console.error(err); }
    }
  }
  done.forEach(id => admSel[k].delete(id));
  $({ chat: "#admChat", posts: "#admPosts", log: "#admLog", support: "#admSupport" }[k]).classList.remove("bulk-on");
  if (k === "chat") chat = chat.filter(m => !done.includes(String(m.id)));
  if (k === "posts") boards = boards.filter(p => !done.includes(String(p.id)));
  if (k === "log") adminLog = adminLog.filter(l => !done.includes(String(l.id)));
    if (k === "support") { adminSupport = adminSupport.filter(t => !done.includes(String(t.id))); renderAdminSupport(true); }
  showToast(done.length === ids.length ? "Deleted" : (ids.length - done.length) + " could not be deleted");
  renderAdmin();
});
$("#admTabs").addEventListener("click", e => {
  const b = e.target.closest(".seg"); if (!b) return;
  $$("#admTabs .seg").forEach(s => s.classList.toggle("active", s === b));
  $$("#view-admin [data-adm-pane]").forEach(p => { p.hidden = p.dataset.admPane !== b.dataset.pane; });
  if (b.dataset.pane === "dashboard") renderDashboard(true);
    if (b.dataset.pane === "graduates") refreshGraduates();
});
["input", "change"].forEach(ev => { $("#admSearch").addEventListener(ev, renderAdmin); $("#admFilter").addEventListener(ev, renderAdmin); });
$("#view-admin").addEventListener("click", async e => {
  const b = e.target.closest("[data-adm]"); if (!b || !isAdmin) return;
  const id = b.dataset.id, act = b.dataset.adm, a = allAlumni.find(x => x.id === id);
  if (act === "remove" && !(await uiConfirm(`Remove ${a ? a.name : "this member"} from the portal? They can register again later.`, { title: "Remove member", ok: "Remove" }))) return;
  b.disabled = true;
  try {
    if (act === "approve") await fb.adminSetApproval(id, "approved");
    if (act === "reject") await fb.adminSetApproval(id, "rejected");
    if (act === "remove") await fb.adminRemove(id);
    showToast(act === "approve" ? "Member approved" : act === "reject" ? "Member declined" : "Member removed");
  } catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection and that the server is running.")); }
});
// admins can delete chat messages and board posts
document.addEventListener("click", async e => {
  const c = e.target.closest("[data-del-chat]"), p = e.target.closest("[data-del-board]");
  if (!isAdmin || (!c && !p)) return;
  if (!await uiConfirm(c ? "Delete this message?" : "Delete this post?", { title: c ? "Delete message" : "Delete post", ok: "Delete" })) return;
  try { if (c) await fb.deleteChat(c.dataset.delChat); else await fb.deleteBoard(p.dataset.delBoard); } catch (err) { console.error(err); }
});
/* ---------- pinned announcements ---------- */
/* "For everyone" / "For BS Information Technology" / "For Batch 2026" / both */
const pinAud = p => {
  const parts = [p.program, p.year ? "Batch " + p.year : ""].filter(Boolean);
  return "For " + (parts.length ? parts.join(" · ") : "everyone");
};
/* the link button: only https addresses are ever drawn, and the website name is shown so people see where it leads */
function pinLinkHTML(p) {
  if (!p.linkUrl || !p.linkUrl.startsWith("https://")) return "";
  let host = "";
  try { host = new URL(p.linkUrl).hostname.replace(/^www\./, ""); } catch { return ""; }
  return `<a class="btn btn-primary pin-link" href="${esc(p.linkUrl)}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i> ${esc(p.linkLabel || host)} <span class="pin-host">${esc(host)}</span></a>`;
}
/* members: the slim bar on top of the chat (the newest pin) */
function renderPins() {
  const bar = $("#pinBar"); if (!bar) return;
  bar.hidden = !pins.length;
  if (pins.length) {
    $("#pinBarTitle").textContent = pins[0].title;
    $("#pinBarBody").textContent = pins[0].body;
    $("#pinMore").textContent = pins.length > 1 ? `${pins.length} pinned` : "View";
  }
  if ($("#pinDialog")?.open) renderPinList();
}
function renderPinList() {
  const box = $("#pinList"); if (!box) return;
  box.innerHTML = pins.length
    ? pins.map(p => `<article class="pin-card">
        <span class="pin-aud">${esc(pinAud(p))}</span>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.body)}</p>
        ${pinLinkHTML(p)}
        <span class="pin-meta">Pinned by ${esc(p.by)} · ${fmtTime(p.ts)}${p.expiresAt ? " · until " + fmtTime(p.expiresAt) : ""}</span>
      </article>`).join("")
    : `<p class="empty-state">No pinned announcements right now.</p>`;
  icons();
}
$("#pinBar")?.addEventListener("click", () => { renderPinList(); $("#pinDialog").showModal(); });

/* admins: the Pins tab */
function renderAdminPins() {
  const box = $("#admPins"), ps = $("#pinProgram"), ys = $("#pinYear"); if (!box || !ps || !ys) return;
  const keepP = ps.value, keepY = ys.value;               // refill the pickers without losing what the admin chose
  if (!PROGRAMS.length && !renderAdminPins.tried) { renderAdminPins.tried = true; loadPrograms().then(() => renderAdminPins()); }   // the program list comes from the server
  const progNames = [...new Set([...PROGRAMS, ...allAlumni.map(a => a.program)].filter(Boolean))].sort((x, y) => x.localeCompare(y));
  ps.innerHTML = `<option value="">All programs</option>` + progNames.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
  const years = [...new Set(allAlumni.map(a => a.year).filter(Boolean))].sort((x, y) => y - x);
  ys.innerHTML = `<option value="">All batches</option>` + years.map(y => `<option value="${y}">Batch ${y}</option>`).join("");
  const waiting = adminPins.filter(p => p.status === "pending").length;      // requests waiting for an admin
  const pc = $("#admPinsCount"); if (pc) { pc.textContent = waiting; pc.hidden = !waiting; }
  box.innerHTML = adminPins.length
    ? [...adminPins].sort((x, y) => (y.status === "pending") - (x.status === "pending")).map(p => `<article class="adm-row">
        <div class="adm-info">
          <h3>${esc(p.title)}<span class="badge ${p.status === "pending" ? "pending" : p.active ? "approved" : "further"}">${p.status === "pending" ? "Waiting for approval" : p.active ? "Active" : "Expired"}</span>${p.authorType === "member" ? '<span class="badge further">Member</span>' : ""}</h3>
          <p>${esc(pinAud(p))} · by ${esc(p.by)} · ${fmtTime(p.ts)}${p.expiresAt ? " · unpins " + fmtTime(p.expiresAt) : ""}</p>
          <p class="adm-text">${esc(p.body)}</p>
          ${p.linkUrl ? `<p class="adm-text">${esc(p.linkUrl)}</p>` : ""}
        </div>
        <div class="adm-actions">${p.status === "pending" ? `<button class="btn btn-primary" data-pin-approve="${p.id}">Approve</button><button class="btn btn-outline" data-pin-reject="${p.id}">Reject</button>` : `<button class="btn btn-outline" data-unpin="${p.id}">Unpin</button>`}</div>
      </article>`).join("")
    : `<p class="empty-state">No pinned announcements yet.</p>`;
}
$("#pinForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdmin) return;
  const title = $("#pinTitle").value.trim(), body = $("#pinBody").value.trim();
  if (!title || !body) { showToast("Please type a title and a message"); return; }
  const endV = $("#pinEnd").value;                          // yyyy-mm-dd or empty
  const expiresAt = endV ? new Date(endV + "T23:59:59").getTime() : 0;   // the end of that day, in the admin's own time
  const btn = $("#pinSubmit"); btn.disabled = true;
  try {
    await fb.adminCreatePin({ title, body, linkUrl: $("#pinLink").value.trim(), linkLabel: $("#pinLinkLabel").value.trim(), program: $("#pinProgram").value, year: Number($("#pinYear").value) || 0, expiresAt });
    $("#pinForm").reset();
    showToast("Announcement pinned");
  } catch (err) { console.error(err); alert("Could not pin: " + (err.message || "Check your connection.")); }
  btn.disabled = false;
});
$("#admPins")?.addEventListener("click", async e => {
  const b = e.target.closest("[data-unpin]"); if (!b || !isAdmin) return;
  if (!await uiConfirm("Unpin this announcement? Members will no longer see it.", { title: "Unpin announcement", ok: "Unpin" })) return;
  b.disabled = true;
  try { await fb.adminUnpin(b.dataset.unpin); showToast("Announcement unpinned"); }
  catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});
/* ---------- member pins: a request waits for an admin before it goes live ---------- */
let pinReqMode = "form";                              // "form" = write a pin, "message" = pin one of my own chat messages
function pinReqFillAudience() {
  const p = me();
  $("#pinReqAud").innerHTML = [
    `<option value="everyone">Everyone</option>`,
    p && p.program ? `<option value="program">Only my program (${esc(p.program)})</option>` : "",
    p && p.year ? `<option value="batch">Only my batch (${esc(p.year)})</option>` : "",
    p && p.program && p.year ? `<option value="both">Only my program and batch</option>` : "",
  ].join("");
}
function pinReqOpen(mode, text) {
  if (mySupport.mutedPosts && !isAdmin) { showToast("You are muted by an admin, so you cannot pin right now."); return; }
  pinReqMode = mode;
  pinReqFillAudience();
  $("#pinReqTitleBox").hidden = mode === "message";
  $("#pinReqLinkBox").hidden = mode === "message";
  $("#pinReqBody").readOnly = mode === "message";
  $("#pinReqBody").value = mode === "message" ? (text || "") : "";
  $("#pinReqTitle").value = ""; $("#pinReqLink").value = ""; $("#pinReqLabel").value = "";
  $("#pinReqDays").value = "7";
  $("#pinReqDialog").querySelector("h2").textContent = mode === "message" ? "Pin my message" : "Request a pin";
  renderMyPins(); pinReqLock(); icons();
  if (!$("#pinReqDialog").open) $("#pinReqDialog").showModal();
}
function renderMyPins() {
  const box = $("#myPins"); if (!box) return;
  const label = p => p.status === "pending" ? "Waiting for approval" : p.status === "rejected" ? "Not approved" : (p.active ? "Live" : "Expired");
  const cls = p => p.status === "pending" ? "pending" : p.status === "rejected" ? "declined" : (p.active ? "approved" : "further");
  const when = p => p.status === "pending" ? ` · shows for ${Math.max(1, Math.round((p.expiresAt - p.ts) / 86400000))} day(s) once approved` : (p.status === "active" && p.expiresAt ? " · until " + fmtTime(p.expiresAt) : "");
  box.innerHTML = myPins.length
    ? myPins.map(p => `<article class="pin-card">
        <div class="sup-top"><strong>${esc(p.title)}</strong><span class="badge ${cls(p)}">${label(p)}</span></div>
        <p>${esc(p.body)}</p>
        <span class="pin-meta">${esc(pinAud(p))}${when(p)}</span>
        ${p.status === "rejected" ? "" : `<button type="button" class="btn-link pin-remove" data-pin-remove="${p.id}">${p.status === "pending" ? "Cancel request" : "Remove my pin"}</button>`}
      </article>`).join("")
    : `<p class="empty-state">You have no pins.</p>`;
}
/* a member who already has a waiting or live pin cannot send another: say so up front and lock the form */
function pinReqLock() {
  const note = $("#pinReqLimit"), form = $("#pinReqForm"); if (!note || !form) return;
  const mine = myPins.find(p => p.status === "pending" || (p.status === "active" && p.active));
  note.hidden = !mine;
  if (mine) note.textContent = mine.status === "pending"
    ? "You already have a pin waiting for approval. Cancel that request below if you want to send a different one."
    : "You already have a live pin" + (mine.expiresAt ? " until " + fmtTime(mine.expiresAt) : "") + ". Remove it below to request another.";
  form.querySelectorAll("input, textarea, select, button").forEach(el => { el.disabled = !!mine; });
  form.classList.toggle("is-locked", !!mine);
}
$("#pinReqBtn")?.addEventListener("click", () => pinReqOpen("form"));
$("#pinReqForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const body = $("#pinReqBody").value.trim(), title = $("#pinReqTitle").value.trim();
  if (!body) { showToast("Please type your message"); return; }
  if (pinReqMode === "form" && !title) { showToast("Please type a title"); return; }
  const btn = $("#pinReqSubmit"); btn.disabled = true;
  try {
    await fb.requestPin({ kind: pinReqMode, title, body, linkUrl: $("#pinReqLink").value.trim(), linkLabel: $("#pinReqLabel").value.trim(), aud: $("#pinReqAud").value, days: Number($("#pinReqDays").value) || 7 });
    showToast("Sent. An admin will review your pin.");
    $("#pinReqBody").value = ""; $("#pinReqTitle").value = ""; $("#pinReqLink").value = ""; $("#pinReqLabel").value = "";
  } catch (err) { console.error(err); alert("Could not send: " + (err.message || "Check your connection.")); }
  btn.disabled = false;
});
$("#myPins")?.addEventListener("click", async e => {
  const b = e.target.closest("[data-pin-remove]"); if (!b) return;
  if (!await uiConfirm("Remove this pin? It will disappear for everyone.", { title: "Remove pin", ok: "Remove" })) return;
  b.disabled = true;
  try { await fb.removePin(b.dataset.pinRemove); }
  catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});
/* admins: approve or decline a member's request */
$("#admPins")?.addEventListener("click", async e => {
  const ok = e.target.closest("[data-pin-approve]"), no = e.target.closest("[data-pin-reject]");
  const b = ok || no; if (!b || !isAdmin) return;
  b.disabled = true;
  try {
    if (ok) { await fb.adminApprovePin(ok.dataset.pinApprove); showToast("Pin approved and now live"); }
    else { await fb.adminRejectPin(no.dataset.pinReject); showToast("Request declined"); }
  } catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});
/* ---------- events and reunions (RSVP) ---------- */
const fmtEventDate = ts => new Date(ts).toLocaleString([], { weekday: "short", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const toLocalInput = ts => new Date(ts - new Date(ts).getTimezoneOffset() * 60000).toISOString().slice(0, 16);   // value for <input type="datetime-local">
const inputToMs = v => { const t = v ? new Date(v).getTime() : 0; return Number.isFinite(t) ? t : 0; };
const rsvpText = { going: "Going", maybe: "Maybe", no: "Can't go" };

function eventCardHTML(ev, past) {
  const full = ev.capacity > 0 && ev.going >= ev.capacity;
  const spots = ev.capacity ? `${ev.going} of ${ev.capacity} going${full ? " · Full" : ""}` : `${ev.going} going`;
  const btn = a => `<button type="button" class="rsvp-btn${ev.mine === a ? " is-on" : ""}" data-rsvp="${ev.id}" data-answer="${a}"${a === "going" && full && ev.mine !== "going" ? " disabled" : ""}>${rsvpText[a]}</button>`;
  const d = new Date(ev.startsAt);
  return `<article class="card event-card${past ? " is-past" : ""}">
    <div class="ev-date"><strong>${d.getDate()}</strong><span>${esc(d.toLocaleDateString([], { month: "short" }))}</span></div>
    <div class="ev-main">
      <h3>${esc(ev.title)}</h3>
      <p class="ev-meta"><i data-lucide="clock"></i> ${esc(fmtEventDate(ev.startsAt))}</p>
      <p class="ev-meta"><i data-lucide="map-pin"></i> ${esc(ev.venue)}</p>
      <p class="ev-desc">${esc(ev.description)}</p>
      <p class="ev-meta muted">${esc(pinAud(ev))} · ${esc(spots)} · by ${esc(ev.by)}</p>
      ${past ? "" : `<div class="rsvp-row">${btn("going")}${btn("maybe")}${btn("no")}</div>`}
    </div>
  </article>`;
}
function renderEvents() {
  const box = $("#eventList"); if (!box) return;
  const now = Date.now();
  const up = events.filter(e => e.startsAt > now).sort((x, y) => x.startsAt - y.startsAt);
  const past = events.filter(e => e.startsAt <= now).sort((x, y) => y.startsAt - x.startsAt).slice(0, 10);
  box.innerHTML = up.length ? up.map(e => eventCardHTML(e, false)).join("") : `<p class="empty-state">No upcoming events yet.</p>`;
  $("#eventPast").innerHTML = past.map(e => eventCardHTML(e, true)).join("");
  $("#eventPastTitle").hidden = !past.length;
  $("#eventReqBtn").hidden = isAdmin;                      // admins create events in the Admin > Events tab
  icons();
}
/* tapping your current answer again clears it */
$("#pane-events")?.addEventListener("click", async e => {
  const b = e.target.closest("[data-rsvp]"); if (!b) return;
  const id = b.dataset.rsvp, ans = b.dataset.answer;
  const cur = events.find(x => x.id === id);
  b.disabled = true;
  try { await fb.rsvpEvent(id, cur && cur.mine === ans ? "none" : ans); }
  catch (err) { console.error(err); showToast(err.message || "Could not save your answer."); b.disabled = false; }
});

/* members: propose an event (an admin approves it first) */
function eventReqFillAudience() {
  const p = me();
  $("#evrAud").innerHTML = [
    `<option value="everyone">Everyone</option>`,
    p && p.program ? `<option value="program">Only my program (${esc(p.program)})</option>` : "",
    p && p.year ? `<option value="batch">Only my batch (${esc(p.year)})</option>` : "",
    p && p.program && p.year ? `<option value="both">Only my program and batch</option>` : "",
  ].join("");
}
function eventReqOpen() {
  if (mySupport.mutedPosts && !isAdmin) { showToast("You are muted by an admin, so you cannot propose an event right now."); return; }
  eventReqFillAudience();
  ["#evrTitle", "#evrWhen", "#evrCap", "#evrVenue", "#evrDesc"].forEach(s => { $(s).value = ""; });
  renderMyEvents(); eventReqLock(); icons();
  if (!$("#eventReqDialog").open) $("#eventReqDialog").showModal();
}
function renderMyEvents() {
  const box = $("#myEvents"); if (!box) return;
  const label = x => x.status === "pending" ? "Waiting for approval" : x.status === "rejected" ? "Not approved" : (x.startsAt > Date.now() ? "Approved" : "Past");
  const cls = x => x.status === "pending" ? "pending" : x.status === "rejected" ? "declined" : (x.startsAt > Date.now() ? "approved" : "further");
  box.innerHTML = myEvents.length
    ? myEvents.map(x => `<article class="pin-card">
        <div class="sup-top"><strong>${esc(x.title)}</strong><span class="badge ${cls(x)}">${label(x)}</span></div>
        <p>${esc(fmtEventDate(x.startsAt))} · ${esc(x.venue)}</p>
        <span class="pin-meta">${esc(pinAud(x))}${x.capacity ? " · capacity " + x.capacity : ""}${x.status === "active" ? " · " + x.going + " going" : ""}</span>
        ${x.status === "rejected" ? "" : `<button type="button" class="btn-link pin-remove" data-event-remove="${x.id}">${x.status === "pending" ? "Cancel request" : "Cancel my event"}</button>`}
      </article>`).join("")
    : `<p class="empty-state">You have not proposed any events.</p>`;
}
/* one proposal at a time: say so up front and lock the form */
function eventReqLock() {
  const note = $("#eventReqLimit"), form = $("#eventReqForm"); if (!note || !form) return;
  const mine = myEvents.find(x => x.status === "pending" || (x.status === "active" && x.startsAt > Date.now()));
  note.hidden = !mine;
  if (mine) note.textContent = mine.status === "pending"
    ? "You already have an event waiting for approval. Cancel that request below if you want to send a different one."
    : "You already have an upcoming event. Cancel it below to propose another.";
  form.querySelectorAll("input, textarea, select, button").forEach(el => { el.disabled = !!mine; });
  form.classList.toggle("is-locked", !!mine);
}
$("#eventReqBtn")?.addEventListener("click", eventReqOpen);
$("#eventReqForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const title = $("#evrTitle").value.trim(), venue = $("#evrVenue").value.trim(), description = $("#evrDesc").value.trim(), startsAt = inputToMs($("#evrWhen").value);
  if (!title || !venue || !description) { showToast("Please fill in the title, venue and description"); return; }
  if (!startsAt) { showToast("Please pick the date and time"); return; }
  const btn = $("#evrSubmit"); btn.disabled = true;
  try {
    await fb.requestEvent({ title, venue, description, startsAt, capacity: Number($("#evrCap").value) || 0, aud: $("#evrAud").value });
    showToast("Sent. An admin will review your event.");
  } catch (err) { console.error(err); alert("Could not send: " + (err.message || "Check your connection.")); }
  btn.disabled = false;
});
$("#myEvents")?.addEventListener("click", async e => {
  const b = e.target.closest("[data-event-remove]"); if (!b) return;
  if (!await uiConfirm("Cancel this event? It will disappear for everyone.", { title: "Cancel event", ok: "Cancel event" })) return;
  b.disabled = true;
  try { await fb.removeEvent(b.dataset.eventRemove); }
  catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});

/* admins: the Events tab */
let evEditId = null;
function resetEvForm() {
  evEditId = null;
  $("#evForm").reset();
  $("#evFormTitle").textContent = "New event";
  $("#evSubmit").innerHTML = `<i data-lucide="calendar-plus"></i> Create event`;
  $("#evCancelEdit").hidden = true;
  icons();
}
function renderAdminEvents() {
  const box = $("#admEvents"), ps = $("#evProgram"), ys = $("#evYear"); if (!box || !ps || !ys) return;
  const keepP = ps.value, keepY = ys.value;
  const progNames = [...new Set([...PROGRAMS, ...allAlumni.map(a => a.program)].filter(Boolean))].sort((x, y) => x.localeCompare(y));
  ps.innerHTML = `<option value="">All programs</option>` + progNames.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
  const years = [...new Set(allAlumni.map(a => a.year).filter(Boolean))].sort((x, y) => y - x);
  ys.innerHTML = `<option value="">All batches</option>` + years.map(y => `<option value="${y}">Batch ${y}</option>`).join("");
  ps.value = keepP; ys.value = keepY;
  const waiting = adminEvents.filter(x => x.status === "pending").length;
  const ec = $("#admEventsCount"); if (ec) { ec.textContent = waiting; ec.hidden = !waiting; }
  const now = Date.now();
  const rank = x => x.status === "pending" ? 0 : x.startsAt > now ? 1 : 2;           // waiting first, then upcoming, then past
  const rows = [...adminEvents].sort((x, y) => rank(x) - rank(y) || (rank(x) === 2 ? y.startsAt - x.startsAt : x.startsAt - y.startsAt));
  box.innerHTML = rows.length ? rows.map(x => {
    const isPending = x.status === "pending", isPast = !isPending && x.startsAt <= now;
    return `<article class="adm-row">
        <div class="adm-info">
          <h3>${esc(x.title)}<span class="badge ${isPending ? "pending" : isPast ? "further" : "approved"}">${isPending ? "Waiting for approval" : isPast ? "Past" : "Upcoming"}</span>${x.authorType === "member" ? '<span class="badge further">Member</span>' : ""}</h3>
          <p>${esc(fmtEventDate(x.startsAt))} · ${esc(x.venue)}</p>
          <p>${esc(pinAud(x))} · by ${esc(x.by)}${x.capacity ? " · capacity " + x.capacity : " · no capacity limit"}</p>
          ${isPending ? "" : `<p><strong>${x.going}</strong> going · <strong>${x.maybe}</strong> maybe · <strong>${x.no}</strong> can't go${x.capacity ? ` · ${Math.max(0, x.capacity - x.going)} spots left` : ""}</p>`}
          <p class="adm-text">${esc(x.description)}</p>
        </div>
        <div class="adm-actions">${isPending
          ? `<button class="btn btn-primary" data-ev-approve="${x.id}">Approve</button><button class="btn btn-outline" data-ev-reject="${x.id}">Reject</button><button class="btn btn-outline" data-ev-edit="${x.id}">Edit</button>`
          : `<button class="btn btn-outline" data-ev-export="${x.id}"><i data-lucide="download"></i> Attendees</button><button class="btn btn-outline" data-ev-edit="${x.id}">Edit</button><button class="btn btn-outline" data-ev-cancel="${x.id}">Cancel event</button>`}</div>
      </article>`;
  }).join("") : `<p class="empty-state">No events yet.</p>`;
  icons();
}
$("#evForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdmin) return;
  const title = $("#evTitle").value.trim(), venue = $("#evVenue").value.trim(), description = $("#evDesc").value.trim(), startsAt = inputToMs($("#evWhen").value);
  if (!title || !venue || !description) { showToast("Please fill in the title, venue and description"); return; }
  if (!startsAt) { showToast("Please pick the date and time"); return; }
  const payload = { title, venue, description, startsAt, capacity: Number($("#evCap").value) || 0, program: $("#evProgram").value, year: Number($("#evYear").value) || 0 };
  const btn = $("#evSubmit"); btn.disabled = true;
  try {
    if (evEditId) { await fb.adminUpdateEvent(evEditId, payload); showToast("Event updated"); }
    else { await fb.adminCreateEvent(payload); showToast("Event created"); }
    resetEvForm();
  } catch (err) { console.error(err); alert("Could not save: " + (err.message || "Check your connection.")); }
  btn.disabled = false;
});
$("#evCancelEdit")?.addEventListener("click", resetEvForm);
$("#admEvents")?.addEventListener("click", async e => {
  const ap = e.target.closest("[data-ev-approve]"), rj = e.target.closest("[data-ev-reject]"), ed = e.target.closest("[data-ev-edit]"),
        ex = e.target.closest("[data-ev-export]"), cn = e.target.closest("[data-ev-cancel]");
  const b = ap || rj || ed || ex || cn; if (!b || !isAdmin) return;
  if (ed) {
    const x = adminEvents.find(v => v.id === ed.dataset.evEdit); if (!x) return;
    evEditId = x.id;
    $("#evTitle").value = x.title; $("#evVenue").value = x.venue; $("#evDesc").value = x.description;
    $("#evWhen").value = toLocalInput(x.startsAt); $("#evCap").value = x.capacity || "";
    $("#evProgram").value = x.program || ""; $("#evYear").value = x.year ? String(x.year) : "";
    $("#evFormTitle").textContent = "Edit event";
    $("#evSubmit").innerHTML = `<i data-lucide="check"></i> Save changes`;
    $("#evCancelEdit").hidden = false; icons();
    $("#evForm").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (cn && !await uiConfirm("Cancel this event? Members will no longer see it.", { title: "Cancel event", ok: "Cancel event" })) return;
  b.disabled = true;
  try {
    if (ap) { await fb.adminApproveEvent(ap.dataset.evApprove); showToast("Event approved and now live"); }
    else if (rj) { await fb.adminRejectEvent(rj.dataset.evReject); showToast("Request declined"); }
    else if (cn) { await fb.adminCancelEvent(cn.dataset.evCancel); showToast("Event cancelled"); }
    else if (ex) {
      const x = adminEvents.find(v => v.id === ex.dataset.evExport);
      const blob = await fb.adminExportEvent(ex.dataset.evExport);
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `ADFC-Event-${((x && x.title) || "Event").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40)}-Attendees-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast("Attendee list downloaded");
    }
  } catch (err) { console.error(err); alert("That did not work: " + (err.message || "Check your connection.")); }
  b.disabled = false;
});
/* ---------- unread messages ("New messages" divider, badge on the Community tab) and "Load older messages" ---------- */
const chatVisible = () => !document.hidden && shown("community") && !!$("#pane-chat") && !$("#pane-chat").hidden;
const chatUnread = () => chat.filter(m => m.ts > chatLastRead && m.uid !== authUser?.uid && !m.unsent).length;
function updateChatBadge() {
  const el = $("#chatBadge"); if (!el) return;
  const n = chatReadLoaded && !chatVisible() ? chatUnread() : 0;
  el.hidden = !n; el.textContent = n >= 50 ? "50+" : String(n);
}
/* the first message from someone else that arrived after the chat was opened */
function chatFirstNewId() {
  if (chatDividerAt == null) return "";
  const m = chat.find(x => x.ts > chatDividerAt && x.uid !== authUser?.uid && !x.unsent);
  return m ? m.id : "";
}
function olderBtnHTML() {
  return chatMore ? `<div class="chat-older-row"><button type="button" class="btn btn-outline chat-older" id="chatOlder">Load older messages</button></div>` : "";
}
/* tell the server how far this member has read (it only moves forward) */
async function markChatRead() {
  if (chatReadBusy || !chatReadLoaded) return;
  const newest = chat.reduce((t, m) => Math.max(t, m.ts || 0), 0);
  if (!newest || newest <= chatLastRead) return;
  chatReadBusy = true;
  try { const r = await fb.chatReadSet(newest); chatLastRead = Math.max(chatLastRead, (r && r.lastRead) || newest); }
  catch (err) { console.warn("chat read", err); }
  chatReadBusy = false;
}
/* once a second: did the chat just open or close? keep "read" up to date and the badge right */
setInterval(() => {
  if (!authUser || !chatReadLoaded) { updateChatBadge(); return; }       // logged out: hide the number on Community
  const vis = chatVisible();
  if (vis && !chatWasVisible) {                                                 // chat just opened: remember where "new" starts
    chatDividerAt = chatLastRead; renderChat();
    const body = $("#chatBody"), dv = body && body.querySelector(".chat-new");
    if (dv) body.scrollTop = dv.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 8;   // start at the first new message
  }
  if (!vis && chatWasVisible) chatDividerAt = null;
  chatWasVisible = vis;
  if (vis) markChatRead();
  updateChatBadge();
}, 1000);
document.addEventListener("click", e => {
  const b = e.target.closest("#chatOlder"); if (!b) return;
  const body = $("#chatBody");
  chatOlderPending = { count: chat.length, h: body.scrollHeight, t: body.scrollTop };
  b.disabled = true; b.textContent = "Loading...";
  if (!fb.chatLoadOlder()) { chatOlderPending = null; renderChat(); return; }
  setTimeout(() => { if (chatOlderPending) { chatOlderPending = null; renderChat(); } }, 8000);   // nothing new came back: show the button again
});
/* ---------- send a picture in the chat ---------- */
let chatImage = "";                                   // the picture waiting to be sent (a small JPEG, kept as text)
const CHAT_IMG_PREFIX = "data:image/jpeg;base64,";
/* only our own kind of picture is ever drawn; anything else in a message is ignored */
function chatImgHTML(m, cls = "msg-img") {
  return m.image && m.image.startsWith(CHAT_IMG_PREFIX) ? `<img class="${cls}" src="${m.image}" alt="Picture" loading="lazy">` : "";
}
/* shrinks a picture until it is small enough to send (about 300 KB) */
function compressImage(file, maxSide = 1280, maxChars = 420000) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let side = maxSide, q = 0.82;
      for (let i = 0; i < 8; i++) {
        const k = Math.min(1, side / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL("image/jpeg", q);
        if (out.length <= maxChars) { resolve(out); return; }
        q = Math.max(0.5, q - 0.1); side = Math.round(side * 0.82);
      }
      reject(new Error("That picture is too large. Try a smaller one."));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a picture this browser can open.")); };
    img.src = url;
  });
}
function setChatImage(dataUrl, name) {
  chatImage = dataUrl || "";
  $("#imgPreview").hidden = !chatImage;
  if (chatImage) { $("#imgPreviewThumb").src = chatImage; $("#imgPreviewName").textContent = name || "Picture"; }
  else { $("#imgPreviewThumb").removeAttribute("src"); $("#chatFile").value = ""; }
}
$("#chatAttach")?.addEventListener("click", () => {
  if (mySupport.mutedPosts && !isAdmin) { showToast("You are muted by an admin. Use Contact admin if you think this is a mistake."); return; }
  $("#chatFile").click();
});
$("#chatFile")?.addEventListener("change", async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  if (!/^image\//.test(f.type)) { showToast("Please choose a picture."); e.target.value = ""; return; }
  if (f.size > 15 * 1024 * 1024) { showToast("That picture is over 15 MB. Choose a smaller one."); e.target.value = ""; return; }
  try { setChatImage(await compressImage(f), f.name); $("#chatInput").focus(); }
  catch (err) { console.error(err); showToast(err.message || "Could not use that picture."); e.target.value = ""; }
});
$("#imgPreviewRemove")?.addEventListener("click", () => setChatImage(""));
document.addEventListener("click", e => {             // click a picture to see it big
  const im = e.target.closest(".msg-img, .adm-img, .sup-ref-img"); if (!im) return;
  $("#imgBig").src = im.src; $("#imgDialog").showModal();
});
$("#imgDialog")?.addEventListener("click", () => $("#imgDialog").close());
/* ---------- our own pop-ups (they replace the browser's plain confirm / prompt / alert boxes) ---------- */
function uiAsk({ title = "", text = "", ok = "OK", cancel = "Cancel", danger = false, input = null, icon = "circle-help" }) {
  return new Promise(resolve => {
    const dlg = $("#uiDialog");
    if (!dlg) { resolve(input ? window.prompt(text, input.value || "") : cancel === null ? (window.alert(text), true) : window.confirm(text)); return; }
    $("#uiIcon").className = "ui-icon" + (danger ? " danger" : "");
    $("#uiIcon").innerHTML = `<i data-lucide="${icon}"></i>`; icons();
    $("#uiTitle").textContent = title;
    $("#uiText").textContent = text;
    const inp = $("#uiInput"), okB = $("#uiOk"), noB = $("#uiCancel");
    inp.hidden = !input; inp.value = input ? (input.value || "") : ""; inp.placeholder = input ? (input.placeholder || "") : "";
    okB.textContent = ok; okB.className = "btn " + (danger ? "btn-danger" : "btn-primary");
    noB.hidden = cancel === null; noB.textContent = cancel || "Cancel";
    let result = input ? null : false;                          // what Cancel, Esc or a click outside the box gives back
    dlg.onclose = () => { if (dlg.open) return; dlg.onclose = null; resolve(result); };
    $("#uiForm").onsubmit = e => { e.preventDefault(); result = input ? inp.value : true; dlg.close(); };
    noB.onclick = () => dlg.close();
    dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
    if (dlg.open) dlg.close();
    dlg.showModal();
    (input ? inp : okB).focus();
  });
}
const uiConfirm = (text, o = {}) => uiAsk({ title: o.title || "Are you sure?", text, ok: o.ok || "Yes", danger: o.danger !== false, icon: o.danger === false ? "circle-help" : "triangle-alert" });
const uiPrompt = (text, o = {}) => uiAsk({ title: o.title || "Please type", text, ok: o.ok || "OK", danger: !!o.danger, icon: o.icon || "circle-help", input: { value: o.value || "", placeholder: o.placeholder || "" } });
/* every alert("...") in this file now shows our pop-up instead of the browser's box */
function alert(msg) {
  const m = String(msg).match(/^([^:\n]{3,40}): ([\s\S]+)$/);   // "That did not work: details"  ->  title + details
  uiAsk({ title: m ? m[1] : "Notice", text: m ? m[2] : String(msg), cancel: null, ok: "OK", icon: "info" });
}
/* ---------- mute, contact admin (support) and Excel export ---------- */
const STATUS_LABEL = { open: "Waiting for the admin", answered: "Answered", closed: "Closed" };
const statusBadge2 = st => `<span class="badge ${st === "answered" ? "approved" : st === "closed" ? "further" : "pending"}">${STATUS_LABEL[st] || st}</span>`;
const supThread = (t, userLabel) => `<div class="sup-thread">${t.messages.map(m => `<div class="sup-msg ${m.fromAdmin ? "from-admin" : "from-user"}"><span class="sup-who">${m.fromAdmin ? "Admin" : esc(userLabel)} · ${fmtTime(m.ts)}</span><p>${supBodyHTML(m.text)}</p></div>`).join("")}</div>`;
/* "Report to admin" on a chat message: a message that was already reported cannot be reported again */
const reportedIds = new Set();                        // chat messages this browser already reported
async function reportChat(m) {
  const already = () => uiAsk({ title: "Already reported", text: "This chat message was already reported to the admin. Please wait for the admin to review it.", cancel: null, ok: "OK", icon: "flag" });
  if (reportedIds.has(m.id)) { already(); return; }
  try {
    const r = await fb.chatReported(m.id);
    if (r && r.reported) { reportedIds.add(m.id); already(); return; }
  } catch (err) { console.error(err); }               // if the check fails, let the report go on: the server checks again when it is sent
  openSupport("report", `Reported chat message by ${m.name}: ${m.text ? `"${m.text.length > 300 ? m.text.slice(0, 300) + "…" : m.text}"` : "a picture"}`, m);
}
/* a support message can point at a chat message ("[[chat:ID]]" on its first line): show that picture from the chat */
function supBodyHTML(text) {
  const m = String(text).match(/^\[\[chat:([A-Za-z0-9_-]{6,40})\]\]\n?([\s\S]*)$/);
  if (!m) return esc(text);
  const c = chat.find(x => x.id === m[1]);
  const pic = c && c.image ? chatImgHTML(c, "adm-img") : "";
  const note = !c ? `<em class="sup-note">The reported message is no longer in the recent chat.</em>` : c.unsent ? `<em class="sup-note">The reported message was unsent.</em>` : "";
  return `${pic}${note}${esc(m[2])}`;
}
/* a muted member cannot type in the chat; they see why and can contact the admin */
function applyMuteState() {
  const banner = $("#muteBanner"); if (!banner) return;
  const muted = !!mySupport.mutedPosts && !isAdmin;
  banner.hidden = !muted;
  $("#muteReason").textContent = muted && mySupport.reason ? "Reason: " + mySupport.reason : "";
  $("#chatInput").disabled = muted;
  $("#chatInput").placeholder = muted ? "You are muted by an admin" : "Type a message...";
  const send = $("#chatForm .btn-send"); if (send) send.disabled = muted;
  const emo = $("#emojiBtn"); if (emo) emo.disabled = muted;
    const att = $("#chatAttach"); if (att) att.disabled = muted;
  const noPost = muted, noCmt = !!mySupport.mutedComments && !isAdmin;
  const note = $("#boardMuteNote"); if (note) note.hidden = !noPost;
  $$("#boardForm input, #boardForm select, #boardForm textarea, #boardSubmit").forEach(el => { el.disabled = noPost; });
  if (applyMuteState.boards !== noCmt + "" + noPost) { applyMuteState.boards = noCmt + "" + noPost; if (typeof renderBoards === "function" && boards && boards.length) renderBoards(); }
}

/* the member's "Contact admin" window */
let supportRef = "";               
let supportMsgId = "";                                // the id of the chat message being reported                   // the chat message being reported, if any
function renderSupportList() {
  const box = $("#supList"); if (!box) return;
  box.innerHTML = mySupport.tickets.length
    ? mySupport.tickets.map(t => `<article class="sup-ticket">
        <div class="sup-top"><strong>${esc(t.subject)}</strong>${statusBadge2(t.status)}</div>
        ${supThread(t, "You")}
        ${t.status === "closed" ? "" : `<form class="sup-reply" data-sup-reply="${t.id}"><input class="input" type="text" maxlength="1000" placeholder="Write a reply..." required><button class="btn btn-outline" type="submit">Send</button></form>`}
      </article>`).join("")
    : `<p class="empty-state">You have not contacted the admins yet.</p>`;
}
function openSupport(topic, ref, msg) {
  supportRef = ref || "";
    supportMsgId = msg ? msg.id : "";
  const pic = $("#supRefImg");
  if (msg && msg.image && msg.image.startsWith("data:image/jpeg;base64,")) { pic.src = msg.image; pic.hidden = false; } else { pic.removeAttribute("src"); pic.hidden = true; }
  $("#supTopic").value = topic || "question";
  $("#supRefBox").hidden = !supportRef;
  $("#supRef").textContent = supportRef; $("#supRef").classList.remove("open"); $("#supRefMore").hidden = true; $("#supRefMore").textContent = "See more";
  $("#supMsg").value = "";
  renderSupportList(); icons();
  if (!$("#supportDialog").open) $("#supportDialog").showModal();
  requestAnimationFrame(() => { const t = $("#supRef"); $("#supRefMore").hidden = !supportRef || !(t.clientHeight ? t.scrollHeight > t.clientHeight + 1 : supportRef.length > 90); });
}
$("#chatHelpBtn")?.addEventListener("click", () => openSupport(mySupport.muted ? "mute" : "question"));
$("#muteHelpBtn")?.addEventListener("click", () => openSupport("mute"));
$("#supRefMore")?.addEventListener("click", () => {      // "See more" / "See less" on the reported message
  const open = $("#supRef").classList.toggle("open");
  $("#supRefMore").textContent = open ? "See less" : "See more";
});
$("#chatBody").addEventListener("click", e => {       // "Report to admin" in a message's ··· menu
  const r = e.target.closest("[data-report]"); if (!r) return;
  const m = chat.find(x => x.id === r.dataset.report);
  menuFor = null; renderChat();
  if (m) reportChat(m);
});
$("#supForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const text = $("#supMsg").value.trim(); if (!text) { showToast("Please type your message"); return; }
  const message = (supportMsgId ? "[[chat:" + supportMsgId + "]]\n" : "") + (supportRef ? supportRef + "\n\n" : "") + text;
  const btn = $("#supForm button[type=submit]"); btn.disabled = true;
  try {
    await fb.sendSupport({ topic: $("#supTopic").value, message: message.slice(0, 1000) });
    if (supportMsgId) reportedIds.add(supportMsgId);
    $("#supMsg").value = ""; supportRef = ""; supportMsgId = ""; $("#supRefBox").hidden = true;
    showToast("Message sent. The admins will answer you here.");
  } catch (err) { console.error(err); showToast(err.message || "Could not send your message"); }
  btn.disabled = false;
});
$("#supList")?.addEventListener("submit", async e => {   // a reply inside one of my conversations
  const f = e.target.closest("[data-sup-reply]"); if (!f) return;
  e.preventDefault();
  const input = f.querySelector("input"), text = input.value.trim(); if (!text) return;
  input.disabled = true;
  try { await fb.replySupport(f.dataset.supReply, text); input.value = ""; }
  catch (err) { console.error(err); showToast(err.message || "Could not send your reply"); }
  input.disabled = false;
});

/* admins: the Support tab */
function renderAdminSupport(force) {
  const box = $("#admSupport"); if (!box) return;
  const waiting = adminSupport.filter(t => t.status === "open").length;
  const c = $("#admSupportCount"); if (c) { c.textContent = waiting; c.hidden = !waiting; }
  if (!force && box.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;   // do not wipe what the admin is typing
  box.innerHTML = adminSupport.length
    ? adminSupport.map(t => `<article class="sup-ticket">
        <div class="sup-top"><div class="sup-who">${bulkCb("support", t.id)}<div><strong>${esc(t.subject)}</strong><p class="sup-from">${esc(t.name)} · ${esc(t.email)} · ${fmtTime(t.updatedAt)}</p></div></div>${statusBadge2(t.status)}</div>
        ${supThread(t, t.name)}
        <form class="sup-reply" data-adm-reply="${t.id}"><input class="input" type="text" maxlength="1000" placeholder="Write your answer..." required><button class="btn btn-primary" type="submit">Reply</button></form>
        <div class="sup-actions">
          <button type="button" class="btn-link" data-sup-status="${t.id}" data-to="${t.status === "closed" ? "open" : "closed"}">${t.status === "closed" ? "Reopen" : "Mark as closed"}</button>
          ${t.uid ? `<button type="button" class="btn-link" data-mute="${esc(t.uid)}">${mutedMap.has(t.uid) ? "Edit this member's mute" : "Mute this member"}</button>` : ""}
        </div>
      </article>`).join("")
    : `<p class="empty-state">No support messages yet.</p>`;
      syncBulk();
}
$("#admSupport")?.addEventListener("submit", async e => {
  const f = e.target.closest("[data-adm-reply]"); if (!f || !isAdmin) return;
  e.preventDefault();
  const input = f.querySelector("input"), text = input.value.trim(); if (!text) return;
  input.disabled = true;
  try { await fb.adminReplySupport(f.dataset.admReply, text); input.value = ""; showToast("Reply sent"); }
  catch (err) { console.error(err); alert("That did not work: " + (err.message || "Check your connection.")); }
  input.disabled = false;
});
$("#admSupport")?.addEventListener("click", async e => {
  const b = e.target.closest("[data-sup-status]"); if (!b || !isAdmin) return;
  b.disabled = true;
  try { await fb.adminSupportStatus(b.dataset.supStatus, b.dataset.to); }
  catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});
/* admins: everybody who is muted, listed on the Chat tab (so you can unmute even after deleting their messages) */
function renderMutedList() {
  const box = $("#admMuted"), wrap = $("#admMutedBox"); if (!box || !wrap) return;
  wrap.hidden = !mutedList.length;
  box.innerHTML = mutedList.map(m => `<div class="muted-row"><div><b>${esc(m.name)}</b><span class="muted-why"> · ${m.posts && m.comments ? "posting + commenting" : m.posts ? "posting only" : "commenting only"}</span>${m.reason ? `<span class="muted-why"> · ${esc(m.reason)}</span>` : ""}<span class="muted-why"> · ${fmtTime(m.ts)}</span></div><button class="btn btn-outline" data-mute="${esc(m.uid)}">Edit mute</button></div>`).join("");
}
/* admins: Mute / Edit mute. Posting and commenting are separate. Both off = unmuted. */
function askMute(who, cur) {
  return new Promise(resolve => {
    const dlg = $("#muteDialog"); icons();
    $("#muteDlgTitle").textContent = cur ? "Edit mute" : "Mute member";
    $("#muteDlgText").textContent = `Choose what ${who} is muted from. Untick both to unmute them.`;
    $("#mutePosts").checked = cur ? cur.posts : true;
    $("#muteComments").checked = cur ? cur.comments : true;
    $("#muteReasonInput").value = cur ? cur.reason || "" : "";
    let result = null;
    dlg.onclose = () => { if (dlg.open) return; dlg.onclose = null; resolve(result); };
    const sync = () => { $("#muteDlgOk").textContent = !$("#mutePosts").checked && !$("#muteComments").checked ? "Unmute" : "Save"; };
    $("#mutePosts").onchange = $("#muteComments").onchange = sync; sync();
    $("#muteForm").onsubmit = e => { e.preventDefault(); result = { posts: $("#mutePosts").checked, comments: $("#muteComments").checked, reason: $("#muteReasonInput").value.trim() }; dlg.close(); };
    $("#muteDlgCancel").onclick = () => dlg.close();
    dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
    if (dlg.open) dlg.close();
    dlg.showModal();
  });
}
$("#view-admin").addEventListener("click", async e => {
  const b = e.target.closest("[data-mute]"); if (!b || !isAdmin) return;
  const uid = b.dataset.mute, cur = mutedMap.get(uid) || null;
  const who = (allAlumni.find(a => a.id === uid) || chat.find(m => m.uid === uid) || adminSupport.find(t => t.uid === uid) || mutedList.find(m => m.uid === uid) || {}).name || "this member";
  const pick = await askMute(who, cur);
  if (!pick) return;
  if (cur && pick.posts === cur.posts && pick.comments === cur.comments && pick.reason === (cur.reason || "")) return;
  b.disabled = true;
  try {
    await fb.adminSetMute(uid, pick, pick.reason);
    showToast(!pick.posts && !pick.comments ? "Member unmuted"
      : pick.posts && pick.comments ? "Member muted from posting and commenting"
      : pick.posts ? "Member muted from posting (can still comment)" : "Member muted from commenting (can still post)");
  } catch (err) { console.error(err); b.disabled = false; alert("That did not work: " + (err.message || "Check your connection.")); }
});

/* admins: Export to Excel */
$("#admExport")?.addEventListener("click", async e => {
  const b = e.currentTarget; if (!isAdmin) return;
  b.disabled = true;
  try {
    const batch = $("#btBatch")?.value;                       // the batch picked on this tab ("all" = every batch)
    const program = $("#btProgram")?.value;                   // the program picked on this tab ("all" = every program)
    const blob = await fb.adminExportAlumni(batch && batch !== "all" ? Number(batch) : null, program && program !== "all" ? program : null);
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `ADFC-Alumni-by-Program${batch && batch !== "all" ? "-Batch-" + batch : ""}${program && program !== "all" ? "-" + program.replace(/[^A-Za-z0-9]+/g, "-") : ""}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast("Excel file downloaded");
  } catch (err) { console.error(err); alert("Could not export: " + (err.message || "Check your connection and that the server is running.")); }
  b.disabled = false;
});
let authMode = "login";
function showAuthForm() {
  $("#localForm").hidden = false;
  $("#authMsg").textContent = "";
}
function openAuth(mode) {
  authMode = "login";
  showAuthForm();
  $("#authTitle").textContent = "Log in";
  $("#authText").textContent = "Log in to the ADFC Alumni Portal.";
  $("#lcPass").value = "";
    $("#pwWrap").hidden = !$("#lcEmail").value.includes("@");
  $("#lcSubmit").textContent = "Log in";
  resetEyes();
  closeMenu();
  if (!$("#authDialog").open) $("#authDialog").showModal();
}
document.addEventListener("click", e => {
  const o = e.target.closest("[data-open-auth]");
  if (o) { e.preventDefault(); openAuth(o.dataset.openAuth); return; }
    if (e.target.closest("[data-open-privacy]")) { e.preventDefault(); openPrivacy(); return; }
  if (e.target.closest("[data-close]")) { e.target.closest("dialog").close(); return; }
  if (e.target.closest("#logoutBtn, [data-logout]")) { logout(); return; }
  if (e.target.tagName === "DIALOG" && e.target.id !== "setupDialog" && e.target.id !== "consentDialog") e.target.close(); // click on backdrop
});
$$(".tab").forEach(t => t.addEventListener("click", () => { location.hash = t.dataset.view; }));

async function submitLocal() {          // students: student number. admins: email + password
  const msg = $("#authMsg"); msg.textContent = "";
  if (!fb) { msg.textContent = "The sign-in service could not load. Reload the page and try again."; return; }
  const id = $("#lcEmail").value.trim(), pw = $("#lcPass").value;
  const isAdmin = id.includes("@");
  if (!id) { msg.textContent = "Enter your student number."; return; }
  if (isAdmin && !pw) { msg.textContent = "Enter your password."; return; }
  const btn = $("#lcSubmit"); btn.disabled = true;
  try {
    loginFlow = true;
    if (isAdmin) await fb.localLogin(id, pw); else await fb.studentLogin(id);
    $("#authDialog").close(); if (loginFlow) setBusy(true);
  } catch (err) {
    loginFlow = false;
    msg.textContent = err.code === "api/offline" ? "Cannot reach the server. Check your internet connection and try again." : (err.message || "Sign-in failed. Please try again.");
  } finally { btn.disabled = false; }
}
$("#lcEmail").addEventListener("input", e => { $("#pwWrap").hidden = !e.target.value.includes("@"); });
$("#lcSubmit").addEventListener("click", submitLocal);
$("#localForm").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); submitLocal(); } });


async function logout() {
  location.hash = "overview";
  setBusy(true, "Signing you out...");
  try { await fb.goOffline(); } catch {}          // tell the server right away so their ring turns grey
  let signedOut = false;
  try { await fb.signOutUser(); signedOut = true; } catch (err) { console.error(err); }
  const left = busyLeft();
  setBusy(false);                                   // the "Signing you out..." screen stays a moment, then the message appears
  if (signedOut) setTimeout(() => showToast("You have been logged out"), left + 150);
}
window.addEventListener("pagehide", () => fb.leave && fb.leave());   // closing the tab/window also marks them offline

/* first-time sign-up: collect graduation details, then create the profile */
async function openSetup() {
  if ($("#setupDialog").open) return;
  await loadPrograms();
  if ($("#setupDialog").open) return;
  fillSelect($("#sProgram"), PROGRAMS);
  $("#sName").value = authUser.displayName || "";
  $("#sPhone").value = "+63";
  $("#sMsg").textContent = "";
  $("#authDialog").close();
  $("#setupDialog").showModal();
}
$("#setupDialog").addEventListener("cancel", e => e.preventDefault());     // Esc must not skip the form
$("#setupCancel").addEventListener("click", () => { loginFlow = false; newAccount = false; setBusy(false); $("#setupDialog").close(); logout(); });
$("#setupForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("#sName").value.trim(), year = Number($("#sYear").value);
  const err = t => { $("#sMsg").textContent = t; };
  if (!name || !year) return err("Please enter your name and graduation year.");
  if (year < 1984 || year > 2100) return err("Enter a valid graduation year (1984 or later).");
    if (!phoneOk(phoneValue("#sPhone"))) return err("Enter a valid mobile number, like +639171234567.");
  newAccount = true; setBusy(true, "Creating your profile...");
  try {
    await fb.createProfile(authUser.uid, {
      name, email: authUser.email, phone: phoneValue("#sPhone"), year, program: $("#sProgram").value,
      status: "", job: "", company: "", industry: "", approval: isAdmin ? "approved" : "pending",
    });
  } catch (ex) { console.error(ex); newAccount = false; setBusy(false); err("Could not create your profile. Please try again."); }
});
/* ---------- data privacy: the notice, the consent screen, and the directory choice ---------- */
function openPrivacy() {
  const d = $("#privacyDialog");
  if (!d.open) d.showModal();
  d.querySelector(".privacy-body").scrollTop = 0;
  icons();
}
function openConsent() {
  const d = $("#consentDialog");
  if (d.open) return;
  $("#consentAgree").checked = false; $("#consentShow").checked = false;
  $("#consentAccept").disabled = true; $("#consentMsg").textContent = "";
  if ($("#authDialog").open) $("#authDialog").close();
  d.showModal(); icons();
}
function closeConsent() { const d = $("#consentDialog"); if (d.open) d.close(); }
$("#consentDialog").addEventListener("cancel", e => e.preventDefault());       // Esc must not skip the notice
$("#consentAgree").addEventListener("change", e => { $("#consentAccept").disabled = !e.target.checked; });
$("#consentAccept").addEventListener("click", async () => {
  if (!$("#consentAgree").checked) return;
  const btn = $("#consentAccept"); btn.disabled = true; $("#consentMsg").textContent = "";
  try {
    const r = await fb.acceptConsent({ agree: true, showDetails: $("#consentShow").checked });
    onProfile(r.profile);                                                       // opens the portal right away
  } catch (err) {
    console.error(err); btn.disabled = false;
    $("#consentMsg").textContent = err.code === "api/offline" ? "Cannot reach the server. Check your connection and try again." : (err.message || "Could not save your choice. Please try again.");
  }
});
$("#consentDecline").addEventListener("click", () => { closeConsent(); logout(); });
$("#profShowDetails").addEventListener("change", async e => {
  const box = e.target, msg = $("#privacyMsg"), want = box.checked;
  box.disabled = true; msg.className = "form-msg"; msg.textContent = "Saving...";
  try {
    await fb.setPrivacy({ showDetails: want });
    msg.textContent = want ? "Other alumni can now see your job details in the directory." : "Other alumni now see only your name, batch and program.";
  } catch (err) {
    console.error(err); box.checked = !want; msg.className = "form-msg error";
    msg.textContent = err.code === "api/offline" ? "You are offline. Try again when you are connected." : "Could not save. Please try again.";
  } finally { box.disabled = false; }
});
/* ---------- live data ---------- */
let userUnsubs = [];      // my profile + admin check
let dataUnsubs = [];      // alumni list, chat, boards
let dataMode = null;      // "member" | "admin" | null
const isApproved = p => !!p && p.approval === "approved";
const isReady = p => isApproved(p) && !p.consentRequired;      // approved AND has accepted the Data Privacy Notice (admins are never asked)
const statusOf = p => (p && p.approval) || "pending";

function stopData() { dataUnsubs.forEach(u => u()); dataUnsubs = []; dataMode = null; mySupport = { muted: false, mutedPosts: false, mutedComments: false, reason: "", tickets: [] }; adminSupport = []; mutedMap = new Map(); mutedList = []; pins = []; adminPins = []; myPins = []; events = []; adminEvents = []; myEvents = []; chatLastRead = 0; chatReadLoaded = false; chatDividerAt = null; chatWasVisible = false; chatMore = false; }
function syncData() {                                // start / stop the shared lists depending on who I am
  const want = isAdmin ? "admin" : isReady(myProfile) ? "member" : null;
  if (want === dataMode) return;
  stopData();
  if (!want) { alumni = []; allAlumni = []; statRows = []; chat = []; boards = []; adminLog = []; notifs = []; notifSeen = null; return; }
  dataMode = want;
  console.log("[data] watchers started as:", want);
  dataUnsubs.push(fb.watchAlumni((list, stats) => {
    allAlumni = list;
    console.log("[alumni] received", list.length, "| screen =", shownView, "| admin =", isAdmin);
    alumni = list.filter(a => a.approval === "approved").sort((a, b) => a.name.localeCompare(b.name));
        statRows = stats || alumni;                   // admins count from the full list, members from the anonymous figures
    if (shown("overview")) renderOverview();
    if (shown("directory")) renderDirectory();
        if (shown("community")) renderChat();
    if (shown("tracer")) renderTracerStats();
    if (shown("admin")) { renderAdmin(); if (!$("#admPaneDashboard").hidden) renderDashboard(); }
  }, e => {
    console.error(e);
    if (isAdmin) { const s = $("#view-admin .page-sub"); s.textContent = "Could not load members: " + e.message; s.style.color = "#c0392b"; }
  }, want === "admin"));
  dataUnsubs.push(fb.watchChat((list, meta) => { chat = list; chatMore = !!(meta && meta.hasMore); updateChatBadge(); flushChatOutbox(); if (isAdmin) renderAdminSupport(); if ($("#supportDialog")?.open) renderSupportList(); if (shown("community")) renderChat(); if (shown("admin")) renderAdmin(); }, console.error));
    dataUnsubs.push(fb.watchOnline(ids => { onlineIds = new Set(ids); if (shown("community")) renderChat(); if (shown("directory")) renderDirectory(); }, console.error));
  dataUnsubs.push(fb.watchBoards(list => { boards = list; if (shown("community")) renderBoards(); if (shown("admin")) renderAdmin(); }, console.error));
    dataUnsubs.push(fb.watchNotifications(list => {
        if (notifSeen) list.forEach(n => { if (!n.read && !notifSeen.has(n.id)) notifPopup(n); });   // pop-up for brand-new ones
    notifSeen = new Set(list.map(n => n.id));
    notifs = list; updateNotifBadge(); if (!$("#notifPanel").hidden) renderNotifs();
  }, console.error));
  if (want === "admin") dataUnsubs.push(fb.watchAdminLog(list => { adminLog = list; if (shown("admin")) renderAdmin(); }, console.error));
    dataUnsubs.push(fb.watchSupport(s => {
    mySupport = s; applyMuteState();
    if ($("#supportDialog")?.open && !$("#supList").contains(document.activeElement)) renderSupportList();
  }, console.error));
    dataUnsubs.push(fb.watchPins(list => { pins = list; renderPins(); }, console.error));
      dataUnsubs.push(fb.watchMyPins(list => { myPins = list; renderMyPins(); pinReqLock(); }, console.error));
          dataUnsubs.push(fb.watchEvents(list => { events = list; renderEvents(); }, console.error));
    dataUnsubs.push(fb.watchMyEvents(list => { myEvents = list; renderMyEvents(); eventReqLock(); }, console.error));
        fb.chatReadGet().then(r => { chatLastRead = r.lastRead || 0; chatReadLoaded = true; updateChatBadge(); }).catch(err => console.warn("chat read", err));
  if (want === "admin") {
    dataUnsubs.push(fb.watchAdminSupport(list => { adminSupport = list; renderAdminSupport(); }, console.error));
        dataUnsubs.push(fb.watchAdminPins(list => { adminPins = list; renderAdminPins(); }, console.error));
            dataUnsubs.push(fb.watchAdminEvents(list => { adminEvents = list; renderAdminEvents(); }, console.error));
    dataUnsubs.push(fb.watchAdminMutes(list => { mutedList = list; mutedMap = new Map(list.map(m => [m.uid, { posts: m.posts !== false, comments: m.comments !== false, reason: m.reason }])); renderMutedList(); if (shown("admin")) { renderAdmin(); renderAdminSupport(true); } }, console.error));
  }
}
function syncAdminTab() { $("#adminTab").hidden = !isAdmin; document.body.classList.toggle("is-admin", isAdmin); }
function migrateAdmin() {                            // an admin's older profile (no approval field yet) becomes approved
  if (isAdmin && myProfile && !myProfile.approval) fb.updateProfile(authUser.uid, { approval: "approved" }).catch(console.error);
}
function showStatus(s) {
  $("#statusTitle").textContent = s === "rejected" ? "Access declined" : "Waiting for approval";
  $("#statusText").textContent = s === "rejected"
    ? "Your alumni access was not approved. Please contact the ADFC alumni office if you think this is a mistake."
    : "An ADFC administrator needs to confirm that you graduated and approve your alumni access. This page updates by itself as soon as you are approved.";
  if (!$("#statusDialog").open) $("#statusDialog").showModal();
}
function checkSetup() {                              // ask for a profile only once we know the person is NOT an admin
  if (authUser && profileChecked && adminChecked && !myProfile && !isAdmin) { setBusy(false); openSetup(); }
}
function onProfile(p) {
  const was = prevApproval, wasMember = isReady(myProfile);
  myProfile = p; profileChecked = true;
  const now = p ? statusOf(p) : null;
  prevApproval = now;
  if (p) { if ($("#setupDialog").open) $("#setupDialog").close(); if (!loginFlow) { setBusy(false); newAccount = false; } }
  else if (authUser) checkSetup();
  syncData(); syncAdminTab(); migrateAdmin();
  if (p && p.consentRequired) {                            // must agree to the Data Privacy Notice before anything else
    setBusy(false); openConsent(); renderMenu(); applyRoute(currentView());
    return;
  }
  closeConsent();
  if (p && loginFlow) {                                    // just signed in on purpose (not a page refresh)
    loginFlow = false; setBusy(false);
    if (now === "approved") {
      if (newAccount) showToast("Account created. Welcome!");
      else setTimeout(() => { if (!isAdmin) showToast("Welcome back, " + firstName(p) + ". You are logged in."); }, 600 + busyLeft());   // admins get their own message
    }
    else { showToast(newAccount ? "Request sent. Waiting for approval" : "Logged in. Waiting for approval"); showStatus(now); }
    newAccount = false;
  } else if (p && was && was !== "approved" && now === "approved" && !isAdmin) {
    if ($("#statusDialog").open) $("#statusDialog").close();
    showToast("Your account has been approved. Welcome!");
  } else if (p && was === "approved" && now !== "approved") {
    showToast("Your access was changed by an admin");
  }
  renderMenu(); renderFreshBanner();
  if (wasMember !== isReady(p) || (!p && authUser) || was !== now) applyRoute(currentView());
  else if (shown("profile")) renderProfile();
  else if (shown("overview")) renderOverview();
  else if (shown("community")) renderChat();
}
function onAuth(user) {
  stopData(); userUnsubs.forEach(u => u()); userUnsubs = [];
  const freshLogin = loginFlow;                      // true when the person just clicked 'continue with Google'
  authUser = user; profileChecked = !user; adminChecked = !user;
  myProfile = null; isAdmin = false; prevApproval = null; adminJumped = false;
  alumni = []; allAlumni = []; statRows = []; chat = []; boards = []; adminLog = []; notifs = []; notifSeen = null;
  if (!user) { closeConsent(); syncAdminTab(); renderMenu(); applyRoute(currentView()); return; }
  userUnsubs.push(fb.watchProfile(user.uid, onProfile, err => console.error(err)));
  userUnsubs.push(fb.watchAdmin(user.email, v => {
    isAdmin = v; adminChecked = true;
    syncData(); syncAdminTab(); migrateAdmin(); renderMenu();
    if (v && freshLogin && !adminJumped) {               // admins land on the dashboard right after logging in
      adminJumped = true; loginFlow = false; newAccount = false; setBusy(false);
      if ($("#setupDialog").open) $("#setupDialog").close();
      showToast("Logged in as admin"); location.hash = "admin";
    }
    checkSetup(); applyRoute(currentView());
  }));
  applyRoute(currentView());                          // shows "Loading your profile..." on protected pages
}

/* ---------- page transition (morphing blob scene) ---------- */
const TR = { fadeIn: 140, morph: 700, hold: 120, fadeOut: 200 };   // milliseconds - lower these to make it faster

const SCENES = {
  overview:  { label: "Overview",   a: "#5b9dff", b: "#1546c8", art: "cap",   radius: "46% 54% 38% 62% / 52% 44% 56% 48%" },
  profile:   { label: "My Profile", a: "#7dd3fc", b: "#0369a1", art: "badge", radius: "62% 38% 54% 46% / 44% 60% 40% 56%" },
  tracer:    { label: "Tracer Hub", a: "#5a7bff", b: "#1e2a8a", art: "chart", radius: "40% 60% 46% 54% / 58% 42% 58% 42%" },
  community: { label: "Community",  a: "#3ee0f0", b: "#1d63d8", art: "chat",  radius: "54% 46% 62% 38% / 40% 56% 44% 60%" },
  directory: { label: "Directory",  a: "#9cc2ff", b: "#3a52d0", art: "book",  radius: "44% 56% 40% 60% / 56% 38% 62% 44%" },
    admin:     { label: "Admin",      a: "#7dd3fc", b: "#0e2a49", art: "badge", radius: "52% 48% 44% 56% / 46% 58% 42% 54%" },
};

const SH = '<ellipse cx="100" cy="184" rx="62" ry="8" fill="rgba(4,28,110,.28)"/>';
const ART = {
  cap: `<svg viewBox="0 0 200 200">${SH}
    <path d="M50 98v32c0 16 23 28 50 28s50-12 50-28V98l-50 18z" fill="url(#trDeep)"/>
    <path d="M100 34l90 38-90 38-90-38z" fill="url(#trLight)"/>
    <path d="M10 72v9l90 38 90-38v-9l-90 38z" fill="url(#trMid)"/>
    <path d="M100 72l62 15v46" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="162" cy="140" r="9" fill="#fff"/><path d="M162 148v22" stroke="#fff" stroke-width="5" stroke-linecap="round"/></svg>`,
  badge: `<svg viewBox="0 0 200 200">${SH}
    <rect x="46" y="18" width="108" height="156" rx="24" fill="url(#trLight)" stroke="#fff" stroke-width="3"/>
    <rect x="82" y="30" width="36" height="9" rx="4.5" fill="#3b6fe0" opacity=".45"/>
    <circle cx="100" cy="82" r="25" fill="url(#trDeep)"/>
    <path d="M58 138c0-22 18-34 42-34s42 12 42 34z" fill="url(#trDeep)"/>
    <rect x="66" y="150" width="68" height="8" rx="4" fill="#4f8dff" opacity=".7"/>
    <rect x="76" y="162" width="48" height="6" rx="3" fill="#4f8dff" opacity=".45"/></svg>`,
  chart: `<svg viewBox="0 0 200 200">${SH}
    <rect x="26" y="116" width="40" height="62" rx="12" fill="url(#trLight)"/>
    <rect x="80" y="84" width="40" height="94" rx="12" fill="url(#trMid)"/>
    <rect x="134" y="46" width="40" height="132" rx="12" fill="url(#trDeep)"/>
    <path d="M34 98l44-32 30 16 56-46" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M144 34h22v22" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chat: `<svg viewBox="0 0 200 200">${SH}
    <path d="M50 28h88a28 28 0 0 1 28 28v36a28 28 0 0 1-28 28H86l-34 28v-28h-2A28 28 0 0 1 22 92V56a28 28 0 0 1 28-28z" fill="url(#trLight)"/>
    <circle cx="62" cy="74" r="8" fill="#4f8dff"/><circle cx="94" cy="74" r="8" fill="#4f8dff"/><circle cx="126" cy="74" r="8" fill="#4f8dff"/>
    <path d="M136 118H160A24 24 0 0 1 184 142V146A24 24 0 0 1 160 170H158V190L134 170H136A24 24 0 0 1 112 146V142A24 24 0 0 1 136 118Z" fill="url(#trDeep)" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>
    <circle cx="134" cy="144" r="5" fill="#fff"/><circle cx="148" cy="144" r="5" fill="#fff"/><circle cx="162" cy="144" r="5" fill="#fff"/></svg>`,
  book: `<svg viewBox="0 0 200 200">${SH}
    <path d="M100 50C78 34 46 32 18 42v112c28-10 60-8 82 8z" fill="url(#trLight)"/>
    <path d="M100 50c22-16 54-18 82-8v112c-28-10-60-8-82 8z" fill="url(#trMid)"/>
    <path d="M100 50v112" stroke="#fff" stroke-width="3"/>
    <path d="M34 66c18-3 36 0 54 8M34 86c18-3 36 0 54 8M34 106c18-3 36 0 54 8" fill="none" stroke="#4f8dff" stroke-width="5" stroke-linecap="round" opacity=".6"/>
    <circle cx="146" cy="130" r="22" fill="rgba(255,255,255,.28)" stroke="#fff" stroke-width="9"/>
    <path d="M163 147l22 22" stroke="#fff" stroke-width="11" stroke-linecap="round"/></svg>`,
};

let trRun = null;
const transitionActive = () => trRun !== null;
$("#tr").addEventListener("click", () => trRun && trRun.finish());   // click anywhere to skip

function playTransition(from, to, swap) {
  const root = $("#tr");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !root.animate || !SCENES[from] || !SCENES[to]) { swap(); return; }
  if (trRun) trRun.finish();

  const A = SCENES[from], B = SCENES[to];
  const q = id => document.getElementById(id);
  const blobOut = q("trBlobOut"), blobIn = q("trBlobIn");
  const titleOut = q("trTitleOut"), titleIn = q("trTitleIn");
  const artOut = q("trArtOut"), artIn = q("trArtIn");
  const grad = s => `linear-gradient(145deg, ${s.a}, ${s.b})`;

  // lay out the "from" scene and the hidden "to" scene
  blobOut.style.background = grad(A); blobOut.style.borderRadius = A.radius;
  blobIn.style.background = grad(B);  blobIn.style.borderRadius = A.radius;
  titleOut.textContent = A.label;     titleIn.textContent = B.label;
  artOut.innerHTML = ART[A.art];      artIn.innerHTML = ART[B.art];
  root.hidden = false;

  const d = TR.fadeIn, m = TR.morph;
  const total = d + m + TR.hold + TR.fadeOut;
  const anims = [];
  const add = (el, keyframes, opts) => { const a = el.animate(keyframes, { fill: "both", ...opts }); anims.push(a); return a; };
  const ease = "cubic-bezier(.65,0,.25,1)";

  // 1) scene fades in
  add($(".tr-scrim"), [{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: "ease-out" });
  add(q("trCard"), [{ opacity: 0, transform: "translateY(14px) scale(.95)" }, { opacity: 1, transform: "none" }],
      { duration: d + 60, easing: "cubic-bezier(.2,.8,.2,1)" });

  // 2) blob morphs: shape + colour (two layers cross-fade)
  add(blobOut, [{ opacity: 1, transform: "none", borderRadius: A.radius },
                { opacity: 0, transform: "scale(1.08) rotate(5deg)", borderRadius: B.radius }],
      { delay: d, duration: m * 0.8, easing: ease });
  add(blobIn, [{ opacity: 0, transform: "scale(.9) rotate(-5deg)", borderRadius: A.radius },
               { opacity: 1, transform: "none", borderRadius: B.radius }],
      { delay: d + 60, duration: m * 0.8, easing: ease });

  // 3) titles slide left (old out, new in)
  add(titleOut, [{ transform: "translateX(0)", opacity: 1 }, { transform: "translateX(-115%)", opacity: 0 }],
      { delay: d, duration: m * 0.6, easing: ease });
  add(titleIn, [{ transform: "translateX(115%)", opacity: 0, offset: 0 }, { opacity: 1, offset: .5 }, { transform: "translateX(0)", opacity: 1, offset: 1 }],
      { delay: d + 120, duration: m * 0.7, easing: ease });

  // 4) prop swoops out left with motion blur, new prop flies in from the left
  add(artOut, [{ transform: "none" }, { transform: "translateX(-190px) rotate(-18deg) scale(.82)" }],
      { delay: d, duration: m * 0.5, easing: "cubic-bezier(.5,0,.8,.5)" });
  add(artOut, [{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(10px)" }],
      { delay: d, duration: m * 0.5, easing: "ease-in" });
  add(artIn, [{ transform: "translateX(-260px) rotate(-16deg) scale(.78)" }, { transform: "none" }],
      { delay: d + m * 0.3, duration: m * 0.7, easing: "cubic-bezier(.2,.9,.25,1.12)" });
  add(artIn, [{ opacity: 0, filter: "blur(12px)" }, { opacity: 1, filter: "blur(0px)" }],
      { delay: d + m * 0.3, duration: m * 0.6, easing: "ease-out" });

  // 5) glossy beads drift out and back in
  [["trOrb1", 150, 36], ["trOrb2", 110, -30], ["trOrb3", 190, 24]].forEach(([id, dx, dy], i) => {
    add(q(id), [
      { opacity: 1, transform: "translate(0,0) scale(1)", filter: "blur(0px)", offset: 0 },
      { opacity: 0, transform: `translate(${-dx}px, ${dy}px) scale(.7)`, filter: "blur(8px)", offset: .38 },
      { opacity: 0, transform: `translate(${-dx - 90}px, ${-dy}px) scale(.7)`, filter: "blur(8px)", offset: .4 },
      { opacity: 1, transform: "translate(0,0) scale(1)", filter: "blur(0px)", offset: 1 },
    ], { delay: d + i * 60, duration: m, easing: "cubic-bezier(.4,0,.2,1)" });
  });

  // 6) swap the real page while it is hidden, then fade the scene out
  let swapped = false;
  const doSwap = () => { if (!swapped) { swapped = true; swap(); } };
  const timer = setTimeout(doSwap, d + m * 0.4);
  const cleanup = () => { clearTimeout(timer); anims.forEach(a => a.cancel()); root.hidden = true; trRun = null; };
  // (fade the scrim + card, not the root: an animated root would stop the glass blur from seeing the page)
  const out = { delay: total - TR.fadeOut, duration: TR.fadeOut, easing: "ease-in", fill: "forwards" };
  const fade = $(".tr-scrim").animate([{ opacity: 1 }, { opacity: 0 }], out);
  const fadeCard = q("trCard").animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(10px) scale(.97)" }], out);
  anims.push(fade, fadeCard);
  fade.onfinish = () => { doSwap(); cleanup(); };
  trRun = { finish() { doSwap(); cleanup(); } };
}

/* ---------- init ---------- */
renderMenu();
window.addEventListener("hashchange", route);
route();
window.addEventListener("api-offline", () => showToast("Cannot reach the server. Check your connection.", "offline"));

window.addEventListener("online", () => showToast("Back online.", "online"));
window.addEventListener("api-queued", () => showToast("Saved offline. Will send when online.", "offline"));
let syncedTotal = 0, syncedTimer = null;          // work entries, posts, comments and chat messages all add up into one card
window.addEventListener("api-synced", e => {
  syncedTotal += Number(e.detail) || 0;
  clearTimeout(syncedTimer);
  syncedTimer = setTimeout(() => {
    if (syncedTotal) showToast(syncedTotal + " change" + (syncedTotal === 1 ? "" : "s") + " synced", "online");
    syncedTotal = 0;
  }, 1200);
});
if (fb) fb.onAuth(onAuth);
/* ---------- header avatar: shows the photo or initial, opens the account dropdown ---------- */
function userAvatar(u) {
  const ok = u.photo && u.photo.startsWith("data:image/jpeg;base64,");
  return ok
    ? `<span class="avatar avatar-sm has-photo" style="background-image:url(${esc(u.photo)})"></span>`
    : `<span class="avatar avatar-sm">${esc((u.name || "?").charAt(0).toUpperCase())}</span>`;
}
document.addEventListener("click", e => {
  const btn = e.target.closest("[data-user-btn]");
  const dd = document.querySelector(".nav-dropdown");
  if (btn && dd) { dd.hidden = !dd.hidden; btn.setAttribute("aria-expanded", String(!dd.hidden)); return; }
  if (dd && !dd.hidden && !e.target.closest(".nav-account")) {      // click anywhere else closes it
    dd.hidden = true;
    const b = document.querySelector("[data-user-btn]"); if (b) b.setAttribute("aria-expanded", "false");   // and the arrow turns back down
  }
});
/* ---------- admin dashboard ---------- */
let dashCharts = {}, dashSig = "";
function renderDashboard(force) {
  if (!isAdmin) return;
  const pool = allAlumni.filter(a => apOf(a) === "approved");
  const sel = $("#dashBatch"), keep = sel.value;
  const years = [...new Set(pool.map(a => a.year))].sort((x, y) => y - x);
  const opts = `<option value="">All batches</option>` + years.map(y => `<option value="${y}">Batch ${y}</option>`).join("");
  if (sel.innerHTML !== opts) { sel.innerHTML = opts; sel.value = keep; }
  const batch = sel.value;
  const grp = pool.filter(a => !batch || String(a.year) === batch);

  const sig = batch + "|" + pool.map(a => a.id + a.status + a.job + a.company + a.freshAt).join(",");
  if (!force && sig === dashSig) return;           // nothing changed, so don't redraw
  dashSig = sig;

  const n = s => grp.filter(a => a.status === s).length;
  const emp = n("Employed"), unemp = n("Unemployed"), fur = n("Further Studies");
  const noResp = grp.filter(a => !a.status).length, responded = grp.length - noResp;
  const rate = responded ? Math.round(emp / responded * 100) : 0;
  const cards = [["Graduates", grp.length, "users", "blue"], ["Employed", emp, "briefcase", "green"],
    ["Unemployed", unemp, "clock", "amber"], ["Further studies", fur, "graduation-cap", "blue"],
    ["Employment rate", rate + "%", "trending-up", "green"], ["No response", noResp, "x", "red"],
    ["Out of date (12+ months)", grp.filter(isStale).length, "clock", "amber"]];
  $("#dashStats").innerHTML = cards.map(([l, v, ic, c]) =>
    `<div class="card stat-mini sm-${c}"><div class="sm-ico"><i data-lucide="${ic}"></i></div><div><strong>${v}</strong><span>${l}</span></div></div>`).join("");

  Object.values(dashCharts).forEach(c => c.destroy()); dashCharts = {};
  dashCharts.pie = new Chart($("#dashPie"), {
    type: "doughnut",
    data: { labels: ["Employed", "Unemployed", "Further Studies", "No response"],
            datasets: [{ data: [emp, unemp, fur, noResp], backgroundColor: ["#1f56e0", "#f5a524", "#8db3f3", "#cbd5e1"] }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
  });
  const yrs = [...years].sort((x, y) => x - y);
  const cnt = s => yrs.map(y => pool.filter(a => a.year === y && a.status === s).length);
  dashCharts.batches = new Chart($("#dashBatches"), {
    type: "bar",
    data: { labels: yrs, datasets: [
      { label: "Employed", data: cnt("Employed"), backgroundColor: "#1f56e0" },
      { label: "Unemployed", data: cnt("Unemployed"), backgroundColor: "#f5a524" },
      { label: "Further Studies", data: cnt("Further Studies"), backgroundColor: "#8db3f3" } ] },
    options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { stepSize: 1 } } },
               plugins: { legend: { position: "bottom" } } },
  });

  if (window.lucide) lucide.createIcons();
}
/* Batches tab: pick a batch, search, table with pages */
let btPage = 1;
const BT_SIZE = 10;
function renderBatches() {
  const sel = $("#btBatch"); if (!sel) return;
  const pool = allAlumni.filter(a => apOf(a) === "approved");
  const years = [...new Set(pool.map(a => a.year).filter(Boolean))].sort((x, y) => y - x);
  const opts = years.map((y, i) => `<option value="${y}">Batch ${y}${i === 0 ? " (Latest)" : ""}</option>`).join("") + `<option value="all">All batches</option>`;
  if (sel.innerHTML !== opts) {
    const keep = sel.value;
    sel.innerHTML = opts;
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : (years[0] ? String(years[0]) : "all");
  }
    const psel = $("#btProgram");                       // the program picker: only programs that have approved alumni
  const progs = [...new Set(pool.map(a => a.program).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  const popts = `<option value="all">All programs</option>` + progs.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
  if (psel && psel.innerHTML !== popts) {
    const keepP = psel.value;
    psel.innerHTML = popts;
    psel.value = [...psel.options].some(o => o.value === keepP) ? keepP : "all";
  }
  const prog = psel ? psel.value : "all";
  const q = $("#btSearch").value.trim().toLowerCase();
  const rows = pool
    .filter(a => sel.value === "all" || String(a.year) === sel.value)
        .filter(a => prog === "all" || a.program === prog)
    .filter(a => !q || [a.name, a.program, a.status, a.job, a.company].some(x => (x || "").toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const pages = Math.max(1, Math.ceil(rows.length / BT_SIZE));
  if (btPage > pages) btPage = pages;
  const start = (btPage - 1) * BT_SIZE, view = rows.slice(start, start + BT_SIZE);
  const BADGE = { Employed: "employed", Unemployed: "unemployed", "Further Studies": "further" };

  $("#btBody").innerHTML = view.length
    ? view.map((a, i) => `<tr>
        <td>${start + i + 1}</td>
        <td><div class="bt-name">${userAvatar(a)}<span>${esc(a.name)}</span></div></td>
        <td>${esc(a.program || "—")}</td>
        <td>${esc(String(a.year || "—"))}</td>
        <td><span class="bt-badge is-${BADGE[a.status] || "none"}">${esc(a.status || "No response")}</span></td>
        <td><button type="button" class="btn btn-outline bt-btn" data-wh="${a.id}"><i data-lucide="eye"></i> View work history</button></td>
      </tr>`).join("")
    : `<tr><td colspan="6" class="bt-empty">No alumni found.</td></tr>`;

  $("#btInfo").textContent = rows.length ? `Showing ${start + 1}–${start + view.length} of ${rows.length} entries` : "Showing 0 entries";

  const nums = [];
  for (let p = Math.max(1, btPage - 2); p <= Math.min(pages, btPage + 2); p++) nums.push(p);
  $("#btPager").innerHTML = pages <= 1 ? "" :
    `<button type="button" data-bt-page="${btPage - 1}" ${btPage <= 1 ? "disabled" : ""} aria-label="Previous page">‹</button>` +
    nums.map(p => `<button type="button" data-bt-page="${p}" class="${p === btPage ? "active" : ""}">${p}</button>`).join("") +
    `<button type="button" data-bt-page="${btPage + 1}" ${btPage >= pages ? "disabled" : ""} aria-label="Next page">›</button>`;
  icons();
}
$("#btBatch").addEventListener("change", () => { btPage = 1; renderBatches(); });
$("#btProgram")?.addEventListener("change", () => { btPage = 1; renderBatches(); });
$("#btSearch").addEventListener("input", () => { btPage = 1; renderBatches(); });
$("#btPager").addEventListener("click", e => {
  const b = e.target.closest("[data-bt-page]"); if (!b || b.disabled) return;
  btPage = Number(b.dataset.btPage); renderBatches();
});
$("#dashBatch").addEventListener("change", () => renderDashboard(true));
/* ---------- Graduates (from the enrollment system) ---------- */
/* The server answers { connected, graduates: [{ id, name, email, program, year, alumniStatus }] }
   where alumniStatus is "pending", "approved", "rejected" or "none" (no alumni account yet). */
let gradList = [], gradConnected = false;
const ALUMNI_STATUS = { pending: ["Pending", "pending"], approved: ["Approved", "approved"], rejected: ["Declined", "declined"], none: ["No account yet", "unset"] };
function gradRow(g) {
  const st = ALUMNI_STATUS[g.alumniStatus] || ALUMNI_STATUS.none, id = `data-id="${esc(g.id)}"`;
  const off = gradConnected ? "" : " disabled";
  const actions = `<button class="btn btn-outline" data-record="${esc(g.id)}">View record</button>` +
    (g.alumniStatus === "approved"
      ? ""
      : `<button class="btn btn-primary" data-grad="approve" ${id}${off}>Approve</button><button class="btn btn-outline" data-grad="reject" ${id}${off}>Decline</button>`);
  return `<article class="adm-row"><div class="avatar avatar-md">${esc((g.name || "?").charAt(0).toUpperCase())}</div>
    <div class="adm-info"><h3>${esc(g.name)}</h3><p>${esc(g.email)}</p>
      <p>${esc(g.program || "")}${g.year ? " · Batch " + esc(String(g.year)) : ""}${g.academicYear ? " · AY " + esc(g.academicYear) : ""}</p></div>
    <span class="badge graduated">Graduated</span>
    <span class="badge ${st[1]}">${st[0]}</span>
    <div class="adm-actions">${actions}</div></article>`;
}
function renderGraduates() {
  const box = $("#admGraduates"); if (!box) return;
  $("#gradNotice").hidden = gradConnected;
  const q = $("#gradSearch").value.trim().toLowerCase(), p = $("#gradProgram").value, s = $("#gradStatus").value;
  const list = gradList.filter(g => (!p || g.program === p) && (!s || (g.alumniStatus || "none") === s) &&
    (!q || [g.name, g.email, g.program].some(x => (x || "").toLowerCase().includes(q))));
  box.innerHTML = list.length ? list.map(gradRow).join("")
    : `<p class="empty-state">${gradConnected ? "No graduates match." : "Nothing to show yet: this screen is not connected to the enrollment system."}</p>`;
  icons();
}
async function refreshGraduates() {
  try {
    const r = await fb.adminGraduates();
    gradConnected = !!r.connected; gradList = Array.isArray(r.graduates) ? r.graduates : [];
    const progs = [...new Set(gradList.map(g => g.program).filter(Boolean))].sort();
    const sel = $("#gradProgram"), keep = sel.value;
    sel.innerHTML = `<option value="">All</option>` + progs.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
    sel.value = progs.includes(keep) ? keep : "";
  } catch (err) { console.warn(err); }
  renderGraduates();
}
["gradSearch", "gradProgram", "gradStatus"].forEach(id => ["input", "change"].forEach(ev => $("#" + id).addEventListener(ev, renderGraduates)));

/* admin opens a graduate's record: school years, semesters and subjects (no grades) */
function recordHTML(r) {
  if (!r.connected) return `<p class="empty-state">The enrollment system is not connected yet, so there is no record to show.</p>`;
  if (!r.terms || !r.terms.length) return `<p class="empty-state">No enrollment record was found for this graduate.</p>`;
  return r.terms.map(t => {
    const units = t.subjects.reduce((n, x) => n + (Number(x.units) || 0), 0);
    return `<div class="rec-term"><h4>${esc(t.schoolYear)} · ${esc(t.semester)}</h4>
      <table class="rec-table"><thead><tr><th>Code</th><th>Subject</th><th>Units</th></tr></thead><tbody>` +
      t.subjects.map(x => `<tr><td>${esc(x.code)}</td><td>${esc(x.title)}</td><td>${esc(String(x.units))}</td></tr>`).join("") +
      `</tbody><tfoot><tr><td colspan="2">Total units</td><td>${units}</td></tr></tfoot></table></div>`;
  }).join("");
}
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-record]"); if (!b || !isAdmin) return;
  const g = gradList.find(x => x.id === b.dataset.record);
  $("#recordTitle").textContent = (g ? g.name : "Graduate") + " — academic record";
  $("#recordMeta").textContent = g ? [g.program, g.year ? "Class of " + g.year : ""].filter(Boolean).join(" · ") : "";
  $("#recordBody").innerHTML = `<p class="muted">Loading…</p>`;
  $("#recordDialog").showModal();
  try { $("#recordBody").innerHTML = recordHTML(await fb.adminRecord(b.dataset.record)); }
  catch (err) { console.error(err); $("#recordBody").innerHTML = `<p class="form-msg error">Could not load the record.</p>`; }
});
/* admin opens someone's full work history */
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-wh]"); if (!b || !isAdmin) return;
  const a = allAlumni.find(x => x.id === b.dataset.wh);
  $("#whTitle").textContent = (a ? a.name : "Alumni") + " — work history";
  $("#whBody").innerHTML = `<p class="muted">Loading…</p>`;
  $("#whDialog").showModal();
  try { $("#whBody").innerHTML = workTimelineHTML(await fb.adminWork(b.dataset.wh), false); }
  catch (err) { console.error(err); $("#whBody").innerHTML = `<p class="form-msg error">Could not load the history.</p>`; }
});
/* ===== offline / online pop-up: a Facebook-style card at the bottom left ===== */
function showToast(text, kind) {
  const t = $("#toast");
  const CARD = {
    offline: { icon: "wifi-off", title: "You're offline" },
    online:  { icon: "wifi",     title: "Back online" },
  }[kind] || (/could not|cannot|can't|failed|did not work|no longer|not available|wrong/i.test(text)
    ? { icon: "x", title: "Something went wrong", as: "offline" }     // problems: red card
    : { icon: "check", title: "Success", as: "online" });             // everything else: green card
  kind = CARD.as || kind;

  clearTimeout(toastTimer); clearTimeout(toastHideTimer);
  t.classList.remove("offline", "online"); t.classList.add("card", kind);
  t.innerHTML = `<span class="toast-ico"><i data-lucide="${CARD.icon}"></i></span>
    <div class="toast-body"><strong>${CARD.title}</strong>${text.replace(/[.!]+$/, "").toLowerCase() === CARD.title.toLowerCase() ? "" : `<span>${esc(text)}</span>`}<small>Just now</small></div>
    <button type="button" class="toast-x" aria-label="Close">×</button>`;
  icons();
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add("show"));
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() {
  const t = $("#toast"); t.classList.remove("show");
  toastHideTimer = setTimeout(() => { t.hidden = true; }, 300);
}
$("#toast").addEventListener("click", e => { if (e.target.closest(".toast-x")) hideToast(); });
/* ===== light / dark mode ===== */
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"; }
function themeRow(kind) {
  return `<div class="theme-row${kind === "menu" ? " is-menu" : ""}"><span class="theme-label"><i data-lucide="moon"></i> Dark mode</span><button type="button" class="theme-switch" role="switch" data-theme-toggle aria-label="Dark mode"><span></span></button></div>`;
}
function restyleCharts() {
  if (!window.Chart) return;
  const dark = currentTheme() === "dark";
  Chart.defaults.color = dark ? "#b6c6e3" : "#35507a";
  Chart.defaults.borderColor = dark ? "rgba(255,255,255,.12)" : "rgba(14,42,73,.12)";
  Object.values(Chart.instances || {}).forEach(c => c.update());
}
function applyTheme(t) {
  if (t === "dark") document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
  try { localStorage.setItem("adfc-theme", t); } catch {}
  restyleCharts();
}
function themeBtn() {
  return `<button type="button" class="icon-btn theme-btn" data-theme-toggle aria-label="Toggle dark mode"><i data-lucide="moon" class="ic-moon"></i><i data-lucide="sun" class="ic-sun"></i></button>`;
}
document.addEventListener("click", e => {
  if (e.target.closest("[data-theme-toggle]")) applyTheme(currentTheme() === "dark" ? "light" : "dark");
});
document.addEventListener("click", e => {          // tap the dim area outside the phone menu to close it
  if (!document.body.classList.contains("menu-open")) return;
  const inside = e.composedPath().some(n => n.id === "menuBtn" || n.id === "menuPanel");
  if (!inside) closeMenu();
});
/* ===== show / hide password (eye icon) ===== */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-eye]"); if (!b) return;
  const inp = document.getElementById(b.dataset.eye); if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  b.innerHTML = `<i data-lucide="${show ? "eye-off" : "eye"}"></i>`;
  b.setAttribute("aria-label", show ? "Hide password" : "Show password");
  icons();
});
function resetEyes() {                                  // every time the dialog opens, passwords start hidden
  $$("[data-eye]").forEach(b => {
    const inp = document.getElementById(b.dataset.eye); if (inp) inp.type = "password";
    b.innerHTML = `<i data-lucide="eye"></i>`; b.setAttribute("aria-label", "Show password");
  });
  icons();
}
/* admin approves or declines a graduate from the Graduates tab */
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-grad]"); if (!b || !isAdmin) return;
  const approve = b.dataset.grad === "approve";
  b.disabled = true;
  try {
    await fb.adminSetApproval(b.dataset.id, approve ? "approved" : "rejected");
    showToast(approve ? "Graduate approved" : "Graduate declined");
    await refreshGraduates();
  } catch (err) {
    console.error(err); b.disabled = false;
    showToast(err.message || "Could not update that graduate");
  }
});