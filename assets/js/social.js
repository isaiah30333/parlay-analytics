/* =====================================================================
   SOCIAL — built around one idea: everyone wins against the house when
   bettors share what works, out in the open. Anyone signed in can post
   anything (a pick, a strategy, a result, a question), with a topic like
   "Broncos vs Chiefs" and, if they like, a parlay attached that others can
   tail (copy) with one tap.
   #social (Worldwide: everyone's posts), #social/following (people you follow, and you),
   #social/t/<topic>, and
   #social/leaderboard (the week's % and $ boards), and #u/<username>
   profiles. Likes, comments, follows, reports.
   Leaderboard prices are the server's own, looked up when a parlay is
   posted (see the leaderboard section of worker/odds-worker.js).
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
  // reading Social needs an account too (the server refuses it otherwise): until then, a blurred preview and a sign-up button
  const unlocked = () => !!window.PAAccount?.unlocked?.();
  const lockHTML = (kind) => window.PAAccount?.lockHTML?.(kind) || "";

  // ------------------------------------------------------------ talking to the server
  async function api(path, body) {
    const r = await fetch(API + path, body ? { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "include" });
    const d = await r.json().catch(() => ({}));
    if (r.status === 403 && d.terms) window.PAAccount?.signIn?.();   // hasn't agreed to the Terms yet: ask now
    if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong. Try again."), { status: r.status });
    return d;
  }
  // needs an account: asks to sign in first
  const signedIn = () => { if (me()) return true; window.PAAccount?.signIn?.(); return false; };

  // ------------------------------------------------------------ what's on screen
  const ui = { mode: "all", user: "", topic: "", lists: {}, profiles: {}, open: {}, comments: {}, busy: {}, menu: "", week: "", board: "pct", trending: null };
  const key = () => (ui.mode === "user" ? "u:" + ui.user : ui.mode === "topic" ? "t:" + ui.topic.toLowerCase() : ui.mode === "board" ? "board:" + (ui.week || "now") : ui.mode);
  const topicHref = (t) => "#social/t/" + encodeURIComponent(t);
  // topics anyone can pick; trending ones and the games in your parlays are added to these
  const STARTERS = ["Follow my parlay", "Strategy", "Results", "Question", "Bankroll", "Player props"];
  const feedPath = (before) => ui.mode === "user" ? `/profile?name=${encodeURIComponent(ui.user)}${before ? "&before=" + before : ""}`
    : `/feed?mode=${ui.mode === "following" ? "following" : "all"}${ui.mode === "topic" ? "&topic=" + encodeURIComponent(ui.topic) : ""}${before ? "&before=" + before : ""}`;
  function trending() {
    if (!unlocked()) return [];
    if (ui.trending && Date.now() - ui.trending.at < 120000) return ui.trending.list;
    ui.trending = { at: Date.now(), list: ui.trending?.list || [] };
    api("/topics").then((d) => { ui.trending.list = d.topics; S.changed(); }).catch(() => {});
    return ui.trending.list;
  }
  function route(h) {
    let m;
    if (h === "#social" || h === "#social/following") { ui.mode = h.endsWith("following") ? "following" : "all"; return true; }
    if (h === "#social/leaderboard") { ui.mode = "board"; return true; }
    if ((m = h.match(/^#social\/t\/(.+)$/))) { try { ui.topic = decodeURIComponent(m[1]).slice(0, 40); } catch (_) { return false; } ui.mode = "topic"; return true; }
    if ((m = h.match(/^#u\/([A-Za-z0-9_]{3,20})$/))) { ui.mode = "user"; ui.user = m[1]; return true; }
    return false;
  }
  function load(force) {
    if (!unlocked()) return;
    const k = key();
    if (ui.lists[k] && !force) return;
    if (ui.mode === "following" && !me()) { ui.lists[k] = { posts: [], need: true }; return; }
    if (ui.mode === "board") {
      const b = (ui.lists[k] = { posts: [], loading: true });
      api("/leaderboard" + (ui.week ? "?week=" + ui.week : "")).then((d) => { b.data = d; ui.thisWeek = d.thisWeek; })
        .catch(() => { b.err = "Couldn't load the leaderboard. Try again in a minute."; }).finally(() => { b.loading = false; draw(); });
      return;
    }
    const list = (ui.lists[k] = { posts: ui.lists[k]?.posts || [], loading: true });
    api(feedPath()).then((d) => { list.posts = d.posts; list.more = d.posts.length === 20; if (d.user) ui.profiles[ui.user] = d.user; S.changed(); })
      .catch((e) => { list.err = e.status === 404 ? e.message : "Couldn't load posts. Try again in a minute."; })
      .finally(() => { list.loading = false; draw(); focusPost(); });
  }
  function more() {
    const list = ui.lists[key()], last = list?.posts.at(-1);
    if (!last || list.loading) return;
    list.loading = true; draw();
    api(feedPath(last.at)).then((d) => { list.posts.push(...d.posts); list.more = d.posts.length === 20; S.changed(); }).catch(() => toast("Couldn't load more."))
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
  // two feeds: everyone in the world, and the people you follow (with your own posts). The leaderboard is a button.
  const TABS = [["all", "Worldwide", "#social"], ["following", "Following", "#social/following"]];
  function head() {
    if (ui.mode === "user") {
      const p = ui.profiles[ui.user];
      return `<div class="ph-row so-prof">${avatar(ui.user, "so-av-xl")}<div><h1 class="h-page">${esc(p?.username || ui.user)}</h1>
        ${p ? `<p class="so-counts"><span><b>${p.followers}</b> follower${p.followers === 1 ? "" : "s"}</span><span><b>${p.following}</b> following</span><span class="muted">Joined ${new Date(p.joined).toLocaleDateString([], { month: "short", year: "numeric" })}</span></p>` : ""}</div>
        ${p && !p.isMe ? `<button type="button" class="btn btn-sm ${p.iFollow ? "btn-ghost" : ""} so-follow" data-so-follow="${esc(p.username)}">${p.iFollow ? "Following" : "Follow"}</button>` : ""}</div>
        <div class="head-row"><a class="btn btn-ghost btn-sm" href="#social">‹ Social</a></div>`;
    }
    const u = me();
    if (!unlocked()) return `<div class="ph-row"><h1 class="h-page">${ui.mode === "board" ? "Weekly leaderboard" : "Social"}</h1></div>
      <p class="so-mission"><b>Everyone wins against the house.</b> Bettors share the picks, strategies and results that work for them, in the open.</p>`;
    if (ui.mode === "topic") return `<div class="ph-row"><h1 class="h-page so-topic-h"><span aria-hidden="true">#</span>${esc(ui.topic)}</h1></div>
      <p class="so-mission">Everything posted about ${esc(ui.topic)}.</p><div class="head-row"><a class="btn btn-ghost btn-sm" href="#social">‹ All posts</a></div>`;
    if (ui.mode === "board") return `<div class="ph-row"><h1 class="h-page">Weekly leaderboard</h1></div>
      <p class="so-mission">Who's beating the house this week, by % return and by dollars won.</p><div class="head-row"><a class="btn btn-ghost btn-sm" href="#social">‹ Social</a></div>`;
    const tr = trending();
    return `<div class="ph-row"><h1 class="h-page">Social</h1><a class="btn btn-ghost btn-sm so-mine" href="#social/leaderboard">Leaderboard</a>${u ? `<a class="btn btn-ghost btn-sm" href="#u/${esc(u.username)}">My profile</a>` : ""}</div>
      <p class="so-mission"><b>Everyone wins against the house.</b> Share the picks, strategies and results that work for you. The more we share in the open, the better we all bet.</p>
      <div class="head-row"><div class="seg" role="tablist" aria-label="Social">${TABS.map(([k, l, h]) => `<button type="button" role="tab" data-so-tab="${h}" aria-selected="${ui.mode === k}">${l}</button>`).join("")}</div></div>
      ${tr.length ? `<div class="so-trend" aria-label="Trending topics"><span>Trending</span>${tr.slice(0, 8).map((t) => `<a class="so-chip" href="${topicHref(t.topic)}">#${esc(t.topic)}<em>${t.n}</em></a>`).join("")}</div>` : ""}`;
  }

  function legRow(leg, res) {
    const g = game(leg);
    const href = leg.kind === "team" ? gameHref(leg.sport, leg.path, leg.eventId) : "#" + leg.sport;
    return `<li class="tk-leg is-${res.cls}"><a class="tk-row so-leg" href="${href}">
      <span class="tk-pic" aria-hidden="true">${legPic(leg)}</span>
      <span class="tk-main"><span class="tk-pick">${esc(slipTitle(leg))}</span><span class="tk-sub">${esc(leg.sportLabel || "")} · ${esc(leg.matchup || "")}</span>
        <span class="tk-mini">${esc(legMini(leg, g, res))}</span></span>
      <span class="tk-right">${res.cls === "pending" ? "" : `<span class="pill ${res.cls}">${esc(res.label)}</span>`}<span class="mono tk-odds">${leg.odds != null ? fmtOdds(leg.odds) : "—"}</span></span></a>
      ${Array.isArray(leg.proof) && leg.proof.length ? `<ul class="so-proof" aria-label="Stats when posted">${leg.proof.map((x) => `<li class="${x.v > 0 ? "up" : x.v < 0 ? "down" : ""}">${esc(x.t)}</li>`).join("")}</ul>` : ""}</li>`;
  }
  const AUTO_POST = /^(Parlay|Slip)( \d+)?$|^\d+-leg parlay$|^Single bet$| · /;
  const postName = (p) => (AUTO_POST.test(p.name || "") ? (p.legs.length === 1 ? "Single bet" : `${p.legs.length}-leg parlay`) : p.name);
  function postHTML(p) {
    const hasSlip = p.legs.length > 0;
    const st = hasSlip ? slipStatus(p.legs) : { cls: "text", title: "", results: [] }, price = !hasSlip ? null : p.odds != null ? { am: p.odds } : combined(p.legs);
    const dec = price ? (price.am > 0 ? 1 + price.am / 100 : 1 + 100 / -price.am) : null;
    const open = !!ui.open[p.id], cm = ui.comments[p.id], u = me();
    return `<article class="card so-post is-${st.cls}${ui.flash === p.id ? " so-flash" : ""}" data-post="${esc(p.id)}">
      <header class="so-top"><a class="so-who" href="#u/${esc(p.username)}">${avatar(p.username)}<b>${esc(p.username)}</b></a>${!p.mine && !p.followed && ui.mode !== "user" ? `<button type="button" class="link-btn so-fol" data-so-pfollow="${esc(p.username)}">Follow</button>` : ""}<span class="muted small">· ${ago(p.at)}</span>
        <span class="so-spacer"></span>${hasSlip ? `<span class="pill ${st.cls}">${esc(st.title)}</span>` : ""}
        <span class="so-more"><button type="button" class="icon-btn so-dots" data-so-menu="${esc(p.id)}" aria-label="More" aria-expanded="${ui.menu === p.id}">⋯</button>
          ${ui.menu === p.id ? `<span class="so-menu card">${p.mine ? `<button type="button" data-so-del="${esc(p.id)}">Take this post down</button>` : `<button type="button" data-so-report="${esc(p.id)}">Report post</button>`}</span>` : ""}</span></header>
      ${p.topic ? `<a class="so-chip so-tag" href="${topicHref(p.topic)}">#${esc(p.topic)}</a>` : ""}${p.caption ? `<p class="so-cap${hasSlip ? "" : " so-body"}">${esc(p.caption)}</p>` : ""}
      ${!hasSlip ? "" : `<div class="so-slip"><div class="so-slip-h"><b>${esc(postName(p))}</b>${AUTO_POST.test(p.name || "") ? "" : `<span class="muted small">${p.legs.length} leg${p.legs.length === 1 ? "" : "s"}</span>`}<span class="so-spacer"></span>
        <b class="mono">${price ? fmtOdds(price.am) : "—"}</b>${p.stake != null && dec ? `<span class="muted small">${money(p.stake)} to win ${money(p.stake * dec - p.stake)}</span>` : ""}</div>
        <ol class="tk-legs">${p.legs.map((l, i) => legRow(l, st.results[i])).join("")}</ol>
        ${p.rank?.price != null ? `<p class="so-rank"><a href="#social/leaderboard">Ranked</a> at <b class="mono">${fmtOdds(p.rank.price)}</b>, the market price when posted${p.rank.result ? ` · <span class="pill ${p.rank.result === "won" ? "won" : p.rank.result === "lost" ? "lost" : "push"}">${p.rank.result === "won" ? "Won" : p.rank.result === "lost" ? "Lost" : "Push"}</span>` : ""}</p>`
          : p.rank?.why ? `<p class="so-rank muted">Not ranked: ${esc(p.rank.why)}</p>` : ""}</div>`}
      <footer class="so-foot">
        <button type="button" class="so-act ${p.liked ? "on" : ""}" data-so-like="${esc(p.id)}" aria-pressed="${p.liked}" aria-label="${p.liked ? "Unlike" : "Like"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg><span>${p.likes || ""}</span></button>
        <button type="button" class="so-act" data-so-comments="${esc(p.id)}" aria-expanded="${open}" aria-label="Comments"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg><span>${p.comments || ""}</span></button>
        <span class="so-spacer"></span>${p.tails ? `<span class="muted small">${p.tails} tailing</span>` : ""}${p.mine || !hasSlip ? "" : `<button type="button" class="btn btn-sm ${p.tailed ? "btn-ghost" : ""}" data-so-copy="${esc(p.id)}" title="Copy this parlay to My Parlays">${p.tailed ? "Tailed ✓" : "Tail"}</button>`}</footer>
      ${open ? commentsHTML(p) : ""}
    </article>`;
  }

  // ------------------------------------------------------------ comments: likes, and replies one level deep (like Facebook)
  function commentsHTML(p) {
    const cm = ui.comments[p.id], u = me(), pid = esc(p.id);
    if (!cm || cm.loading) return `<div class="so-cms"><p class="muted small">Loading comments…</p></div>`;
    if (cm.err) return `<div class="so-cms"><p class="muted small">${esc(cm.err)}</p></div>`;
    const kids = (id) => cm.list.filter((c) => c.parent === id);
    const one = (c, reply) => `<li class="${reply ? "so-reply" : ""}"><a href="#u/${esc(c.username)}">${avatar(c.username, "so-av-sm")}</a><div class="so-cmain">
        <div class="so-cbubble"><a class="so-cname" href="#u/${esc(c.username)}">${esc(c.username)}</a><p class="so-cbody">${esc(c.body)}</p>
          ${c.likes ? `<span class="so-clikes" aria-label="${c.likes} like${c.likes === 1 ? "" : "s"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>${c.likes}</span>` : ""}</div>
        <div class="so-cbar"><span class="muted">${ago(c.at)}</span>
          <button type="button" class="so-cbtn ${c.liked ? "on" : ""}" data-so-clike="${esc(c.id)}" data-post-id="${pid}" aria-pressed="${c.liked}">${c.liked ? "Liked" : "Like"}</button>
          <button type="button" class="so-cbtn" data-so-reply="${esc(c.parent || c.id)}" data-post-id="${pid}" data-to="${esc(c.username)}">Reply</button>
          ${c.canDelete ? `<button type="button" class="so-cbtn danger-link" data-so-cdel="${esc(c.id)}" data-post-id="${pid}">Delete</button>` : u ? `<button type="button" class="so-cbtn" data-so-creport="${esc(c.id)}">Report</button>` : ""}</div>
        ${reply ? "" : `${kids(c.id).length ? `<ul class="so-replies">${kids(c.id).map((k) => one(k, true)).join("")}</ul>` : ""}
          ${u && ui.replyTo?.id === c.id ? `<form class="so-cform so-rform" data-so-cform="${pid}" data-parent="${esc(c.id)}"><input class="input" name="body" maxlength="500" value="${ui.replyTo.to && ui.replyTo.to !== u.username ? "@" + esc(ui.replyTo.to) + " " : ""}" placeholder="Write a reply" autocomplete="off" aria-label="Write a reply"><button type="submit" class="btn btn-sm">Reply</button><button type="button" class="link-btn" data-so-unreply>Cancel</button></form>` : ""}`}</div></li>`;
    const tops = cm.list.filter((c) => !c.parent || !cm.list.some((x) => x.id === c.parent));
    return `<div class="so-cms">${tops.length ? `<ul>${tops.map((c) => one(c, false)).join("")}</ul>` : `<p class="muted small">No comments yet.</p>`}
      ${u ? `<form class="so-cform" data-so-cform="${pid}"><input class="input" name="body" maxlength="500" placeholder="Add a comment" autocomplete="off" aria-label="Add a comment"><button type="submit" class="btn btn-sm">Post</button></form>`
        : `<p class="small"><button type="button" class="link-btn" data-acct="signin">Sign in</button> to comment, like and reply.</p>`}</div>`;
  }

  // ------------------------------------------------------------ leaderboard
  const addDays = (w, n) => new Date(Date.parse(w + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const weekLabel = (w) => new Date(w + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });
  const signed = (v, f) => (v > 0 ? "+" : v < 0 ? "−" : "") + f(Math.abs(v));
  const pctTxt = (v) => signed(v, (x) => x.toFixed(1) + "%");
  const cashTxt = (v) => signed(v, money);
  function drawBoard(el, b) {
    const d = b.data, w = d?.week || ui.week, now = ui.thisWeek || w, cash = ui.board === "cash";
    const rows = d ? (cash ? d.cash : d.pct) : [];
    const u = me(), m = d?.mine;
    const nav = `<div class="so-bnav"><button type="button" class="btn btn-ghost btn-sm" data-so-week="-7" aria-label="Previous week">‹</button>
      <b>${w ? (w === now ? "This week" : "Week of " + weekLabel(w)) : "This week"}</b>
      <button type="button" class="btn btn-ghost btn-sm" data-so-week="7" aria-label="Next week" ${!w || w >= now ? "disabled" : ""}>›</button>
      <span class="so-spacer"></span><div class="seg" role="tablist" aria-label="Board">${[["pct", "% return"], ["cash", "$ won"]].map(([k, l]) => `<button type="button" role="tab" data-so-board="${k}" aria-selected="${ui.board === k}">${l}</button>`).join("")}</div></div>`;
    const table = !d ? `<p class="muted pad">${b.loading ? "Loading…" : esc(b.err || "")}</p>`
      : !rows.length ? `<div class="so-empty muted"><p>${cash ? "No one on the $ board yet this week." : `No one has ${d.minRanked} settled ranked parlays yet this week.`}</p></div>`
      : `<div class="card so-board"><table><thead><tr><th>#</th><th>Bettor</th><th>Parlays</th><th>${cash ? "Won" : "Return"}</th></tr></thead><tbody>${rows.map((r, i) => `<tr class="${u && r.username === u.username ? "me" : ""}">
          <td class="mono">${i + 1}</td><td><a class="so-who" href="#u/${esc(r.username)}">${avatar(r.username, "so-av-sm")}<b>${esc(r.username)}</b></a></td>
          <td><span class="mono">${r.n}</span> <span class="muted small">${r.wins}–${r.losses}</span></td>
          <td class="mono ${(cash ? r.net : r.roi) > 0 ? "up" : (cash ? r.net : r.roi) < 0 ? "down" : ""}">${cash ? cashTxt(r.net) : pctTxt(r.roi)}</td></tr>`).join("")}</tbody></table></div>`;
    const mine = u && m && (m.n || m.pending) ? `<p class="so-mineb">You this week: ${m.n} settled (${m.wins}–${m.losses})${m.n ? `, ${pctTxt(m.roi)} return` : ""}${m.cash != null ? `, ${cashTxt(m.cash)}` : ""}${m.pending ? ` · ${m.pending} still going` : ""}.</p>` : "";
    el.innerHTML = `${nav}${mine}${table}
      <details class="so-how"><summary>How the leaderboard works</summary>
        <p>A parlay is ranked when you post it before its first game starts, it's all game lines (moneyline, spread, total or draw), and it has one leg per game. Player props and same-game parlays aren't ranked yet.</p>
        <p>We look up the market price (DraftKings) the moment you post and use that, not the odds you entered, so no one can make up a price.</p>
        <p><b>% return</b> is your average profit per parlay, counting each as 1 unit. You need ${d?.minRanked || 3} settled ranked parlays in the week to show up.</p>
        <p><b>$ won</b> counts only parlays posted with the stake shown, and at most ${money(d?.stakeCap || 1000)} of each stake.</p>
        <p>A parlay counts in the week it settles. Weeks start Monday. Taking a post down after its first game starts doesn't remove its result.</p></details>`;
  }

  // ------------------------------------------------------------ pick proof: the poster picks stats to show under each leg
  const PROOF_MAX = 3, proofPick = {};   // leg id -> [{ t, v }]
  let proofRun = 0;
  function proofHTML(sl) {
    let waiting = false;
    const rows = sl.legs.map((l) => {
      const pf = S.legProof ? S.legProof(l) : { opts: [] };
      if (pf.wait) { waiting = true; return `<li><b class="pp-leg">${esc(slipTitle(l))}</b><span class="muted small">Loading stats…</span></li>`; }
      if (!pf.opts.length) return "";
      const on = proofPick[l.id] || [];
      return `<li><b class="pp-leg">${esc(slipTitle(l))}</b><div class="pp-opts">${pf.opts.map((o) => `<button type="button" class="pp-opt${o.v > 0 ? " up" : o.v < 0 ? " down" : ""}" data-pp-leg="${esc(l.id)}" data-pp-v="${o.v}" aria-pressed="${on.some((x) => x.t === o.t)}">${esc(o.t)}</button>`).join("")}</div></li>`;
    }).join("");
    return { waiting, html: rows ? `<div class="pp"><p class="pp-h"><b>Back it up with stats</b> <span class="muted small">Optional. Tap up to ${PROOF_MAX} for each leg; they show under it in your post.</span></p><ol class="pp-legs">${rows}</ol></div>` : "" };
  }
  // draw the picker, and again as game logs arrive (a few seconds at most)
  function mountProof(box, sl) {
    const run = ++proofRun;
    if (!box) return;
    if (!sl) { box.innerHTML = ""; return; }
    let tries = 0;
    const paint = () => {
      if (run !== proofRun || !box.isConnected) return;
      const { waiting, html } = proofHTML(sl);
      box.innerHTML = html;
      if (waiting && ++tries < 25) setTimeout(paint, 600);
    };
    paint();
  }
  const withProof = (legs) => legs.map((l) => (proofPick[l.id]?.length ? { ...l, proof: proofPick[l.id] } : l));
  const proofDone = (legs) => legs.forEach((l) => delete proofPick[l.id]);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pp-leg]");
    if (!b) return;
    const id = b.dataset.ppLeg, t = b.textContent, list = (proofPick[id] = proofPick[id] || []), i = list.findIndex((x) => x.t === t);
    if (i >= 0) list.splice(i, 1);
    else if (list.length >= PROOF_MAX) return toast(`Up to ${PROOF_MAX} stats for each leg`);
    else list.push({ t, v: Number(b.dataset.ppV) || 0 });
    b.setAttribute("aria-pressed", String(i < 0));
  });

  // ------------------------------------------------------------ writing a post (top of the feed)
  const attachable = () => (S.slips?.() || []).filter((sl) => sl.legs.length && !sl.done && !sl.posted);
  function composer() {
    const u = me();
    if (ui.mode === "user" && !ui.profiles[ui.user]?.isMe) return "";
    if (!u) return `<div class="card so-new so-new-out"><p><b>What's working for you?</b> <button type="button" class="link-btn" data-acct="signin">Sign in</button> to share a pick, a strategy or a question.</p></div>`;
    const mine = attachable();
    const games = [...new Set((S.slips?.() || []).flatMap((sl) => sl.legs.map((l) => l.matchup)).filter(Boolean))].slice(0, 12);
    const opts = [...new Set([...(ui.mode === "topic" ? [ui.topic] : []), ...(ui.trending?.list || []).map((t) => t.topic), ...STARTERS, ...games])];
    return `<form class="card so-new" id="soNew" novalidate>
      <textarea class="input" name="caption" rows="3" maxlength="${2000}" placeholder="Share a pick, a strategy, a result or a question" aria-label="Your post"></textarea>
      <div class="so-new-row">
        <input class="input" name="topic" list="soTopics" maxlength="40" placeholder="Topic, like Broncos vs Chiefs" aria-label="Topic (optional)" value="${ui.mode === "topic" ? esc(ui.topic) : ""}">
        <select class="input" name="slip" aria-label="Attach a parlay"><option value="">No parlay attached</option>${mine.map((sl) => `<option value="${esc(sl.id)}">${esc(S.slipLabel(sl, 40))}${S.slipNamed?.(sl) ? ` · ${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}` : ""}</option>`).join("")}</select>
        <button type="submit" class="btn btn-sm">Post</button></div>
      <div class="so-proof-box"></div>
      <label class="acct-check so-stake" hidden><input type="checkbox" name="showStake"> <span>Show my stake. Needed for the $ leaderboard; up to $1,000 counts.</span></label>
      <p class="mn-err" role="alert"></p>
      <datalist id="soTopics">${opts.map((t) => `<option value="${esc(t)}">`).join("")}</datalist></form>`;
  }
  const startedMsg = (sl) => { const n = sl.legs.filter((l) => { const g = game(l); return g && !g.error && g.state !== "pre"; }).length; return !n ? "" : n === sl.legs.length ? "Those games have started. Attach parlays before the first game starts." : "A game in that parlay has started. Attach parlays before the first game starts."; };
  async function submitNew(f) {
    const err = (m) => { f.querySelector(".mn-err").textContent = m; }, caption = f.caption.value.trim(), sl = (S.slips?.() || []).find((x) => x.id === f.slip.value);
    if (!sl && caption.length < 2) return err("Write something first, or attach a parlay.");
    if (sl && startedMsg(sl)) return err(startedMsg(sl));
    const c = sl ? combined(sl.legs) : null;
    f.querySelector('[type="submit"]').disabled = true; err("");
    try {
      const { id, rank } = await api("/posts", { caption, topic: f.topic.value, ...(sl ? { name: S.slipLabel(sl, 40), legs: withProof(sl.legs), stake: sl.stake, odds: sl.placed?.odds ?? c?.am ?? null, showStake: f.showStake.checked } : {}) });
      if (sl) { S.posted(sl, id); proofDone(sl.legs); }
      fresh(); ui.trending = null; f.reset(); render();
      toast(!sl ? "Posted" : rank?.price != null ? `Posted and ranked at ${fmtOdds(rank.price)}` : "Posted. Not ranked: see the post for why");
    } catch (x) { err(x.message); f.querySelector('[type="submit"]').disabled = false; }
  }

  function draw() {
    const el = $("#socialView");
    if (!el || S.view() !== "social") return;
    if (!unlocked()) { const kind = ui.mode === "board" ? "board" : "social"; if (el.dataset.ck !== "locked:" + kind) { el.dataset.ck = "locked:" + kind; el.innerHTML = lockHTML(kind); } return; }
    const list = ui.lists[key()];
    if (!list) { load(); return draw(); }
    if (ui.mode === "board") { el.dataset.ck = ""; return drawBoard(el, list); }
    const empty = ui.mode === "following" ? (list.need ? `<p><button type="button" class="link-btn" data-acct="signin">Sign in</button> to see posts from people you follow.</p>` : `<p>Posts from people you follow, and your own, show up here.</p>`)
      : ui.mode === "user" ? `<p>${ui.profiles[ui.user]?.isMe ? "You haven't posted yet. Write something above, or press Post on any parlay in My Parlays." : "No posts yet."}</p>`
      : ui.mode === "topic" ? `<p>Nothing about ${esc(ui.topic)} yet. Be the first.</p>`
      : `<p>No one has posted yet. Be the first: share a pick, a strategy or a question.</p>`;
    const feed = list.err ? `<p class="muted pad">${esc(list.err)}</p>`
      : !list.posts.length ? (list.loading ? `<p class="muted pad">Loading…</p>` : `${ui.mode === "following" && !list.need ? suggest(list) : ""}<div class="so-empty muted">${empty}</div>`)
      : `${ui.mode === "following" && !list.need ? suggest(list) : ""}<div class="so-list">${list.posts.map(postHTML).join("")}</div>${list.more ? `<div class="so-morebox"><button type="button" class="btn btn-ghost btn-sm" data-so-more ${list.loading ? "disabled" : ""}>${list.loading ? "Loading…" : "Show more"}</button></div>` : ""}`;
    // the post box is drawn once per view, so a redraw (live scores, likes) never wipes what you're typing
    const ck = [key(), me()?.username || "", ui.mode === "user" && !!ui.profiles[ui.user]?.isMe, ...attachable().map((sl) => sl.id)].join("|"), box = el.querySelector(".so-feed");
    if (box && el.dataset.ck === ck) { box.innerHTML = feed; return; }
    el.dataset.ck = ck;
    el.innerHTML = findHTML() + composer() + `<div class="so-feed">${feed}</div>`;
  }

  // ------------------------------------------------------------ find people by username
  // drawn with the post box (once per view), so typing is never wiped; results are filled in place
  const findHTML = () => (ui.mode === "all" || ui.mode === "following" ? `<div class="so-find card" role="search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <input class="input" type="search" data-so-find placeholder="Find people by username" aria-label="Find people by username" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
      <ul class="so-find-res" hidden></ul></div>` : "");
  let findT = 0, findN = 0;
  function findPeople(inp) {
    const q = inp.value.trim().replace(/^@/, ""), box = inp.parentElement.querySelector(".so-find-res"), n = ++findN;
    clearTimeout(findT);
    if (!q) { box.hidden = true; box.innerHTML = ""; return; }
    const ok = /^[A-Za-z0-9_]{1,20}$/.test(q);
    const go = ok ? `<li class="so-find-go"><a href="#u/${esc(q)}">Open <b>@${esc(q)}</b>'s profile</a></li>` : "";
    if (!ok) { box.hidden = false; box.innerHTML = `<li class="muted small so-find-none">Usernames are letters, numbers and underscores.</li>`; return; }
    box.hidden = false;
    if (!box.innerHTML) box.innerHTML = `<li class="muted small so-find-none">Searching…</li>`;
    findT = setTimeout(async () => {
      let users = null;
      try { users = (await api("/users?q=" + encodeURIComponent(q))).users; } catch (_) {}
      if (n !== findN) return;
      box.innerHTML = users == null ? go
        : (users.length ? users.map((u) => `<li><a class="so-who" href="#u/${esc(u.username)}">${avatar(u.username, "so-av-sm")}<b>${esc(u.username)}</b></a>
            <span class="muted small">${u.followers} follower${u.followers === 1 ? "" : "s"}</span>
            ${u.isMe ? `<span class="muted small">You</span>` : u.iFollow || (ui.followedNow || []).includes(u.username) ? `<span class="muted small">Following</span>` : `<button type="button" class="btn btn-sm" data-so-pfollow="${esc(u.username)}">Follow</button>`}</li>`).join("")
          : `<li class="muted small so-find-none">No one with a username like "${esc(q)}".</li>`);
    }, 220);
  }
  document.addEventListener("input", (e) => { if (e.target.matches?.("[data-so-find]")) findPeople(e.target); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.matches?.("[data-so-find]")) return;
    const first = e.target.parentElement.querySelector(".so-find-res a");
    if (first) { e.preventDefault(); location.hash = first.getAttribute("href"); }
  });
  // following from the results: show it right there
  document.addEventListener("click", (e) => { const b = e.target.closest(".so-find-res [data-so-pfollow]"); if (b && me()) setTimeout(() => { b.outerHTML = `<span class="muted small">Following</span>`; }, 0);
    // tapping anywhere else closes the results; back in the box opens them again
    document.querySelectorAll(".so-find").forEach((f) => { const r = f.querySelector(".so-find-res"); r.hidden = !f.contains(e.target) || !r.innerHTML || !f.querySelector("input").value.trim(); });
  });
  function render() { load(); draw(); focusPost(); }

  // ------------------------------------------------------------ actions
  const findPost = (id) => Object.values(ui.lists).flatMap((l) => l.posts || []).filter((p) => p.id === id);
  const update = (id, f) => { findPost(id).forEach(f); draw(); };
  const fresh = () => { Object.keys(ui.lists).forEach((k) => delete ui.lists[k]); ui.world = null; };   // after posting, following or signing in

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
    const body = f.body.value.trim(), parent = f.dataset.parent || null;
    if (!body || !signedIn()) return;
    f.querySelector("button").disabled = true;
    try {
      const { comment } = await api("/comments", { post: id, body, parent });
      ui.comments[id].list.push(comment); if (parent) ui.replyTo = null;
      update(id, (x) => { x.comments++; });
      $(`[data-so-cform="${id}"]:not([data-parent]) input`)?.focus();
    } catch (e) { toast(e.message); f.querySelector("button").disabled = false; }
  }
  async function delComment(cid, pid) {
    const list = ui.comments[pid].list, n = list.filter((c) => c.id === cid || c.parent === cid).length;
    if (!confirm(n > 1 ? `Delete this comment and its ${n - 1} ${n === 2 ? "reply" : "replies"}?` : "Delete this comment?")) return;
    try {
      const r = await api("/comments/delete", { id: cid });
      ui.comments[pid].list = list.filter((c) => c.id !== cid && c.parent !== cid);
      update(pid, (x) => { x.comments -= r.removed || n; }); toast("Comment deleted");
    } catch (e) { toast(e.message); }
  }
  async function likeComment(cid, pid) {
    if (!signedIn()) return;
    const c = ui.comments[pid]?.list.find((x) => x.id === cid);
    if (!c) return;
    const want = !c.liked, set = (on, n) => { c.liked = on; c.likes = n; draw(); };
    set(want, c.likes + (want ? 1 : -1));
    try { const r = await api("/comments/like", { id: cid, on: want }); set(r.liked, r.likes); }
    catch (e) { set(!want, c.likes + (want ? -1 : 1)); toast(e.message); }
  }
  function startReply(id, pid, to) {
    if (!signedIn()) return;
    ui.replyTo = { id, to }; draw();
    const i = $(`[data-so-cform="${pid}"][data-parent="${id}"] input`);
    if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }
  // follow straight from a post (Worldwide feed, or the suggestions on Following)
  async function followFrom(name) {
    if (!signedIn()) return;
    const set = (v) => { Object.values(ui.lists).forEach((l) => (l.posts || []).forEach((x) => { if (x.username === name) x.followed = v; })); if (ui.profiles[name]) ui.profiles[name].iFollow = v; };
    set(true); ui.followedNow = [...(ui.followedNow || []), name]; draw();
    try { const r = await api("/follow", { username: name, on: true }); if (ui.profiles[name]) ui.profiles[name].followers = r.followers; delete ui.lists.following; draw(); toast(`Following ${name}. Their posts now show in Following.`); }
    catch (e) { set(false); draw(); toast(e.message); }
  }
  // on Following: people worth following, from who's been posting worldwide (most tailed and liked first)
  function suggest(list) {
    if (!ui.world) { ui.world = []; api("/feed?mode=all").then((d) => { ui.world = d.posts; draw(); }).catch(() => {}); }
    const by = {};
    for (const p of [...ui.world, ...(ui.lists.all?.posts || [])]) if (!p.mine && !p.followed && !(ui.followedNow || []).includes(p.username)) {
      const o = (by[p.username] ||= { name: p.username, score: 0, ids: new Set() });
      if (!o.ids.has(p.id)) { o.ids.add(p.id); o.score += 1 + p.tails * 3 + p.likes; }
    }
    const people = Object.values(by).sort((a, b) => b.score - a.score).slice(0, 6);
    if (!people.length) return list.posts.length ? "" : `<p class="muted small so-sugg-none">Find people on <a href="#social">Worldwide</a> and tap Follow.</p>`;
    return `<section class="card so-sugg" aria-label="People to follow"><h2>People to follow</h2><ul>${people.map((x) => `<li><a class="so-who" href="#u/${esc(x.name)}">${avatar(x.name, "so-av-sm")}<b>${esc(x.name)}</b></a>
      <span class="muted small">${x.ids.size} post${x.ids.size === 1 ? "" : "s"}</span><button type="button" class="btn btn-sm" data-so-pfollow="${esc(x.name)}">Follow</button></li>`).join("")}</ul></section>`;
  }
  async function follow(name) {
    if (!signedIn()) return;
    const p = ui.profiles[name], want = !p.iFollow;
    try { const r = await api("/follow", { username: name, on: want }); Object.assign(p, { iFollow: r.iFollow, followers: r.followers }); delete ui.lists.following; Object.values(ui.lists).forEach((l) => (l.posts || []).forEach((x) => { if (x.username === name) x.followed = r.iFollow; })); S.changed(); toast(want ? `Following ${name}` : `Unfollowed ${name}`); }
    catch (e) { toast(e.message); }
  }
  async function report(what) {
    if (!signedIn()) return;
    const reason = prompt("What's wrong with it? (optional)");
    if (reason === null) return;
    try { await api("/report", { ...what, reason }); toast("Thanks. We'll take a look."); } catch (e) { toast(e.message); }
  }
  async function takeDown(id) {
    const ranked = findPost(id)[0]?.rank?.price != null;
    if (!confirm(`Take this post down? Its likes and comments go with it. Your parlay stays in My Parlays.${ranked ? " If a game has started, its result still counts on the leaderboard." : ""}`)) return;
    try { await api("/posts/delete", { id }); Object.values(ui.lists).forEach((l) => { if (l.posts) l.posts = l.posts.filter((p) => p.id !== id); }); S.unposted(id); draw(); toast("Post taken down"); }
    catch (e) { toast(e.message); }
  }
  // Tail: copy someone's parlay to My Parlays. Signed in, it's also counted on the post, like a fork on GitHub.
  async function copy(id) {
    const p = findPost(id)[0];
    S.addSlip({ name: (AUTO_POST.test(p.name || "") ? `${p.username}'s parlay` : `${p.name} (${p.username})`).slice(0, 30), stake: 10, legs: p.legs.map(({ proof, ...l }) => ({ ...l, id: Math.random().toString(36).slice(2, 10) })) });
    toast("Tailed: copied to My Parlays");
    if (!me() || p.tailed) return;
    update(id, (x) => { x.tailed = true; x.tails++; });
    try { const r = await api("/tail", { id, on: true }); update(id, (x) => { x.tails = r.tails; x.tailed = r.tailed; }); }
    catch (_) { update(id, (x) => { x.tailed = false; x.tails--; }); }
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
      <p class="muted small">${esc(S.slipLabel(sl, 40))}${S.slipNamed?.(sl) ? ` · ${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}` : ""}${c ? ` · ${fmtOdds(c.am)}` : ""}</p>
      <label class="fld"><span>Say something (optional)</span><textarea class="input" name="caption" rows="3" maxlength="2000" placeholder="Why you like it"></textarea></label>
      <div class="so-proof-box"></div>
      <label class="fld"><span>Topic (optional)</span><input class="input" name="topic" list="soDlgTopics" maxlength="40" placeholder="Follow my parlay"><datalist id="soDlgTopics">${[...new Set([...STARTERS, ...sl.legs.map((l) => l.matchup).filter(Boolean)])].map((t) => `<option value="${esc(t)}">`).join("")}</datalist></label>
      <label class="acct-check"><input type="checkbox" name="showStake"> <span>Show my stake (${money(sl.stake)}). Needed for the $ leaderboard; up to $1,000 counts.</span></label>
      <p class="muted small">Goes on the leaderboard if it's all moneylines, spreads and totals, one leg per game. We use the market price at the moment you post.</p>
      <p class="muted small">Anyone can see this post, even people who aren't signed in. You can take it down at any time.</p>
      <p class="mn-err" role="alert"></p>
      <footer><button type="button" class="btn btn-ghost btn-sm" data-so-close>Cancel</button><button type="submit" class="btn btn-sm">Post</button></footer></form>`;
    if (!dlg.isConnected) document.body.append(dlg);
    dlg.showModal();
    const f = dlg.querySelector("form");
    mountProof(f.querySelector(".so-proof-box"), sl);
    f.onsubmit = async (e) => {
      e.preventDefault();
      f.querySelector('[type="submit"]').disabled = true;
      try {
        const { id, rank } = await api("/posts", { name: S.slipLabel(sl, 40), legs: withProof(sl.legs), stake: sl.stake, odds: sl.placed?.odds ?? c?.am ?? null, caption: f.caption.value, topic: f.topic.value, showStake: f.showStake.checked });
        dlg.close(); fresh(); ui.trending = null; S.posted(sl, id); proofDone(sl.legs);
        toast(rank?.price != null ? `Posted and ranked at ${fmtOdds(rank.price)}` : "Posted. Not ranked: see the post for why");
      } catch (x) { f.querySelector(".mn-err").textContent = x.message; f.querySelector('[type="submit"]').disabled = false; }
    };
  }

  document.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-so-tab]");
    if (tab) return nav(tab.dataset.soTab);
    const bd = e.target.closest("[data-so-board]");
    if (bd) { ui.board = bd.dataset.soBoard; return draw(); }
    const wk = e.target.closest("[data-so-week]");
    if (wk && ui.thisWeek) { const cur = ui.week || ui.thisWeek, next = addDays(cur, +wk.dataset.soWeek); ui.week = next >= ui.thisWeek ? "" : next; return draw(); }
    const t = e.target.closest("[data-so-like],[data-so-comments],[data-so-copy],[data-so-menu],[data-so-del],[data-so-report],[data-so-cdel],[data-so-creport],[data-so-clike],[data-so-reply],[data-so-unreply],[data-so-follow],[data-so-pfollow],[data-so-more]");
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
    if (d.soClike) return likeComment(d.soClike, d.postId);
    if (d.soReply) return startReply(d.soReply, d.postId, d.to);
    if ("soUnreply" in d) { ui.replyTo = null; return draw(); }
    if (d.soCreport) return report({ comment: d.soCreport });
    if (d.soFollow) return follow(d.soFollow);
    if (d.soPfollow) return followFrom(d.soPfollow);
    if ("soMore" in d) return more();
  });
  document.addEventListener("change", (e) => {
    if (e.target.name !== "slip" || e.target.form?.id !== "soNew") return;
    const f = e.target.form;
    f.querySelector(".so-stake").hidden = !e.target.value;
    mountProof(f.querySelector(".so-proof-box"), (S.slips?.() || []).find((x) => x.id === e.target.value));
  });
  document.addEventListener("submit", (e) => { if (e.target.id === "soNew") { e.preventDefault(); return submitNew(e.target); } const f = e.target.closest("[data-so-cform]"); if (f) { e.preventDefault(); addComment(f.dataset.soCform, f); } });
  // signing in or out changes likes, "mine" and the Following tab
  // and unlocks or locks Social and the home page's live panel (in this tab too: account.js sends "pa-account")
  function accountChanged() {
    fresh();
    clearTimeout(rl.t); Object.assign(rl, { posts: null, at: 0, t: 0, gap: FAST, first: true, err: false }); rl.seen.clear();
    const box = railBox(); if (box) box.innerHTML = "";
    if (S.view() === "social") render();
    if (S.view() === "home") rail();
    S.changed();
  }
  addEventListener("storage", (e) => { if (e.key === "pa-account") accountChanged(); });
  addEventListener("pa-account", accountChanged);

  // ------------------------------------------------------------ the home page's live panel
  // Newest posts from everyone, like a stream's chat beside the page: on the right on a wide screen,
  // a row of cards to swipe on a phone. It checks for new posts every 15 seconds while people are
  // posting, slows to once a minute when it's quiet, and stops when the home page isn't on screen.
  const rl = { posts: null, seen: new Set(), at: 0, gap: 15000, t: 0, busy: false, err: false, first: true };
  const FAST = 15000, SLOW = 60000;
  const railBox = () => $("#homeView .hm-live");
  function rail() {
    const box = railBox();
    if (!box) return;
    box.hidden = !on;
    document.getElementById("homeView")?.classList.toggle("has-live", on);
    if (!on) return;
    if (!unlocked()) { clearTimeout(rl.t); rl.t = 0; return drawRail(); }
    if (!rl.busy && !rl.t && Date.now() - rl.at > rl.gap) pullRail();
    drawRail();
  }
  function tickRail() {
    clearTimeout(rl.t); rl.t = 0;
    if (S.view() === "home" && !document.hidden) rl.t = setTimeout(() => { rl.t = 0; pullRail(); }, rl.gap);
  }
  async function pullRail() {
    if (S.view() !== "home" || document.hidden || rl.busy || !unlocked()) return;
    rl.busy = true;
    try {
      const d = await api("/feed?mode=all"), fresh = d.posts.filter((p) => !rl.seen.has(p.id));
      rl.gap = fresh.length && !rl.first ? FAST : Math.min(Math.round(rl.gap * 1.5), SLOW);
      rl.newIds = rl.first ? new Set() : new Set(fresh.map((p) => p.id));
      fresh.forEach((p) => rl.seen.add(p.id));
      rl.posts = d.posts; rl.err = false; rl.first = false;
    } catch (_) { rl.err = true; rl.gap = SLOW; }
    rl.busy = false; rl.at = Date.now();
    drawRail(); tickRail();
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.view() === "home") rail(); });
  function railItem(p) {
    const hasSlip = p.legs.length > 0, price = !hasSlip ? null : p.odds != null ? { am: p.odds } : combined(p.legs);
    const legs = p.legs.slice(0, 3).map((l) => slipTitle(l)).join(" · ") + (p.legs.length > 3 ? ` · +${p.legs.length - 3} more` : "");
    const res = p.rank?.result, resTxt = res === "won" ? "Won" : res === "lost" ? "Lost" : res === "push" ? "Push" : "";
    return `<li class="lv-item${rl.newIds?.has(p.id) ? " is-new" : ""}"><a class="lv-a" href="#social" data-lv-post="${esc(p.id)}">${avatar(p.username, "so-av-sm")}<span class="lv-body">
      <span class="lv-top"><b>${esc(p.username)}</b><span class="lv-ago muted">${ago(p.at)}</span></span>${p.topic ? `<span class="lv-topic">#${esc(p.topic)}</span>` : ""}
      ${p.caption ? `<span class="lv-cap">${esc(p.caption)}</span>` : ""}
      ${hasSlip ? `<span class="lv-slip"><span class="lv-n">${p.legs.length}-leg${p.legs.length === 1 ? " bet" : " parlay"}</span>${price ? `<b class="mono">${fmtOdds(price.am)}</b>` : ""}${resTxt ? `<span class="pill ${res}">${resTxt}</span>` : ""}${p.tails ? `<span class="muted">${p.tails} tailing</span>` : ""}</span><span class="lv-legs">${esc(legs)}</span>` : ""}
    </span></a></li>`;
  }
  function drawRail() {
    const box = railBox();
    if (!box || box.hidden) return;
    const list = !unlocked() ? lockHTML("rail") : !rl.posts ? `<p class="lv-note muted">${rl.err ? "Couldn't load posts. Trying again soon." : "Loading…"}</p>`
      : !rl.posts.length ? `<p class="lv-note muted">No posts yet. <a href="#social">Be the first to share a parlay ›</a></p>`
      : `<ol class="lv-list">${rl.posts.map(railItem).join("")}</ol>`;
    if (!box.firstElementChild) box.innerHTML = `<div class="lv-head"><span class="live-dot" aria-hidden="true"></span><h2>Live from bettors</h2><a class="lv-all" href="#social">Social ›</a></div>
      <div class="lv-scroll" aria-live="off"></div><a class="btn btn-sm lv-post" href="#social">+ Share a parlay</a>`;
    const sc = box.querySelector(".lv-scroll");
    box.classList.toggle("is-locked", !unlocked());
    if (sc.dataset.html === list) return;
    const top = sc.scrollTop, left = sc.scrollLeft;
    sc.innerHTML = list; sc.dataset.html = list;
    sc.scrollTop = top; sc.scrollLeft = left;
  }
  // a post in the panel opens it in Social's Worldwide feed, scrolled to and highlighted
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-lv-post]");
    if (!a) return;
    const id = a.dataset.lvPost;
    if (!ui.lists.all?.posts.some((p) => p.id === id)) ui.lists.all = { posts: [...(rl.posts || [])], more: (rl.posts || []).length === 20 };
    ui.focus = id;
    setTimeout(() => { draw(); focusPost(); }, 0);   // the page may have switched to Social before this ran
  });
  function focusPost() {
    if (!ui.focus || S.view() !== "social" || ui.mode !== "all") return;
    const el = document.querySelector(`#socialView [data-post="${CSS.escape(ui.focus)}"]`);
    if (!el) return;
    const id = ui.focus;
    ui.focus = ""; ui.flash = id;   // kept through redraws until it fades
    el.classList.add("so-flash");
    requestAnimationFrame(() => el.scrollIntoView({ block: "center" }));
    setTimeout(() => { if (ui.flash === id) ui.flash = ""; document.querySelector(`#socialView [data-post="${CSS.escape(id)}"]`)?.classList.remove("so-flash"); }, 2200);
  }

  return { on, route, head, render, draw: () => { draw(); focusPost(); }, legs, post, refreshAll: fresh, rail };
};
