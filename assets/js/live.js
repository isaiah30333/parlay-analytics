/* =====================================================================
   LIVE — what's happening in a game or fight without watching it:
   the play-by-play (drawn by search.js from ESPN), a one-tap search of
   what people are saying on X right now, and a live chat for everyone on
   the page. Chat lives on the worker (/chat): reading and writing both
   need an account with a username (without one, a blurred preview and a
   sign-up button show instead). Each game has its own
   room ("game:nba:401909452"); a fight's room is its two fighters
   ("bout:ufc:3949584-4024753"). Rooms are kept two weeks.
   ===================================================================== */
window.PALive = function (S) {
  "use strict";
  const { esc, toast } = S;
  const SITE = window.SITE || {}, API = SITE.accountApi || SITE.oddsApi || "";
  const on = !!(API && SITE.googleClientId);
  const me = () => window.PAAccount?.user?.() || null;
  const unlocked = () => !!window.PAAccount?.unlocked?.();
  // how often to ask for new messages: every 5 seconds while people are talking, slowing to every
  // 30 when it's quiet, and every minute when the chat is scrolled off screen. Nothing while the tab is hidden.
  const FAST = 5000, SLOW = 30000, AWAY = 60000;

  async function api(path, body) {
    const r = await fetch(API + path, body ? { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "include" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong. Try again."), { status: r.status });
    return d;
  }

  // ------------------------------------------------------------ X
  const xHref = (q) => `https://x.com/search?q=${encodeURIComponent(q)}&f=live`;
  const xButton = (q) => `<a class="btn btn-ghost btn-sm lv-x" href="${esc(xHref(q))}" target="_blank" rel="noopener"><img src="assets/img/social/x.png" alt="">What people are saying on X <span aria-hidden="true">↗</span></a>`;

  // ------------------------------------------------------------ chat
  const rooms = {};   // room -> { msgs, last, loaded, err, busy, draft }
  const R = (room) => (rooms[room] ||= { msgs: [], last: 0, loaded: false, err: "", busy: false, draft: "" });
  let timer = null, quiet = 0, busyAt = 0;

  function chatHTML(room, title) {
    if (!on) return "";
    return `<section class="lv-chat card" data-chat="${esc(room)}">
      <header><h3>${esc(title || "Live chat")}</h3><span class="muted small lv-n"></span></header>
      <div class="lv-msgs" aria-live="polite" aria-label="Chat messages"></div>
      <div class="lv-foot"></div>
    </section>`;
  }
  const when = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  function msgHTML(m) {
    return `<div class="lv-m ${m.mine ? "mine" : ""}" data-id="${esc(m.id)}">
      <div class="lv-mh"><a href="#u/${encodeURIComponent(m.username)}"><b>${esc(m.username)}</b></a><time>${esc(when(m.at))}</time>
        ${m.mine ? `<button type="button" class="lv-act" data-lv-del="${esc(m.id)}">Delete</button>` : me() ? `<button type="button" class="lv-act" data-lv-report="${esc(m.id)}">Report</button>` : ""}</div>
      <p>${esc(m.body)}</p></div>`;
  }
  function paint(sec) {
    const r = R(sec.dataset.chat), box = sec.querySelector(".lv-msgs");
    if (!unlocked()) {
      sec.classList.add("is-locked");
      if (!box.querySelector(".lk")) box.innerHTML = window.PAAccount?.lockHTML?.("chat") || "";
      sec.querySelector(".lv-n").textContent = "";
      const foot = sec.querySelector(".lv-foot");
      foot.dataset.kind = "locked"; foot.innerHTML = "";
      return;
    }
    sec.classList.remove("is-locked");
    if (box.querySelector(".lk")) { box.innerHTML = ""; box.dataset.seen = ""; }
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.innerHTML = !r.loaded ? `<p class="muted small lv-empty">${r.err ? esc(r.err) : "Loading the chat…"}</p>`
      : r.msgs.length ? r.msgs.map(msgHTML).join("") : `<p class="muted small lv-empty">No messages yet. Say what you're seeing.</p>`;
    if (near || !box.dataset.seen) { box.scrollTop = box.scrollHeight; box.dataset.seen = "1"; }
    sec.querySelector(".lv-n").textContent = r.msgs.length ? `${r.msgs.length} ${r.msgs.length === 1 ? "message" : "messages"}` : "";
    const foot = sec.querySelector(".lv-foot"), u = me();
    const want = u ? "form" : "signin";
    if (foot.dataset.kind === want) return;
    foot.dataset.kind = want;
    foot.innerHTML = u
      ? `<form class="lv-form" data-lv-form><input class="input" name="body" maxlength="280" autocomplete="off" placeholder="Say something to everyone on this game" aria-label="Chat message" value="${esc(r.draft)}"><button type="submit" class="btn btn-sm">Send</button></form>`
      : `<button type="button" class="btn btn-sm" data-lv-signin>Sign in to chat</button>`;
  }
  async function pull(room) {
    const r = R(room), had = r.msgs.length;
    if (r.busy || !unlocked()) return 0;
    r.busy = true;
    try {
      const d = await api(`/chat?room=${encodeURIComponent(room)}${r.loaded && r.last ? `&after=${r.last}` : ""}`);
      const have = new Set(r.msgs.map((m) => m.id));
      (d.messages || []).forEach((m) => { if (!have.has(m.id)) r.msgs.push(m); });
      if (r.msgs.length > 300) r.msgs = r.msgs.slice(-300);
      r.last = Math.max(r.last, ...r.msgs.map((m) => m.at));
      r.loaded = true; r.err = "";
    } catch (e) { if (!r.loaded) r.err = "Couldn't load the chat. It'll try again in a moment."; }
    r.busy = false;
    document.querySelectorAll(`[data-chat="${CSS.escape(room)}"]`).forEach(paint);
    return r.msgs.length - had;
  }
  // start following whatever chat is on the page; stops by itself once it's gone
  function mount(root = document) {
    const sec = root.querySelector("[data-chat]");
    clearTimeout(timer);
    if (!sec) return;
    paint(sec);
    quiet = 0;
    pull(sec.dataset.chat).then(() => wait(FAST));
  }
  const shown = () => [...document.querySelectorAll("[data-chat]")].find((x) => !x.closest("[hidden]"));
  function onScreen(el) { const b = el.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && b.height > 0; }
  let gap = 0;
  function wait(ms) { clearTimeout(timer); gap = ms; timer = setTimeout(tick, ms); }
  async function tick() {
    const s = shown();
    if (!s || document.hidden || !unlocked()) return;   // gone, the tab's in the background, or no account yet: coming back or signing in starts it again
    const got = await pull(s.dataset.chat);
    quiet = got > 0 ? 0 : quiet + 1;
    const lively = Date.now() - busyAt < 60000;   // you typed or sent something in the last minute
    wait(!onScreen(s) ? AWAY : lively || quiet < 3 ? FAST : quiet < 6 ? 10000 : quiet < 12 ? 20000 : SLOW);
  }
  // back on the tab, or the chat scrolled into view: check right away
  document.addEventListener("visibilitychange", () => { if (!document.hidden && shown()) { quiet = 0; wait(300); } });
  let scrollT = 0;
  addEventListener("scroll", () => { clearTimeout(scrollT); scrollT = setTimeout(() => { const s = shown(); if (s && gap === AWAY && onScreen(s)) wait(300); }, 400); }, { passive: true });
  // redraw a page without losing the chat in it (typing, focus and scroll stay put)
  function keep(el, draw) {
    const old = el.querySelector("[data-chat]"), f = old && old.contains(document.activeElement) ? document.activeElement : null;
    const sel = f && "selectionStart" in f ? [f.selectionStart, f.selectionEnd] : null, top = old?.querySelector(".lv-msgs")?.scrollTop;
    draw();
    const slot = el.querySelector("[data-chat]");
    if (old && slot && old.dataset.chat === slot.dataset.chat) {
      slot.replaceWith(old);
      if (top != null) old.querySelector(".lv-msgs").scrollTop = top;
      if (f) { f.focus({ preventScroll: true }); if (sel) try { f.setSelectionRange(...sel); } catch (_) {} }
      paint(old);
    } else if (slot) mount(el);
  }

  async function send(form) {
    const sec = form.closest("[data-chat]"), room = sec.dataset.chat, r = R(room), inp = form.body, body = inp.value.trim();
    if (!body) return;
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      const { message } = await api("/chat", { room, body });
      r.msgs.push(message); r.last = Math.max(r.last, message.at); r.loaded = true;
      inp.value = ""; r.draft = ""; busyAt = Date.now(); quiet = 0;
      sec.querySelector(".lv-msgs").dataset.seen = "";
      paint(sec);
    } catch (e) {
      toast(e.message);
      if (e.status === 401 || e.status === 403) window.PAAccount?.signIn?.();
    }
    btn.disabled = false;
    inp.focus();
  }
  document.addEventListener("submit", (e) => { const f = e.target.closest?.("[data-lv-form]"); if (!f) return; e.preventDefault(); send(f); });
  document.addEventListener("input", (e) => { const f = e.target.closest?.("[data-lv-form]"); if (f) { R(f.closest("[data-chat]").dataset.chat).draft = e.target.value; if (Date.now() - busyAt > 5000 && quiet > 2) wait(300); busyAt = Date.now(); quiet = 0; } });
  document.addEventListener("click", async (e) => {
    const t = e.target.closest?.("[data-lv-signin],[data-lv-del],[data-lv-report]");
    if (!t) return;
    if (t.hasAttribute("data-lv-signin")) return window.PAAccount?.signIn?.();
    const sec = t.closest("[data-chat]"), r = R(sec.dataset.chat);
    try {
      if (t.dataset.lvDel) {
        await api("/chat/delete", { id: t.dataset.lvDel });
        r.msgs = r.msgs.filter((m) => m.id !== t.dataset.lvDel);
        paint(sec);
      } else if (confirm("Report this message? Someone will look at it.")) {
        await api("/report", { chat: t.dataset.lvReport, reason: "chat" });
        toast("Thanks, it's reported.");
      }
    } catch (err) { toast(err.message); }
  });
  // signing in (here or in another tab) unlocks the chat and starts it
  const accountChanged = () => { document.querySelectorAll("[data-chat]").forEach(paint); if (unlocked() && shown()) { quiet = 0; mount(shown().parentNode); } };
  window.addEventListener("storage", (e) => { if (e.key === "pa-account") accountChanged(); });
  window.addEventListener("pa-account", accountChanged);

  return { on, xButton, xHref, chatHTML, mount, keep };
};
