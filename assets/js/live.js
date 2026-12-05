/* =====================================================================
   LIVE — what's happening in a game or fight without watching it:
   the play-by-play (drawn by search.js from ESPN), a one-tap search of
   what people are saying on X right now, and a live chat for everyone on
   the page. Chat lives on the worker (/chat): anyone can read it, people
   with an account and a username can write in it. Each game has its own
   room ("game:nba:401909452"); a fight's room is its two fighters
   ("bout:ufc:3949584-4024753"). Rooms are kept two weeks.
   ===================================================================== */
window.PALive = function (S) {
  "use strict";
  const { esc, toast } = S;
  const SITE = window.SITE || {}, API = SITE.accountApi || SITE.oddsApi || "";
  const on = !!(API && SITE.googleClientId);
  const me = () => window.PAAccount?.user?.() || null;
  const POLL = 5000;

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
  let timer = null;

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
      : `<button type="button" class="btn btn-sm" data-lv-signin>Sign in to chat</button><span class="muted small">Anyone can read along.</span>`;
  }
  async function pull(room) {
    const r = R(room);
    if (r.busy) return;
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
  }
  // start following whatever chat is on the page; stops by itself once it's gone
  function mount(root = document) {
    const sec = root.querySelector("[data-chat]");
    clearInterval(timer);
    if (!sec) return;
    paint(sec);
    pull(sec.dataset.chat);
    timer = setInterval(() => {   // only the chat you can see, and only while the tab is open
      const s = [...document.querySelectorAll("[data-chat]")].find((x) => !x.closest("[hidden]"));
      if (s && !document.hidden) pull(s.dataset.chat);
    }, POLL);
  }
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
      inp.value = ""; r.draft = "";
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
  document.addEventListener("input", (e) => { const f = e.target.closest?.("[data-lv-form]"); if (f) R(f.closest("[data-chat]").dataset.chat).draft = e.target.value; });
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
  // a sign-in in another tab swaps "Sign in to chat" for the message box (here, the next poll does it)
  window.addEventListener("storage", () => document.querySelectorAll("[data-chat]").forEach(paint));

  return { on, xButton, xHref, chatHTML, mount, keep };
};
