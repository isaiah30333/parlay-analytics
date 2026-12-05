/* =====================================================================
   ACCOUNT — Google sign-in and saving parlays, bets and dashboards to the
   person's account, so they follow them to any device.
   The server half is worker/odds-worker.js. Nothing here runs until
   googleClientId is set in config.js, so the site works the same without it.

   How saving works: the pages keep saving to the browser (localStorage) as
   before. This file notices those saves and copies them to the account a
   moment later. When a page opens, it checks the account for anything newer
   from another device and, if there is, loads it and reloads the page once.
   Load this right after site.js, before the page's own scripts.
   ===================================================================== */
(function () {
  "use strict";
  const S = window.SITE || {};
  const API = S.accountApi || S.oddsApi || "", CLIENT = S.googleClientId || "";
  if (!API || !CLIENT) { window.PAAccount = { on: false, user: () => null }; return; }

  const KEYS = ["parlay-analytics:v2", "pa-money:v1", "pa-dashboards:v1"];   // the same items "Save a file" backs up
  const META = "pa-account";
  const ls = window.localStorage;
  const rawSet = Storage.prototype.setItem, rawRemove = Storage.prototype.removeItem;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (s, el = document) => el.querySelector(s);

  // ------------------------------------------------------------ what this browser knows about the account
  // { user, at: {key: when the account copy last changed}, dirty: {key: when this browser changed it} }
  let meta = (() => { try { return JSON.parse(ls.getItem(META)) || {}; } catch (_) { return {}; } })();
  meta.at ||= {}; meta.dirty ||= {};
  // signing in or out, picking a username or agreeing to the Terms tells the page ("pa-account"), so Social and chat unlock without a reload
  const who = () => JSON.stringify([meta.user?.username, !!meta.user?.ready, meta.user?.terms]);
  let lastWho = who();
  const saveMeta = () => { try { rawSet.call(ls, META, JSON.stringify(meta)); } catch (_) {}
    if (who() !== lastWho) { lastWho = who(); setTimeout(() => dispatchEvent(new Event("pa-account")), 0); } };
  const user = () => (meta.user?.ready ? meta.user : null);

  function api(path, opts = {}) {
    return fetch(API + path, { credentials: "include", ...opts, headers: opts.body ? { "Content-Type": "application/json" } : {} })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong. Try again."), { status: r.status }); return d; });
  }
  const send = (path, body, method = "POST") => api(path, { method, body: JSON.stringify(body || {}) });

  // ------------------------------------------------------------ notice saves, copy them up
  let timer = null, busy = null, state = "saved";   // saved | saving | offline
  function changed(k) {
    if (!KEYS.includes(k) || !user()) return;
    meta.dirty[k] = Date.now(); saveMeta();
    setState("saving");
    clearTimeout(timer); timer = setTimeout(push, 1500);
  }
  Storage.prototype.setItem = function (k, v) { rawSet.call(this, k, v); if (this === ls) changed(String(k)); };
  Storage.prototype.removeItem = function (k) { rawRemove.call(this, k); if (this === ls) changed(String(k)); };

  function push() {
    clearTimeout(timer);
    if (busy) return busy.then(() => (Object.keys(meta.dirty).length ? push() : null));
    const keys = Object.keys(meta.dirty).filter((k) => KEYS.includes(k));
    if (!keys.length || !user()) return Promise.resolve();
    busy = (async () => {
      for (const k of keys) {
        const when = meta.dirty[k];
        try {
          const r = await send("/data", { key: k, value: ls.getItem(k) }, "PUT");
          meta.at[k] = r.at;
          if (meta.dirty[k] === when) delete meta.dirty[k];   // not changed again while sending
          saveMeta();
        } catch (e) {
          if (e.status === 401) return lost();
          if (e.status === 413) { delete meta.dirty[k]; saveMeta(); toast("That's too much to save to your account. It's still saved in this browser."); continue; }
          setState("offline"); timer = setTimeout(push, 30000); return;
        }
      }
      setState(Object.keys(meta.dirty).length ? "saving" : "saved");
    })().finally(() => { busy = null; });
    return busy;
  }
  // a last try when the page closes (small items only: browsers cap these at 64 KB)
  addEventListener("pagehide", () => {
    if (!user()) return;
    for (const k of Object.keys(meta.dirty)) {
      const v = ls.getItem(k);
      if ((v || "").length < 60000) fetch(API + "/data", { method: "PUT", credentials: "include", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k, value: v }) }).catch(() => {});
    }
  });

  // ------------------------------------------------------------ bring in what changed on another device
  let lastPull = 0;
  async function pull(reload = true) {
    if (!user()) return false;
    lastPull = Date.now();
    let list;
    try { list = (await api("/data")).items; } catch (e) { if (e.status === 401) lost(); else setState("offline"); return false; }
    const want = KEYS.filter((k) => list[k] && list[k].at > (meta.at[k] || 0) && !(meta.dirty[k] > list[k].at));
    KEYS.forEach((k) => { if (!list[k] && ls.getItem(k) != null && !meta.at[k]) meta.dirty[k] ||= Date.now(); });   // new here, not in the account yet
    saveMeta();
    if (Object.keys(meta.dirty).length) push();
    if (!want.length) return false;
    let items;
    try { items = (await api("/data?keys=" + want.join(","))).items; } catch (_) { return false; }
    let wrote = false;
    for (const k of want) {
      const it = items[k];
      if (!it || meta.dirty[k] > it.at) continue;
      try { rawSet.call(ls, k, it.value); meta.at[k] = it.at; delete meta.dirty[k]; wrote = true; } catch (_) {}
    }
    saveMeta();
    if (wrote && reload) { sessionStorage.setItem("pa-account-note", "1"); location.reload(); }
    return wrote;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastPull > 30000) pull();
    else if (document.visibilityState === "hidden") push();
  });

  function lost() {
    meta = { at: {}, dirty: {} }; saveMeta(); drawButton();
    toast("You've been signed out. Sign in again to keep saving to your account.");
  }

  // ------------------------------------------------------------ counting what's saved, for the questions we ask
  const parse = (v) => { try { return JSON.parse(v); } catch (_) { return null; } };
  function count(get) {
    const a = (parse(get(KEYS[0]))?.slips || []).filter((x) => x?.legs?.length).length;
    const b = (parse(get(KEYS[1]))?.bets || []).length;
    const c = (parse(get(KEYS[2]))?.dashboards || []).length;
    const parts = [[a, "parlay"], [b, "logged bet"], [c, "dashboard"]].filter(([x]) => x).map(([x, w]) => `${x} ${w}${x === 1 ? "" : "s"}`);
    const txt = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0] || "nothing";
    return { any: a + b + c > 0, txt, many: a + b + c > 1 };
  }

  // ------------------------------------------------------------ dialogs
  const dlg = document.createElement("dialog");
  dlg.className = "mn-dlg acct-dlg";
  let onClose = null;
  dlg.addEventListener("close", () => { const f = onClose; onClose = null; f?.(); });
  function open(title, html, closeable = true) {
    onClose = null;
    dlg.innerHTML = `<div class="acct-in"><header><h2>${esc(title)}</h2>${closeable ? '<button type="button" class="x" data-acct-close aria-label="Close">×</button>' : ""}</header>${html}</div>`;
    if (!dlg.isConnected) document.body.append(dlg);
    if (!dlg.open) dlg.showModal();
    dlg.oncancel = closeable ? null : (e) => e.preventDefault();
    return dlg;
  }
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-acct-close]") || (e.target === dlg && !dlg.oncancel)) dlg.close(); });

  let gsi = null;
  const loadGoogle = () => (gsi ||= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => ok(window.google.accounts.id); s.onerror = () => { gsi = null; no(new Error("google")); };
    document.head.append(s);
  }));

  async function signIn() {
    if (meta.user?.ready && meta.user.terms === false) return terms();
    open("Sign in", `<p>Sign in to keep your parlays, bets and dashboards on every device. Accounts are free.</p>
      <div class="acct-google" id="acctGoogle"><span class="muted small">Loading Google…</span></div>
      <p class="mn-err" role="alert"></p>
      <p class="muted small">We get your name, email and photo from Google. Your email is never shown to anyone. You'll pick a username next.</p>`);
    const err = (m) => { const p = $(".mn-err", dlg); if (p) p.textContent = m; };
    try {
      const id = await loadGoogle();
      const dark = document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
      id.initialize({ client_id: CLIENT, auto_select: false, cancel_on_tap_outside: true, use_fedcm_for_button: true, callback: async ({ credential }) => {
        err("");
        try {
          const { user: u } = await send("/auth/google", { credential });
          meta = { user: u, at: {}, dirty: {} }; saveMeta();
          if (!u.ready) profile(true); else firstSync();
        } catch (e) { err(e.message); }
      } });
      const box = $("#acctGoogle", dlg);
      if (!box) return;
      box.innerHTML = "";
      id.renderButton(box, { theme: dark ? "filled_black" : "outline", size: "large", shape: "pill", text: "continue_with", width: Math.min(320, box.clientWidth || 320) });
    } catch (_) { err("Google's sign-in didn't load. Check your connection, or turn off anything blocking accounts.google.com, then try again."); }
  }

  // the Terms and Privacy policy sit next to index.html on every page
  const legal = `<a href="terms.html" target="_blank" rel="noopener">Terms of service</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>`;
  // accounts made before anyone was asked: agree once, then carry on
  let askedTerms = false;
  function terms() {
    askedTerms = true;
    open("Terms and privacy", `<form class="acct-form" novalidate>
      <p>Before you keep posting, liking and chatting, please read and agree to the ${legal}. They cover what the site is (research, not betting advice), the 21+ rule, what's public on Social, and how your data is kept and deleted.</p>
      <label class="acct-check"><input type="checkbox" name="agree"> <span>I agree to the ${legal}</span></label>
      <p class="mn-err" role="alert"></p>
      <footer><button type="button" class="btn btn-ghost btn-sm" data-acct-close>Not now</button><button type="submit" class="btn btn-sm">Agree</button></footer></form>`);
    const f = $("form", dlg);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!f.agree.checked) { $(".mn-err", dlg).textContent = "Tick the box to agree."; return; }
      try { const { user: nu } = await send("/me/terms", { agree: true }); meta.user = { ...meta.user, ...nu }; saveMeta(); dlg.close(); toast("Thanks. You're all set."); }
      catch (x) { $(".mn-err", dlg).textContent = x.message; }
    };
  }

  function profile(isNew) {
    const u = meta.user || {};
    open(isNew ? "Pick a username" : "Your profile", `<form class="acct-form" novalidate>
      <label class="fld"><span>Username</span><input class="input" name="username" value="${esc(u.username || "")}" autocomplete="username" spellcheck="false" maxlength="20" required placeholder="e.g. sharpshooter_23"></label>
      <p class="muted small acct-hint" id="acctHint">3 to 20 letters, numbers or underscores. Other people will see this name when you share a parlay.</p>
      ${u.ready ? "" : `<label class="acct-check"><input type="checkbox" name="adult"> <span>I'm 21 or older</span></label>`}
      ${u.terms ? "" : `<label class="acct-check"><input type="checkbox" name="terms"> <span>I agree to the ${legal}</span></label>`}
      <p class="mn-err" role="alert"></p>
      <footer>${isNew ? '<button type="button" class="btn btn-ghost btn-sm" data-acct-cancel>Cancel</button>' : '<button type="button" class="btn btn-ghost btn-sm" data-acct-close>Cancel</button>'}<button type="submit" class="btn btn-sm">${isNew ? "Continue" : "Save"}</button></footer></form>`, !isNew);
    const f = $("form", dlg), hint = $("#acctHint", dlg), err = (m) => { $(".mn-err", dlg).textContent = m; };
    let check = null;
    f.username.addEventListener("input", () => {
      clearTimeout(check);
      const v = f.username.value.trim();
      check = setTimeout(async () => {
        if (!v) return;
        try { const r = await api("/username?name=" + encodeURIComponent(v)); if (f.username.value.trim() === v) { hint.textContent = r.free ? `${v} is free.` : r.why; hint.classList.toggle("acct-bad", !r.free); } } catch (_) {}
      }, 350);
    });
    if (isNew) onClose = () => signOutNow(false);   // leaving before picking a name means not signed in
    $("[data-acct-cancel]", dlg)?.addEventListener("click", () => dlg.close());
    f.onsubmit = async (e) => {
      e.preventDefault();
      const name = f.username.value.trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) return err("Use 3 to 20 letters, numbers or underscores.");
      if (f.adult && !f.adult.checked) return err("You need to be 21 or older to make an account.");
      if (f.terms && !f.terms.checked) return err("Agree to the Terms of service and Privacy policy to continue.");
      try {
        const { user: nu } = await send("/me", { username: name, adult: f.adult ? f.adult.checked : true, terms: f.terms ? f.terms.checked : true });
        meta.user = nu; saveMeta(); drawButton();
        onClose = null;
        if (isNew) firstSync(); else { dlg.close(); toast("Saved"); }
      } catch (x) { err(x.message); }
    };
    setTimeout(() => f.username.focus(), 50);
  }

  // right after signing in: put this browser's data and the account's together
  async function firstSync() {
    drawButton();
    let list = {};
    try { list = (await api("/data")).items; } catch (_) {}
    const here = count((k) => ls.getItem(k));
    const there = Object.keys(list).length ? await api("/data?keys=" + KEYS.join(",")).then((d) => d.items).catch(() => ({})) : {};
    const theirs = count((k) => there[k]?.value ?? null);
    const useBrowser = () => { KEYS.forEach((k) => { if (ls.getItem(k) != null) meta.dirty[k] = Date.now(); }); saveMeta(); return push(); };
    const useAccount = () => { KEYS.forEach((k) => { if (there[k]) { rawSet.call(ls, k, there[k].value); meta.at[k] = there[k].at; } }); saveMeta(); location.reload(); };
    const hi = `Signed in as ${esc(meta.user.username)}`;
    if (!theirs.any && !here.any) { dlg.close(); return toast(hi); }
    if (!theirs.any) { await useBrowser(); dlg.close(); return toast(`${hi}. Your ${here.txt} ${here.many ? "are" : "is"} saved to your account.`); }
    if (!here.any) return useAccount();
    open("Which saves should this browser use?", `<p>This browser and your account both have saved data.</p>
      <div class="acct-pick">
        <button type="button" class="card" data-acct-use="account"><b>My account's</b><span>${esc(theirs.txt)}</span><span class="muted small">This browser's copy is replaced.</span></button>
        <button type="button" class="card" data-acct-use="browser"><b>This browser's</b><span>${esc(here.txt)}</span><span class="muted small">Your account's copy is replaced.</span></button>
      </div><p class="muted small">Close this to stay signed out. Nothing changes.</p>`);
    // closing without picking: sign out, so neither copy is replaced
    onClose = () => { signOutNow(false); toast("Not signed in. Nothing was changed."); };
    dlg.querySelectorAll("[data-acct-use]").forEach((b) => b.addEventListener("click", async () => {
      onClose = null;
      if (b.dataset.acctUse === "account") return useAccount();
      await useBrowser(); dlg.close(); toast(`${hi}. Your account now has this browser's saves.`);
    }));
  }

  async function signOutNow(clear) {
    await push().catch(() => {});
    try { await send("/auth/signout"); } catch (_) {}
    meta = { at: {}, dirty: {} }; saveMeta();
    if (clear) { KEYS.forEach((k) => rawRemove.call(ls, k)); location.reload(); return; }
    drawButton();
  }
  function signOut() {
    open("Sign out", `<p>Your parlays, bets and dashboards stay saved in your account.</p>
      <label class="acct-check"><input type="checkbox" id="acctClear" checked> <span>Also remove them from this browser (do this on a shared computer)</span></label>
      <footer><button type="button" class="btn btn-ghost btn-sm" data-acct-close>Cancel</button><button type="button" class="btn btn-sm" id="acctOut">Sign out</button></footer>`);
    $("#acctOut", dlg).onclick = async () => { const c = $("#acctClear", dlg).checked; dlg.close(); await signOutNow(c); if (!c) toast("Signed out"); };
  }
  function deleteAccount() {
    open("Delete your account?", `<p>This deletes your account, your username and everything saved in it. It can't be undone.</p><p>This browser keeps its own copy of your parlays, bets and dashboards.</p>
      <p class="mn-err" role="alert"></p>
      <footer><button type="button" class="btn btn-ghost btn-sm" data-acct-close>Cancel</button><button type="button" class="btn btn-sm acct-danger" id="acctDel">Delete my account</button></footer>`);
    $("#acctDel", dlg).onclick = async () => {
      try { await send("/me/delete"); meta = { at: {}, dirty: {} }; saveMeta(); dlg.close(); drawButton(); toast("Your account was deleted"); }
      catch (e) { $(".mn-err", dlg).textContent = e.message; }
    };
  }

  // ------------------------------------------------------------ header button and menu
  const STATE_TXT = { saved: "Saved to your account", saving: "Saving…", offline: "Couldn't reach your account. Will try again." };
  function setState(s) { state = s; const el = $("#acctState"); if (el) el.textContent = STATE_TXT[s]; }
  function drawButton() {
    const host = $(".site-header .header-actions");
    if (!host) return;
    let box = $("#acctBox");
    if (!box) { box = document.createElement("div"); box.id = "acctBox"; box.className = "acct-box"; host.prepend(box); }
    const u = user();
    if (!u) { box.innerHTML = '<button type="button" class="btn btn-sm acct-signin" data-acct="signin">Sign in</button>'; return; }
    const face = u.picture ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer">` : `<b>${esc((u.username || "?")[0].toUpperCase())}</b>`;
    box.innerHTML = `<button type="button" class="acct-face" data-acct="menu" aria-haspopup="true" aria-expanded="false" aria-label="Account: ${esc(u.username)}">${face}</button>
      <div class="acct-menu card" hidden><div class="acct-who">${face}<span><b>${esc(u.username)}</b><span class="muted small">${esc(u.email || "")}</span></span></div>
      <p class="muted small" id="acctState">${STATE_TXT[state]}</p>
      <a href="${HOME}#u/${esc(u.username)}" data-acct="go">My profile</a>${u.admin ? `<a href="admin.html" data-acct="go">Admin</a>` : ""}
      <button type="button" data-acct="profile">Change username</button><button type="button" data-acct="signout">Sign out</button><button type="button" class="acct-danger-link" data-acct="delete">Delete account</button></div>`;
  }
  // the profile lives on the main page; other pages link back to it
  const HOME = /\/(dashboards|admin|privacy|terms)\.html$/i.test(location.pathname) ? "index.html" : "";
  // once a page: is this account still here, renamed, or an admin?
  function refreshUser() {
    if (!user()) return;
    api("/me").then(({ user: u }) => { if (!u || !meta.user) return; const was = JSON.stringify(meta.user); meta.user = { ...meta.user, ...u }; if (JSON.stringify(meta.user) !== was) { saveMeta(); drawButton(); }
      if (u.ready && u.terms === false && !askedTerms && !sessionStorage.getItem("pa-terms-later")) { sessionStorage.setItem("pa-terms-later", "1"); terms(); } })
      .catch((e) => { if (e.status === 401) lost(); });
  }
  function menu(show) {
    const m = $(".acct-menu"), b = $(".acct-face");
    if (!m) return;
    m.hidden = !show; b.setAttribute("aria-expanded", String(show));
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-acct]");
    if (!t) { if (!e.target.closest(".acct-menu")) menu(false); return; }
    const a = t.dataset.acct;
    if (a === "menu") return menu($(".acct-menu").hidden);
    if (a === "go") return menu(false);   // a link: let it open
    menu(false);
    if (a === "signin") signIn();
    else if (a === "profile") profile(false);
    else if (a === "signout") signOut();
    else if (a === "delete") deleteAccount();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") menu(false); });
  // signed in or out in another tab
  addEventListener("storage", (e) => {
    if (e.key !== META) return;
    try { meta = JSON.parse(e.newValue) || { at: {}, dirty: {} }; } catch (_) { meta = { at: {}, dirty: {} }; }
    meta.at ||= {}; meta.dirty ||= {}; drawButton();
    if (who() !== lastWho) { lastWho = who(); dispatchEvent(new Event("pa-account")); }
  });

  function toast(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg; t.classList.remove("has-undo"); t.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 3600);
  }

  function init() {
    drawButton();
    if (sessionStorage.getItem("pa-account-note")) { sessionStorage.removeItem("pa-account-note"); toast("Loaded your latest saves from your account"); }
    if (meta.user && !meta.user.ready) { meta = { at: {}, dirty: {} }; saveMeta(); drawButton(); }   // left before picking a username
    pull(); refreshUser();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // ------------------------------------------------------------ locked until you have an account
  // Social, the home page's live panel, the leaderboard and game chat. The server refuses them too;
  // this is what shows instead: blurred placeholder shapes (never real posts) and a sign-up button.
  const unlocked = () => !!(user() && user().terms !== false);
  const LOCK = {
    social: ["See what bettors are posting", "Create a free account to read the feed, follow friends, tail parlays and see who's beating the house."],
    rail: ["See what bettors are posting", "Create a free account to see parlays and picks as they're posted."],
    board: ["See who's beating the house", "Create a free account to see this week's leaderboard."],
    chat: ["Join the game chat", "Create a free account to read and send messages with everyone watching this game."],
  };
  function lockHTML(kind) {
    const u = meta.user, [h, p] = LOCK[kind] || LOCK.social;
    const label = !u ? "Create a free account" : !u.ready ? "Pick a username" : "Agree to the Terms";
    const n = { board: 7, chat: 5, rail: 5, social: 3 }[kind] || 3, w = (i, a, b) => a + ((i * 17) % b);
    const fake = Array.from({ length: n }, (_, i) => kind === "board"
      ? `<div class="lk-row lk-brow"><i class="lk-num"></i><i class="lk-av"></i><i style="width:${w(i, 30, 30)}%"></i><i class="lk-end"></i></div>`
      : `<div class="lk-row${kind === "social" ? " lk-card" : ""}"><i class="lk-av"></i><span><i style="width:${w(i, 25, 20)}%"></i><i style="width:${w(i, 65, 30)}%"></i>${kind === "chat" ? "" : `<i style="width:${w(i, 40, 45)}%"></i>`}${kind === "social" ? `<i class="lk-box"></i>` : ""}</span></div>`).join("");
    return `<div class="lk lk-${kind}"><div class="lk-fake" aria-hidden="true">${fake}</div>
      <div class="lk-cta"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg><b>${esc(h)}</b><p>${esc(p)}</p>
        <button type="button" class="btn btn-sm" data-acct="signin">${label}</button>
        ${u ? "" : `<span class="small muted">Already have one? <button type="button" class="link-btn" data-acct="signin">Sign in</button></span>`}<span class="small muted">Free. 21 and over.</span></div></div>`;
  }

  window.PAAccount = { on: true, user, signIn, push, unlocked, lockHTML };
})();
