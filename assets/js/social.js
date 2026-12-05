/* =====================================================================
   SOCIAL — #social (everyone's public parlays), #social/following, and
   #u/<username> profiles. Likes, comments, follows, reports.
   Parlays are private unless someone presses "Post" on one (app.js ticket
   footer → post()). Each post's legs are graded live in the viewer's browser,
   from ESPN, the same way as your own parlays, so results can't be faked.
   The server half is the social section of worker/odds-worker.js.
   Shown only when accounts are set up (googleClientId in config.js).
   ===================================================================== */
window.PASocial = function (S) {
  "use strict";
  const { $, esc, toast, nav, legPic, slipTitle, legMini, slipStatus, combined, fmtOdds, money, game, gameHref } = S;
  const SITE = window.SITE || {}, API = SITE.accountApi || SITE.oddsApi || "";
  const on = !!(API && SITE.googleClientId);
  const me = () => window.PAAccount?.user?.() || null;

  // ------------------------------------------------------------ talking to the server
  async function api(path, body) {
    const r = await fetch(API + path, body ? { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "include" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong. Try again."), { status: r.status });
    return d;
  }
  // needs an account: asks to sign in first
  const signedIn = () => { if (me()) return true; window.PAAccount?.signIn?.(); return false; };

  // ------------------------------------------------------------ what's on screen
  const ui = { mode: "all", user: "", lists: {}, profiles: {}, open: {}, comments: {}, busy: {}, menu: "" };
  const key = () => (ui.mode === "user" ? "u:" + ui.user : ui.mode);
  function route(h) {
    let m;
    if (h === "#social" || h === "#social/following") { ui.mode = h.endsWith("following") ? "following" : "all"; return true; }
    if ((m = h.match(/^#u\/([A-Za-z0-9_]{3,20})$/))) { ui.mode = "user"; ui.user = m[1]; return true; }
    return false;
  }
  function load(force) {
    const k = key();
    if (ui.lists[k] && !force) return;
    if (ui.mode === "following" && !me()) { ui.lists[k] = { posts: [], need: true }; return; }
    const list = (ui.lists[k] = { posts: ui.lists[k]?.posts || [], loading: true });
    const path = ui.mode === "user" ? "/profile?name=" + encodeURIComponent(ui.user) : "/feed?mode=" + ui.mode;
    api(path).then((d) => { list.posts = d.posts; list.more = d.posts.length === 20; if (d.user) ui.profiles[ui.user] = d.user; S.changed(); })
      .catch((e) => { list.err = e.status === 404 ? e.message : "Couldn't load posts. Try again in a minute."; })
      .finally(() => { list.loading = false; draw(); });
  }
  function more() {
    const list = ui.lists[key()], last = list?.posts.at(-1);
    if (!last || list.loading) return;
    list.loading = true; draw();
    const path = ui.mode === "user" ? `/profile?name=${encodeURIComponent(ui.user)}&before=${last.at}` : `/feed?mode=${ui.mode}&before=${last.at}`;
    api(path).then((d) => { list.posts.push(...d.posts); list.more = d.posts.length === 20; S.changed(); }).catch(() => toast("Couldn't load more."))
      .finally(() => { list.loading = false; draw(); });
  }
  // legs of the posts on screen, so app.js loads their games and grades them live
  const legs = () => (S.view() === "social" ? (ui.lists[key()]?.posts || []).flatMap((p) => p.legs) : []);

  // ------------------------------------------------------------ drawing
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const avatar = (name, cls = "") => `<span class="so-av ${cls}" style="--h:${hue(name || "?")}" aria-hidden="true">${esc((name || "?")[0].toUpperCase())}</span>`;
  function ago(ms) {
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
    return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric", ...(s > 300 * 86400 ? { year: "numeric" } : {}) });
  }
  const TABS = [["all", "Feed", "#social"], ["following", "Following", "#social/following"]];
  function head() {
    if (ui.mode === "user") {
      const p = ui.profiles[ui.user];
      return `<div class="ph-row so-prof">${avatar(ui.user, "so-av-xl")}<div><h1 class="h-page">${esc(p?.username || ui.user)}</h1>
        ${p ? `<p class="so-counts"><span><b>${p.followers}</b> follower${p.followers === 1 ? "" : "s"}</span><span><b>${p.following}</b> following</span><span class="muted">Joined ${new Date(p.joined).toLocaleDateString([], { month: "short", year: "numeric" })}</span></p>` : ""}</div>
        ${p && !p.isMe ? `<button type="button" class="btn btn-sm ${p.iFollow ? "btn-ghost" : ""} so-follow" data-so-follow="${esc(p.username)}">${p.iFollow ? "Following" : "Follow"}</button>` : ""}</div>
        <div class="head-row"><a class="btn btn-ghost btn-sm" href="#social">‹ Social</a></div>`;
    }
    const u = me();
    return `<div class="ph-row"><h1 class="h-page">Social</h1>${u ? `<a class="btn btn-ghost btn-sm so-mine" href="#u/${esc(u.username)}">My profile</a>` : ""}</div>
      <div class="head-row"><div class="seg" role="tablist" aria-label="Social">${TABS.map(([k, l, h]) => `<button type="button" role="tab" data-so-tab="${h}" aria-selected="${ui.mode === k}">${l}</button>`).join("")}</div></div>`;
  }

  function legRow(leg, res) {
    const g = game(leg);
    const href = leg.kind === "team" ? gameHref(leg.sport, leg.path, leg.eventId) : "#" + leg.sport;
    return `<li class="tk-leg is-${res.cls}"><a class="tk-row so-leg" href="${href}">
      <span class="tk-pic" aria-hidden="true">${legPic(leg)}</span>
      <span class="tk-main"><span class="tk-pick">${esc(slipTitle(leg))}</span><span class="tk-sub">${esc(leg.sportLabel || "")} · ${esc(leg.matchup || "")}</span>
        <span class="tk-mini">${esc(legMini(leg, g, res))}</span></span>
      <span class="tk-right">${res.cls === "pending" ? "" : `<span class="pill ${res.cls}">${esc(res.label)}</span>`}<span class="mono tk-odds">${leg.odds != null ? fmtOdds(leg.odds) : "—"}</span></span></a></li>`;
  }
  function postHTML(p) {
    const st = slipStatus(p.legs), price = p.odds != null ? { am: p.odds } : combined(p.legs);
    const dec = price ? (price.am > 0 ? 1 + price.am / 100 : 1 + 100 / -price.am) : null;
    const open = !!ui.open[p.id], cm = ui.comments[p.id], u = me();
    return `<article class="card so-post is-${st.cls}" data-post="${esc(p.id)}">
      <header class="so-top"><a class="so-who" href="#u/${esc(p.username)}">${avatar(p.username)}<b>${esc(p.username)}</b></a><span class="muted small">· ${ago(p.at)}</span>
        <span class="so-spacer"></span><span class="pill ${st.cls}">${esc(st.title)}</span>
        <span class="so-more"><button type="button" class="icon-btn so-dots" data-so-menu="${esc(p.id)}" aria-label="More" aria-expanded="${ui.menu === p.id}">⋯</button>
          ${ui.menu === p.id ? `<span class="so-menu card">${p.mine ? `<button type="button" data-so-del="${esc(p.id)}">Take this post down</button>` : `<button type="button" data-so-report="${esc(p.id)}">Report post</button>`}</span>` : ""}</span></header>
      ${p.caption ? `<p class="so-cap">${esc(p.caption)}</p>` : ""}
      <div class="so-slip"><div class="so-slip-h"><b>${esc(p.name)}</b><span class="muted small">${p.legs.length} leg${p.legs.length === 1 ? "" : "s"}</span><span class="so-spacer"></span>
        <b class="mono">${price ? fmtOdds(price.am) : "—"}</b>${p.stake != null && dec ? `<span class="muted small">${money(p.stake)} to win ${money(p.stake * dec - p.stake)}</span>` : ""}</div>
        <ol class="tk-legs">${p.legs.map((l, i) => legRow(l, st.results[i])).join("")}</ol></div>
      <footer class="so-foot">
        <button type="button" class="so-act ${p.liked ? "on" : ""}" data-so-like="${esc(p.id)}" aria-pressed="${p.liked}" aria-label="${p.liked ? "Unlike" : "Like"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg><span>${p.likes || ""}</span></button>
        <button type="button" class="so-act" data-so-comments="${esc(p.id)}" aria-expanded="${open}" aria-label="Comments"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg><span>${p.comments || ""}</span></button>
        <span class="so-spacer"></span><button type="button" class="link-btn" data-so-copy="${esc(p.id)}">Copy to my parlays</button></footer>
      ${open ? `<div class="so-cms">${!cm || cm.loading ? `<p class="muted small">Loading comments…</p>` : cm.err ? `<p class="muted small">${esc(cm.err)}</p>`
        : `${cm.list.length ? `<ul>${cm.list.map((c) => `<li><a href="#u/${esc(c.username)}">${avatar(c.username, "so-av-sm")}</a><div><p><a class="so-cname" href="#u/${esc(c.username)}">${esc(c.username)}</a> <span class="muted small">${ago(c.at)}</span></p><p class="so-cbody">${esc(c.body)}</p></div>
            <span class="so-cact">${c.canDelete ? `<button type="button" class="link-btn danger-link" data-so-cdel="${esc(c.id)}" data-post-id="${esc(p.id)}">Delete</button>` : u ? `<button type="button" class="link-btn" data-so-creport="${esc(c.id)}">Report</button>` : ""}</span></li>`).join("")}</ul>` : `<p class="muted small">No comments yet.</p>`}
          ${u ? `<form class="so-cform" data-so-cform="${esc(p.id)}"><input class="input" name="body" maxlength="500" placeholder="Add a comment" autocomplete="off" aria-label="Add a comment"><button type="submit" class="btn btn-sm">Post</button></form>`
            : `<p class="small"><button type="button" class="link-btn" data-acct="signin">Sign in</button> to comment.</p>`}`}</div>` : ""}
    </article>`;
  }

  function draw() {
    const el = $("#socialView");
    if (!el || S.view() !== "social") return;
    const list = ui.lists[key()];
    if (!list) { load(); return draw(); }
    const empty = ui.mode === "following" ? (list.need ? `<p><button type="button" class="link-btn" data-acct="signin">Sign in</button> to see posts from people you follow.</p>` : `<p>Posts from people you follow show up here. Find people in the <a href="#social">Feed</a> and tap their name.</p>`)
      : ui.mode === "user" ? `<p>${ui.profiles[ui.user]?.isMe ? "You haven't posted a parlay yet. Press Post on any parlay in My Parlays." : "No public parlays yet."}</p>`
      : `<p>No one has posted yet. Press <b>Post</b> on one of your parlays to be first.</p>`;
    el.innerHTML = list.err ? `<p class="muted pad">${esc(list.err)}</p>`
      : !list.posts.length ? (list.loading ? `<p class="muted pad">Loading…</p>` : `<div class="so-empty muted">${empty}</div>`)
      : `<div class="so-list">${list.posts.map(postHTML).join("")}</div>${list.more ? `<div class="so-morebox"><button type="button" class="btn btn-ghost btn-sm" data-so-more ${list.loading ? "disabled" : ""}>${list.loading ? "Loading…" : "Show more"}</button></div>` : ""}`;
  }
  function render() { load(); draw(); }

  // ------------------------------------------------------------ actions
  const findPost = (id) => Object.values(ui.lists).flatMap((l) => l.posts || []).filter((p) => p.id === id);
  const update = (id, f) => { findPost(id).forEach(f); draw(); };
  const fresh = () => { Object.keys(ui.lists).forEach((k) => delete ui.lists[k]); };   // after posting, following or signing in

  async function like(id) {
    if (!signedIn()) return;
    const p = findPost(id)[0], want = !p.liked;
    update(id, (x) => { x.liked = want; x.likes += want ? 1 : -1; });
    try { const r = await api("/like", { id, on: want }); update(id, (x) => { x.likes = r.likes; x.liked = r.liked; }); }
    catch (e) { update(id, (x) => { x.liked = !want; x.likes += want ? -1 : 1; }); toast(e.message); }
  }
  async function comments(id) {
    ui.open[id] = !ui.open[id]; draw();
    if (!ui.open[id]) return;
    ui.comments[id] = { loading: true }; draw();
    try { ui.comments[id] = { list: (await api("/comments?post=" + id)).comments }; } catch (_) { ui.comments[id] = { err: "Couldn't load comments." }; }
    draw();
    $(`[data-so-cform="${id}"] input`)?.focus();
  }
  async function addComment(id, f) {
    const body = f.body.value.trim();
    if (!body || !signedIn()) return;
    f.querySelector("button").disabled = true;
    try {
      const { comment } = await api("/comments", { post: id, body });
      ui.comments[id].list.push(comment); update(id, (x) => { x.comments++; });
      $(`[data-so-cform="${id}"] input`)?.focus();
    } catch (e) { toast(e.message); f.querySelector("button").disabled = false; }
  }
  async function delComment(cid, pid) {
    if (!confirm("Delete this comment?")) return;
    try { await api("/comments/delete", { id: cid }); ui.comments[pid].list = ui.comments[pid].list.filter((c) => c.id !== cid); update(pid, (x) => { x.comments--; }); toast("Comment deleted"); }
    catch (e) { toast(e.message); }
  }
  async function follow(name) {
    if (!signedIn()) return;
    const p = ui.profiles[name], want = !p.iFollow;
    try { const r = await api("/follow", { username: name, on: want }); Object.assign(p, { iFollow: r.iFollow, followers: r.followers }); delete ui.lists.following; S.changed(); toast(want ? `Following ${name}` : `Unfollowed ${name}`); }
    catch (e) { toast(e.message); }
  }
  async function report(what) {
    if (!signedIn()) return;
    const reason = prompt("What's wrong with it? (optional)");
    if (reason === null) return;
    try { await api("/report", { ...what, reason }); toast("Thanks. We'll take a look."); } catch (e) { toast(e.message); }
  }
  async function takeDown(id) {
    if (!confirm("Take this post down? Its likes and comments go with it. Your parlay stays in My Parlays.")) return;
    try { await api("/posts/delete", { id }); Object.values(ui.lists).forEach((l) => { if (l.posts) l.posts = l.posts.filter((p) => p.id !== id); }); S.unposted(id); draw(); toast("Post taken down"); }
    catch (e) { toast(e.message); }
  }
  function copy(id) {
    const p = findPost(id)[0];
    S.addSlip({ name: `${p.name} (${p.username})`.slice(0, 30), stake: 10, legs: p.legs.map((l) => ({ ...l, id: Math.random().toString(36).slice(2, 10) })) });
    toast("Copied to My Parlays");
  }

  // ------------------------------------------------------------ posting a parlay (from a ticket in My Parlays)
  const dlg = document.createElement("dialog");
  dlg.className = "mn-dlg acct-dlg";
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-so-close]")) dlg.close(); });
  function post(sl) {
    if (!signedIn()) return;
    const started = sl.legs.filter((l) => { const g = game(l); return g && !g.error && g.state !== "pre"; });
    if (started.length) return toast(started.length === sl.legs.length ? "These games have started. Post parlays before the first game starts." : "A game in this parlay has started. Post parlays before the first game starts.");
    const c = combined(sl.legs);
    dlg.innerHTML = `<form class="acct-in" novalidate><header><h2>Post to Social</h2><button type="button" class="x" data-so-close aria-label="Close">×</button></header>
      <p class="muted small">${esc(sl.name)} · ${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}${c ? ` · ${fmtOdds(c.am)}` : ""}</p>
      <label class="fld"><span>Say something (optional)</span><textarea class="input" name="caption" rows="3" maxlength="500" placeholder="Why you like it"></textarea></label>
      <label class="acct-check"><input type="checkbox" name="showStake"> <span>Show my stake (${money(sl.stake)})</span></label>
      <p class="muted small">Anyone can see this post, even people who aren't signed in. You can take it down at any time.</p>
      <p class="mn-err" role="alert"></p>
      <footer><button type="button" class="btn btn-ghost btn-sm" data-so-close>Cancel</button><button type="submit" class="btn btn-sm">Post</button></footer></form>`;
    if (!dlg.isConnected) document.body.append(dlg);
    dlg.showModal();
    const f = dlg.querySelector("form");
    f.onsubmit = async (e) => {
      e.preventDefault();
      f.querySelector('[type="submit"]').disabled = true;
      try {
        const { id } = await api("/posts", { name: sl.name, legs: sl.legs, stake: sl.stake, odds: sl.placed?.odds ?? c?.am ?? null, caption: f.caption.value, showStake: f.showStake.checked });
        dlg.close(); fresh(); S.posted(sl, id);
        toast("Posted to Social");
      } catch (x) { f.querySelector(".mn-err").textContent = x.message; f.querySelector('[type="submit"]').disabled = false; }
    };
  }

  document.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-so-tab]");
    if (tab) return nav(tab.dataset.soTab);
    const t = e.target.closest("[data-so-like],[data-so-comments],[data-so-copy],[data-so-menu],[data-so-del],[data-so-report],[data-so-cdel],[data-so-creport],[data-so-follow],[data-so-more]");
    if (!t) { if (ui.menu && !e.target.closest(".so-menu")) { ui.menu = ""; draw(); } return; }
    const d = t.dataset;
    if (d.soMenu) { ui.menu = ui.menu === d.soMenu ? "" : d.soMenu; return draw(); }
    ui.menu = "";
    if (d.soLike) return like(d.soLike);
    if (d.soComments) return comments(d.soComments);
    if (d.soCopy) return copy(d.soCopy);
    if (d.soDel) return takeDown(d.soDel);
    if (d.soReport) { draw(); return report({ post: d.soReport }); }
    if (d.soCdel) return delComment(d.soCdel, d.postId);
    if (d.soCreport) return report({ comment: d.soCreport });
    if (d.soFollow) return follow(d.soFollow);
    if ("soMore" in d) return more();
  });
  document.addEventListener("submit", (e) => { const f = e.target.closest("[data-so-cform]"); if (f) { e.preventDefault(); addComment(f.dataset.soCform, f); } });
  // signing in or out changes likes, "mine" and the Following tab
  addEventListener("storage", (e) => { if (e.key === "pa-account") { fresh(); if (S.view() === "social") render(); } });

  return { on, route, head, render, draw, legs, post, refreshAll: fresh };
};
