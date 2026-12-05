/* =====================================================================
   MONEY — what you've really bet: profit and loss, by day, book, sport and type.
   Bets come from three places: parlays marked as placed, bets typed in, and a
   bet history file (CSV) from a sportsbook or another tracker.
   Saved in this browser, and in the person's BettorsData account when signed in
   (account.js). There is no sportsbook account sync: that needs a paid service,
   and this page must never ask for a sportsbook login.
   ===================================================================== */
window.PAMoney = function (S) {
  "use strict";
  const { $, esc, store, uid, ymdLocal, fmtOdds, toDec, parseOddsInput, toast, nav } = S;
  const KEY = "pa-money:v1";
  const BOOKS = [
    ["DraftKings", "https://sportsbook.draftkings.com/"], ["FanDuel", "https://sportsbook.fanduel.com/"], ["BetMGM", "https://sports.betmgm.com/"], ["Caesars", "https://sportsbook.caesars.com/"],
    ["BetRivers", "https://www.betrivers.com/"], ["Fanatics", "https://sportsbook.fanatics.com/"], ["bet365", "https://www.bet365.com/"], ["PrizePicks", "https://app.prizepicks.com/"], ["Underdog", "https://underdogfantasy.com/"], ["Other", ""],
  ];
  // how a parlay gets from here to each app. Anything not listed: copy the legs and add them there
  const SEND = { DraftKings: ["Tries to load all your picks", 2], FanDuel: ["Tries to load all your picks", 2], BetMGM: ["Opens one pick at a time", 1], BetRivers: ["Opens the game, then add your picks", 1] };
  const RES = { open: "Open", won: "Won", lost: "Lost", push: "Push", cashout: "Cashed out" };
  const cents = (n) => Math.round(n * 100) / 100;
  const usd = (n, d = 2) => "$" + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const net = (n, d) => (cents(n) > 0 ? "+" : cents(n) < 0 ? "–" : "") + usd(n, d);
  const cls = (n) => (cents(n) > 0 ? "up" : cents(n) < 0 ? "down" : "");
  const amt = (v) => { const s = String(v ?? "").trim(), n = parseFloat(s.replace(/[^0-9.\-]/g, "")); return isFinite(n) ? (/^\(.*\)$/.test(s) ? -Math.abs(n) : n) : null; };
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d + "T12:00:00"));
  const dayTxt = (d, o) => new Date(d + "T12:00:00").toLocaleDateString([], o || { month: "short", day: "numeric", year: "numeric" });

  // ------------------------------------------------------------ saved data
  const clean = (b) => {
    if (!b || !isDay(b.at) || !(Number(b.stake) > 0)) return null;
    return { id: String(b.id || uid()), at: b.at, book: String(b.book || "Other").slice(0, 40), desc: String(b.desc || "Bet").slice(0, 300), sport: String(b.sport || "").slice(0, 30), type: String(b.type || "Straight").slice(0, 30),
      stake: cents(Number(b.stake)), odds: Number.isFinite(b.odds) && Math.abs(b.odds) >= 100 ? b.odds : null, result: RES[b.result] ? b.result : "open", ret: Number.isFinite(b.ret) && b.ret >= 0 ? cents(b.ret) : null, free: !!b.free };
  };
  let data = (() => {
    let d = {};
    try { d = JSON.parse(store.get(KEY)) || {}; } catch (_) {}
    return { bets: (Array.isArray(d.bets) ? d.bets : []).map(clean).filter(Boolean), cash: (Array.isArray(d.cash) ? d.cash : []).filter((c) => c && isDay(c.at) && c.amt > 0 && /^(in|out)$/.test(c.kind)), limit: Number(d.limit) > 0 ? Number(d.limit) : 0, apps: (Array.isArray(d.apps) ? d.apps : []).filter((a) => BOOKS.some(([n]) => n === a)) };
  })();
  const save = () => store.set(KEY, JSON.stringify(data));

  // money back on a bet: a free bet pays the winnings but not the stake
  function returned(b) {
    if (b.result === "open" || b.result === "lost") return 0;
    if (b.ret != null) return b.ret;
    if (b.result === "push") return b.free ? 0 : b.stake;
    if (b.result === "won" && b.odds != null) return b.stake * (toDec(b.odds) - (b.free ? 1 : 0));
    return null;   // won or cashed out with no amount: can't be counted
  }
  const cost = (b) => (b.free ? 0 : b.stake);
  const pl = (b) => { const r = returned(b); return b.result === "open" || r == null ? null : r - cost(b); };
  // a parlay marked as placed, read live so its result and odds stay current
  function fromSlip(sl) {
    const r = S.slipResult(sl), c = S.slipPrice(sl), sports = [...new Set(sl.legs.map((l) => l.sportLabel || ""))];
    return { id: "s:" + sl.id, slip: sl, at: sl.placed.at, book: sl.placed.book, desc: sl.legs.map(S.slipTitle).join(", "), sport: sports.length > 1 ? "Several" : sports[0] || "", type: sl.legs.length > 1 ? "Parlay" : sl.legs[0]?.market === "prop" ? "Player prop" : "Straight", stake: sl.stake, odds: c?.am ?? null, result: r, ret: null, free: !!sl.placed.free };
  }
  const all = () => [...S.slips().filter((sl) => sl.placed && sl.legs.length).map(fromSlip), ...data.bets].sort((a, b) => b.at.localeCompare(a.at));
  // deleting a placed parlay keeps its bet here; returns a way to take it back out
  function keep(sl) {
    const { slip, ...b } = fromSlip(sl), rec = clean({ ...b, id: uid() });
    if (!rec) return () => {};
    data.bets.push(rec); save();
    return () => { data.bets = data.bets.filter((x) => x !== rec); save(); };
  }

  // ------------------------------------------------------------ totals
  const ui = { tab: "overview", span: "month", cal: ymdLocal().slice(0, 7), book: "", q: "", n: 40 };
  const SPANS = [["week", "7 days"], ["month", "This month"], ["year", "This year"], ["all", "All time"]];
  function since(span) {
    const t = ymdLocal();
    if (span === "week") { const d = new Date(); d.setDate(d.getDate() - 6); return ymdLocal(d); }
    return span === "month" ? t.slice(0, 7) + "-01" : span === "year" ? t.slice(0, 4) + "-01-01" : "";
  }
  function totals(list) {
    const t = { n: list.length, staked: 0, back: 0, net: 0, w: 0, l: 0, p: 0, open: 0, risk: 0, blank: 0, done: 0 };
    list.forEach((b) => {
      if (b.result === "open") { t.open++; t.risk += cost(b); return; }
      const x = pl(b);
      if (b.result === "won") t.w++; else if (b.result === "lost") t.l++; else t.p++;
      if (x == null) { t.blank++; return; }
      t.done++; t.staked += cost(b); t.back += returned(b); t.net += x;
    });
    return t;
  }
  const byDay = (list) => { const m = new Map(); list.forEach((b) => { const x = pl(b); if (x != null) m.set(b.at, (m.get(b.at) || 0) + x); }); return m; };
  const group = (list, k) => { const m = new Map(); list.forEach((b) => { const g = b[k] || "Not set"; (m.get(g) || m.set(g, []).get(g)).push(b); }); return [...m].map(([name, l]) => ({ name, ...totals(l) })).filter((x) => x.done).sort((a, b) => b.staked - a.staked); };

  // ------------------------------------------------------------ chart: running profit, one point per day with a settled bet
  let pts = [];
  function chart(list) {
    const days = [...byDay(list)].sort((a, b) => a[0].localeCompare(b[0]));
    if (!days.length) return "";
    let run = 0;
    const t = (d) => +new Date(d + "T12:00:00");
    const first = new Date(t(days[0][0]) - 864e5);
    const series = [{ d: ymdLocal(first), day: 0, v: 0 }, ...days.map(([d, x]) => ({ d, day: x, v: (run += x) }))];
    const W = 1000, H = 240, lo = Math.min(0, ...series.map((p) => p.v)), hi = Math.max(0, ...series.map((p) => p.v)), pad = (hi - lo || 1) * 0.08;
    const t0 = t(series[0].d), t1 = t(series[series.length - 1].d);
    const x = (d) => ((t(d) - t0) / (t1 - t0 || 1)) * W, y = (v) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H;
    pts = series.map((p) => ({ ...p, px: x(p.d) / W, py: y(p.v) / H }));
    const step = [1, 2, 5].flatMap((m) => [0, 1, 2, 3, 4, 5].map((e) => m * 10 ** e)).sort((a, b) => a - b).find((s) => (hi - lo) / s <= 4) || hi - lo;
    const ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(v);
    const end = pts[pts.length - 1], line = series.map((p) => `${x(p.d).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
    return `<div class="card mn-chart"><h2>Running profit</h2><div class="mn-plot" tabindex="0" role="img" aria-label="Running profit from ${esc(dayTxt(days[0][0]))} to ${esc(dayTxt(end.d))}, ending at ${net(end.v)}">
      ${ticks.map((v) => `<span class="mn-tick ${Math.abs(v) < 1e-9 ? "zero" : ""}" style="top:${(y(v) / H) * 100}%"><em class="mono">${v < 0 ? "–" : ""}${usd(v, 0)}</em></span>`).join("")}
      <div class="mn-area"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${line}" vector-effect="non-scaling-stroke"/></svg>
      <i class="mn-end" style="left:100%;top:${end.py * 100}%"></i><i class="mn-cross" hidden></i><i class="mn-dot" hidden></i><div class="mn-tip" hidden></div></div></div>
      <div class="mn-x"><span>${esc(dayTxt(days[0][0], { month: "short", day: "numeric" }))}</span><span>${esc(dayTxt(end.d, { month: "short", day: "numeric" }))}</span></div></div>`;
  }
  function tip(i) {
    const a = $(".mn-area"), p = pts[i];
    if (!a || !p) return;
    const [c, d, t] = [".mn-cross", ".mn-dot", ".mn-tip"].map((q) => a.querySelector(q));
    [c, d, t].forEach((e) => (e.hidden = false));
    c.style.left = d.style.left = t.style.left = p.px * 100 + "%"; d.style.top = p.py * 100 + "%";
    t.style.transform = `translateX(${p.px > 0.75 ? "-104%" : p.px < 0.25 ? "4%" : "-50%"})`;
    t.innerHTML = `<b class="mono">${net(p.v)}</b><span>${i ? `${net(p.day)} on ${esc(dayTxt(p.d, { month: "short", day: "numeric" }))}` : "Start"}</span>`;
    a.dataset.i = i;
  }
  const untip = () => document.querySelectorAll(".mn-cross,.mn-dot,.mn-tip").forEach((e) => (e.hidden = true));
  document.addEventListener("pointermove", (e) => {
    const p = e.target.closest?.(".mn-plot");
    if (!p) return pts.length && untip();
    const r = p.querySelector(".mn-area").getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    tip(pts.reduce((m, x, i) => (Math.abs(x.px - f) < Math.abs(pts[m].px - f) ? i : m), 0));
  });

  // ------------------------------------------------------------ views
  const mark = (b) => `<span class="bk" aria-hidden="true">${esc(b.replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase())}${esc((b.match(/[A-Z0-9]/g) || [])[1] || "")}</span>`;
  const btns = `<div class="mn-btns"><button type="button" class="btn btn-sm" data-mn="add">+ Add bet</button><button type="button" class="btn btn-ghost btn-sm" data-mn="import">Import a file</button></div>`;
  function overview() {
    const every = all(), from = since(ui.span), list = every.filter((b) => b.at >= from), t = totals(list);
    if (!every.length) return `<div class="track-empty"><h2>No bets logged yet</h2><p class="muted">Mark a parlay as placed, add a bet, or import your bet history.</p>${btns}</div>`;
    const spans = `<div class="mn-top"><div class="stat-chips" role="group" aria-label="Dates">${SPANS.map(([k, l]) => `<button type="button" class="chip-btn" data-mn-span="${k}" aria-pressed="${ui.span === k}">${l}</button>`).join("")}</div>${btns}</div>`;
    const box = (v, k) => `<div class="card"><b class="mono">${v}</b><span>${k}</span></div>`;
    const tile = `<div class="mn-hero card"><span>Profit, ${esc(SPANS.find(([k]) => k === ui.span)[1].toLowerCase())}</span><b class="mono ${cls(t.net)}">${net(t.net)}</b>${t.staked ? `<em>${net(t.net / t.staked * 100, 1).replace("$", "")}% return on ${usd(t.staked)} bet</em>` : ""}</div>
      <div class="an-nums">${box(usd(t.staked), "bet and settled")}${box(usd(t.back), "paid back")}${box(`${t.w}–${t.l}${t.p ? `–${t.p}` : ""}`, t.p ? "won, lost, other" : "won and lost")}${box(usd(t.risk), `riding on ${t.open} open ${t.open === 1 ? "bet" : "bets"}`)}</div>
      ${t.blank ? `<p class="muted small">${t.blank} won ${t.blank === 1 ? "bet has" : "bets have"} no odds or payout, so ${t.blank === 1 ? "it isn't" : "they aren't"} in the profit. <a class="link-btn" href="#money/bets">Fix in Bets</a></p>` : ""}`;
    const table = (title, k) => { const g = group(list, k); return g.length ? `<div class="card mn-group"><h2>${title}</h2><table><thead><tr><th></th><th>Record</th><th>Bet</th><th>Profit</th></tr></thead><tbody>${g.map((x) => `<tr><td>${esc(x.name)}</td><td class="mono">${x.w}–${x.l}${x.p ? `–${x.p}` : ""}</td><td class="mono">${usd(x.staked)}</td><td class="mono ${cls(x.net)}">${net(x.net)}</td></tr>`).join("")}</tbody></table></div>` : ""; };
    return spans + tile + budget(every) + chart(list) + calendar(every) + `<div class="mn-groups">${table("By sportsbook", "book")}${table("By sport", "sport")}${table("By bet type", "type")}</div>`;
  }
  function budget(every) {
    const m = ymdLocal().slice(0, 7), t = totals(every.filter((b) => b.at.startsWith(m))), down = Math.max(0, -t.net), pct = data.limit ? Math.min(100, (down / data.limit) * 100) : 0;
    return `<div class="card mn-budget"><div><b>Monthly loss limit</b><span>${data.limit ? (down >= data.limit ? `You're down ${usd(down)}, past your ${usd(data.limit, 0)} limit. Time to stop for the month.` : `Down ${usd(down)} of ${usd(data.limit, 0)} this month${t.risk ? `, with ${usd(t.risk)} still riding` : ""}.`) : "Pick the most you're willing to lose in a month."}</span></div>
      ${data.limit ? `<span class="mn-bar ${pct >= 100 ? "bad" : pct >= 75 ? "warn" : ""}"><i style="width:${pct}%"></i></span>` : ""}<button type="button" class="link-btn" data-mn="limit">${data.limit ? "Change" : "Set a limit"}</button></div>`;
  }
  function calendar(every) {
    const [y, m] = ui.cal.split("-").map(Number), by = byDay(every), n = new Date(y, m, 0).getDate(), lead = new Date(y, m - 1, 1).getDay();
    const cells = Array.from({ length: n }, (_, i) => { const d = `${ui.cal}-${String(i + 1).padStart(2, "0")}`, v = by.get(d); return `<span class="cal-d ${v == null ? "" : cls(v) || "even"} ${d === ymdLocal() ? "today" : ""}"><em>${i + 1}</em>${v == null ? "" : `<b class="mono">${net(v, Math.abs(v) >= 100 ? 0 : 2)}</b>`}</span>`; });
    const tot = [...by].filter(([d]) => d.startsWith(ui.cal)).reduce((t, [, v]) => t + v, 0);
    return `<div class="card mn-cal"><div class="cal-head"><button type="button" class="icon-btn" data-mn-cal="-1" aria-label="Previous month">‹</button><h2>${esc(new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" }))} <span class="mono ${cls(tot)}">${net(tot)}</span></h2><button type="button" class="icon-btn" data-mn-cal="1" aria-label="Next month" ${ui.cal >= ymdLocal().slice(0, 7) ? "disabled" : ""}>›</button></div>
      <div class="cal-grid">${["S", "M", "T", "W", "T", "F", "S"].map((d) => `<i aria-hidden="true">${d}</i>`).join("")}${"<span></span>".repeat(lead)}${cells.join("")}</div></div>`;
  }
  function betRows() {
    const q = ui.q.trim().toLowerCase(), list = all().filter((b) => (!ui.book || b.book === ui.book) && (!q || `${b.desc} ${b.sport} ${b.type} ${b.book}`.toLowerCase().includes(q)));
    if (!list.length) return `<p class="muted pad center">No bets match.</p>`;
    return `<div class="card mn-list">${list.slice(0, ui.n).map((b) => { const x = pl(b); return `<div class="mn-bet">${mark(b.book)}<span class="mn-what"><b>${esc(b.desc)}</b><span>${esc([dayTxt(b.at, { month: "short", day: "numeric" }), b.book, b.sport, b.type].filter(Boolean).join(" · "))}</span></span>
      <span class="mn-amt"><b class="mono ${x == null ? "" : cls(x)}">${x == null ? (b.result === "open" ? "Open" : "No payout") : net(x)}</b><span class="mono">${usd(b.stake)}${b.free ? " free" : ""}${b.odds != null ? ` at ${fmtOdds(b.odds)}` : ""}</span></span>
      ${b.slip ? `<a class="link-btn" href="#parlays${b.slip.done ? "/history" : ""}">View</a>` : `<button type="button" class="link-btn" data-mn-edit="${esc(b.id)}">Edit</button>`}</div>`; }).join("")}</div>${list.length > ui.n ? `<button type="button" class="btn btn-ghost btn-sm more-btn" data-mn="more">Show more</button>` : ""}`;
  }
  function betsHTML() {
    const every = all(), books = [...new Set(every.map((b) => b.book))];
    return `<div class="mn-top"><div class="mn-find"><input class="input" id="mnSearch" type="search" placeholder="Find a bet" value="${esc(ui.q)}" autocomplete="off"><select class="input" id="mnBook" aria-label="Sportsbook"><option value="">All sportsbooks</option>${books.map((b) => `<option ${b === ui.book ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>${btns}</div>
      ${every.length ? `<div id="mnRows">${betRows()}</div><p class="mn-file"><button type="button" class="link-btn" data-mn="export">Download all bets as a file</button></p>` : `<p class="muted pad center">No bets logged yet.</p>`}`;
  }
  function accounts() {
    const every = all(), used = [...every.map((b) => b.book), ...data.cash.map((c) => c.book)], names = [...new Set([...data.apps, ...used])], rest = BOOKS.map((b) => b[0]).filter((n) => n !== "Other" && !names.includes(n));
    const how = (k, v, lvl) => `<li><span>${k}</span><b class="lv${lvl}">${v}</b></li>`;
    return `<div class="mn-apps"><div class="an-hrow mn-first"><h2 class="an-h">My betting apps</h2><span class="muted">Add the apps you use. No passwords needed.</span></div>
      ${names.length ? `<div class="mn-books">${names.map((name) => {
        const list = every.filter((b) => b.book === name), t = totals(list), cash = data.cash.filter((c) => c.book === name), dep = cash.reduce((x, c) => x + (c.kind === "in" ? c.amt : -c.amt), 0), url = BOOKS.find((b) => b[0] === name)?.[1], send = SEND[name] || ["Copy your picks, then add them there", 1];
        return `<article class="card mn-book"><h3>${mark(name)}<span>${esc(name)}</span>${data.apps.includes(name) && !used.includes(name) ? `<button type="button" class="link-btn" data-mn-app="${esc(name)}">Remove</button>` : ""}</h3>
          <ul class="mn-how">${how("Send a parlay there", ...send)}${how("Copy a slip from it", "From a screenshot", 2)}${how("Track your bets", "Log them or import a file", 1)}</ul>
          ${list.length || cash.length ? `<dl>${cash.length ? `<div><dt>Balance</dt><dd class="mono">${dep + t.net - t.risk < 0 ? "–" : ""}${usd(dep + t.net - t.risk)}</dd></div>` : ""}<div><dt>Profit</dt><dd class="mono ${cls(t.net)}">${net(t.net)}</dd></div><div><dt>Bets</dt><dd class="mono">${t.n}</dd></div></dl>` : ""}
          <div class="mn-bkbtns"><button type="button" class="btn btn-sm" data-slip-in>Copy a slip in</button>${url ? `<a class="btn btn-ghost btn-sm" href="${url}" target="_blank" rel="noopener">Open app ↗</a>` : ""}</div>
          <div class="mn-bkbtns"><button type="button" class="link-btn" data-mn="import" data-book="${esc(name)}">Import bets</button><button type="button" class="link-btn" data-mn="cash" data-book="${esc(name)}">Deposit or withdrawal</button></div></article>`;
      }).join("")}</div>` : ""}
      ${rest.length ? `<div class="mn-add">${rest.map((n) => `<button type="button" class="card" data-mn-app="${esc(n)}">${mark(n)}<b>${esc(n)}</b><span>+ Add</span></button>`).join("")}</div>` : ""}</div>
      <p class="muted small mn-note">Adding an app doesn't log you in to it, and bets don't sync by themselves yet. Never type a sportsbook password into this site.</p>
      ${data.cash.length ? `<h2 class="an-h">Deposits and withdrawals</h2><div class="card mn-list">${[...data.cash].sort((a, b) => b.at.localeCompare(a.at)).map((c) => `<div class="mn-bet">${mark(c.book)}<span class="mn-what"><b>${c.kind === "in" ? "Deposit" : "Withdrawal"}</b><span>${esc(dayTxt(c.at))} · ${esc(c.book)}</span></span><span class="mn-amt"><b class="mono">${usd(c.amt)}</b></span><button type="button" class="link-btn danger-link" data-mn-uncash="${esc(c.id)}">Delete</button></div>`).join("")}</div>` : ""}
      <h2 class="an-h">Move or back up my data</h2><div class="card mn-move"><p>${moveNote()}</p><div class="mn-btns"><button type="button" class="btn btn-sm" data-mn="backup">Save a file</button><label class="btn btn-ghost btn-sm si-file">Load a file<input type="file" id="mnRestore" accept=".json,application/json"></label></div></div>`;
  }
  function moveNote() {
    const A = window.PAAccount, u = A?.user();
    if (u) return `Your parlays, bets and dashboards are saved to your account, ${esc(u.username)}, and show up wherever you sign in. You can also keep a copy in a file.`;
    return `Your parlays, bets and dashboards are saved in this browser only. ${A?.on ? '<button type="button" class="link-btn" data-acct="signin">Sign in</button> to keep them on every device, or save' : "Save"} them to a file, then load that file on another device or web address.`;
  }
  const TABS = [["overview", "Overview"], ["bets", "Bets"], ["accounts", "My apps"]];
  const render = () => { if (S.view() === "money") $("#moneyView").innerHTML = ui.tab === "bets" ? betsHTML() : ui.tab === "accounts" ? accounts() : overview(); };
  const head = () => `<div class="ph-row"><h1 class="h-page">Money</h1></div><div class="head-row"><div class="seg" role="tablist" aria-label="Money">${TABS.map(([k, l]) => `<button type="button" role="tab" data-mn-tab="${k}" aria-selected="${ui.tab === k}">${l}</button>`).join("")}</div></div>`;
  function route(h) { const m = h.match(/^#money(?:\/(bets|accounts))?$/); if (m) ui.tab = m[1] || "overview"; return !!m; }

  // ------------------------------------------------------------ forms (one dialog, filled per job)
  const dlg = document.createElement("dialog");
  dlg.className = "mn-dlg";
  document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  function form(title, body, submit, okText, onOpen) {
    dlg.innerHTML = `<form method="dialog" novalidate><header><h2>${esc(title)}</h2><button type="button" class="x" data-mn-close aria-label="Close">×</button></header><div class="mn-fields">${body}</div><p class="mn-err" role="alert"></p><footer><button type="button" class="btn btn-ghost btn-sm" data-mn-close>Cancel</button>${okText ? `<button type="submit" class="btn btn-sm">${okText}</button>` : ""}</footer></form>`;
    const f = dlg.querySelector("form"), err = (m) => { f.querySelector(".mn-err").textContent = m; };
    f.onsubmit = (e) => { e.preventDefault(); const m = submit(Object.fromEntries(new FormData(f)), f); if (m) err(m); else { dlg.close(); } };
    dlg.showModal();
    onOpen?.(f);
  }
  const fld = (l, inner, wide) => `<label class="fld ${wide ? "wide" : ""}"><span>${l}</span>${inner}</label>`;
  const bookSel = (v, name = "book") => { const o = [...new Set([...BOOKS.map((b) => b[0]), v].filter(Boolean))]; return `<select class="input" name="${name}">${o.map((b) => `<option ${b === v ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>`; };
  const inp = (name, v, ph = "", extra = "") => `<input class="input" name="${name}" value="${esc(v ?? "")}" placeholder="${ph}" autocomplete="off" ${extra}>`;
  const lastBook = () => store.get("pa-book") || data.apps[0] || "DraftKings";
  function betForm(b) {
    const types = ["Straight", "Parlay", "Player prop", "Same game parlay", "Teaser", "Futures"], sports = S.SPORTS.map((s) => s.label);
    const opts = (a, v) => [...new Set([...a, v].filter((x) => x != null && x !== ""))].map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("");
    form(b ? "Edit bet" : "Add a bet", `${fld("What did you bet on?", inp("desc", b?.desc, "Nuggets -4.5"), true)}${fld("Sportsbook", bookSel(b?.book || lastBook()))}${fld("Date placed", inp("at", b?.at || ymdLocal(), "", `type="date" max="${ymdLocal()}"`))}${fld("Sport", `<select class="input" name="sport"><option value="">Not set</option>${opts(sports, b?.sport)}</select>`)}${fld("Type", `<select class="input" name="type">${opts(types, b?.type || "Straight")}</select>`)}
      ${fld("Amount bet", inp("stake", b?.stake, "10", 'inputmode="decimal"'))}${fld("Odds", inp("odds", fmtOdds(b?.odds), "-110"))}${fld("Result", `<select class="input" name="result">${Object.entries(RES).map(([k, l]) => `<option value="${k}" ${k === (b?.result || "open") ? "selected" : ""}>${l}</option>`).join("")}</select>`)}${fld("Total paid back, if it differs", inp("ret", b?.ret, "From the odds", 'inputmode="decimal"'))}
      <label class="mn-check wide"><input type="checkbox" name="free" ${b?.free ? "checked" : ""}> Free or bonus bet</label>${b ? `<button type="button" class="link-btn danger-link wide" data-mn-del="${esc(b.id)}">Delete this bet</button>` : ""}`, (v) => {
      const stake = amt(v.stake), odds = v.odds.trim() ? parseOddsInput(v.odds) : null, ret = v.ret.trim() ? amt(v.ret) : null;
      if (!v.desc.trim()) return "Say what the bet was.";
      if (!isDay(v.at)) return "Pick the date you placed it.";
      if (!(stake > 0)) return "Enter the amount you bet.";
      if (v.odds.trim() && odds == null) return "Odds should look like -110 or +150.";
      if (v.ret.trim() && !(ret >= 0)) return "The amount paid back should be a number.";
      if (v.result === "cashout" && ret == null) return "Enter how much the cash out paid.";
      if (v.result === "won" && ret == null && odds == null) return "Enter the odds or the total paid back.";
      const rec = clean({ id: b?.id, at: v.at, book: v.book, desc: v.desc.trim(), sport: v.sport, type: v.type, stake, odds, result: v.result, ret: /open|lost/.test(v.result) ? null : ret, free: !!v.free });
      data.bets = b ? data.bets.map((x) => (x.id === b.id ? rec : x)) : [...data.bets, rec];
      store.set("pa-book", v.book); save(); render(); toast(b ? "Bet updated" : "Bet added");
    }, b ? "Save" : "Add bet");
  }
  const cashForm = (book) => form("Deposit or withdrawal", `${fld("Sportsbook", bookSel(book))}${fld("Kind", `<select class="input" name="kind"><option value="in">Deposit</option><option value="out">Withdrawal</option></select>`)}${fld("Amount", inp("amt", "", "50", 'inputmode="decimal"'))}${fld("Date", inp("at", ymdLocal(), "", `type="date" max="${ymdLocal()}"`))}`, (v) => {
    const a = amt(v.amt);
    if (!(a > 0)) return "Enter an amount.";
    if (!isDay(v.at)) return "Pick a date.";
    data.cash.push({ id: uid(), at: v.at, book: v.book, kind: v.kind, amt: cents(a) }); save(); render(); toast("Saved");
  }, "Save");
  const limitForm = () => form("Monthly loss limit", fld("Most you're willing to lose in a month. Leave it empty for no limit.", inp("limit", data.limit || "", "100", 'inputmode="decimal"'), true), (v) => {
    const a = v.limit.trim() ? amt(v.limit) : 0;
    if (a == null || a < 0) return "Enter a dollar amount.";
    data.limit = a; save(); render();
  }, "Save");

  // ---- "Place it": open the bet at a sportsbook, then log it
  function placeForm(sl) {
    const p = sl.placed, c = S.combined(sl.legs);
    // DraftKings takes several picks in one link, joined with +
    const exact = sl.legs.map(S.dkLink).filter((k) => k?.exact), ids = exact.map((k) => new URL(k.url).searchParams.get("outcomes")).filter(Boolean);
    const all = exact.length > 1 && ids.length === exact.length ? `${exact[0].url.split("?")[0]}?outcomes=${ids.join("+")}` : "";
    const text = `${sl.legs.map((l) => `${S.slipTitle(l)} (${l.matchup || l.sportLabel}${l.odds != null ? `, ${fmtOdds(l.odds)}` : ""})`).join("\n")}`;
    form(p ? "Placed bet" : "Place this parlay", `<div class="wide mn-step"><b>1. Open it at your sportsbook</b>
        <ul class="mn-legs">${sl.legs.map((l) => { const k = S.dkLink(l); return `<li><span>${esc(S.slipTitle(l))}</span>${k ? `<a class="link-btn" href="${esc(k.url)}" target="_blank" rel="noopener">${k.exact ? "DraftKings" : "Game on DraftKings"} ↗</a>` : ""}</li>`; }).join("")}</ul>
        <div class="mn-bkbtns">${all ? `<a class="btn btn-ghost btn-sm" href="${esc(all)}" target="_blank" rel="noopener">Try all ${exact.length} on DraftKings ↗</a>` : ""}<button type="button" class="link-btn" data-mn-copy>Copy the legs</button>${(data.apps.length ? BOOKS.filter(([n]) => data.apps.includes(n)) : BOOKS.slice(1, 5)).map(([n, u]) => `<a class="link-btn" href="${u}" target="_blank" rel="noopener">${n} ↗</a>`).join("")}</div></div>
      <div class="wide mn-step"><b>2. Log it once it's placed</b></div>
      ${fld("Sportsbook", bookSel(p?.book || lastBook()))}${fld("Date placed", inp("at", p?.at || ymdLocal(), "", `type="date" max="${ymdLocal()}"`))}${fld("Amount bet", inp("stake", sl.stake, "10", 'inputmode="decimal"'))}${fld("Odds you got", inp("odds", fmtOdds(p?.odds ?? c?.am), "+250"))}
      <label class="mn-check wide"><input type="checkbox" name="free" ${p?.free ? "checked" : ""}> Free or bonus bet</label>${p ? `<button type="button" class="link-btn danger-link wide" data-mn-unplace="${esc(sl.id)}">I didn't place this</button>` : ""}`, (v) => {
      const stake = amt(v.stake), odds = v.odds.trim() ? parseOddsInput(v.odds) : null;
      if (!(stake > 0)) return "Enter the amount you bet.";
      if (!isDay(v.at)) return "Pick the date you placed it.";
      if (odds == null) return "Enter the odds you got, like +250.";
      sl.stake = cents(stake); sl.placed = { book: v.book, at: v.at, odds: odds !== c?.am ? odds : null, free: !!v.free };
      store.set("pa-book", v.book); S.changed(); toast(p ? "Updated" : "Logged in Money");
    }, p ? "Save" : "I placed it", (f) => {
      // each sportsbook's link for each leg, when our odds server has them
      Promise.all(sl.legs.map((l) => S.legLinks(l).catch(() => []))).then((all) => {
        if (!f.isConnected) return;
        const lis = f.querySelectorAll(".mn-legs li");
        const mine = (x) => data.apps.includes(x.name);
        all.forEach((every, i) => {
          const links = every.some(mine) ? every.filter(mine) : every;   // only the apps you use, when you've said which
          if (!links.length) return;
          if (every.some((x) => x.book === "draftkings")) lis[i].querySelector(":scope > a")?.remove();   // a link to the bet beats a link to the game
          lis[i].insertAdjacentHTML("beforeend", `<span class="mn-more">${links.slice(0, 5).map((x) => `<a class="link-btn" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)} ${fmtOdds(x.price)} ↗</a>`).join("")}</span>`);
        });
        const box = f.querySelector(".mn-bkbtns"), one = (book, join) => { const u = all.map((l) => l.find((x) => x.book === book)?.url); return u.every(Boolean) ? join(u) : ""; };
        const dk = one("draftkings", S.draftkingsAll), fd = one("fanduel", S.fanduelAll), btn = (u, n) => `<a class="btn btn-ghost btn-sm" href="${esc(u)}" target="_blank" rel="noopener">Try all ${all.length} on ${n} ↗</a>`;
        if (dk) box.querySelector("a.btn")?.remove();
        box.insertAdjacentHTML("afterbegin", [["FanDuel", fd], ["DraftKings", dk]].filter(([n, u], _, L) => u && (data.apps.includes(n) || !L.some(([m, v]) => v && data.apps.includes(m)))).map(([n, u]) => btn(u, n)).join(""));
      });
      f.querySelector("[data-mn-copy]").onclick = () => navigator.clipboard.writeText(text).then(() => toast("Legs copied"), () => prompt("Copy these legs:", text)); });
  }

  // ------------------------------------------------------------ import a bet history file
  function parseCSV(t) {
    t = t.replace(/^﻿/, "");
    const head = t.slice(0, t.search(/\r|\n|$/)), sep = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && !cell) q = true;
      else if (ch === sep) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  }
  const COLS = [
    ["at", "Date placed", [/placed|time_?placed/i, /^date$|bet date|date/i, /time|settled/i]], ["desc", "Bet", [/bet[ _]?info|description|selection|^pick|bet name|details|legs/i, /event|match|game|^bet$/i]], ["stake", "Amount bet", [/stake|wager|risk|entry fee|bet amount|amount bet/i, /^amount/i]],
    ["odds", "Odds", [/^odds|american|price/i, /odds/i]], ["result", "Result", [/result|status|outcome/i]], ["ret", "Total paid back", [/payout|paid|return|winnings/i]], ["profit", "Profit", [/profit|net|p\/?l\b/i]],
    ["book", "Sportsbook", [/sports?_?book|bookmaker|^book|operator|^site/i]], ["sport", "Sport", [/^sports?$|league/i]], ["type", "Type", [/bet type|^type|wager type/i]],
  ];
  function guess(head) {
    const used = new Set(), map = {};
    COLS.forEach(([k, , res]) => { for (const re of res) { const i = head.findIndex((h, j) => !used.has(j) && re.test(h) && !(k !== "odds" && /odds/i.test(h)) && !(k === "ret" && /potential|to win|possible|max/i.test(h)) && !(k === "at" && /update/i.test(h)) && !(k === "sport" && /book/i.test(h))); if (i >= 0) { map[k] = i; used.add(i); break; } } });
    return map;
  }
  function readDate(v) {
    if (!v) return null;
    if (/^\d{10}(\d{3})?$/.test(v)) return ymdLocal(new Date(v.length === 10 ? v * 1000 : +v));
    if (isDay(v.slice(0, 10)) && !/T.*(Z|[+-]\d\d:?\d\d)$/i.test(v)) return v.slice(0, 10);
    const d = new Date(v.replace(/ at /i, " ").replace(/(\d)(am|pm)/i, "$1 $2"));
    return isNaN(d) || d.getFullYear() < 2000 ? null : ymdLocal(d);
  }
  function readOdds(v) {   // American, or decimal turned into American
    const n = amt(v);
    if (/^ev/i.test(v || "")) return 100;
    if (n == null) return null;
    if (Math.abs(n) >= 100) return Math.round(n);
    return n > 1 ? (n >= 2 ? Math.round((n - 1) * 100) : Math.round(-100 / (n - 1))) : null;
  }
  function readRows(rows, map, book) {
    const out = [], g = (r, k) => (map[k] == null ? "" : r[map[k]] || "");
    let skipped = 0;
    rows.forEach((r) => {
      const at = readDate(g(r, "at")), stake = Math.abs(amt(g(r, "stake")) || 0), prof = amt(g(r, "profit")), st = g(r, "result");
      let ret = amt(g(r, "ret"));
      if (ret != null) ret = Math.abs(ret);
      if (ret == null && prof != null) ret = Math.max(0, stake + prof);
      if (!at || !stake) { skipped++; return; }
      const result = /cash/i.test(st) ? "cashout" : /push|void|refund|cancel|draw|tie/i.test(st) ? "push" : /lost|loss|lose|^l$/i.test(st) ? "lost" : /won|win|^w$/i.test(st) ? "won" : /open|pending|unsettled|active|placed|accepted/i.test(st) ? "open"
        : ret == null ? "open" : ret > stake ? "won" : ret === stake ? "push" : ret > 0 ? "cashout" : "lost";
      out.push(clean({ at, stake, odds: readOdds(g(r, "odds")), result, ret: /open|lost/.test(result) || ret == null || (ret === 0 && result !== "cashout") ? null : ret, book: g(r, "book") || book, desc: g(r, "desc") || "Bet", sport: g(r, "sport"), type: g(r, "type") || (/parlay/i.test(g(r, "desc")) ? "Parlay" : "Straight") }));
    });
    return { list: out.filter(Boolean), skipped };
  }
  // the same file imported twice adds nothing; two identical bets in one file both count
  const sig = (b) => [b.at, b.book, b.stake, b.desc, b.odds].join("|");
  function fresh(list) {
    const have = new Map();
    data.bets.forEach((b) => { const k = sig(b); (have.get(k) || have.set(k, []).get(k)).push(b); });
    // a parlay already marked as placed (same day, sportsbook and amount) would count twice
    const placed = all().filter((b) => b.slip).map((b) => [b.at, b.book, b.stake].join("|"));
    const add = [], update = [];
    let mine = 0;
    list.forEach((b) => { const old = have.get(sig(b))?.shift(), i = old ? -1 : placed.indexOf([b.at, b.book, b.stake].join("|")); if (i >= 0) { placed.splice(i, 1); mine++; return; } if (!old) add.push(b); else if (old.result === "open" && b.result !== "open") update.push([old, b]); });
    return { add, update, mine, same: list.length - add.length - update.length - mine };
  }
  function importForm(book) {
    const st = { head: null, rows: [], map: {} };
    form("Import bet history", `<p class="wide muted small mn-help">Pick a CSV file of your bets. Some sportsbooks offer one under account or bet history, and so do other bet trackers. The file is read in your browser and isn't uploaded anywhere.</p>${fld("Sportsbook, if the file doesn't say", bookSel(book || lastBook()))}${fld("File", `<input class="input" type="file" accept=".csv,.tsv,.txt,text/csv">`)}<div class="wide" data-mn-prev></div>`, (v) => {
      if (!st.head) return "Choose a file first.";
      if (st.map.at == null || st.map.stake == null) return "Match the date and amount columns first.";
      const { add, update } = fresh(readRows(st.rows, st.map, v.book).list);
      if (!add.length && !update.length) return "Every bet in this file is already here.";
      const before = JSON.stringify(data.bets);
      data.bets.push(...add);
      update.forEach(([old, b]) => Object.assign(old, { result: b.result, ret: b.ret }));
      store.set("pa-book", v.book); save(); ui.span = "all"; render();
      toast(`${add.length} added${update.length ? `, ${update.length} settled` : ""}`, () => { data.bets = JSON.parse(before); save(); render(); });
    }, "Import", (f) => {
      const prev = f.querySelector("[data-mn-prev]");
      const draw = () => {
        const { list, skipped } = readRows(st.rows, st.map, f.elements.book.value), x = fresh(list), t = totals(list);
        prev.innerHTML = `<details ${st.map.at == null || st.map.stake == null ? "open" : ""}><summary>Columns</summary><div class="mn-map">${COLS.map(([k, l]) => fld(l, `<select class="input" data-mn-col="${k}"><option value="">None</option>${st.head.map((h, i) => `<option value="${i}" ${st.map[k] === i ? "selected" : ""}>${esc(h || `Column ${i + 1}`)}</option>`).join("")}</select>`)).join("")}</div></details>
          ${list.length ? `<p><b>${x.add.length} new ${x.add.length === 1 ? "bet" : "bets"}</b>${x.update.length ? `, ${x.update.length} now settled` : ""}${x.same ? `, ${x.same} already here` : ""}${x.mine ? `, ${x.mine} matching ${x.mine === 1 ? "a parlay" : "parlays"} you marked as placed (left out)` : ""}${skipped ? `, ${skipped} ${skipped === 1 ? "row" : "rows"} without a date or amount skipped` : ""}. Profit in this file: <b class="mono ${cls(t.net)}">${net(t.net)}</b>. Check that it matches your sportsbook.</p><div class="mn-list mn-mini">${list.slice(0, 4).map((b) => `<div class="mn-bet"><span class="mn-what"><b>${esc(b.desc)}</b><span>${esc(dayTxt(b.at))} · ${esc(b.book)}</span></span><span class="mn-amt"><b>${RES[b.result]}</b><span class="mono">${usd(b.stake)}</span></span></div>`).join("")}</div>` : `<p>No bets found yet. Match the date and amount columns above.</p>`}`;
      };
      f.querySelector("input[type=file]").onchange = async (e) => {
        const file = e.target.files[0], err = f.querySelector(".mn-err");
        err.textContent = ""; st.head = null; prev.innerHTML = "";
        if (!file) return;
        if (file.size > 15e6) { err.textContent = "That file is over 15 MB."; return; }
        const rows = parseCSV(await file.text());
        const hi = rows.slice(0, 15).findIndex((r) => r.filter(Boolean).length >= 3 && guess(r).stake != null);   // some files start with a title
        if (rows.length < 2 || rows.every((r) => r.length < 2)) { err.textContent = "That doesn't look like a CSV file."; return; }
        st.head = rows[Math.max(0, hi)]; st.rows = rows.slice(Math.max(0, hi) + 1); st.map = guess(st.head);
        draw();
      };
      f.addEventListener("change", (e) => { const k = e.target.dataset.mnCol; if (k) { if (e.target.value === "") delete st.map[k]; else st.map[k] = +e.target.value; } if (st.head && (k || e.target.name === "book")) draw(); });
    });
  }
  function exportCSV() {
    const c = (v) => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const csv = [["Date", "Sportsbook", "Bet", "Sport", "Type", "Stake", "Odds", "Result", "Payout", "Profit", "Free bet"], ...all().map((b) => { const r = returned(b), x = pl(b); return [b.at, b.book, b.desc, b.sport, b.type, b.stake, b.odds ?? "", RES[b.result], b.result === "open" || r == null ? "" : cents(r), x == null ? "" : cents(x), b.free ? "Yes" : ""]; })].map((r) => r.map(c).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `bets-${ymdLocal()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ------------------------------------------------------------ move everything to another browser or web address
  const KEYS = ["parlay-analytics:v2", KEY, "pa-dashboards:v1"];
  const read = (k, from) => { try { return JSON.parse(from ? from[k] : store.get(k)); } catch (_) { return null; } };
  const count = (from) => { const a = (read(KEYS[0], from)?.slips || []).filter((x) => x?.legs?.length).length, b = (read(KEYS[1], from)?.bets || []).length, c = (read(KEYS[2], from)?.dashboards || []).length, n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`; return { a, b, txt: `${n(a, "parlay")}, ${n(b, "logged bet")} and ${n(c, "dashboard")}` }; };
  function backup() {
    const out = { app: "parlay-analytics", version: 1, saved: new Date().toISOString(), data: {} };
    KEYS.forEach((k) => { const v = store.get(k); if (v) out.data[k] = v; });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" })); a.download = `parlay-data-${ymdLocal()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Saved ${count().txt}`);
  }
  async function restore(file) {
    let d = null;
    try { d = JSON.parse(await file.text()); } catch (_) {}
    const ok = d?.app === "parlay-analytics" && d.data && KEYS.some((k) => typeof d.data[k] === "string") && KEYS.every((k) => d.data[k] == null || (typeof d.data[k] === "string" && read(k, d.data) && typeof read(k, d.data) === "object"));
    if (!ok) return toast("That isn't a file saved from this page.");
    const have = count();
    if (!confirm(`Load ${count(d.data).txt}?${have.a || have.b ? `\n\nThis replaces what's in this browser now: ${have.txt}.` : ""}`)) return;
    const old = KEYS.map((k) => store.get(k));
    KEYS.forEach((k) => { if (d.data[k]) store.set(k, d.data[k]); });
    if (KEYS.some((k) => d.data[k] && store.get(k) !== d.data[k])) { KEYS.forEach((k, i) => old[i] && store.set(k, old[i])); return toast("This browser wouldn't save the data, so nothing changed."); }
    location.reload();
  }

  // ------------------------------------------------------------ events
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    if ("mnClose" in d) return dlg.close();
    if (d.mnTab) return nav(d.mnTab === "overview" ? "#money" : "#money/" + d.mnTab);
    if (d.mnSpan) { ui.span = d.mnSpan; return render(); }
    if (d.mnCal) { const [y, m] = ui.cal.split("-").map(Number); ui.cal = ymdLocal(new Date(y, m - 1 + +d.mnCal, 15)).slice(0, 7); return render(); }
    if (d.mnApp) { const on = data.apps.includes(d.mnApp); data.apps = on ? data.apps.filter((a) => a !== d.mnApp) : [...data.apps, d.mnApp]; save(); render(); return toast(`${d.mnApp} ${on ? "removed" : "added"}`); }
    if (d.mnEdit) return betForm(data.bets.find((b) => b.id === d.mnEdit));
    if (d.mnDel || d.mnUncash) {
      const k = d.mnDel ? "bets" : "cash", i = data[k].findIndex((x) => x.id === (d.mnDel || d.mnUncash)), [x] = data[k].splice(i, 1);
      save(); dlg.close(); render();
      return toast("Deleted", () => { data[k].splice(i, 0, x); save(); render(); });
    }
    if (d.mnUnplace) { const sl = S.slips().find((x) => x.id === d.mnUnplace); delete sl.placed; dlg.close(); S.changed(); return toast("Taken out of Money"); }
    if (d.tkPlace) return placeForm(S.slips().find((x) => x.id === d.tkPlace));
    if (d.mn === "add") return betForm();
    if (d.mn === "import") return importForm(d.book);
    if (d.mn === "cash") return cashForm(d.book);
    if (d.mn === "limit") return limitForm();
    if (d.mn === "export") return exportCSV();
    if (d.mn === "backup") return backup();
    if (d.mn === "more") { ui.n += 100; return render(); }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "mnSearch") { ui.q = e.target.value; ui.n = 40; $("#mnRows").innerHTML = betRows(); } });
  document.addEventListener("change", (e) => { if (e.target.id === "mnRestore" && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ""; return restore(f); } if (e.target.id === "mnBook") { ui.book = e.target.value; ui.n = 40; $("#mnRows").innerHTML = betRows(); } });
  document.addEventListener("keydown", (e) => {
    if (!e.target.matches?.(".mn-plot") || !/^Arrow(Left|Right)$/.test(e.key)) return;
    e.preventDefault();
    const i = Number($(".mn-area").dataset.i ?? pts.length - 1) + (e.key === "ArrowRight" ? 1 : -1);
    tip(Math.max(0, Math.min(pts.length - 1, i)));
  });
  return { render, head, route, keep, form, fld, bookSel };
};
