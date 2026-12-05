/* =====================================================================
   ADMIN — admin.html, for the site owner only. Sign-ups, active people,
   sign-ins and sign-outs, everyone's accounts, feedback and reports.
   The server (GET /admin in worker/odds-worker.js) answers only accounts
   whose Google email is in the Worker's ADMIN_EMAILS setting, so this page
   holds nothing secret and shows nothing to anyone else.
   Visitors who never sign in aren't here: see Cloudflare Web Analytics.
   ===================================================================== */
(function () {
  "use strict";
  const SITE = window.SITE || {}, API = SITE.accountApi || SITE.oddsApi || "";
  const $ = (q) => document.querySelector(q);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n = (v) => Number(v || 0).toLocaleString();
  const when = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const dayLabel = (d) => new Date(d + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" });
  function ago(ms) {
    if (!ms) return "never";
    const s = (Date.now() - ms) / 1000;
    return s < 120 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} hr ago` : s < 30 * 86400 ? `${Math.floor(s / 86400)} days ago` : new Date(ms).toLocaleDateString();
  }
  const who = (r) => (r.username ? esc(r.username) : r.name ? `${esc(r.name)} <span class="muted">(no username yet)</span>` : `<span class="muted">Someone</span>`);
  const KIND = { signup: "created an account", signin: "signed in", signout: "signed out", delete: "deleted their account" };
  const FB = { idea: "Idea", bug: "Problem", other: "Other" };
  let data = null;

  async function load() {
    const el = $("#admin");
    if (!API || !SITE.googleClientId) { el.innerHTML = `<p class="muted pad">Accounts aren't turned on for this site.</p>`; return; }
    if (!data) el.innerHTML = `<p class="muted pad">Loading…</p>`;
    let r, d = {};
    try { r = await fetch(API + "/admin", { credentials: "include" }); d = await r.json().catch(() => ({})); }
    catch (_) { el.innerHTML = `<p class="muted pad">Couldn't reach the server. Try again in a minute.</p>`; return; }
    if (r.status === 401) { data = null; el.innerHTML = `<div class="ad-msg card"><h2>Sign in first</h2><p class="muted">Use the Google account whose email is in ADMIN_EMAILS.</p><button type="button" class="btn btn-sm" data-acct="signin">Sign in</button></div>`; return; }
    if (r.status === 403) { data = null; el.innerHTML = `<div class="ad-msg card"><h2>This account isn't an admin</h2><p class="muted">In Cloudflare, open the bettorsdata-odds Worker › Settings › Variables and Secrets, and add a text variable named <b>ADMIN_EMAILS</b> set to your Google email. Then deploy and refresh this page.</p></div>`; return; }
    if (!r.ok) { el.innerHTML = `<p class="muted pad">${esc(d.error || "Something went wrong.")}</p>`; return; }
    data = d; draw();
  }

  // a single-series daily bar chart, with a hover readout and the same numbers as a table
  function bars(title, values, days, unit) {
    const max = Math.max(1, ...values), total = values.reduce((a, b) => a + b, 0);
    return `<figure class="card ad-chart"><figcaption><b>${esc(title)}</b><span class="muted">${n(total)} in 30 days</span></figcaption>
      <div class="ad-plot"><span class="ad-y mono">${n(max)}</span><span class="ad-y0 mono">0</span>
        <div class="ad-bars" role="img" aria-label="${esc(title)}, last 30 days, ${n(total)} in all">${values.map((v, i) => `<i style="height:${(v / max) * 100}%" data-tip="${esc(`${dayLabel(days[i])}: ${n(v)} ${unit}`)}"></i>`).join("")}</div></div>
      <div class="ad-x"><span>${dayLabel(days[0])}</span><span>Today</span></div>
      <details><summary>Show as a table</summary><table class="ad-t"><tbody>${values.map((v, i) => `<tr><td>${dayLabel(days[i])}</td><td class="mono">${n(v)}</td></tr>`).reverse().join("")}</tbody></table></details></figure>`;
  }
  const tile = (v, k, sub) => `<div class="card ad-tile"><b class="mono">${v}</b><span>${k}</span>${sub ? `<em>${sub}</em>` : ""}</div>`;

  function draw() {
    const d = data, t = d.totals, c = d.content;
    $("#adUpdated").textContent = "Updated " + new Date(d.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    $("#adRefresh").hidden = false;
    $("#admin").innerHTML = `
      <div class="ad-tiles">${tile(n(t.users), "accounts", `${n(t.ready)} finished setup`)}${tile(n(t.new1), "new today", `${n(t.new7)} this week · ${n(t.new30)} in 30 days`)}
        ${tile(n(t.act1), "active today", `${n(t.act7)} this week · ${n(t.act30)} in 30 days`)}${tile(n(t.saving), "saving to their account")}</div>
      <div class="ad-charts">${bars("New accounts per day", d.joins, d.days, "new")}${bars("People active per day", d.active, d.days, "active")}${bars("Sign-ins per day", d.signins, d.days, "sign-ins")}</div>

      <div class="ad-two">
        <section><h2 class="an-h">Recent activity</h2><div class="card ad-list">${d.events.length ? d.events.map((e) => `<div class="ad-ev ad-${esc(e.kind)}"><span class="ad-dot" aria-hidden="true"></span><span>${e.kind === "delete" ? "Someone deleted their account" : `${who(e)} ${KIND[e.kind] || esc(e.kind)}`}</span><time class="muted">${when(e.at)}</time></div>`).join("") : `<p class="muted pad">Nothing yet. Sign-ins show up here from now on.</p>`}</div></section>
        <section><h2 class="an-h">Social</h2><div class="ad-tiles ad-tiles-sm">${tile(n(c.posts), "posts", `${n(c.posts7)} this week`)}${tile(n(c.ranked), "ranked parlays")}${tile(n(c.tails), "tails")}${tile(n(c.comments), "comments")}${tile(n(c.chat || 0), "chat messages")}${tile(n(c.likes), "likes")}${tile(n(c.follows), "follows")}${tile(n(c.reports), "reports")}</div></section>
      </div>

      <h2 class="an-h">Feedback <span class="muted">${n(c.feedback)}</span></h2>
      <div class="card ad-list">${d.feedback.length ? d.feedback.map((f) => `<div class="ad-fb"><span class="pill ${f.kind === "bug" ? "lost" : f.kind === "idea" ? "won" : "push"}">${FB[f.kind] || esc(f.kind)}</span>
        <div><p>${esc(f.message)}</p><p class="muted small">${f.username ? esc(f.username) : "Not signed in"}${f.email ? ` · <a href="mailto:${esc(f.email)}">${esc(f.email)}</a>` : ""} · ${when(f.at)}</p></div></div>`).join("") : `<p class="muted pad">No feedback yet.</p>`}</div>

      <h2 class="an-h">Reports <span class="muted">${n(c.reports)}</span></h2>
      <div class="card ad-list">${d.reports.length ? d.reports.map((r) => `<div class="ad-fb"><span class="pill lost">${r.comment_id ? "Comment" : "Post"}</span>
        <div><p>${r.chat_id ? (r.comment != null ? `Chat “${esc(r.comment)}” by ${esc(r.comment_by)} <span class="muted small">${esc(r.chat_room || "")}</span>` : `<span class="muted">Chat message since deleted</span>`) : r.comment_id ? (r.comment != null ? `“${esc(r.comment)}” by ${esc(r.comment_by)}` : `<span class="muted">Comment since deleted</span>`) : r.post_name != null ? `Post “${esc(r.post_name)}” by <a href="index.html#u/${esc(r.post_by)}">${esc(r.post_by)}</a>` : `<span class="muted">Post since taken down</span>`}</p>
        <p class="muted small">Reported by ${esc(r.reporter)}${r.reason ? `: ${esc(r.reason)}` : ""} · ${when(r.at)}</p></div></div>`).join("") : `<p class="muted pad">No reports.</p>`}</div>

      <h2 class="an-h">Accounts <span class="muted">newest first</span></h2>
      <div class="card ad-people"><table class="ad-t"><thead><tr><th>Account</th><th>Joined</th><th>Last seen</th><th>Days active</th><th>Posts</th></tr></thead>
        <tbody>${d.people.map((p) => `<tr><td>${p.username ? `<a href="index.html#u/${esc(p.username)}">${esc(p.username)}</a>${p.flag ? ` <span class="pill lost" title="Breaks the username rules. Rename it in D1: UPDATE users SET username = 'new_name' WHERE username = '${esc(p.username)}'">Name not allowed</span>` : ""}` : `${esc(p.name || "Someone")} <span class="muted">(no username yet)</span>`}</td><td>${new Date(p.created_at).toLocaleDateString()}</td><td>${ago(p.seen_at)}</td><td class="mono">${n(p.days)}</td><td class="mono">${n(p.posts)}</td></tr>`).join("")}</tbody></table></div>

      <p class="muted small ad-note">This page counts signed-in accounts. For everyone who visits, signed in or not (visits, pages, where they come from), use Cloudflare Web Analytics. Days active and sign-ins start counting from when this page was added.</p>`;
  }

  // hover readout for the bars
  const tip = $("#adTip");
  document.addEventListener("pointermove", (e) => {
    const b = e.target.closest?.(".ad-bars i");
    if (!b) { tip.hidden = true; return; }
    tip.textContent = b.dataset.tip; tip.hidden = false;
    const r = b.getBoundingClientRect();
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + "px";
    tip.style.top = r.top - tip.offsetHeight - 8 + "px";
  });
  document.addEventListener("click", (e) => { if (e.target.closest("#adRefresh")) load(); });
  // signing in or out on this page
  addEventListener("storage", (e) => { if (e.key === "pa-account") load(); });
  const poll = () => { const u = window.PAAccount?.user?.()?.username || ""; if (u !== poll.u) { poll.u = u; load(); } };
  poll.u = null;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { poll(); setInterval(poll, 1500); });
  else { poll(); setInterval(poll, 1500); }
})();
