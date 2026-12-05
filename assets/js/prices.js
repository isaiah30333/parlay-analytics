/* =====================================================================
   PRICES — every sportsbook's odds for a match, from our odds server
   (worker/odds-worker.js). If the server isn't set up or is out of credits
   for the day, the site works as before with the DraftKings numbers from ESPN.
   ===================================================================== */
window.PAPrices = function (S) {
  "use strict";
  const { esc, fmtOdds, fmtLine, toDec, redraw } = S;
  const BASE = window.SITE.oddsApi || "", OLD = 72e5;
  const MAP = {
    basketball: { PTS: "player_points", REB: "player_rebounds", AST: "player_assists", "3PM": "player_threes", PRA: "player_points_rebounds_assists" },
    football: { PYD: "player_pass_yds", RYD: "player_rush_yds", RCY: "player_reception_yds", REC: "player_receptions", ATD: "player_anytime_td" },
    hockey: { SOG: "player_shots_on_goal", PTS: "player_points", A: "player_assists", AGS: "player_goal_scorer_anytime", SV: "player_total_saves" },
    baseball: { H: "batter_hits", HR: "batter_home_runs", HRR: "batter_hits_runs_rbis", RBI: "batter_rbis", K: "pitcher_strikeouts" },
    soccer: { AGS: "player_goal_scorer_anytime", SOT: "player_shots_on_target", SH: "player_shots" },
  };
  const ORDER = ["fanduel", "draftkings", "betmgm", "williamhill_us", "fanatics", "espnbet", "betrivers", "hardrockbet"];
  // not licensed in any US state, so never shown or called the best price
  const OFFSHORE = new Set(["bovada", "betonlineag", "lowvig", "mybookieag", "betus", "betanysports", "gtbets", "everygame", "wagerweb"]);
  // some sportsbooks' links are different in each state
  const STATES = { az: "Arizona", co: "Colorado", ct: "Connecticut", dc: "Washington DC", de: "Delaware", ia: "Iowa", il: "Illinois", in: "Indiana", ks: "Kansas", ky: "Kentucky", la: "Louisiana", ma: "Massachusetts", md: "Maryland", mi: "Michigan", mo: "Missouri", ms: "Mississippi", nc: "North Carolina", nj: "New Jersey", nv: "Nevada", ny: "New York", oh: "Ohio", pa: "Pennsylvania", tn: "Tennessee", va: "Virginia", vt: "Vermont", wv: "West Virginia", wy: "Wyoming" };
  const myState = () => { const v = S.store.get("pa-state"); return STATES[v] ? v : ""; };
  const onshore = (g) => (g.books = g.books.filter((b) => !OFFSHORE.has(b.key)), g);
  const rank = (k) => (ORDER.includes(k) ? ORDER.indexOf(k) : 99);

  // ------------------------------------------------------------ loading
  const store = {};
  function get(url) {
    if (!BASE) return { off: true };
    const c = store[url];
    if (c && (c.busy || Date.now() - c.at < (c.data ? 300000 : 60000))) return c;
    const n = (store[url] = { busy: true, at: Date.now(), data: c?.data, updated: c?.updated });
    n.p = fetch(BASE + url).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error("odds"), { why: d.error }); n.data = Array.isArray(d.data) ? d.data.map(onshore) : d.data && onshore(d.data); n.updated = d.updated; })
      .catch((e) => { n.err = e.why || "offline"; }).finally(() => { n.busy = false; n.at = Date.now(); redraw(); });
    return n;
  }
  const lines = (path) => get(`/lines?league=${path}`);

  // ------------------------------------------------------------ matching names between ESPN and the odds feed
  const ALIAS = { "la clippers": "los angeles clippers", "la lakers": "los angeles lakers", "ny knicks": "new york knicks" };
  const norm = (s) => { const n = String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\b(fc|afc|cf|sc|ac|the|and)\b/g, " ").replace(/\bst\b/g, "state").replace(/\s+/g, " ").trim(); return ALIAS[n] || n; };
  function same(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [s, l] = [x.split(" "), y.split(" ")].sort((p, q) => p.length - q.length);
    return s.every((w) => l.includes(w)) && (s.length > 1 || l.length <= 2) && !(l.length - s.length === 1 && /^(state|tech|city|united)$/.test(l.find((w) => !s.includes(w))));
  }
  const person = (s) => norm(s).replace(/\s+(jr|sr|ii|iii|iv)$/, "");
  function find(path, ev) {
    const c = lines(path), [A, H] = ev.teams;
    const g = (c.data || []).filter((x) => same(x.home, H.name) && same(x.away, A.name) && Math.abs(new Date(x.start) - new Date(ev.date)) < 864e5).sort((x, y) => Math.abs(new Date(x.start) - new Date(ev.date)) - Math.abs(new Date(y.start) - new Date(ev.date)))[0];
    return { c, g };
  }
  // a link we can open as is: some sportsbooks' links need the bettor's state filled in
  const link = (raw) => { const st = myState(), u = raw && st ? raw.replaceAll("{state}", st) : raw; try { return u && !/[{}]/.test(decodeURIComponent(u)) && new URL(u).protocol === "https:" ? u : ""; } catch (_) { return ""; } };
  // which of two offers is better for the bettor: the number first, then the price
  const better = (kind, a, b) => { const d = kind === "spreads" ? b.pt - a.pt : kind === "Over" ? a.pt - b.pt : kind === "Under" ? b.pt - a.pt : 0; return d || toDec(b.p) - toDec(a.p); };

  // ------------------------------------------------------------ match page: prices side by side
  const ui = { tab: "spreads" };
  const stamp = (c) => { const m = Math.round((Date.now() - new Date(c.updated)) / 60000); return `${m < 2 ? "Updated just now" : m < 90 ? `Updated ${m} minutes ago` : `Updated ${Math.round(m / 60)} hours ago`}${m * 60000 > OLD ? ". Check the price before you bet." : ""}`; };
  function html(sport, path, ev) {
    const { c, g } = find(path, ev);
    if (!g) return "";
    const [A, H] = ev.teams, tabs = [["spreads", sport.family === "hockey" ? "Puck line" : sport.family === "baseball" ? "Run line" : sport.family === "soccer" ? "Handicap" : "Spread"], ["h2h", "Moneyline"], ["totals", "Total"]].filter(([k]) => g.books.some((b) => b.markets[k]?.length));
    if (!tabs.length) return "";
    const k = tabs.some(([t]) => t === ui.tab) ? ui.tab : tabs[0][0];
    const cols = k === "totals" ? [["Over", "Over"], ["Under", "Under"]] : [[A.abbr, (o) => same(o.n, A.name)], ...(k === "h2h" && g.books.some((b) => b.markets.h2h?.some((o) => o.n === "Draw")) ? [["Draw", "Draw"]] : []), [H.abbr, (o) => same(o.n, H.name)]];
    const rows = g.books.filter((b) => b.markets[k]?.length).sort((x, y) => rank(x.key) - rank(y.key) || x.name.localeCompare(y.name)).map((b) => ({ b, o: cols.map(([, t]) => b.markets[k].find((o) => (typeof t === "string" ? o.n === t : t(o)))) }));
    const kind = (i) => (k === "totals" ? cols[i][1] : k), tops = cols.map((_, i) => rows.map((r) => r.o[i]).filter(Boolean).sort((x, y) => better(kind(i), x, y))[0]);
    const cell = (b, o, i) => {
      if (!o) return "<td>–</td>";
      const best = better(kind(i), o, tops[i]) === 0, u = link(o.l) || link(b.link), txt = `<b>${k === "h2h" ? fmtOdds(o.p) : k === "spreads" ? fmtLine(o.pt) : o.pt}</b>${k === "h2h" ? "" : `<small>${fmtOdds(o.p)}</small>`}${best ? `<em>Best</em>` : ""}`;
      return `<td class="${best ? "best" : ""}">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${esc(`${cols[i][0]} at ${b.name}, opens ${b.name}`)}">${txt}</a>` : `<span>${txt}</span>`}</td>`;
    };
    return `<div class="an-hrow"><h2 class="an-h">Prices by sportsbook</h2><span class="muted">${esc(stamp(c))}</span></div>
      <div class="seg an-seg" role="tablist" aria-label="Bet">${tabs.map(([t, l]) => `<button type="button" role="tab" data-px-tab="${t}" aria-selected="${t === k}">${l}</button>`).join("")}</div>
      <div class="card px"><table><thead><tr><th></th>${cols.map(([l]) => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.b.name)}</th>${r.o.map((o, i) => cell(r.b, o, i)).join("")}</tr>`).join("")}</tbody></table>${g.books.some((b) => /\{state\}/.test(b.link || "")) ? `<label class="px-state"><span>Your state, for BetMGM and BetRivers links</span><select class="input" data-px-state><option value="">Choose</option>${Object.entries(STATES).map(([v, l]) => `<option value="${v}" ${v === myState() ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}</div>`;
  }

  // ------------------------------------------------------------ player props
  const propUrl = (path, g) => `/props?league=${path}&game=${g.id}`;
  const wanted = new Set();   // games the visitor asked to compare: props cost credits, so never automatic
  function propData(path, ev) {
    const { g } = find(path, ev);
    if (!g) return null;
    const peek = get(propUrl(path, g) + "&saved=1");       // free if someone already loaded it
    const c = wanted.has(g.id) ? get(propUrl(path, g)) : peek;
    return { g, c, data: c.data || peek.data, updated: c.data ? c.updated : peek.updated };
  }
  // every sportsbook's line for a player and stat: [{ book, name, line, over, under, overLink, underLink }]
  function offers(path, fam, ev, name, stat) {
    const key = MAP[fam]?.[stat], d = key && propData(path, ev)?.data;
    if (!d) return [];
    return d.books.flatMap((b) => {
      const by = new Map();
      (b.markets[key] || []).filter((o) => person(o.who || o.n) === person(name)).forEach((o) => { const r = by.get(o.pt) || by.set(o.pt, { book: b.key, name: b.name, line: o.pt ?? 0.5 }).get(o.pt), s = /^(under|no)$/i.test(o.n) ? "under" : "over"; r[s] = o.p; r[s + "Link"] = link(o.l) || link(b.link); });
      return [...by.values()];
    }).sort((x, y) => rank(x.book) - rank(y.book));
  }
  function bar(path, ev) {   // the button above the props list
    const x = propData(path, ev);
    if (!x) return "";
    if (x.data) return `<span class="muted px-note">Comparing ${x.data.books.length} sportsbooks. ${esc(stamp(x))}</span>`;
    if (wanted.has(x.g.id)) return x.c.busy ? `<span class="muted px-note">Loading prices</span>` : `<span class="muted px-note">${x.c.err === "limit" ? "Today's price checks are used up. They reset tonight." : "No other prices for this game right now."}</span>`;
    return `<button type="button" class="btn btn-ghost btn-sm" data-px-props="${esc(x.g.id)}">Compare sportsbooks</button>`;
  }
  function best(list, side, line) { return list.filter((o) => o[side] != null && o.line === line).sort((a, b) => toDec(b[side]) - toDec(a[side]))[0]; }
  function propLine(list, L) {   // one line under a prop: the best price at this number
    const ln = L.yes ? 0.5 : L.line, o = best(list, "over", ln), u = L.yes ? null : best(list, "under", ln);
    const a = (x, s, t) => (x ? `${x[s + "Link"] ? `<a href="${esc(x[s + "Link"])}" target="_blank" rel="noopener">` : "<span>"}${t} <b class="mono">${fmtOdds(x[s])}</b> ${esc(x.name)}${x[s + "Link"] ? "</a>" : "</span>"}` : "");
    return o || u ? `<div class="px-best"><em>Best</em>${a(o, "over", L.yes ? "yes" : "over")}${a(u, "under", "under")}</div>` : "";
  }
  function propTable(list, L) {
    if (!list.length) return "";
    const c = (o, s) => (o[s] == null ? "–" : o[s + "Link"] ? `<a href="${esc(o[s + "Link"])}" target="_blank" rel="noopener">${fmtOdds(o[s])}</a>` : fmtOdds(o[s]));
    return `<table class="px-mini"><thead><tr><th>Sportsbook</th>${L.yes ? "<th>Yes</th>" : "<th>Line</th><th>Over</th><th>Under</th>"}</tr></thead><tbody>${list.map((o) => `<tr><td>${esc(o.name)}</td>${L.yes ? "" : `<td class="${o.line !== L.line ? "diff" : ""}">${o.line}</td>`}<td>${c(o, "over")}</td>${L.yes ? "" : `<td>${c(o, "under")}</td>`}</tr>`).join("")}</tbody></table>`;
  }

  // ------------------------------------------------------------ links that put one leg on a sportsbook's slip
  async function legLinks(leg, ev, fam) {
    if (!BASE || !ev) return [];
    const c = lines(leg.path);
    if (c.busy) await c.p;
    const { g } = find(leg.path, ev);
    if (!g) return [];
    if (leg.market === "prop") {
      const p = get(propUrl(leg.path, g) + "&saved=1");
      if (p.busy) await p.p;
      const yes = !leg.side, s = leg.side === "under" ? "under" : "over";
      return offers(leg.path, fam, ev, leg.pick, leg.stat).filter((o) => (yes || o.line === leg.line) && o[s + "Link"] && o[s] != null).map((o) => ({ book: o.book, name: o.name, price: o[s], url: o[s + "Link"] }));
    }
    const k = { ml: "h2h", draw: "h2h", spread: "spreads", total: "totals" }[leg.market];
    if (!k) return [];
    return g.books.flatMap((b) => { const o = (b.markets[k] || []).find((x) => (leg.market === "total" ? x.n.toLowerCase() === leg.side && x.pt === leg.line : leg.market === "draw" ? x.n === "Draw" : same(x.n, leg.pick) && (k === "h2h" || x.pt === leg.line))); return o && link(o.l) ? [{ book: b.key, name: b.name, price: o.p, url: link(o.l) }] : []; }).sort((x, y) => rank(x.book) - rank(y.book));
  }
  // FanDuel takes several picks in one link, numbered
  function fanduelAll(urls) {
    const q = [];
    for (const u of urls) { const x = new URL(u), m = x.searchParams.get("marketId"), s = x.searchParams.get("selectionId"); if (x.hostname !== "sportsbook.fanduel.com" || !/addToBetslip/i.test(x.pathname) || !m || !s) return ""; q.push(`marketId[${q.length}]=${encodeURIComponent(m)}&selectionId[${q.length}]=${encodeURIComponent(s)}`); }
    return q.length > 1 ? "https://sportsbook.fanduel.com/addToBetslip?" + q.join("&") : "";
  }
  // DraftKings joins several picks with +. Ids are copied as they came, since some contain encoded characters
  function draftkingsAll(urls) {
    const ids = urls.map((u) => (new URL(u).hostname === "sportsbook.draftkings.com" ? (u.match(/[?&]outcomes=([^&]+)/) || [])[1] : ""));
    return ids.length > 1 && ids.every(Boolean) ? "https://sportsbook.draftkings.com/?outcomes=" + ids.join("+") : "";
  }
  document.addEventListener("change", (e) => { if (e.target.matches("[data-px-state]")) { S.store.set("pa-state", e.target.value); redraw(true); } });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-px-tab],[data-px-props]");
    if (!t) return;
    if (t.dataset.pxTab) ui.tab = t.dataset.pxTab; else wanted.add(t.dataset.pxProps);
    redraw(true);
  });
  return { html, bar, offers, propLine, propTable, legLinks, fanduelAll, draftkingsAll, has: !!BASE };
};
