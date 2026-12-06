/* =====================================================================
   BETTORSDATA — build parlays like a sportsbook, research each sport, track legs live.
   Data: ESPN's public site API, called from the browser.
   Never add headers or a `cache` option to fetch: that triggers a CORS
   preflight that ESPN rejects. A throwaway "pa=" query param keeps data fresh
   (not "_=<timestamp>": ESPN serves some feeds from cache without CORS for that).
   ===================================================================== */
(function () {
  "use strict";

  const API = "https://site.api.espn.com/apis/site/v2/sports/";
  const STORE = "parlay-analytics:v2";
  const REFRESH_LIVE = 20000;
  const REFRESH_IDLE = 300000;
  const SPORTS = window.SPORTS;
  const FAMILIES = window.FAMILIES;

  // ---------------------------------------------------------------- helpers
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  const ymdLocal = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const apiDate = (ymd) => ymd.replaceAll("-", "");
  function fmtWhen(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return ymdLocal(d) === ymdLocal() ? t : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + ", " + t;
  }
  const num = (v) => {
    if (v == null) return 0;
    const s = String(v).trim();
    if (!s || s === "--" || s === "-") return 0;
    const n = Number(s.replace(/^\+/, ""));
    return isNaN(n) ? 0 : n;
  };

  // ---- pictures: ESPN headshots, resized by its image service; initials when there's no photo
  const thumb = (href, w = 160) => String(href || "").replace(/^https:\/\/a\.espncdn\.com\/(i\/headshots\/.+)$/, (_, f) => `https://a.espncdn.com/combiner/i?img=/${f}&w=${w}&h=${Math.round(w * 0.727)}`);
  function headshot(path, id) {
    const [sp, lg] = path.split("/");
    const dir = { racing: "rpm", mma: "mma", golf: "golf", tennis: "tennis", soccer: "soccer" }[sp] || lg;
    return `https://a.espncdn.com/i/headshots/${dir}/players/full/${id}.png`;
  }
  const initials = (n) => String(n || "?").split(" ").map((w) => w[0]).join("").slice(0, 2);
  // round photo, with the team logo (or flag) as a badge on the corner; no photo: the team logo fills the circle
  const noPhoto = new Set();
  const isCrest = (u) => u && !/countries/.test(u);
  function face(name, src, badge, cls = "") {
    const img = src && thumb(src);
    if ((!img || noPhoto.has(img)) && isCrest(badge)) return `<span class="face face-logo ${cls}"><span class="face-img"><img src="${esc(badge)}" alt="" loading="lazy"></span></span>`;
    return `<span class="face ${cls}"><span class="face-img">${img && !noPhoto.has(img) ? `<img src="${esc(img)}" alt="" loading="lazy" data-ini="${esc(initials(name))}">` : esc(initials(name))}</span>${badge ? `<img class="face-badge" src="${esc(badge)}" alt="" loading="lazy">` : ""}</span>`;
  }
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (!t.dataset?.ini) return;
    noPhoto.add(t.getAttribute("src"));
    const f = t.closest(".face"), badge = f?.querySelector(".face-badge");
    if (badge && isCrest(badge.src)) { f.classList.add("face-logo"); delete t.dataset.ini; t.src = badge.src; badge.remove(); }
    else t.replaceWith(t.dataset.ini);
  }, true);

  // American odds
  const toDec = (a) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));
  const toAm = (d) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
  const fmtOdds = (a) => (a == null || a === "" || isNaN(a) ? "" : a > 0 ? "+" + a : String(a));
  const fmtLine = (n) => (n > 0 ? "+" + n : String(n));
  const money = (n) => "$" + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function parseOddsInput(v) {
    v = String(v ?? "").trim();
    if (!v) return null;
    if (/^ev(en)?$/i.test(v)) return 100;
    const n = Number(v);
    return isFinite(n) && Math.abs(n) >= 100 ? Math.round(n) : null;
  }

  const sportOf = (leg) => window.sportByKey(leg.sport) || SPORTS[0];
  const famOf = (leg) => FAMILIES[sportOf(leg).family] || null;
  const propOf = (fam, k) => fam?.props.find((p) => p.k === k);
  const totalUnit = (fam) => (!fam ? "" : fam === FAMILIES.baseball ? "runs" : fam === FAMILIES.hockey || fam === FAMILIES.soccer ? "goals" : "points");

  async function getJSON(url, again = true) {
    try {
      const r = await fetch(url + (url.includes("?") ? "&" : "?") + "pa=" + Date.now().toString(36));
      if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { gone: r.status === 404 || r.status === 400 });
      return await r.json();
    } catch (e) {   // ESPN drops a request now and then when many go out at once: try once more
      if (!again || e.gone) throw e;
      await new Promise((ok) => setTimeout(ok, 900));
      return getJSON(url, false);
    }
  }
  function sbURL(sport, path, date) {
    const q = [];
    if (date) q.push("dates=" + date);
    if (sport.groups) q.push("groups=" + sport.groups, "limit=400");
    return API + path + "/scoreboard" + (q.length ? "?" + q.join("&") : "");
  }

  // ------------------------------------------------------------------ state
  let state = loadState();
  const games = {};               // gameKey -> normalized live data
  let timer = null;
  let lastUpdate = null;
  let view = "track";             // track | build (games) | hot | props | teams | news

  const board = {
    sport: window.sportByKey(store.get("pa-sport")) ? store.get("pa-sport") : "nfl",
    league: 0,
    date: ymdLocal(),
    data: null,
    loading: false,
    err: false,
    auto: true,                   // jump to the next day with games until a date is picked
    draft: null,
    byId: {},
    rosters: {},
    search: "",
  };

  // Saved shape: { slips: [{ id, name, legs, stake }], active }. Older saves held one slip
  // ({ legs, stake }) and become "Parlay 1". state.legs / state.stake always mean the open slip.
  function loadState() {
    let s = null;
    try { s = JSON.parse(store.get(STORE)); } catch (_) {}
    if (!s) { try { s = JSON.parse(store.get("parlay-analytics:v1")); } catch (_) {} }
    if (Array.isArray(s)) s = { legs: s };
    if (!s || typeof s !== "object") s = {};
    const clean = (sl, i) => ({
      id: sl.id || uid(), name: String(sl.name || "Parlay").replace(/^(Slip|Parlay) \d+$/, "Parlay").slice(0, 30),
      legs: (Array.isArray(sl.legs) ? sl.legs : []).map(migrate).filter(Boolean),
      stake: Number(sl.stake) > 0 ? Number(sl.stake) : 10,
      ...(sl.placed?.book && /^\d{4}-\d\d-\d\d$/.test(sl.placed.at) ? { placed: { book: String(sl.placed.book).slice(0, 40), at: sl.placed.at, odds: Math.abs(sl.placed.odds) >= 100 ? Number(sl.placed.odds) : null, free: !!sl.placed.free,
        ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(sl.placed.tm || "") ? { tm: sl.placed.tm } : {}), ...(/^(cashout|void)$/.test(sl.placed.end) ? { end: sl.placed.end } : {}),
        ...(sl.placed.end === "cashout" && Number(sl.placed.cash) >= 0 ? { cash: Math.round(Number(sl.placed.cash) * 100) / 100 } : {}) } } : {}),   // really bet, not practice
      ...(sl.done ? { done: String(sl.done) } : {}),   // moved to history on this date
      ...(sl.posted ? { posted: String(sl.posted).slice(0, 20) } : {}),   // its post on Social
    });
    const slips = (Array.isArray(s.slips) ? s.slips : [{ name: "Parlay 1", legs: s.legs || [], stake: s.stake }]).map(clean);
    if (!slips.some((x) => !x.done)) slips.push(clean({}, slips.length));
    const out = { slips, active: slips.some((x) => x.id === s.active && !x.done) ? s.active : slips.find((x) => !x.done).id };
    // a shared link (#p=...) adds its parlay to your list instead of replacing yours
    const m = location.hash.match(/^#p=(.+)$/);
    if (m) {
      try {
        let sh = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
        if (Array.isArray(sh)) sh = { legs: sh };
        const sl = clean({ ...sh, id: null, done: null, placed: null, name: sh.name || "Shared parlay" }, slips.length);
        if (sl.legs.length) { out.slips.push(sl); out.active = sl.id; }
      } catch (_) {}
    }
    return wireSlips(out);
  }
  function wireSlips(s) {
    const cur = () => s.slips.find((x) => x.id === s.active && !x.done) || s.slips.find((x) => !x.done);
    Object.defineProperty(s, "slip", { get: cur, enumerable: false });
    Object.defineProperty(s, "legs", { get: () => cur().legs, set: (v) => { cur().legs = v; }, enumerable: false });
    Object.defineProperty(s, "stake", { get: () => cur().stake, set: (v) => { cur().stake = v; }, enumerable: false });
    return s;
  }
  // "Parlay N": one more than the highest open parlay with picks, so they stay in order,
  // and numbering starts over at 1 once everything open is finished
  // parlays aren't numbered: one you haven't named shows its legs instead ("Lions · Bears -3.5 · O40.5 CIN/CLE")
  const AUTO = /^Parlay$/;
  const nextName = () => "Parlay";
  function newSlip() {
    const sl = { id: uid(), name: nextName(), legs: [], stake: state.slip?.stake || 10 };
    state.slips.push(sl);
    state.active = sl.id;
    save();
    return sl;
  }
  // v1 legs were NBA-only and used `type` instead of `market`
  function migrate(l) {
    if (!l || typeof l !== "object") return null;
    if (l.sport) return l;
    const out = { ...l, sport: "nba", sportLabel: "NBA", path: "basketball/nba", kind: "team", market: l.type, eventId: l.gameId };
    if (l.type === "prop") out.pick = l.playerName;
    else out.pick = l.teamName;
    return out;
  }
  // You work on one parlay at a time: every pick goes to it. Others are bookmarked (open, not
  // placed) or placed (being tracked). Once the working one is placed, a fresh one takes its place.
  const building = (sl) => !!sl && !sl.done && !sl.placed;
  function ensureOpen() {
    if (!building(state.slips.find((x) => x.id === state.active))) {
      const empty = state.slips.find((x) => building(x) && !x.legs.length);
      if (empty) state.active = empty.id; else newSlip();
    }
    // a parlay with nothing in it is just the blank one waiting for picks: only that one is kept,
    // and its number follows the others ("Parlay 3" after Parlay 2, never "Parlay 1" below it)
    const cur = state.slip;
    state.slips = state.slips.filter((x) => x === cur || x.done || x.legs.length);
    if (!cur.legs.length && AUTO.test(cur.name)) cur.name = nextName(cur);
  }
  // switch the working parlay; the one you leave stays bookmarked (or goes away if it was empty)
  function workOn(id) {
    const cur = state.slips.find((x) => x.id === state.active);
    if (cur && cur.id !== id && building(cur) && !cur.legs.length) state.slips = state.slips.filter((x) => x !== cur);
    state.active = id;
  }
  // a parlay from somewhere else (tailed on Social, copied from a slip): bookmarked, unless you have nothing on the go
  function addOther(sl) {
    const x = { id: uid(), ...sl }, cur = state.slips.find((y) => y.id === state.active);
    state.slips.push(x);
    if (!cur || !building(cur) || !cur.legs.length) { workOn(x.id); if (!building(x)) ensureOpen(); }
    save(); renderAll(); refresh();
    return state.active === x.id;
  }
  function save() {
    store.set(STORE, JSON.stringify(state));
    if (location.hash.startsWith("#p=")) history.replaceState(null, "", location.pathname + location.search);
  }

  // ------------------------------------------------------- normalize: odds
  function parseOdds(o, teams, fam) {
    if (!o) return null;
    const n = (v) => {
      if (v == null || v === "") return null;
      if (/even/i.test(String(v))) return 100;
      const x = Number(String(v).replace(/^[ou]/i, ""));
      return isFinite(x) ? x : null;
    };
    const home = teams.find((t) => t.homeAway === "home");
    const away = teams.find((t) => t.homeAway === "away");
    const r = { provider: o.provider?.displayName || o.provider?.name || "", ml: {}, sp: {}, draw: null, total: null, mlOpen: {}, spOpen: {} };
    const mlH = n(o.moneyline?.home?.close?.odds ?? o.homeTeamOdds?.moneyLine);
    const mlA = n(o.moneyline?.away?.close?.odds ?? o.awayTeamOdds?.moneyLine);
    if (home && mlH != null) r.ml[home.id] = mlH;
    if (away && mlA != null) r.ml[away.id] = mlA;
    if (home) r.mlOpen[home.id] = n(o.moneyline?.home?.open?.odds);
    if (away) r.mlOpen[away.id] = n(o.moneyline?.away?.open?.odds);
    if (home) r.spOpen[home.id] = n(o.pointSpread?.home?.open?.line);
    if (away) r.spOpen[away.id] = n(o.pointSpread?.away?.open?.line);
    // links that open this exact bet at DraftKings (taken out of ESPN's redirect, so no tracking)
    const lk = (x) => { try { const u = x?.link?.href || x?.href || ""; const v = new URL(u).searchParams.get("preurl") || u; return new URL(v).origin === "https://sportsbook.draftkings.com" ? v : null; } catch (_) { return null; } };
    r.links = { game: lk(o), ml: {}, sp: {}, draw: lk(o.moneyline?.draw?.close), over: lk(o.total?.over?.close), under: lk(o.total?.under?.close) };
    [[home, "home"], [away, "away"]].forEach(([t, k]) => { if (t) { r.links.ml[t.id] = lk(o.moneyline?.[k]?.close); r.links.sp[t.id] = lk(o.pointSpread?.[k]?.close); } });
    r.draw = n(o.drawOdds?.moneyLine ?? o.moneyline?.draw?.close?.odds);
    const spH = n(o.pointSpread?.home?.close?.line);
    const spA = n(o.pointSpread?.away?.close?.line);
    if (home && spH != null) r.sp[home.id] = { line: spH, odds: n(o.pointSpread?.home?.close?.odds) };
    if (away && spA != null) r.sp[away.id] = { line: spA, odds: n(o.pointSpread?.away?.close?.odds) };
    // older format: "ATL -5.5". (Soccer uses this field for the moneyline, so skip it there.)
    if (!Object.keys(r.sp).length && !fam?.draw && typeof o.details === "string") {
      const m = o.details.match(/^(\S+)\s+([+-]?\d+(?:\.\d+)?)$/);
      const fav = m && teams.find((t) => t.abbr === m[1]);
      if (fav) { const v = Number(m[2]); teams.forEach((t) => (r.sp[t.id] = { line: t === fav ? v : -v, odds: null })); }
    }
    const tl = n(o.total?.over?.close?.line) ?? n(o.overUnder);
    if (tl != null) r.total = { line: tl, over: n(o.total?.over?.close?.odds), under: n(o.total?.under?.close?.odds), openLine: n(o.total?.over?.open?.line) };
    return r;
  }

  // ------------------------------------------------------ normalize: teams
  function teamOf(c) {
    const t = c.team || {};
    const sc = c.score?.value ?? c.score;
    return {
      id: String(t.id ?? c.id),
      abbr: t.abbreviation || t.shortDisplayName || "",
      name: t.displayName || t.name || "",
      logo: t.logo || t.logos?.[0]?.href || "",
      score: sc != null && sc !== "" ? Number(sc) : 0,
      homeAway: c.homeAway,
      winner: c.winner,
      record: c.records?.[0]?.summary || c.record?.[0]?.displayValue || "",
      lines: (c.linescores || []).map((l) => l.displayValue ?? l.value),
    };
  }
  const awayHome = (teams) => [...teams].sort((a, b) => (a.homeAway === "away" ? -1 : 1) - (b.homeAway === "away" ? -1 : 1));

  function catName(fam, cat) {
    if (cat.name) return /^(forwards|defenses|skaters)$/.test(cat.name) ? "skater" : cat.name;
    if (fam === FAMILIES.baseball) return (cat.keys || []).includes("fullInnings.partInnings") ? "pitching" : "batting";
    return "stats";
  }
  function addVals(vals, c, k, v) {
    if (k === "fullInnings.partInnings" || k === "innings") {
      const [f, p] = String(v ?? "0").split(".");
      vals[c + ".outs"] = num(f) * 3 + num(p);
      vals[c + ".innings"] = num(v);
      return;
    }
    const sep = k.includes("/") ? "/" : k.includes("-") ? "-" : null;
    if (sep && String(v).includes(sep)) {
      const vs = String(v).split(sep);
      k.split(sep).forEach((kk, i) => (vals[c + "." + kk] = num(vs[i])));
    } else vals[c + "." + k] = num(v);
  }

  // Game summary -> { teams, players, state, ... }
  function normSummary(d, fam) {
    const comp = d.header.competitions[0];
    const st = comp.status;
    const teams = awayHome(comp.competitors.map(teamOf));
    const players = {};
    const ensure = (a, teamId) => {
      const id = String(a.id);
      return (players[id] ||= {
        id, teamId, name: a.displayName || a.fullName || "", short: a.shortName || a.displayName || "",
        headshot: a.headshot?.href || "", pos: a.position?.abbreviation || "",
        vals: {}, cats: [], on: null, dnp: null, reason: "",
      });
    };
    for (const tp of d.boxscore?.players || []) {
      const teamId = String(tp.team.id);
      for (const cat of tp.statistics || []) {
        const cname = catName(fam, cat);
        const keys = cat.keys || cat.names || [];
        const labels = cat.labels || cat.names || keys;
        for (const a of cat.athletes || []) {
          const p = ensure(a.athlete, teamId);
          if (a.active != null && fam === FAMILIES.basketball) p.on = !!a.active;
          if (!a.stats || !a.stats.length) { if (p.dnp == null) p.dnp = true; p.reason = a.reason || p.reason; continue; }
          p.dnp = false;
          const cells = keys.map((k, i) => [k, labels[i], a.stats[i]]);
          keys.forEach((k, i) => addVals(p.vals, cname, k, a.stats[i]));
          p.cats.push({ name: cname, cells });
        }
      }
    }
    // soccer: player stats live under `rosters`
    for (const r of d.rosters || []) {
      const teamId = String(r.team?.id);
      for (const e of r.roster || []) {
        if (!e.athlete) continue;
        const p = ensure(e.athlete, teamId);
        const subIn = !!e.subbedIn && e.subbedIn !== false;
        const subOut = !!e.subbedOut && e.subbedOut !== false;
        p.on = (e.starter && !subOut) || (subIn && !subOut);
        p.dnp = !e.starter && !subIn;
        p.pos = e.position?.abbreviation || p.pos;
        const stats = e.stats || [];
        stats.forEach((s) => (p.vals["soccer." + s.name] = num(s.value)));
        p.cats = [{ name: "soccer", cells: stats.map((s) => [s.name, s.abbreviation, s.displayValue]) }];
      }
    }
    // hockey: who's on the ice right now
    if (Array.isArray(d.onIce) && fam === FAMILIES.hockey) {
      Object.values(players).forEach((p) => (p.on = false));
      d.onIce.forEach((t) => (t.entries || []).forEach((en) => {
        const p = players[String(en.athleteid)];
        if (p) p.on = en.whereabouts?.name === "ROSTER_WHEREABOUTS_IN_PLAY";
      }));
    }
    return {
      kind: "team", id: String(d.header.id), state: st.type.state, detail: st.type.shortDetail || st.type.detail || "",
      date: comp.date, teams, players, situation: null,
      odds: parseOdds(d.pickcenter?.[0] || d.odds?.[0], teams, fam),
    };
  }

  // ------------------------------------------- normalize: fights, tennis, fields
  function allComps(e) {
    if (e.competitions?.length) return e.competitions;
    return (e.groupings || []).flatMap((g) => (g.competitions || []).map((c) => ({ ...c, _group: g.grouping?.displayName || "" })));
  }
  const stateOf = (c, e) => (c.status || e.status || {}).type?.state || "pre";

  function normFight(e, c) {
    const st = c.status || {};
    const texts = (c.details || []).map((d) => d.type?.text || "");
    const win = texts.find((t) => /winner/i.test(t));
    let method = win ? win.replace(/unofficial\s+/i, "").replace(/winner\s*/i, "").trim() : "";
    if (/kotko/i.test(method)) method = "KO/TKO";
    const state = stateOf(c, e);
    const fighters = [...(c.competitors || [])].sort((a, b) => (a.order || 0) - (b.order || 0)).map((x) => ({
      id: String(x.id), name: x.athlete?.displayName || "TBD", flag: x.athlete?.flag?.href || "",
      record: x.records?.[0]?.summary || "", winner: x.winner === true,
    }));
    const period = st.period || 0;
    const clock = st.displayClock || "";
    const detail = state === "pre" ? fmtWhen(c.date || e.date)
      : state === "in" ? `Round ${period || 1}${clock ? " · " + clock : ""}`
      : `Final · R${period} ${clock}${method ? " · " + method : ""}`;
    return {
      kind: "fight", id: String(c.id), eventName: e.name, state, detail, period, clock, method,
      rounds: c.format?.regulation?.periods || 3, weight: c.type?.abbreviation || "", date: c.date || e.date, fighters,
    };
  }

  function normMatch(e, c) {
    const state = stateOf(c, e);
    const st = c.status || {};
    const players = [...(c.competitors || [])].sort((a, b) => (a.order || 0) - (b.order || 0)).map((x) => ({
      id: String(x.id),
      name: x.athlete?.displayName || (x.roster?.athletes || []).map((a) => a.shortName || a.displayName).join(" / ") || x.roster?.shortDisplayName || "TBD",
      flag: x.athlete?.flag?.href || "",
      winner: x.winner === true,
      sets: (x.linescores || []).map((l) => ({ g: num(l.value), tb: l.tiebreak })),
    }));
    return {
      kind: "tennis", id: String(c.id), eventName: e.name, group: c._group || "", round: c.round?.displayName || "",
      state, detail: state === "pre" ? fmtWhen(c.date) : st.type?.shortDetail || st.type?.detail || "", date: c.date || e.date, players,
    };
  }

  function normField(e, c, unit) {
    const st = c.status || e.status || {};
    const ents = (c.competitors || []).map((x) => ({
      id: String(x.id), name: x.athlete?.displayName || x.athlete?.fullName || "", flag: x.athlete?.flag?.href || "",
      order: x.order ?? 999, winner: x.winner === true, raw: x,
    }));
    if (unit === "golf") {
      const round = st.period || 1;
      const roundDone = !!st.type?.completed;
      ents.forEach((p) => {
        const s = p.raw.score;
        p.scoreText = s == null ? "" : String(s);
        p.toPar = p.scoreText === "E" ? 0 : Number(p.scoreText.replace("+", ""));
        const ls = (p.raw.linescores || []).find((l) => l.period === round);
        const holes = ls?.linescores?.length || 0;
        p.thru = holes >= 18 || (roundDone && ls?.displayValue) ? "F" : holes ? String(holes) : "–";
        p.today = ls?.displayValue ?? "";
      });
      ents.forEach((p) => {
        if (!p.scoreText || !isFinite(p.toPar)) { p.pos = p.order; p.tied = false; return; }
        const same = ents.filter((q) => q.scoreText === p.scoreText);
        p.pos = Math.min(...same.map((q) => q.order));
        p.tied = same.length > 1;
      });
    } else ents.forEach((p) => { p.pos = p.order; p.tied = false; });
    ents.forEach((p) => delete p.raw);
    ents.sort((a, b) => a.order - b.order);
    // golf: the competition goes "final" at the end of each round, so use the tournament's status
    const state = unit === "golf" ? (e.status || st).type?.state || "pre" : stateOf(c, e);
    const detail = state === "pre" ? fmtWhen(c.date || e.date)
      : state === "in" ? (unit === "race" ? `Lap ${st.period || 0}` : st.type?.shortDetail || `Round ${st.period || 1}`)
      : st.type?.shortDetail || "Final";
    return { kind: "field", unit, id: String(c.id), eventName: e.name, state, detail, date: c.date || e.date, entrants: ents };
  }
  const posLabel = (p) => (p ? (p.tied ? "T" : "") + p.pos : "–");
  function pickFieldComp(e) {
    const comps = allComps(e);
    return comps.find((c) => /race/i.test(c.type?.abbreviation || "")) || comps[comps.length - 1];
  }

  // -------------------------------------------------------------- grading
  // -> { cls: won|lost|live|pending|push|void, label, current?, target? }
  function ou(side, line, val, final) {
    const base = { current: val, target: line };
    if (side !== "under") {
      if (val > line) return { ...base, cls: "won", label: final ? "Won" : "Hit" };
      if (final) return val === line ? { ...base, cls: "push", label: "Push" } : { ...base, cls: "lost", label: "Lost" };
      const need = Math.floor(line) + 1 - val;
      return { ...base, cls: "live", label: `Needs ${need} more` };
    }
    if (val > line) return { ...base, cls: "lost", label: "Lost" };
    if (final) return val === line ? { ...base, cls: "push", label: "Push" } : { ...base, cls: "won", label: "Won" };
    return { ...base, cls: "live", label: `${+(line - val).toFixed(1)} under` };
  }
  const propLine = (leg) => (propOf(famOf(leg), leg.stat)?.yes ? 0.5 : leg.line);
  const propSide = (leg) => (propOf(famOf(leg), leg.stat)?.yes ? "over" : leg.side);

  function grade(leg, g) {
    if (!g) return { cls: "pending", label: "Loading" };
    if (g.error) return { cls: "pending", label: "No data yet" };
    const final = g.state === "post";
    if (g.state === "pre") {
      const r = { cls: "pending", label: "Starts " + fmtWhen(g.date) };
      if (leg.market === "prop") Object.assign(r, { current: 0, target: propLine(leg) });
      return r;
    }
    if (leg.kind === "team") return gradeTeam(leg, g, final);
    if (leg.kind === "fight") return gradeFight(leg, g, final);
    if (leg.kind === "tennis") return gradeTennis(leg, g, final);
    if (leg.kind === "field") return gradeField(leg, g, final);
    return { cls: "void", label: "Unknown bet" };
  }

  function gradeTeam(leg, g, final) {
    const fam = famOf(leg);
    const mine = g.teams.find((t) => t.id === String(leg.teamId));
    const opp = g.teams.find((t) => t.id !== String(leg.teamId));
    if (leg.market === "total") return ou(leg.side, leg.line, g.teams.reduce((s, t) => s + t.score, 0), final);
    if (leg.market === "draw") {
      const [a, b] = g.teams;
      if (final) return a.score === b.score ? { cls: "won", label: "Won" } : { cls: "lost", label: "Lost" };
      const lead = a.score > b.score ? a : b;
      return { cls: "live", label: a.score === b.score ? "Level" : `${lead.abbr} up ${Math.abs(a.score - b.score)}` };
    }
    if (leg.market === "prop") {
      const p = g.players[String(leg.playerId)];
      const line = propLine(leg);
      if (!p) return final ? { cls: "void", label: "Did not play" } : { cls: "pending", label: "Not in box score yet", current: 0, target: line };
      if (final && p.dnp) return { cls: "void", label: "Did not play" };
      const pr = propOf(fam, leg.stat);
      const val = (pr?.sum || []).reduce((s, k) => s + (p.vals[k] || 0), 0);
      const r = ou(propSide(leg), line, val, final);
      if (pr?.yes && r.cls === "live") r.label = "Not yet";
      return r;
    }
    if (!mine || !opp) return { cls: "void", label: "Team not found" };
    if (leg.market === "teamTotal") return ou(leg.side, leg.line, mine.score, final);
    const d = mine.score - opp.score;
    if (leg.market === "ml") {
      if (final) return d > 0 ? { cls: "won", label: "Won" } : d < 0 || fam?.draw ? { cls: "lost", label: "Lost" } : { cls: "push", label: "Push" };
      return { cls: "live", label: d > 0 ? `Up ${d}` : d < 0 ? `Down ${-d}` : "Tied" };
    }
    if (leg.market === "spread") {
      const m = +(d + leg.line).toFixed(1);
      if (final) return m > 0 ? { cls: "won", label: "Won" } : m < 0 ? { cls: "lost", label: "Lost" } : { cls: "push", label: "Push" };
      return { cls: "live", label: m > 0 ? `Covering by ${m}` : m < 0 ? `Short by ${-m}` : "On the number" };
    }
    return { cls: "void", label: "Unknown bet" };
  }

  const secs = (clock) => { const [m, s] = String(clock || "0:00").split(":").map(Number); return (m || 0) * 60 + (s || 0); };
  function gradeFight(leg, g, final) {
    const decided = g.fighters.some((f) => f.winner);
    const wentDistance = /decision/i.test(g.method) || (g.period >= g.rounds && secs(g.clock) >= 300);
    if (leg.market === "winner") {
      if (final) return !decided ? { cls: "void", label: "Draw / no contest" } : g.fighters.find((f) => f.id === leg.pickId)?.winner ? { cls: "won", label: "Won" } : { cls: "lost", label: "Lost" };
      return { cls: "live", label: `Round ${g.period || 1}` };
    }
    if (leg.market === "distance") {
      if (final) return wentDistance === (leg.side !== "no") ? { cls: "won", label: "Won" } : { cls: "lost", label: "Lost" };
      return { cls: "live", label: `Round ${g.period || 1}` };
    }
    if (leg.market === "rounds") {
      if (final) {
        const elapsed = (g.period - 1) + secs(g.clock) / 300;
        return ou(leg.side, leg.line, +elapsed.toFixed(2), true);
      }
      const done = (g.period || 1) - 1;
      if (done > leg.line) return leg.side === "under" ? { cls: "lost", label: "Lost" } : { cls: "won", label: "Hit" };
      return { cls: "live", label: `Round ${g.period || 1}` };
    }
    return { cls: "void", label: "Unknown bet" };
  }

  function gradeTennis(leg, g, final) {
    if (leg.market === "winner") {
      if (final) return g.players.find((p) => p.id === leg.pickId)?.winner ? { cls: "won", label: "Won" } : { cls: "lost", label: "Lost" };
      const me = g.players.find((p) => p.id === leg.pickId);
      const other = g.players.find((p) => p.id !== leg.pickId);
      const won = (a, b) => a.sets.filter((s, i) => b.sets[i] && s.g > b.sets[i].g && (s.g >= 6)).length;
      const ms = me && other ? won(me, other) : 0, os = me && other ? won(other, me) : 0;
      return { cls: "live", label: `Sets ${ms}–${os}` };
    }
    if (leg.market === "games") {
      const total = g.players.reduce((s, p) => s + p.sets.reduce((a, x) => a + x.g, 0), 0);
      return ou(leg.side, leg.line, total, final);
    }
    return { cls: "void", label: "Unknown bet" };
  }

  function gradeField(leg, g, final) {
    const p = g.entrants.find((x) => x.id === leg.pickId);
    if (!p) return { cls: "void", label: "Not in the field" };
    if (leg.market === "win") {
      if (final) return p.winner || (p.pos === 1 && !p.tied) ? { cls: "won", label: "Won" } : { cls: "lost", label: `Finished ${posLabel(p)}` };
      return { cls: "live", label: `Currently ${posLabel(p)}` };
    }
    if (leg.market === "top") {
      if (final) return p.pos <= leg.line ? { cls: "won", label: `Won (${posLabel(p)})` } : { cls: "lost", label: `Finished ${posLabel(p)}` };
      return { cls: "live", label: `Currently ${posLabel(p)}` };
    }
    return { cls: "void", label: "Unknown bet" };
  }

  // ----------------------------------------------------------- bet wording
  function betText(leg) {
    const fam = famOf(leg);
    const ouTxt = (leg.side === "under" ? "Under " : "Over ") + leg.line;
    switch (leg.market) {
      case "ml": return fam?.draw ? "To win (90 min)" : "To win";
      case "draw": return "Draw (90 min)";
      case "spread": return `${fam?.spreadName || "Spread"} ${fmtLine(leg.line)}`;
      case "total": return `Game total: ${ouTxt.toLowerCase()} ${totalUnit(fam)}`;
      case "teamTotal": return `Team total: ${ouTxt.toLowerCase()} ${totalUnit(fam)}`;
      case "prop": {
        const pr = propOf(fam, leg.stat);
        if (!pr) return "Player prop";
        return pr.yes ? pr.label : `${ouTxt} ${pr.label.toLowerCase()}`;
      }
      case "winner": return leg.kind === "tennis" ? "To win the match" : "To win the fight";
      case "rounds": return `${ouTxt} rounds`;
      case "distance": return leg.side === "no" ? "Fight does not go the distance" : "Fight goes the distance";
      case "games": return `${ouTxt} total games`;
      case "win": return "To win";
      case "top": return `Top ${leg.line} finish`;
    }
    return "";
  }
  const nick = (n) => String(n || "").trim().split(/\s+/).slice(-1)[0] || "";
  function legShort(l) {
    const ou = `${l.side === "under" ? "U" : "O"}${l.line ?? ""}`, game = String(l.matchup || "").replace(/ (at|vs\.?) /, "/");
    switch (l.market) {
      case "ml": case "winner": case "win": return nick(l.pick);
      case "spread": return `${nick(l.pick)} ${fmtLine(l.line)}`;
      case "teamTotal": return `${nick(l.pick)} ${ou}`;
      case "total": case "games": case "rounds": return `${ou}${game ? " " + game : ""}`;
      case "draw": return `Draw${game ? " " + game : ""}`;
      case "top": return `${nick(l.pick)} top ${l.line}`;
      case "prop": { const pr = propOf(famOf(l), l.stat); return `${nick(l.pick)} ${pr ? (pr.yes ? pr.label : `${ou} ${pr.label.toLowerCase()}`) : "prop"}`; }
    }
    return nick(l.pick) || betText(l);
  }
  // what to call a parlay: its own name if you gave it one, otherwise its legs
  function slipLabel(sl, max = 60) {
    if (!sl) return "Parlay";
    if (sl.name && !AUTO.test(sl.name)) return sl.name;
    if (!sl.legs?.length) return "Parlay";
    const t = sl.legs.map(legShort).join(" · ");
    return t.length > max ? t.slice(0, max - 1).replace(/[\s·]+$/, "") + "…" : t;
  }
  function slipTitle(leg) {
    if (leg.market === "total" || leg.market === "rounds" || leg.market === "distance" || leg.market === "games" || leg.market === "draw") return betText(leg);
    return `${leg.pick || ""}: ${betText(leg)}`;
  }

  // ------------------------------------------------------------- refresh
  const gameKey = (leg) => `${leg.path}|${leg.eventId}|${leg.kind === "team" ? "" : leg.compId || ""}`;

  async function findEvent(get, sport, leg) {
    for (const url of [sbURL(sport, leg.path, null), sbURL(sport, leg.path, leg.date)]) {
      const sb = await get(url).catch(() => null);
      const e = sb?.events?.find((x) => String(x.id) === String(leg.eventId));
      if (e) return e;
    }
    throw new Error("event not found");
  }

  // every leg in every slip (My Parlays shows them all at once)
  // plus the legs of Social posts on screen, so they're graded live too
  let socialLegs = () => [];
  const allLegs = () => [...state.slips.flatMap((sl) => (sl.done ? sl.legs.filter((l) => !l.final) : sl.legs)), ...socialLegs()];
  const SETTLED = /^(won|lost|push|void)$/;
  // a leg in history keeps its result, so old games never need loading again
  const resOf = (leg) => leg.final || grade(leg, games[gameKey(leg)]);
  function freeze() {
    let ch = false;
    state.slips.filter((x) => x.done).forEach((sl) => sl.legs.forEach((l) => {
      if (l.final) return;
      const r = grade(l, games[gameKey(l)]);
      if (SETTLED.test(r.cls)) { l.final = { cls: r.cls, label: r.label }; ch = true; }
    }));
    if (ch) save();
  }

  async function refresh() {
    const reqs = new Map();
    const get = (url) => { if (!reqs.has(url)) reqs.set(url, getJSON(url)); return reqs.get(url); };
    const uniq = new Map();
    allLegs().forEach((l) => { if (!uniq.has(gameKey(l))) uniq.set(gameKey(l), l); });
    loadSlipInjuries();
    await Promise.all([...uniq.values()].map(async (leg) => {
      const key = gameKey(leg);
      const sport = sportOf(leg);
      try {
        if (leg.kind === "team") {
          const g = normSummary(await get(API + leg.path + "/summary?event=" + leg.eventId), FAMILIES[sport.family]);
          if (sport.live === "situation" && g.state === "in") {
            try {
              const sb = await get(sbURL(sport, leg.path, leg.date));
              g.situation = sb.events?.find((x) => String(x.id) === String(leg.eventId))?.competitions?.[0]?.situation || null;
            } catch (_) {}
          }
          games[key] = g;
        } else {
          const e = await findEvent(get, sport, leg);
          const c = allComps(e).find((x) => String(x.id) === String(leg.compId));
          if (!c) throw new Error("competition not found");
          games[key] = leg.kind === "fight" ? normFight(e, c) : leg.kind === "tennis" ? normMatch(e, c) : normField(e, c, sport.unit);
        }
      } catch (err) {
        console.warn("refresh", leg, err);
        if (!games[key]) games[key] = { error: true };
      }
    }));
    syncOdds();
    freeze();
    lastUpdate = new Date();
    renderAll();
    schedule();
  }

  // ---- market odds: follow the sportsbook line until the game starts, then keep the closing number
  function marketOdds(leg, o) {
    if (leg.market === "prop") {
      const pl = sportOf(leg).props && propLines(leg.path, leg.eventId, sportOf(leg).family).by?.[leg.playerId]?.lines[leg.stat];
      if (!pl) return null;
      const odds = bookOdds(pl, leg.line, leg.side);
      if (pl.yes || pl.line === leg.line) return { odds, line: pl.yes ? undefined : pl.line, openLine: pl.openLine ?? null };
      return odds != null ? { odds, line: leg.line } : pl.alt ? null : { odds: null, line: pl.line, openLine: pl.openLine ?? null };
    }
    if (!o) return null;
    switch (leg.market) {
      case "ml": return o.ml?.[leg.teamId] != null ? { odds: o.ml[leg.teamId], openOdds: o.mlOpen?.[leg.teamId] ?? null } : null;
      case "draw": return o.draw != null ? { odds: o.draw } : null;
      case "spread": { const sp = o.sp?.[leg.teamId]; return sp ? { odds: sp.odds, line: sp.line, openLine: o.spOpen?.[leg.teamId] ?? null } : null; }
      case "total": return o.total ? { odds: leg.side === "under" ? o.total.under : o.total.over, line: o.total.line, openLine: o.total.openLine ?? null } : null;
    }
    return null;
  }
  function syncOdds() {
    let changed = false;
    for (const leg of allLegs()) {
      const g = games[gameKey(leg)];
      if (!g || g.state !== "pre") continue;
      const mk = marketOdds(leg, g.odds);
      if (!mk || (mk.odds == null && mk.line == null)) continue;
      const same = leg.mkt && leg.mkt.odds === mk.odds && leg.mkt.line === mk.line;
      if (!same) { leg.mkt = { ...mk, at: new Date().toISOString() }; changed = true; }
      // fill odds the user left blank (and keep following the market) when the line matches theirs
      const lineOk = mk.line == null || mk.line === leg.line;
      if (lineOk && mk.odds != null && (leg.odds == null || leg.oddsAuto) && leg.odds !== mk.odds) { leg.odds = mk.odds; leg.oddsAuto = true; changed = true; }
    }
    if (changed) save();
  }
  // did you get a better number than the one it closed at? 1 yes, -1 no, 0 same, null unknown
  function clv(leg) {
    const mk = leg.mkt, g = games[gameKey(leg)];
    if (!mk || leg.oddsAuto || !(leg.final || (g && !g.error && g.state !== "pre"))) return null;
    if (mk.line != null && leg.line != null && mk.line !== leg.line) return Math.sign((leg.market === "spread" ? leg.line - mk.line : leg.side === "under" ? leg.line - mk.line : mk.line - leg.line));
    return leg.odds != null && mk.odds != null ? Math.sign(toDec(leg.odds) - toDec(mk.odds)) : null;
  }
  // short note under a leg's odds: where the market is now, or where it closed
  function oddsNote(leg) {
    const mk = leg.mkt;
    const g = games[gameKey(leg)];
    if (!mk) return leg.kind === "team" && leg.market === "prop" ? "" : "";
    const bits = [];
    const started = leg.final || (g && g.state !== "pre");
    if (clv(leg) === 1) bits.push("beat the close");
    const fl = (v) => (leg.market === "spread" ? fmtLine(v) : String(v));   // totals have no +/- sign
    if (mk.line != null && leg.line != null && mk.line !== leg.line) bits.push(`${started ? "closed" : "line now"} ${fl(mk.line)}`);
    if (leg.oddsAuto) bits.push(started ? "closing odds" : "market odds");
    else if (mk.odds != null && mk.odds !== leg.odds) bits.push(`${started ? "closed" : "now"} ${fmtOdds(mk.odds)}`);
    if (mk.openOdds != null && mk.openOdds !== mk.odds) bits.push(`opened ${fmtOdds(mk.openOdds)}`);
    else if (mk.openLine != null && mk.openLine !== mk.line) bits.push(`opened ${fl(mk.openLine)}`);
    return bits.join(" · ");
  }

  function schedule() {
    clearTimeout(timer);
    const soon = allLegs().some((l) => {
      const g = games[gameKey(l)];
      return !g || g.error || g.state === "in" || (g.state === "pre" && new Date(g.date) - Date.now() < 15 * 60000);
    });
    if (allLegs().length) timer = setTimeout(refresh, soon ? REFRESH_LIVE : REFRESH_IDLE);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && allLegs().length) refresh(); });

  // ================================================================ BOARD
  const curSport = () => window.sportByKey(board.sport);
  const curPath = () => { const s = curSport(); return s.leagues ? s.leagues[board.league]?.path : s.path; };
  const curLabel = () => { const s = curSport(); return s.leagues ? s.leagues[board.league]?.label : s.label; };
  const usesDate = (s) => s.kind === "team" || s.kind === "tennis";

  const addDays = (ymd, n) => { const d = new Date(ymd + "T12:00:00"); d.setDate(d.getDate() + n); return ymdLocal(d); };
  async function loadBoard() {
    const sport = curSport(), path = curPath(), tok = (board.tok = {});
    board.loading = true; board.err = false; board.draft = null; board.search = "";
    renderBoard();
    try {
      let date = board.date, d, found = false;
      for (let i = 0; i < 8; i++) {
        d = await getJSON(sbURL(sport, path, usesDate(sport) ? apiDate(date) : null));
        if (tok !== board.tok) return;
        found = sport.kind !== "team" || (d.events || []).some((e) => e.status.type.state !== "post");
        if (found || !board.auto) break;
        date = addDays(date, 1);
      }
      if (found) board.date = date;
      board.data = d;
    } catch (_) { if (tok !== board.tok) return; board.data = null; board.err = true; }
    board.loading = false;
    renderBoard();
  }

  function leagueNav(sport, sel) {
    if (!sport.leagues) return "";
    return `<div class="league-nav" role="group" aria-label="League">${sport.leagues.map((l, i) => `
      <button type="button" class="lg-chip" data-league="${i}" aria-pressed="${i === sel}">${l.logo ? `<span class="chip-img"><img src="${esc(l.logo)}" alt="" loading="lazy"></span>` : ""}${esc(l.label)}</button>`).join("")}</div>`;
  }

  function renderBoard() {
    const sport = curSport();
    const dt = new Date(board.date + "T12:00:00");
    const dayTxt = board.date === ymdLocal() ? "Today" : board.date === addDays(ymdLocal(), 1) ? "Tomorrow" : dt.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
    const date = usesDate(sport)
      ? `<div class="date-nav"><button type="button" class="icon-btn" data-day="-1" aria-label="Previous day" ${board.date <= ymdLocal() ? "disabled" : ""}>‹</button>
         <label class="date-pick"><b>${esc(dayTxt)}</b><input type="date" id="boardDate" value="${board.date}" min="${ymdLocal()}" aria-label="Pick a date"></label>
         <button type="button" class="icon-btn" data-day="1" aria-label="Next day">›</button></div>` : "";
    const search = sport.kind === "field" ? `<input id="fieldSearch" class="input" type="search" placeholder="Find a ${sport.unit === "golf" ? "golfer" : "driver"}" value="${esc(board.search)}">` : "";
    $("#board").innerHTML = `${date || search ? `<div class="board-sub">${date}${search}</div>` : ""}<div id="boardList" class="board-list"></div>`;
    renderBoardList();
  }

  function renderBoardList() {
    const el = $("#boardList");
    if (!el) return;
    const sport = curSport();
    if (board.loading) { el.innerHTML = `<p class="muted pad">Loading ${esc(curLabel())}…</p>`; return; }
    if (board.err) { el.innerHTML = `<p class="muted pad">Couldn't load ${esc(curLabel())}. Check your connection and try again.</p>`; return; }
    const events = board.data?.events || [];
    board.byId = {};
    let html = "";
    if (sport.kind === "team") html = events.map(teamMatchup).join("");
    else if (sport.kind === "fight") html = events.map(fightEvent).join("");
    else if (sport.kind === "tennis") html = events.map(tennisEvent).join("");
    else html = events.map(fieldEvent).join("");
    el.innerHTML = html.trim() ? html : usesDate(sport)
      ? `<div class="pad empty-board"><p class="muted">No ${esc(curLabel())} games left ${board.date === ymdLocal() ? "today" : "on this date"}.</p><button type="button" class="btn btn-ghost btn-sm" data-day="1">Next day →</button></div>`
      : `<p class="muted pad">No upcoming ${esc(curLabel())} event right now.</p>`;
  }

  // is this exact bet already in the open parlay?
  const findLeg = (q) => state.legs.find((l) => String(l.eventId) === String(q.eventId) && String(l.compId || "") === String(q.compId || "") && l.market === q.market
    && (!q.pick || String(l.teamId || l.pickId || "") === String(q.pick)) && (!q.side || l.side === q.side)
    && (q.market !== "prop" || (String(l.playerId) === String(q.player) && l.stat === q.stat)));
  const mk = (attrs, top, sub, cls = "", on = false) => `<button type="button" class="mk ${cls}" data-act="pick" ${attrs}${on ? ' aria-pressed="true"' : ""}>${top}${sub ? `<small>${sub}</small>` : ""}</button>`;

  const flagChips = (fl) => (fl.length ? `<div class="flags">${fl.map((f) => `<span>${f.team?.logo ? `<img src="${esc(f.team.logo)}" alt="">` : ""}${esc(f.t)}</span>`).join("")}</div>` : "");
  function teamMatchup(e) {
    const sport = curSport(), fam = FAMILIES[sport.family];
    const c = e.competitions[0];
    const teams = awayHome(c.competitors.map(teamOf));
    const state = e.status.type.state;
    if (state === "post") return "";   // finished games can't be bet
    const m = {
      mid: String(e.id), kind: "team", eventId: String(e.id), date: e.date, state, teams,
      odds: parseOdds(c.odds?.[0], teams, fam), label: `${teams[0].abbr} at ${teams[1].abbr}`,
    };
    board.byId[m.mid] = m;
    const o = m.odds || { ml: {}, sp: {} };
    const status = state === "pre" ? fmtWhen(e.date) : esc(e.status.type.shortDetail);
    const on = (market, pick, side) => !!findLeg({ eventId: m.eventId, market, pick, side });
    const open = ext.gameHref(sport.key, board.league, m.eventId);
    const fl = state === "pre" ? ext.edge.flags(curPath(), { id: m.eventId, date: e.date, teams }, m.odds) : [];
    const rows = teams.map((t, i) => {
      const sp = o.sp?.[t.id];
      const side = i === 0 ? "over" : "under";
      const tot = o.total;
      return `
        <div class="mt"><a class="team-link" href="${open}" title="Open this match">
          <img src="${esc(t.logo)}" alt="" loading="lazy"><span class="mt-name">${esc(t.name)}</span></a>
          ${t.record ? `<span class="mt-rec">${esc(t.record)}</span>` : ""}${state !== "pre" ? `<b class="mt-score">${t.score}</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="spread" data-pick="${t.id}"`, sp ? fmtLine(sp.line) : "—", sp?.odds != null ? fmtOdds(sp.odds) : "", "", on("spread", t.id))}
        ${mk(`data-mid="${m.mid}" data-market="ml" data-pick="${t.id}"`, o.ml?.[t.id] != null ? fmtOdds(o.ml[t.id]) : "Win", "", "", on("ml", t.id))}
        ${mk(`data-mid="${m.mid}" data-market="total" data-side="${side}"`, tot ? `${i === 0 ? "O" : "U"} ${tot.line}` : i === 0 ? "Over" : "Under", tot?.[side] != null ? fmtOdds(tot[side]) : "", "", on("total", "", side))}`;
    }).join("");
    const draw = fam.draw ? `<div class="mt"><span class="mt-name muted">Draw</span></div><span></span>${mk(`data-mid="${m.mid}" data-market="draw"`, o.draw != null ? fmtOdds(o.draw) : "Draw", "", "", on("draw"))}<span></span>` : "";
    return `
      <div class="match card can-open ${board.draft?.mid === m.mid ? "is-open" : ""}" data-mid="${m.mid}" data-open="${open}">
        <div class="match-meta"><span class="${state === "in" ? "txt-live" : ""}">${status}</span><a href="${open}">Open match ›</a></div>
        ${flagChips(fl)}
        <div class="match-grid">
          <span></span><span class="mh">${esc(fam.spreadName)}</span><span class="mh">Moneyline</span><span class="mh">Total</span>
          ${rows}${draw}
        </div>
        <div class="match-more">
          ${sport.props ? `<a class="mk mk-text mk-main" href="${open}/props">Player props</a>` : mk(`data-mid="${m.mid}" data-market="prop"`, "Player props", "", "mk-text mk-main")}
          ${sport.props ? "" : mk(`data-mid="${m.mid}" data-market="teamTotal" data-pick="${teams[0].id}"`, "Team totals", "", "mk-text")}
        </div>
        ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
      </div>`;
  }

  const boutHref = ([a, b]) => (a && b ? `#bout/${board.sport}/${board.league}/${a.id}-${b.id}/${encodeURIComponent(a.name)}~${encodeURIComponent(b.name)}` : "");
  function fightEvent(e) {
    const comps = [...allComps(e)].reverse();   // ESPN lists prelims first; show the main event first
    const fights = comps.filter((c) => stateOf(c, e) !== "post").map((c) => {
      const f = normFight(e, c);
      const m = { ...f, mid: f.id, eventId: String(e.id), compId: f.id, label: f.fighters.map((x) => x.name).join(" vs. ") };
      board.byId[m.mid] = m;
      const rows = f.fighters.map((x) => `
        <div class="mt">${face(x.name, headshot(curPath(), x.id), x.flag)}<span class="mt-name">${esc(x.name)}</span>
          ${x.record ? `<span class="mt-rec">${esc(x.record)}</span>` : ""}${x.winner ? `<b class="mt-score up">W</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="winner" data-pick="${x.id}"`, "To win", "", "", !!findLeg({ eventId: e.id, compId: m.compId, market: "winner", pick: x.id }))}`).join("");
      return `
        <div class="match card can-open ${board.draft?.mid === m.mid ? "is-open" : ""}" data-open="${boutHref(f.fighters)}">
          <div class="match-meta"><span class="${f.state === "in" ? "txt-live" : ""}">${esc(f.detail)} · ${esc(f.weight)}, ${f.rounds} rounds</span><a href="${boutHref(f.fighters)}">Open match ›</a></div>
          <div class="match-grid two">${rows}</div>
          <div class="match-more">
            ${mk(`data-mid="${m.mid}" data-market="rounds" data-side="over"`, "Total rounds", "", "mk-text")}
            ${mk(`data-mid="${m.mid}" data-market="distance" data-side="yes"`, "Goes the distance", "", "mk-text")}
          </div>
          ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
        </div>`;
    }).join("");
    if (!fights) return "";
    return `<div class="event-head"><h3>${esc(e.name)}</h3><span class="muted small">${esc(fmtWhen(e.date))}</span></div>${fights}`;
  }

  function tennisEvent(e) {
    const comps = allComps(e)
      .filter((c) => stateOf(c, e) !== "post" && (ymdLocal(new Date(c.date)) === board.date || stateOf(c, e) === "in"))
      .sort((a, b) => (/doubles/i.test(a._group) - /doubles/i.test(b._group)) || new Date(a.date) - new Date(b.date));
    if (!comps.length) return "";
    const rows = comps.map((c) => {
      const t = normMatch(e, c);
      const m = { ...t, mid: t.id, eventId: String(e.id), compId: t.id, label: t.players.map((p) => p.name).join(" vs. ") };
      board.byId[m.mid] = m;
      const bout = t.players.length === 2 && t.players.every((p) => /^\d+$/.test(p.id)) ? boutHref(t.players) : "";
      const ps = t.players.map((p) => `
        <div class="mt">${face(p.name, /-/.test(p.id) ? "" : headshot(curPath(), p.id), p.flag)}<span class="mt-name">${esc(p.name)}</span>
          ${t.state !== "pre" ? `<span class="mt-sets mono">${p.sets.map((s) => s.g).join(" ")}</span>` : ""}${p.winner ? `<b class="mt-score up">W</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="winner" data-pick="${p.id}"`, "To win", "", "", !!findLeg({ eventId: e.id, compId: m.compId, market: "winner", pick: p.id }))}`).join("");
      return `
        <div class="match card ${bout ? "can-open" : ""} ${board.draft?.mid === m.mid ? "is-open" : ""}" ${bout ? `data-open="${bout}"` : ""}>
          <div class="match-meta"><span class="${t.state === "in" ? "txt-live" : ""}">${esc([t.detail, t.group, t.round].filter(Boolean).join(" · "))}</span>${bout ? `<a href="${bout}">Open match ›</a>` : ""}</div>
          <div class="match-grid two">${ps}</div>
          <div class="match-more">${mk(`data-mid="${m.mid}" data-market="games" data-side="over"`, "Total games", "", "mk-text")}</div>
          ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
        </div>`;
    }).join("");
    return `<div class="event-head"><h3>${esc(e.name)}</h3></div>${rows}`;
  }

  function fieldEvent(e) {
    const sport = curSport();
    const c = pickFieldComp(e);
    if (!c) return "";
    const f = normField(e, c, sport.unit);
    if (f.state === "post") return "";
    const m = { ...f, mid: f.id, eventId: String(e.id), compId: f.id, label: e.name };
    board.byId[m.mid] = m;
    const q = board.search.trim().toLowerCase();
    const list = f.entrants.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, q ? 200 : 60);
    const golf = sport.unit === "golf";
    const rows = list.map((p) => `
      <button type="button" class="entrant" data-act="pick" data-mid="${m.mid}" data-market="win" data-pick="${p.id}">
        <span class="mono pos">${f.state === "pre" ? "" : posLabel(p)}</span>
        <span class="ent-name">${face(p.name, headshot(curPath(), p.id), p.flag, "face-sm")}${esc(p.name)}</span>
        ${golf && f.state !== "pre" ? `<span class="mono">${esc(p.scoreText)}</span><span class="mono muted">${esc(p.thru)}</span>` : "<span></span><span></span>"}
      </button>`).join("");
    return `
      <div class="match card ${board.draft?.mid === m.mid ? "is-open" : ""}">
        <div class="event-head inside"><h3>${esc(e.name)}</h3><span class="muted small ${f.state === "in" ? "txt-live" : ""}">${esc(f.detail)}</span></div>
        ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
        <div class="entrants">
          <div class="entrant head"><span>Pos</span><span>${golf ? "Golfer" : "Driver"}</span>${golf ? "<span>Score</span><span>Thru</span>" : "<span></span><span></span>"}</div>
          ${rows || `<p class="muted small pad">${q ? `No one matches "${esc(board.search)}".` : "The field isn't posted yet."}</p>`}
        </div>
        ${!q && f.entrants.length > 60 ? `<p class="muted small">Showing the top 60. Search to find anyone else.</p>` : ""}
      </div>`;
  }

  // ------------------------------------------------------------- editor
  function marketsFor(m) {
    const fam = FAMILIES[curSport().family];
    if (m.kind === "team") return [["ml", "Moneyline"], fam.draw && ["draw", "Draw"], ["spread", fam.spreadName], ["total", "Game total"], ["teamTotal", "Team total"], ["prop", "Player prop"]].filter(Boolean);
    if (m.kind === "fight") return [["winner", "Fighter to win"], ["rounds", "Total rounds"], ["distance", "Goes the distance"]];
    if (m.kind === "tennis") return [["winner", "Match winner"], ["games", "Total games"]];
    return [["win", "To win"], ["top", "Top finish"]];
  }

  function applyDefaults(m, d) {
    const o = m.odds || {};
    d.line = ""; d.odds = "";
    if (["total", "teamTotal", "prop", "rounds", "games"].includes(d.market) && !["over", "under"].includes(d.side)) d.side = "over";
    if (d.market === "distance" && !["yes", "no"].includes(d.side)) d.side = "yes";
    if (m.kind === "team") {
      if (["ml", "spread", "teamTotal"].includes(d.market) && !m.teams.some((t) => t.id === d.pick)) d.pick = m.teams[0].id;
      if (d.market === "ml") d.odds = o.ml?.[d.pick] ?? "";
      if (d.market === "draw") d.odds = o.draw ?? "";
      if (d.market === "spread" && o.sp?.[d.pick]) { d.line = o.sp[d.pick].line; d.odds = o.sp[d.pick].odds ?? ""; }
      if (d.market === "total" && o.total) { d.line = o.total.line; d.odds = (d.side === "under" ? o.total.under : o.total.over) ?? ""; }
      if (d.market === "prop") {
        d.stat ||= FAMILIES[curSport().family].props[0].k;
        loadRosters(m);
        if (curSport().props) {
          const c = propLines(curPath(), m.eventId, curSport().family);
          if (c.busy) c.p.then(() => { if (board.draft?.mid === m.mid) { if (!board.replace) fillProp(m); renderBoardList(); } });
        }
      }
    }
    if (m.kind === "fight") {
      if (d.market === "rounds") d.line = (m.rounds || 3) - 0.5;
      if (d.market === "winner" && !m.fighters.some((f) => f.id === d.pick)) d.pick = m.fighters[0]?.id;
    }
    if (m.kind === "tennis") {
      if (d.market === "games") d.line = 22.5;
      if (d.market === "winner" && !m.players.some((p) => p.id === d.pick)) d.pick = m.players[0]?.id;
    }
    if (m.kind === "field") {
      if (d.market === "top") d.line = 10;
      if (!m.entrants.some((p) => p.id === d.pick)) d.pick = m.entrants[0]?.id;
    }
    if (d.odds !== "" && d.odds != null) d.odds = fmtOdds(Number(d.odds));
  }

  // ---- prop player picker: starters first, then bench, for each team ----
  // Starters come from the game's box score once it has one (actual lineup), otherwise from ESPN's
  // depth chart (NFL, NBA, NHL, MLB). With neither (college, soccer before lineups), players are
  // sorted by season production. Linemen, punters and other non-prop positions are left out.
  const DEPTH = "https://site.web.api.espn.com/apis/site/v2/sports/";
  const NO_PROPS_FB = /^(OT|OG|G|C|T|OL|LT|LG|RG|RT|LS|H|P)$/;
  const FB_ORDER = ["QB", "RB", "FB", "HB", "WR", "TE", "K", "PK"];
  const isPitcher = (P) => /^(P|SP|RP|CL)$/.test(P);
  const num0 = (v) => parseFloat(String(v ?? "").replace(/,/g, "")) || 0;

  const pickProps = (fam, keys) => keys.map((k) => fam.props.find((p) => p.k === k)).filter(Boolean);
  // the stat buttons offered for a player: by position, and for basketball by what they actually do
  function propsFor(fam, pos, sv) {
    const P = String(pos || "").toUpperCase();
    if (fam === FAMILIES.football) {
      if (P === "QB") return pickProps(fam, ["PYD", "PTD", "CMP", "ATT", "INT", "RYD", "PRY", "CAR", "ATD"]);
      if (/^(RB|FB|HB)$/.test(P)) return pickProps(fam, ["RYD", "CAR", "RRY", "REC", "RCY", "ATD", "TD", "LRUSH"]);
      if (/^(WR|TE)$/.test(P)) return pickProps(fam, ["REC", "RCY", "ATD", "LREC", "RRY", "TD"]);
      if (/^(K|PK)$/.test(P)) return pickProps(fam, ["KPT", "FGM"]);
      return pickProps(fam, ["TKL", "SCK"]);
    }
    if (fam === FAMILIES.basketball) {
      const g = sv?.game || {};
      const has = Object.keys(g).length > 0;
      const n = (k) => num0(g[k]);
      const threes = n("avgThreePointFieldGoalsMade"), blk = n("avgBlocks"), stl = n("avgSteals");
      const keys = ["PTS"];
      if (!has || threes >= 1.5) keys.push("3PM");             // shooters: threes right after points
      keys.push("REB", "AST", "PRA", "PR", "PA", "RA");
      if (has && threes >= 0.5 && threes < 1.5) keys.push("3PM");
      if (!has || blk >= 0.6) keys.push("BLK");
      if (!has || stl >= 0.8) keys.push("STL");
      if (!has || blk + stl >= 1.2) keys.push("SB");
      keys.push("TO");
      return pickProps(fam, keys);
    }
    if (fam === FAMILIES.hockey) {
      if (P === "G") return pickProps(fam, ["SV", "GA"]);
      if (/^(D|LD|RD)$/.test(P)) return pickProps(fam, ["SOG", "PTS", "A", "BLK", "HIT", "AGS", "G"]);
      return pickProps(fam, ["AGS", "SOG", "PTS", "G", "A", "HIT", "BLK"]);
    }
    if (fam === FAMILIES.baseball) {
      if (isPitcher(P)) return pickProps(fam, ["K", "OUTS", "HA", "ER", "PBB"]);
      return pickProps(fam, ["H", "HR", "AHR", "HRR", "RBI", "R", "BB", "BK"]);
    }
    if (fam === FAMILIES.soccer) {
      if (/^(G|GK)$/.test(P)) return pickProps(fam, ["SV"]);
      return pickProps(fam, ["AGS", "SOT", "SH", "A", "GA", "G", "CARD", "FC"]);
    }
    return fam.props;
  }
  // short season line under each name in the picker
  function statLine(fam, pos, sv) {
    if (!sv) return "";
    const P = String(pos || "").toUpperCase();
    const f = (cat, k) => sv[cat]?.[k];
    const parts = (arr) => arr.filter(([v]) => v != null && v !== "").map(([v, l]) => `${v} ${l}`).join(" · ");
    if (fam === FAMILIES.basketball) return parts([[f("game", "avgPoints"), "pts"], [f("game", "avgRebounds"), "reb"], [f("game", "avgAssists"), "ast"], [f("game", "avgThreePointFieldGoalsMade"), "3pm"]]);
    if (fam === FAMILIES.football) {
      if (P === "QB") return parts([[f("passing", "passingYards"), "pass yds"], [f("passing", "passingTouchdowns"), "TD"], [f("rushing", "rushingYards"), "rush yds"]]);
      if (/^(RB|FB|HB)$/.test(P)) return parts([[f("rushing", "rushingYards"), "rush yds"], [f("rushing", "rushingTouchdowns"), "TD"], [f("receiving", "receptions"), "rec"]]);
      if (/^(WR|TE)$/.test(P)) return parts([[f("receiving", "receptions"), "rec"], [f("receiving", "receivingYards"), "yds"], [f("receiving", "receivingTouchdowns"), "TD"]]);
      if (/^(K|PK)$/.test(P)) return parts([[f("kicking", "fieldGoalsMade"), "FG"], [f("kicking", "totalKickingPoints"), "pts"]]);
      return parts([[f("defensive", "totalTackles"), "tkl"], [f("defensive", "sacks"), "sacks"]]);
    }
    if (fam === FAMILIES.hockey) return P === "G" ? parts([[f("goalkeeping", "savePct"), "SV%"], [f("goalkeeping", "wins"), "W"]]) : parts([[f("team", "goals"), "G"], [f("team", "assists"), "A"], [f("team", "shotsTotal"), "SOG"]]);
    if (fam === FAMILIES.baseball) return isPitcher(P) ? parts([[f("pitching", "ERA"), "ERA"], [f("pitching", "strikeouts"), "K"]]) : parts([[f("batting", "avg"), "AVG"], [f("batting", "homeRuns"), "HR"], [f("batting", "RBIs"), "RBI"]]);
    return "";
  }
  function usageOf(fam, pos, sv) {
    if (!sv) return 0;
    const P = String(pos || "").toUpperCase();
    const f = (cat, k) => num0(sv[cat]?.[k]);
    if (fam === FAMILIES.basketball) return f("game", "avgMinutes");
    if (fam === FAMILIES.football) return P === "QB" ? f("passing", "passingYards") : /^(RB|FB|HB)$/.test(P) ? f("rushing", "rushingYards") + f("receiving", "receivingYards")
      : /^(WR|TE)$/.test(P) ? f("receiving", "receivingYards") : /^(K|PK)$/.test(P) ? f("kicking", "totalKickingPoints") : f("defensive", "totalTackles");
    if (fam === FAMILIES.hockey) return P === "G" ? f("goalkeeping", "games") * 100 : f("team", "points") * 10 + f("team", "games");
    if (fam === FAMILIES.baseball) return isPitcher(P) ? f("pitching", "innings") : f("batting", "plateAppearances") || f("batting", "gamesPlayed");
    return 0;
  }

  async function loadRosters(m) {
    if (board.rosters[m.mid]) return;
    board.rosters[m.mid] = { loading: true, teams: [] };
    const path = curPath();
    const fam = FAMILIES[curSport().family];
    const opt = (u) => getJSON(u).catch(() => null);
    try {
      // actual starters, once the game has a box score (or soccer lineups are posted)
      const summary = await opt(`${API}${path}/summary?event=${m.eventId}`);
      const boxStarters = new Set();
      (summary?.boxscore?.players || []).forEach((tp) => (tp.statistics || []).forEach((cat) => (cat.athletes || []).forEach((a) => { if (a.starter) boxStarters.add(String(a.athlete.id)); })));
      (summary?.rosters || []).forEach((r) => (r.roster || []).forEach((e) => { if (e.starter && e.athlete) boxStarters.add(String(e.athlete.id)); }));

      const teams = await Promise.all(m.teams.map(async (t) => {
        const [r, dc, st] = await Promise.all([
          getJSON(`${API}${path}/teams/${t.id}/roster`),
          opt(`${DEPTH}${path}/teams/${t.id}/depthcharts`),
          opt(urls.teamStats(path, t.id)),
        ]);
        const stats = st ? teamStatsMap(st) : {};
        const players = [];
        const add = (a) => {
          if (!a?.id || players.some((x) => x.id === String(a.id))) return;   // ESPN can list a player in two groups
          const pos = a.position?.abbreviation || "";
          if (fam === FAMILIES.football && NO_PROPS_FB.test(pos)) return;
          const sv = stats[String(a.id)];
          players.push({
            id: String(a.id), name: a.displayName || a.fullName || "", pos, headshot: a.headshot?.href || "",
            out: a.injuries?.[0]?.status || "", line: statLine(fam, pos, sv), use: usageOf(fam, pos, sv), sv,
          });
        };
        (r.athletes || []).forEach((g) => {
          // ESPN's "injured reserve or out" group also holds healthy players by mistake (no injury listed),
          // so keep everyone in it: the injured get their status as a pill and sink to the bottom
          if (g.items) { if (!/practice|suspend/i.test(g.position || "")) g.items.forEach(add); } else add(g);
        });
        // depth chart: rank 0 = starter at that slot (special-teams return/holder slots don't count)
        const depth = {};
        let slotN = 0;
        (dc?.depthchart || []).forEach((form) => {
          if (/power play|penalty kill/i.test(form.name || "")) return;
          Object.values(form.positions || {}).forEach((p) => {
            const slot = (p.position?.abbreviation || "").toUpperCase();
            const si = slotN++;
            if (/^(H|LS|PR|KR)$/.test(slot)) return;
            (p.athletes || []).forEach((a, i) => {
              const id = String(a.id);
              const rank = /^(RP|CL)$/.test(slot) ? i + 1 : i;   // relievers are never "starters"
              if (!depth[id] || rank < depth[id].d) depth[id] = { d: rank, s: si };
            });
          });
        });
        const fromBox = players.some((p) => boxStarters.has(p.id));
        const fromDepth = !fromBox && Object.keys(depth).length > 0;
        let starters, bench;
        if (fromBox) { starters = players.filter((p) => boxStarters.has(p.id)); bench = players.filter((p) => !boxStarters.has(p.id)); }
        else if (fromDepth) { starters = players.filter((p) => depth[p.id]?.d === 0); bench = players.filter((p) => depth[p.id]?.d !== 0); }
        else if (fam === FAMILIES.basketball && players.some((p) => p.use > 0)) {
          const top = [...players].sort((a, b) => num0(b.sv?.game?.gamesStarted) - num0(a.sv?.game?.gamesStarted) || b.use - a.use).slice(0, 5).map((p) => p.id);
          starters = players.filter((p) => top.includes(p.id)); bench = players.filter((p) => !top.includes(p.id));
        } else { starters = []; bench = players; }
        const fbRank = (p) => { const i = FB_ORDER.indexOf(p.pos); return i < 0 ? 99 : i; };
        const sortStarters = (a, b) =>
          fam === FAMILIES.football ? fbRank(a) - fbRank(b) || b.use - a.use
          : fromDepth && fam === FAMILIES.basketball ? (depth[a.id]?.s ?? 99) - (depth[b.id]?.s ?? 99)
          : b.use - a.use;
        const sortBench = (a, b) => (!!a.out - !!b.out)
          || (fam === FAMILIES.football ? fbRank(a) - fbRank(b) : 0)
          || (depth[a.id]?.d ?? 99) - (depth[b.id]?.d ?? 99) || b.use - a.use || a.name.localeCompare(b.name);
        starters.sort(sortStarters);
        bench.sort(sortBench);
        return { team: t, starters, bench, hasStarters: starters.length > 0, source: fromBox ? "lineup" : fromDepth ? "depth" : "stats" };
      }));
      board.rosters[m.mid] = { loading: false, teams };
    } catch (_) {
      board.rosters[m.mid] = { loading: false, teams: [], err: true };
    }
    if (board.draft?.mid === m.mid) renderBoardList();
  }

  const findPlayer = (ro, id) => {
    for (const t of ro?.teams || []) { const p = [...t.starters, ...t.bench].find((x) => x.id === id); if (p) return { p, team: t.team }; }
    return null;
  };

  function pickerHTML(m) {
    const d = board.draft;
    const ro = board.rosters[m.mid];
    if (!ro || ro.loading) return `<div class="picker"><p class="muted small pad">Loading starters and bench…</p></div>`;
    if (ro.err) return `<div class="picker"><p class="muted small pad">Couldn't load the rosters. Try again.</p></div>`;
    const sel = d.player && !d.picking ? findPlayer(ro, d.player) : null;
    const face = (p) => `<span class="pk-img">${p.headshot ? `<img src="${esc(thumb(p.headshot))}" alt="" loading="lazy" data-ini="${esc(initials(p.name))}">` : esc(initials(p.name))}</span>`;
    if (sel) {
      // one-tap switch: both teams' starters (or top players) as headshot chips
      const quick = ro.teams.flatMap((t) => (t.hasStarters ? t.starters : t.bench.slice(0, 6)).map((p) => ({ p, t: t.team })))
        .filter((x) => x.p.id !== sel.p.id).slice(0, 14);
      return `<div class="picker picked">
        ${face(sel.p)}<span class="pk-text"><span class="pk-name">${esc(sel.p.name)}</span>
        <span class="pk-meta">${esc([sel.p.pos, sel.team.abbr || sel.team.name, sel.p.line].filter(Boolean).join(" · "))}</span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="change-player">All players</button>
      </div>
      ${quick.length ? `<div class="pk-quick" role="group" aria-label="Switch player">
        <span class="pk-quick-k">Switch to</span>
        ${quick.map(({ p, t }) => `<button type="button" class="pk-chip" data-act="player" data-player="${p.id}" title="${esc(`${p.name} · ${p.pos} · ${t.abbr || t.name}`)}">
          ${face(p)}<span>${esc(p.name.split(" ").slice(-1)[0])}</span><em>${esc(t.abbr || "")}</em></button>`).join("")}
      </div>` : ""}`;
    }
    return `<div class="picker">
      <input class="input pk-search" id="pickSearch" type="search" placeholder="Search players" value="${esc(board.pq || "")}" autocomplete="off">
      <div class="pk-list" id="pickList">${pickListHTML(ro)}</div>
    </div>`;
  }
  function pickListHTML(ro) {
    const q = (board.pq || "").trim().toLowerCase();
    const label = { lineup: "Starting lineup", depth: "Starters", stats: "Starters" };
    const sections = [];
    ro.teams.forEach((t) => {
      if (t.hasStarters) sections.push([`${t.team.name}`, label[t.source], t.starters, t.team]);
      sections.push([`${t.team.name}`, t.hasStarters ? "Bench" : "Players, most productive first", t.bench, t.team]);
    });
    const html = sections.map(([team, kind, list, tt]) => {
      const rows = list.filter((p) => !q || p.name.toLowerCase().includes(q)).map((p) => `
        <button type="button" class="pk-row" data-act="player" data-player="${p.id}">
          <span class="pk-img">${p.headshot ? `<img src="${esc(thumb(p.headshot))}" alt="" loading="lazy" data-ini="${esc(initials(p.name))}">` : esc(initials(p.name))}</span>
          <span class="pk-text"><span class="pk-name">${esc(p.name)}</span><span class="pk-meta">${esc(p.line || "No stats yet")}</span></span>
          <span class="pk-pos mono">${esc(p.pos)}</span>
          ${p.out ? `<span class="pill lost">${esc(p.out)}</span>` : ""}
        </button>`).join("");
      return rows ? `<div class="pk-head">${tt.logo ? `<img src="${esc(tt.logo)}" alt="">` : ""}<span>${esc(team)}</span><span class="pk-kind">${esc(kind)}</span></div>${rows}` : "";
    }).join("");
    return html || `<p class="muted small pad">No players match "${esc(board.pq)}".</p>`;
  }

  // ---- tap buttons instead of drop-downs (like FanDuel's tabs): a row of choices, the picked one pressed.
  // attrs are the same data attributes a drop-down had (data-d="side", data-le="side" data-leg="…"), so onField handles both.
  function choiceHTML(attrs, arr, val, cls = "") {
    return `<div class="choice ${cls}" role="group">${arr.map(([v, l]) =>
      `<button type="button" class="choice-b" data-choice ${attrs} data-value="${esc(v)}" aria-pressed="${String(v) === String(val)}">${esc(l)}</button>`).join("")}</div>`;
  }
  // a number box with − and + on either side (lines move by 1, or 5 once they're 100 or more)
  const stepperHTML = (input) => `<span class="stepper"><button type="button" class="step-b" data-step="-1" aria-label="Lower">−</button>${input}<button type="button" class="step-b" data-step="1" aria-label="Higher">+</button></span>`;
  function stepLine(b) {
    const inp = b.parentNode.querySelector("input");
    if (!inp) return;
    const cur = parseFloat(inp.value !== "" ? inp.value : inp.placeholder);
    const v = isFinite(cur) ? cur : 0, step = Math.abs(v) >= 100 ? 5 : 1;
    inp.value = String(Math.round((v + Number(b.dataset.step) * step) * 10) / 10);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function editorHTML(m) {
    const d = board.draft;
    const fam = FAMILIES[curSport().family];
    const opts = (arr, sel) => arr.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? "selected" : ""}>${esc(l)}</option>`).join("");
    const field = (label, inner, wide) => `<label class="fld ${wide ? "wide" : ""}"><span>${label}</span>${inner}</label>`;
    const sel = (name, arr, val) => `<select class="input" data-d="${name}">${opts(arr, val)}</select>`;
    const inp = (name, val, ph, mode = "decimal") => `<input class="input" data-d="${name}" value="${esc(val)}" placeholder="${ph}" inputmode="${mode}" autocomplete="off">`;
    // a few choices: tap buttons, not a drop-down (a div, not a label: a label would press its first button)
    const group = (label, inner, wide) => `<div class="fld ${wide ? "wide" : ""}"><span>${label}</span>${inner}</div>`;
    const pickOne = (name, arr, val, cls) => choiceHTML(`data-d="${name}"`, arr, val, cls);
    const pr = d.market === "prop" ? propOf(fam, d.stat) : null;
    const betField = group("Bet", pickOne("market", marketsFor(m), d.market, "tabs"), true);
    let f = "";

    if (m.kind === "team" && ["ml", "spread", "teamTotal"].includes(d.market)) f += group("Team", pickOne("pick", m.teams.map((t) => [t.id, t.name]), d.pick));
    let pre = "";
    if (d.market === "prop") {
      pre = `<div class="ed-label">Player</div>` + pickerHTML(m);
      const chosen = d.player && !d.picking ? findPlayer(board.rosters[m.mid], d.player) : null;
      if (chosen) {
        const opts = propsFor(fam, chosen.p.pos, chosen.p.sv);
        const book = bookFor(m, d.player);
        pre += `<div class="ed-label">Stat</div><div class="stat-chips">${opts.map((p) =>
          `<button type="button" class="chip-btn" data-act="stat" data-stat="${p.k}" aria-pressed="${p.k === d.stat}">${esc(p.label)}${book?.[p.k] && !p.yes ? ` <b class="mono">${book[p.k].line}</b>` : ""}</button>`).join("")}</div>`;
      }
    }
    if (m.kind === "fight" && d.market === "winner") f += group("Fighter", pickOne("pick", m.fighters.map((x) => [x.id, x.name]), d.pick));
    if (m.kind === "tennis" && d.market === "winner") f += group("Player", pickOne("pick", m.players.map((x) => [x.id, x.name]), d.pick));
    if (m.kind === "field") {
      f += field(m.unit === "golf" ? "Golfer" : "Driver", sel("pick", m.entrants.map((x) => [x.id, x.name]), d.pick), true);
      if (d.market === "top") f += group("Finish", pickOne("line", [[3, "Top 3"], [5, "Top 5"], [10, "Top 10"], [20, "Top 20"]], d.line));
    }
    const needsSide = ["total", "teamTotal", "rounds", "games"].includes(d.market) || (d.market === "prop" && !pr?.yes);
    if (needsSide) f += group("Over / under", pickOne("side", [["over", "Over"], ["under", "Under"]], d.side));
    if (d.market === "distance") f += group("Pick", pickOne("side", [["yes", "Goes the distance"], ["no", "Ends early"]], d.side));
    const needsLine = ["spread", "total", "teamTotal", "rounds", "games"].includes(d.market) || (d.market === "prop" && !pr?.yes);
    if (needsLine) f += group("Line", stepperHTML(inp("line", d.line, d.market === "spread" ? "-3.5" : "4.5")));
    f += field("Odds <em>(optional)</em>", inp("odds", d.odds, "-110", "text"));

    const bl = d.market === "prop" ? bookFor(m, d.player)?.[d.stat] : null;
    const hint = d.market === "prop" && d.player && !d.picking
      ? (bl ? (pr?.yes ? (bl.over != null ? `DraftKings: ${fmtOdds(bl.over)}` : "") : `DraftKings line: ${bl.line}${bl.openLine != null && bl.openLine !== bl.line ? `, opened ${bl.openLine}` : ""}`) : "")
      : d.market === "ml" && fam?.draw ? "90 minutes plus stoppage time" : "";
    return `
      <div class="editor" data-editor>
        ${board.replace ? `<p class="replace-banner">Changing a leg in <b>${esc(slipLabel(state.slip, 40))}</b>. </p>` : ""}
        ${d.market === "prop"
          ? `<div class="editor-row">${betField}</div>${pre}${d.player && !d.picking ? `<div class="editor-row">${f}</div>` : ""}`
          : `<div class="editor-row">${betField}${f}</div>`}
        ${d.market === "prop" && d.player && !d.picking ? recentHTML(curSport(), curPath(), d.player, d.stat, d.line) : ""}
        <div class="editor-foot">
          <span class="muted small">${esc(hint)}</span>
          <span class="editor-err" id="editorErr"></span>
          <div class="editor-btns"><button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
          <button type="button" class="btn btn-sm" data-act="add">${board.replace ? "Save change" : "Add to parlay"}</button></div>
        </div>
      </div>`;
  }

  // fill the line and price from the DraftKings player lines (they load with the rosters)
  const bookFor = (m, pid) => (m && pid && curSport().props ? propLines(curPath(), m.eventId, curSport().family).by?.[pid]?.lines : null);
  function fillProp(m) {
    const d = board.draft;
    if (!d || d.market !== "prop" || !d.player) return;
    const bl = bookFor(m, d.player)?.[d.stat];
    if (!bl) return;
    if (!bl.yes && (d.line === "" || d.line == null)) d.line = bl.line;
    const o = bookOdds(bl, parseFloat(d.line), d.side || "over");
    if (o != null) { d.odds = fmtOdds(o); d.autoOdds = true; } else if (d.autoOdds) { d.odds = ""; d.autoOdds = false; }
  }

  function addFromDraft() {
    const d = board.draft;
    const m = d && board.byId[d.mid];
    if (!m) return;
    const sport = curSport();
    const fam = FAMILIES[sport.family];
    const errEl = $("#editorErr");
    const fail = (msg) => { if (errEl) errEl.textContent = msg; };
    const pr = d.market === "prop" ? propOf(fam, d.stat) : null;
    const needsLine = ["spread", "total", "teamTotal", "rounds", "games", "top"].includes(d.market) || (d.market === "prop" && !pr?.yes);
    const line = parseFloat(d.line);
    if (needsLine && !isFinite(line)) return fail("Enter a line.");
    let odds = null;
    if (String(d.odds ?? "").trim()) {
      odds = parseOddsInput(d.odds);
      if (odds == null) return fail("Odds should look like -110 or +150.");
    }
    const leg = {
      id: uid(), sport: sport.key, sportLabel: curLabel(), path: curPath(), kind: m.kind,
      eventId: m.eventId, compId: m.compId || null,
      date: usesDate(sport) ? apiDate(board.date) : apiDate(ymdLocal(new Date(m.date))),
      market: d.market, matchup: m.label, odds,
    };
    if (needsLine) leg.line = line;
    if (["total", "teamTotal", "rounds", "games", "distance"].includes(d.market) || (d.market === "prop" && !pr?.yes)) leg.side = d.side;
    if (m.kind === "team") {
      leg.teams = m.teams.map((t) => ({ id: t.id, abbr: t.abbr, logo: t.logo }));
      if (["ml", "spread", "teamTotal"].includes(d.market)) {
        const t = m.teams.find((x) => x.id === d.pick);
        Object.assign(leg, { teamId: t.id, pick: t.name, logo: t.logo });
      }
      if (d.market === "prop") {
        if (!d.player) return fail("Choose a player.");
        const found = findPlayer(board.rosters[m.mid], d.player);
        if (!found) return fail("Choose a player.");
        const pl = found.p, team = found.team;
        Object.assign(leg, { playerId: pl.id, pick: pl.name, headshot: pl.headshot, teamId: team.id, stat: d.stat, pos: pl.pos || "" });
      }
    }
    if (m.kind === "fight" || m.kind === "tennis" || m.kind === "field") {
      const list = m.fighters || m.players || m.entrants;
      if (["winner", "win", "top"].includes(d.market)) {
        const p = list.find((x) => x.id === d.pick);
        if (!p) return fail("Choose who you're betting on.");
        Object.assign(leg, { pickId: p.id, pick: p.name, flag: p.flag || "" });
      }
    }
    if (board.replace) {
      const sl = slipOfLeg(board.replace);
      if (sl) { const i = sl.legs.findIndex((l) => l.id === board.replace); sl.legs[i] = leg; }
      else state.legs.push(leg);
      board.replace = null; board.draft = null;
      save();
      toast(`Updated ${slipLabel(sl || state.slip, 40)}: ${slipTitle(leg)}`);
      renderBoardList();
      setView("track");
      refresh();
      return;
    }
    state.legs.push(leg);
    save();
    // props: keep the form open on the same game so the next player is one tap away
    board.draft = d.market === "prop" ? { ...d, player: "", picking: false, line: "", odds: "" } : null;
    showAdded(leg);
    renderBoardList();
    renderAll();
    refresh();
  }

  // ============================================================ RENDER: parlay bar
  function combined(legs) {
    const counted = legs.filter((l) => !["void", "push"].includes(resOf(l).cls));
    if (!counted.length || counted.some((l) => l.odds == null || !(Math.abs(l.odds) >= 100))) return null;   // American odds are never between -100 and +100
    const dec = counted.reduce((p, l) => p * toDec(l.odds), 1);
    return { dec, am: toAm(dec) };
  }

  // ------------------------------------------------------------ the picks tray
  // While you build, a bar at the bottom shows the parlay you're on: how many picks and the price.
  // Tap it to see every pick (and take one off), bookmark the parlay, or open it.
  let addedLeg = null, addedT;
  function showAdded(leg) { addedLeg = leg; clearTimeout(addedT); renderTray(); addedT = setTimeout(() => { addedLeg = null; renderTray(); }, 5000); }
  const hideAdded = () => { clearTimeout(addedT); addedLeg = null; renderTray(); };
  function bookmark() {
    const sl = state.slip;
    if (!sl.legs.length) return toast("Add a pick first, then bookmark it.");
    newSlip(); ui.tray = false; renderAll();
    toast(`${slipLabel(sl, 40)} bookmarked. You're on a new parlay.`, () => { workOn(sl.id); save(); renderAll(); });
  }
  // the open tray closes on Escape or a tap anywhere else
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.tray) { ui.tray = false; renderTray(); } });
  document.addEventListener("click", (e) => { if (ui.tray && !e.target.closest("#slipBar") && e.target.isConnected) { ui.tray = false; renderTray(); } });
  function renderTray() {
    const bar = $("#slipBar");
    if (!bar) return;
    const legs = state.legs, n = legs.length;
    if (!n || /^(track|money|social|feedback)$/.test(view)) { bar.hidden = true; ui.tray = false; return; }
    const c = combined(legs), sl = state.slip;
    bar.hidden = false;
    bar.classList.toggle("is-open", !!ui.tray);
    bar.innerHTML = `${ui.tray ? `<div class="pt-panel" id="trayPanel">
        <ol class="pt-legs">${legs.map((l) => `<li><span class="pt-leg"><b>${esc(slipTitle(l))}</b><span class="muted small">${esc(l.sportLabel || "")}${l.matchup ? " · " + esc(l.matchup) : ""}</span></span>
          <span class="mono small">${l.odds != null ? fmtOdds(l.odds) : "—"}</span><button type="button" class="x" data-remove="${esc(l.id)}" aria-label="Take ${esc(slipTitle(l))} off">×</button></li>`).join("")}</ol>
        <div class="pt-act">${c ? `<span class="muted small">${money(sl.stake)} pays ${money(sl.stake * c.dec)}</span>` : ""}<span class="tk-spacer"></span>
          <button type="button" class="btn btn-ghost btn-sm" data-tk-share="${esc(sl.id)}">Share</button><button type="button" class="btn btn-ghost btn-sm" data-bookmark>Bookmark</button><button type="button" class="btn btn-ghost btn-sm" data-view="track">Open parlay</button><button type="button" class="btn btn-sm" data-tk-place="${esc(sl.id)}">Place it</button></div></div>` : ""}
      <div class="pt-bar">
        <button type="button" class="pt-sum" data-tray aria-expanded="${!!ui.tray}" aria-controls="trayPanel">
          <span class="pt-n">${n}</span><span class="pt-txt"><b>${esc(slipLabel(sl, 40))}</b><span>${addedLeg ? `Added ${esc(slipTitle(addedLeg))}` : `${n} ${n === 1 ? "pick" : "picks"}${ui.tray ? "" : " · tap to see them"}`}</span></span>
          <b class="mono">${c ? fmtOdds(c.am) : ""}</b><span class="pt-chev" aria-hidden="true">${ui.tray ? "▾" : "▴"}</span></button>
        ${addedLeg ? `<button type="button" class="link-btn" data-undo-add>Undo</button>` : ""}</div>`;
  }

  // ========================================================== RENDER: my parlays
  // Every parlay is its own ticket: legs grouped as rows (status, live line, odds),
  // a row opens for the full box score, and Edit lets you change, switch or remove legs.
  const ui = { open: {}, editing: {}, tab: "open" };

  function slipStatus(legs) {
    const results = legs.map(resOf);
    const n = (k) => results.filter((r) => r.cls === k).length;
    const won = n("won"), lost = n("lost"), live = n("live"), pending = n("pending"), voided = n("void") + n("push");
    const counted = legs.length - voided;
    const cls = lost ? "lost" : won === counted && counted > 0 ? "won" : live ? "live" : "pending";
    const title = !legs.length ? "Empty" : lost ? "Lost" : cls === "won" ? "Hit" : live || won ? `${won} of ${counted} hit` : "Not started";
    return { results, won, lost, live, pending, voided, cls, title };
  }

  // one line under a leg: the score and clock, or the player's live line
  function legMini(leg, g, res) {
    if (!g || g.error) return g?.error ? "Waiting for data" : "Loading…";
    if (g.state === "pre") return `Starts ${fmtWhen(g.date)}`;
    if (leg.kind === "team") {
      const [a, b] = g.teams;
      const score = `${a.abbr} ${a.score}–${b.score} ${b.abbr} · ${g.detail}`;
      if (leg.market === "prop") {
        const fam = famOf(leg), pr = propOf(fam, leg.stat);
        const p = g.players[String(leg.playerId)];
        if (!p) return score;
        const bits = [`${res.current ?? 0} ${(pr?.label || "").toLowerCase()}`];
        if (p.vals["stats.minutes"] != null) bits.push(`${p.vals["stats.minutes"]} min`);
        if (g.state === "in" && p.on != null && fam.onLabel) bits.push(p.on ? fam.onLabel[0] : fam.onLabel[1]);
        return `${bits.join(" · ")} · ${score}`;
      }
      const sit = situationText(g);
      return score + (sit ? ` · ${sit}` : "");
    }
    return g.detail || "";
  }

  function editRowHTML(leg) {
    const fam = famOf(leg);
    const pr = leg.market === "prop" ? propOf(fam, leg.stat) : null;
    const id = esc(leg.id);
    const f = [];
    if (leg.market === "prop" && fam) {
      // older legs didn't save the player's position: offer every stat for them
      let list = leg.pos ? propsFor(fam, leg.pos, null) : fam.props;
      if (!list.some((x) => x.k === leg.stat)) list = [propOf(fam, leg.stat), ...list].filter(Boolean);
      f.push(`<div class="fld wide"><span>Stat</span>${choiceHTML(`data-le="stat" data-leg="${id}"`, list.map((x) => [x.k, x.label]), leg.stat, "tabs")}</div>`);
    }
    const ou = ["total", "teamTotal", "rounds", "games"].includes(leg.market) || (leg.market === "prop" && !pr?.yes);
    const le = (k) => `data-le="${k}" data-leg="${id}"`;
    if (ou) f.push(`<div class="fld"><span>Over / under</span>${choiceHTML(le("side"), [["over", "Over"], ["under", "Under"]], leg.side || "over")}</div>`);
    if (leg.market === "distance") f.push(`<div class="fld"><span>Pick</span>${choiceHTML(le("side"), [["yes", "Goes the distance"], ["no", "Ends early"]], leg.side)}</div>`);
    if (leg.market === "top") f.push(`<div class="fld"><span>Finish</span>${choiceHTML(le("line"), [[3, "Top 3"], [5, "Top 5"], [10, "Top 10"], [20, "Top 20"]], leg.line)}</div>`);
    else if (leg.market === "spread" || ou) f.push(`<div class="fld"><span>Line</span>${stepperHTML(`<input class="input" ${le("line")} value="${esc(leg.line ?? "")}" inputmode="decimal" autocomplete="off" aria-label="Line">`)}</div>`);
    f.push(`<label class="fld"><span>Odds</span><input class="input" data-le="odds" data-leg="${id}" value="${esc(fmtOdds(leg.odds))}" placeholder="-110" autocomplete="off"></label>`);
    const swapLabel = leg.market === "prop" ? "Switch player" : leg.kind === "team" ? "Change bet" : "Change pick";
    return `<div class="tk-edit">${f.join("")}
      <div class="tk-edit-btns"><button type="button" class="btn btn-ghost btn-sm" data-swap="${id}">${swapLabel}</button>
      <button type="button" class="btn btn-ghost btn-sm danger-link" data-remove="${id}">Remove</button></div></div>`;
  }

  // team legs: flag high-impact injuries on either side (they move the result)
  function keyAbsences(leg) {
    if (leg.kind !== "team" || leg.market === "prop") return "";
    const idx = injuriesFor(leg.path);
    if (!idx) return "";
    const bits = (leg.teams || []).map((t) => {
      const team = idx.teams.find((x) => x.id === String(t.id));
      const highs = (team?.list || []).filter((it) => injImpact(it, leg.path)?.level === "high");
      return highs.length ? `${t.abbr}: ${highs.map((h) => h.name.split(" ").slice(-1)[0]).join(", ")}` : "";
    }).filter(Boolean);
    return bits.length ? ` <span class="imp imp-high" title="${esc(`Key players out: ${bits.join(" · ")}`)}" aria-label="${esc(`Key players out: ${bits.join(" · ")}`)}"><i class="imp-bars" aria-hidden="true"><b></b><b></b><b></b></i>Key out</span>` : "";
  }

  function legPic(leg) {
    const t = (id) => (leg.teams || []).find((x) => String(x.id) === String(id))?.logo;
    if (leg.market === "prop") return face(leg.pick, leg.headshot || headshot(leg.path, leg.playerId), t(leg.teamId));
    if (leg.kind === "team") {
      if (leg.teamId) return `<span class="face face-logo"><span class="face-img"><img src="${esc(leg.logo || t(leg.teamId) || "")}" alt=""></span></span>`;
      return `<span class="face-pair">${(leg.teams || []).slice(0, 2).map((x) => `<img src="${esc(x.logo)}" alt="">`).join("")}</span>`;
    }
    if (leg.pickId) return face(leg.pick, /-/.test(leg.pickId) ? "" : headshot(leg.path, leg.pickId), leg.flag);
    return `<span class="face face-logo"><span class="face-img"><img src="${esc(sportOf(leg).logo)}" alt=""></span></span>`;
  }

  // ================================================================ THE CASE FOR EACH LEG
  // What the numbers say about a bet, before you place it and after: form, matchup, price, rest,
  // injuries and line moves. Same checks as Top props and the game page, framed for your side.
  // { tone: up|even|down|none|wait, word, up, down, items: [{k, v, t}], tiles: [[label, value, sub]], fair, short }
  const f1c = (v) => String(+(+v).toFixed(1));
  const pctc = (x) => Math.round(x * 100) + "%";
  const verdict = (up, down, n) => (n < 2 ? ["none", "Not much data"] : up - down >= 2 ? ["up", "Strong case"] : up - down === 1 ? ["up", "Leans your way"] : up === down ? ["even", "Mixed"] : down - up >= 2 ? ["down", "Weak case"] : ["down", "Leans against"]);
  function legCase(leg) {
    if (leg.final || leg.kind !== "team" || leg.market === "draw" || leg.market === "teamTotal") return null;
    const g = games[gameKey(leg)];
    if (g && (g.error || g.state === "post")) return null;
    return leg.market === "prop" ? propCase(leg, g) : teamLegCase(leg, g);
  }
  function propCase(leg, g) {
    const sport = sportOf(leg), fam = FAMILIES[sport.family], pr = propOf(fam, leg.stat);
    if (!pr) return null;
    const gl = playerRows(leg.path, String(leg.playerId), loadQ, 6);
    if (gl.pending) return { tone: "wait" };
    const under = !pr.yes && leg.side === "under";
    const BL = sport.props ? propLines(leg.path, leg.eventId, sport.family).by?.[leg.playerId]?.lines?.[leg.stat] || null : null;
    const line = pr.yes ? 0.5 : leg.line ?? BL?.line;
    if (line == null) return { tone: "none", word: "Not much data", items: [], tiles: [] };
    const same = !!BL && (pr.yes || BL.line === line);
    const L = { yes: !!pr.yes, line, over: same ? BL.over : null, under: same ? BL.under : null, openLine: same ? BL.openLine : null, alt: BL?.alt };
    const tid = String(leg.teamId || ""), opp = (leg.teams || []).find((t) => String(t.id) !== tid);
    const rows = gl.rows || [];
    const raw = rows.length && opp && tid ? ext.edge.checks({ path: leg.path, stat: leg.stat, L, rows, teamId: tid, oppId: String(opp.id), oppAbbr: opp.abbr, odds: g?.odds, outs: outsFor(leg.path, tid, String(leg.playerId)) }) : [];
    const items = raw.map((c) => ({ ...c, v: under ? -c.v : c.v }));   // the checks read for the over: flip them for an under
    const val = (r) => pr.sum.reduce((a, k) => a + (logVal(r, k) || 0), 0);
    const l10 = rows.slice(0, 10), season = rows.filter((r) => !r.prev);
    const hit = (r) => (under ? val(r) < line : val(r) > line), hits = l10.filter(hit).length;
    const avg = (a) => (a.length ? f1c(a.reduce((t, r) => t + val(r), 0) / a.length) : "–");
    const tiles = l10.length ? [[`Last ${l10.length}`, `${hits}/${l10.length}`, under ? `under ${line}` : pr.yes ? "1 or more" : `over ${line}`], ["Average", avg(l10), "last 10"], ["Season", season.length ? avg(season) : "–", season.length ? `${season.length} games` : "no games yet"]] : [];
    if (BL && !pr.yes) { const o = bookOdds(BL, BL.line, leg.side || "over"); tiles.push(["Line now", String(BL.line), BL.line !== line ? `you have ${line}` : o != null ? `${fmtOdds(o)} DraftKings` : "DraftKings"]); }
    const fair = same && !pr.yes ? ext.edge.fair(under ? BL.under : BL.over, under ? BL.over : BL.under) : null;
    const sc = ext.edge.score(items), [tone, word] = verdict(sc.up, sc.down, items.length);
    return { tone, word, up: sc.up, down: sc.down, items, tiles, fair, short: l10.length ? `${hits} of last ${l10.length}` : "" };
  }
  function teamLegCase(leg, g) {
    if (!g || !g.teams) return { tone: "wait" };
    const A = g.teams.find((t) => t.homeAway === "away") || g.teams[0], H = g.teams.find((t) => t.homeAway === "home") || g.teams[1];
    const tc = ext.teamCase(leg.path, A, H, g.date);
    if (!tc) return { tone: "wait" };
    const E = ext.edge, o = g.odds || {}, items = [], add = (k, v, t) => items.push({ k, v, t });
    const mine = String(leg.teamId || ""), pickH = mine === String(H.id), me = pickH ? H : A, op = pickH ? A : H;
    const sMe = pickH ? tc.sh : tc.sa, sOp = pickH ? tc.sa : tc.sh;
    const wl = (f) => [f.filter((x) => x.res === "W").length, f.length];
    const tiles = [];
    if (leg.market === "spread" || leg.market === "ml") {
      if (tc.N) {
        const margin = pickH ? tc.N.home : -tc.N.home, need = leg.market === "spread" ? -(leg.line ?? 0) : 0, edge = margin - need;
        add("Our number", Math.abs(edge) < tc.N.gap / 2 ? 0 : edge > 0 ? 1 : -1, `We have ${margin >= 0 ? me.abbr : op.abbr} winning by ${f1c(Math.abs(margin))}. ${leg.market === "spread" ? `Your bet needs ${need > 0 ? `${me.abbr} to win by more than ${f1c(need)}` : need < 0 ? `${me.abbr} to win, or lose by less than ${f1c(-need)}` : `${me.abbr} to win`}.` : `Your bet needs ${me.abbr} to win.`}`);
        tiles.push(["Our number", Math.abs(tc.N.home) < 0.25 ? "Even" : `${(tc.N.home > 0 ? H : A).abbr} -${f1c(Math.abs(tc.N.home))}`, "who should win, by how much"]);
      }
      const [mw, mn] = wl(sMe.spot.form), [ow, on] = wl(sOp.spot.form);
      if (mn >= 5 && on >= 5) { const d = mw / mn - ow / on; add("Form", d >= 0.2 ? 1 : d <= -0.2 ? -1 : 0, `${me.abbr} ${mw}–${mn - mw} in the last ${mn}, ${op.abbr} ${ow}–${on - ow}`); tiles.push([`${me.abbr} last ${mn}`, `${mw}–${mn - mw}`, `${op.abbr} ${ow}–${on - ow}`]); }
      sMe.spot.flags.forEach(([t, v]) => { if (v) add("Rest and travel", v, `${me.abbr}: ${t}`); });
      sOp.spot.flags.forEach(([t, v]) => { if (v) add("Rest and travel", -v, `${op.abbr}: ${t}`); });
      if (tc.inj && /basketball|football/.test(tc.fam)) {
        const im = pickH ? tc.inj.h : tc.inj.a, io = pickH ? tc.inj.a : tc.inj.h, d = io.pts - im.pts;
        if (Math.abs(d) >= 0.5) add("Injuries", d > 0 ? 1 : -1, `Missing players cost ${me.abbr} about ${f1c(im.pts)} points and ${op.abbr} about ${f1c(io.pts)}`);
      }
      if (leg.market === "spread") { const now = o.sp?.[mine]?.line, open = o.spOpen?.[mine]; if (now != null && open != null && now !== open) add("Line move", now < open ? 1 : -1, `Opened ${fmtLine(open)}, now ${fmtLine(now)}. The market moved ${now < open ? "toward" : "away from"} ${me.abbr}`); if (now != null) tiles.push(["Line now", fmtLine(now), now !== leg.line ? `you have ${fmtLine(leg.line)}` : o.sp[mine].odds != null ? fmtOdds(o.sp[mine].odds) : ""]); }
      if (leg.market === "ml") { const now = o.ml?.[mine], open = o.mlOpen?.[mine]; if (now != null && open != null && now !== open) add("Line move", toDec(now) < toDec(open) ? 1 : -1, `Opened ${fmtOdds(open)}, now ${fmtOdds(now)}. The market moved ${toDec(now) < toDec(open) ? "toward" : "away from"} ${me.abbr}`); }
    }
    if (leg.market === "total") {
      const over = leg.side !== "under", line = leg.line ?? o.total?.line;
      if (tc.totals.length >= 6 && line != null) {
        const avg = tc.totals.reduce((a, b) => a + b, 0) / tc.totals.length, hits = tc.totals.filter((x) => (over ? x > line : x < line)).length, d = (avg - line) / line;
        add("Recent scoring", Math.abs(d) < 0.03 ? 0 : (avg > line) === over ? 1 : -1, `Both teams' last ${tc.totals.length} games averaged ${f1c(avg)} total points. ${hits} of them went ${over ? "over" : "under"} ${line}`);
        tiles.push(["Recent games", f1c(avg), "average total"], [over ? "Went over" : "Went under", `${hits}/${tc.totals.length}`, `at ${line}`]);
      }
      const now = o.total?.line, open = o.total?.openLine;
      if (now != null && open != null && now !== open) add("Line move", (now > open) === over ? 1 : -1, `Opened ${open}, now ${now}`);
      if (now != null) tiles.push(["Line now", String(now), now !== line ? `you have ${line}` : ""]);
      [[A, tc.sa], [H, tc.sh]].forEach(([t, s]) => s.spot.flags.filter(([, v]) => v < 0).forEach(([x]) => add("Rest and travel", 0, `${t.abbr}: ${x}`)));
    }
    let fair = null;
    if (leg.market === "ml") fair = E.fair(o.ml?.[mine], o.ml?.[String(op.id)]);
    if (leg.market === "spread" && o.sp?.[mine]?.line === leg.line) fair = E.fair(o.sp[mine].odds, o.sp[String(op.id)]?.odds);
    if (leg.market === "total" && o.total && o.total.line === leg.line) fair = E.fair(leg.side === "under" ? o.total.under : o.total.over, leg.side === "under" ? o.total.over : o.total.under);
    if (fair != null && leg.market === "ml") tiles.push(["Win chance", pctc(fair), "the market's, vig removed"]);
    const sc = E.score(items), [tone, word] = verdict(sc.up, sc.down, items.length);
    return { tone, word, up: sc.up, down: sc.down, items, tiles: tiles.slice(0, 4), fair, short: "" };
  }
  const caseIcon = { up: "▲", down: "▼", even: "●", none: "○" };
  function caseLine(c) {
    if (!c) return "";
    if (c.tone === "wait") return `<span class="tk-case wait">Reading the numbers…</span>`;
    return `<span class="tk-case ${c.tone}"><i aria-hidden="true">${caseIcon[c.tone]}</i>${esc(c.word)}${c.up + c.down ? ` · ${c.up} for, ${c.down} against` : ""}${c.short ? ` · ${esc(c.short)}` : ""}</span>`;
  }
  function legNews(leg) {
    const ids = leg.teamId ? [String(leg.teamId)] : (leg.teams || []).map((t) => String(t.id));
    const seen = new Set(), last = leg.market === "prop" ? String(leg.pick || "").split(" ").slice(-1)[0].toLowerCase() : "";
    const about = (a) => !last || (a.categories || []).some((c) => String(c.athleteId || c.athlete?.id || "") === String(leg.playerId)) || `${a.headline} ${a.description}`.toLowerCase().includes(last);
    return ids.flatMap((id) => loadQ(NEWS_URL(leg.path, id)).data?.articles || []).filter((a) => a.type !== "Media" && a.headline && about(a))
      .filter((a) => { const k = storyId(a) || a.headline; return !seen.has(k) && seen.add(k); })
      .sort((x, y) => new Date(y.published) - new Date(x.published)).slice(0, 2);
  }
  function caseHTML(leg, c) {
    if (!c || c.tone === "wait") return c ? `<p class="muted small lc-wait">Reading the numbers…</p>` : "";
    const tiles = c.tiles?.length ? `<div class="lc-tiles">${c.tiles.map(([k, v, sub]) => `<div><span>${esc(k)}</span><b class="mono">${esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`).join("")}</div>` : "";
    const why = c.items?.length ? `<ul class="why-list lc-why">${c.items.map((x) => `<li class="${x.v > 0 ? "up" : x.v < 0 ? "down" : ""}"><i aria-hidden="true">${x.v > 0 ? "▲" : x.v < 0 ? "▼" : "–"}</i><span><b>${esc(x.k)}</b>${esc(x.t)}</span></li>`).join("")}</ul>` : "";
    let books = "";
    if (leg.market === "prop" && prices.has) {
      const ev = { id: String(leg.eventId), date: games[gameKey(leg)]?.date, teams: leg.teams || [] }, off = prices.offers(leg.path, sportOf(leg).family, ev, leg.pick, leg.stat);
      if (off.length) books = prices.propLine(off, { line: leg.line ?? 0.5, yes: leg.line == null });
    }
    const news = legNews(leg);
    const nh = news.length ? `<div class="lc-news"><span class="lc-k">News</span>${news.map((a) => { const id = storyId(a); return `<a href="${id ? `#story/${id}` : esc(a.links?.web?.href || "#")}"><b>${esc(a.headline)}</b><span>${esc(ago(a.published))}</span></a>`; }).join("")}</div>` : "";
    return `<div class="lc">${tiles}${why}${books}${nh}</div>`;
  }
  // the whole parlay: how many legs the data backs, the weakest one, and what the parlay pays without it
  function slipCaseHTML(sl) {
    if (sl.done || sl.legs.length < 1) return "";
    const cs = sl.legs.map((l) => ({ l, c: legCase(l) })).filter((x) => x.c);
    if (!cs.length) return "";
    if (cs.some((x) => x.c.tone === "wait")) return `<div class="tk-check"><span class="tk-check-k">Data check</span><span class="muted small">Reading the numbers…</span></div>`;
    const n = (f) => cs.filter((x) => f(x.c.tone)).length, good = n((t) => t === "up"), mid = n((t) => t === "even" || t === "none"), bad = n((t) => t === "down");
    const counts = [good && `<span class="up">▲ ${good} backed</span>`, mid && `<span class="even">● ${mid} mixed</span>`, bad && `<span class="down">▼ ${bad} against</span>`].filter(Boolean).join("");
    const net = (x) => (x.c.tone === "none" ? 0 : x.c.up - x.c.down);
    const weak = sl.legs.length > 1 ? [...cs].sort((a, b) => net(a) - net(b))[0] : null;
    let weakTxt = "";
    if (weak && net(weak) < 0) {
      const rest = combined(sl.legs.filter((l) => l !== weak.l));
      weakTxt = `<p class="tk-weak"><span>Weakest: <b>${esc(slipTitle(weak.l))}</b>${rest ? ` · without it <b class="mono">${fmtOdds(rest.am)}</b>` : ""}</span>
        ${!sl.placed && sl.id === state.active ? `<button type="button" class="link-btn" data-remove="${esc(weak.l.id)}">Drop it</button>` : ""}</p>`;
    }
    const all = cs.length === sl.legs.length && cs.every((x) => x.c.fair != null), c = slipPrice(sl);
    const fairTxt = all && c ? (() => { const f = cs.reduce((t, x) => t * x.c.fair, 1), pay = 1 / c.dec; return `<span class="tk-fair" title="${esc(`Fair chance it hits, vig removed. The payout prices it at ${pctc(pay)}${f > pay ? ", so the price is better than fair" : f < pay - 0.005 ? `, so the book keeps about ${Math.round((1 - f / pay) * 100)}% of the value` : ""}.`)}"><b>${pctc(f)}</b> fair chance</span>`; })() : "";
    return `<div class="tk-check"><div class="tk-check-row"><span class="tk-check-k">Data check</span>${counts}${fairTxt}</div>${weakTxt}</div>`;
  }

  // ================================================================ BEFORE YOU PLACE IT
  // Each leg's chance and the few numbers that matter most for it, from the newest data we have.
  // The chance is the market's, with the book's cut taken out; without a market, it's what your odds imply.
  const WEIGHT = { "Our number": 6, "Recent scoring": 5, Injuries: 5, "Line move": 4, Form: 4, "Rest and travel": 1 };
  function legChance(leg, c) {
    if (c?.fair != null) return { p: c.fair, src: "market" };
    if (leg.odds != null) return { p: 1 / toDec(leg.odds), src: "odds" };
    return null;
  }
  function placeCheckHTML(sl) {
    let all = 1, est = false, known = 0;
    const lis = sl.legs.map((l) => {
      const g = games[gameKey(l)], c = legCase(l), ch = l.final ? null : legChance(l, c);
      if (ch) { all *= ch.p; known++; if (ch.src !== "market") est = true; }
      const started = l.final ? l.final.label : g && !g.error && g.state !== "pre" ? (g.state === "in" ? "In progress" : "Final") : "";
      const top = (c?.items || []).map((x, i) => ({ ...x, w: (x.v ? 10 : 0) + (WEIGHT[x.k] ?? 3) - i / 100 })).sort((a, b) => b.w - a.w).slice(0, 3);
      const tiles = (c?.tiles || []).filter(([k]) => k !== "Win chance").slice(0, 3);   // the chance is already the big number
      return `<li class="pc-leg ${c?.tone ? `is-${c.tone}` : ""}">
        <div class="pc-top"><span class="pc-pic" aria-hidden="true">${legPic(l)}</span>
          <span class="pc-main"><b>${esc(slipTitle(l))}</b><small>${esc(l.matchup || l.sportLabel || "")}${l.odds != null ? ` · ${fmtOdds(l.odds)}` : ""}</small>
            ${started ? `<span class="tk-case">${esc(started)}</span>` : c ? caseLine(c) : `<span class="tk-case">No stats check for this kind of bet yet</span>`}</span>
          ${ch ? `<span class="pc-ch" title="${ch.src === "market" ? "The market's chance, with the sportsbook's cut taken out" : "What the odds imply (includes the sportsbook's cut)"}"><b class="mono">${pctc(ch.p)}</b><small>${ch.src === "market" ? "chance" : "implied"}</small></span>` : ""}</div>
        ${tiles.length ? `<div class="lc-tiles">${tiles.map(([k, v, sub]) => `<div><span>${esc(k)}</span><b class="mono">${esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`).join("")}</div>` : ""}
        ${top.length ? `<ul class="why-list lc-why">${top.map((x) => `<li class="${x.v > 0 ? "up" : x.v < 0 ? "down" : ""}"><i aria-hidden="true">${x.v > 0 ? "▲" : x.v < 0 ? "▼" : "–"}</i><span><b>${esc(x.k)}</b>${esc(x.t)}</span></li>`).join("")}</ul>` : ""}
      </li>`;
    });
    const c = slipPrice(sl), open = sl.legs.filter((l) => !l.final).length;
    const head = known && known === open && open > 1 ? `<p class="pc-all"><span>Chance all ${open} hit${est ? " (some from the odds alone)" : ""}</span><b class="mono">${pctc(all)}</b>${c ? `<small>${money(sl.stake)} pays ${money(sl.stake * c.dec)}</small>` : ""}</p>` : "";
    // the whole parlay's data check, without the Drop it button (this window is about placing it as it is)
    const sum = slipCaseHTML(sl).replace(/<button[^>]*data-remove[^>]*>[^<]*<\/button>/g, "");
    return `${head}${sum}<ol class="pc-legs">${lis.join("")}</ol><p class="muted small pc-note">Stats from ESPN, prices from DraftKings, refreshed as this window opens. Most important numbers first.</p>`;
  }
  const placeWaiting = (sl) => sl.legs.some((l) => legCase(l)?.tone === "wait");
  // Pick proof: the stats a poster can attach to a leg when sharing it (Social). Same numbers as the
  // leg's case, as short lines: { wait } while the game log loads, else { opts: [{ t, v }] } (v: 1 for, -1 against, 0 neutral)
  function legProof(leg) {
    const c = legCase(leg);
    if (c?.tone === "wait") return { wait: true };
    if (!c) return { opts: [] };
    const out = [], seen = new Set(), add = (t, v) => { t = String(t).replace(/\bYour bet\b/g, "This bet").replace(/\s+/g, " ").trim().slice(0, 160); if (t && !seen.has(t)) { seen.add(t); out.push({ t, v }); } };
    const items = c.items || [];
    // a player prop's hit rate and averages, unless the reasons already say it
    if (leg.market === "prop") (c.tiles || []).forEach(([k, val, sub]) => {
      if (/^Last \d+$/.test(k) && !items.some((it) => it.k === "Recent form")) add(`${val} ${sub ? sub + " " : ""}in the ${k.toLowerCase()}`, 0);
      else if (k === "Average" && !items.some((it) => it.k === "Recent form")) add(`Averaging ${val} over the last 10`, 0);
      else if (k === "Season" && val !== "–") add(`Season average ${val} (${sub})`, 0);
    });
    items.forEach((it) => add(it.t, it.v > 0 ? 1 : it.v < 0 ? -1 : 0));
    return { opts: out.slice(0, 10) };
  }


  function legRowHTML(sl, leg, res) {
    const g = games[gameKey(leg)];
    const open = !!ui.open[leg.id];
    const inj = injuryFor(leg);
    const pr = leg.market === "prop" ? propOf(famOf(leg), leg.stat) : null;
    const bar = pr && res.current != null ? `<span class="tk-bar"><i style="width:${Math.min(100, (res.current / (pr.yes ? 1 : res.target || 1)) * 100)}%"></i></span>` : "";
    const note = oddsNote(leg);
    const lc = legCase(leg);
    return `<li class="tk-leg is-${res.cls} ${open ? "open" : ""}">
      <button type="button" class="tk-row" data-toggle-leg="${esc(leg.id)}" aria-expanded="${open}">
        <span class="tk-pic" aria-hidden="true">${legPic(leg)}</span>
        <span class="tk-main">
          <span class="tk-pick">${esc(slipTitle(leg))}${inj ? ` <span class="pill ${injClass(inj.status)}" title="${esc(inj.short)}">${esc(inj.status)}</span>` : ""}${keyAbsences(leg)}</span>
          <span class="tk-sub">${esc(leg.sportLabel || "")} · ${esc(leg.matchup || "")} · <span class="tk-mini">${esc(leg.final ? res.label : legMini(leg, g, res))}</span></span>${bar}${caseLine(lc)}
        </span>
        <span class="tk-right">
          ${res.cls === "pending" ? "" : `<span class="pill ${res.cls}">${esc(res.label)}</span>`}
          <span class="mono tk-odds">${leg.odds != null ? fmtOdds(leg.odds) : "—"}</span>
          ${note ? `<span class="tk-note">${esc(note)}</span>` : ""}
        </span>
        <span class="tk-chev" aria-hidden="true">›</span>
      </button>
      ${ui.editing[sl.id] && !sl.done ? editRowHTML(leg) : ""}
      ${open ? `<div class="tk-detail">${leg.final ? `<a class="link-btn" href="${leg.kind === "team" ? ext.gameHref(leg.sport, leagueIdx(sportOf(leg), leg.path), leg.eventId) : "#" + leg.sport}">Game page →</a>` : inj && (inj.long || inj.short) ? `<p class="inj-banner"><b>${esc(inj.status)}:</b> ${esc(inj.long || inj.short)}</p>` : ""}${leg.final ? "" : caseHTML(leg, lc) + legCard(leg, g, res)}${!leg.final && leg.kind === "team" ? `<a class="link-btn" href="${ext.gameHref(leg.sport, leagueIdx(sportOf(leg), leg.path), leg.eventId)}">Game page →</a>` : ""}</div>` : ""}
    </li>`;
  }

  // the price of a parlay: what you really got if it's placed, unless a voided leg changed it
  function slipPrice(sl) {
    const o = sl.placed?.odds;
    return o != null && !slipStatus(sl.legs).voided ? { am: o, dec: toDec(o) } : combined(sl.legs);
  }
  function slipResult(sl) {
    const st = slipStatus(sl.legs);
    return !isSettled(sl) ? "open" : st.cls === "lost" ? "lost" : st.voided === sl.legs.length ? "push" : "won";
  }
  function dkLink(leg) {
    const o = games[gameKey(leg)]?.odds, g = games[gameKey(leg)];
    if (leg.kind !== "team" || !o?.links || g.state === "post") return null;
    const k = o.links, url = leg.market === "ml" ? k.ml[leg.teamId] : leg.market === "draw" ? k.draw
      : leg.market === "spread" && o.sp?.[leg.teamId]?.line === leg.line ? k.sp[leg.teamId] : leg.market === "total" && o.total?.line === leg.line ? k[leg.side] : null;
    return url ? { url, exact: true } : k.game ? { url: k.game } : null;
  }
  function ticketHTML(sl) {
    const st = slipStatus(sl.legs);
    const c = slipPrice(sl);
    const editing = !!ui.editing[sl.id];
    const id = esc(sl.id);
    const win = sl.legs.length ? shr.winOf(sl) : null;
    return `<article data-ticket="${id}" class="ticket card is-${st.cls} ${sl.id === state.active ? "is-active" : ""}">
      <header class="tk-head">
        <div class="tk-title">
          <h3>${esc(sl.name && !AUTO.test(sl.name) ? sl.name : sl.legs.length === 1 ? "Single bet" : `${sl.legs.length}-leg parlay`)}</h3>
          <span class="pill ${st.cls}">${esc(st.title)}</span>
          ${sl.done || st.live ? `<span class="muted small">${sl.done ? new Date(sl.done).toLocaleDateString([], { month: "short", day: "numeric" }) : ""}${sl.done && st.live ? " · " : ""}${st.live ? `${st.live} live` : ""}</span>` : ""}
          ${sl.placed ? `<span class="pill oncourt">Placed at ${esc(sl.placed.book)}</span>` : ""}
        </div>
        ${win ? `<button type="button" class="tk-win" data-tk-share="${id}"><span>Won <b class="mono">${money(win.won)}</b></span><em>Share the win ›</em></button>` : ""}
        <div class="tk-pay">
          <b class="mono">${c ? fmtOdds(c.am) : "—"}</b>
          <span class="muted small">${c ? `${money(sl.stake)} pays ${money(sl.stake * c.dec)}, breaks even at ${+(100 / c.dec).toFixed(1)}%` : sl.legs.length ? `${sl.legs.filter((l) => l.odds == null).length} without a price` : ""}</span>
        </div>
      </header>
      ${slipCaseHTML(sl)}
      ${sl.legs.length ? `<ol class="tk-legs">${sl.legs.map((l, i) => legRowHTML(sl, l, st.results[i])).join("")}</ol>`
        : `<p class="muted small tk-empty">No legs yet.</p>`}
      <footer class="tk-foot">
        ${sl.done ? `${sl.legs.length ? `<button type="button" class="btn btn-ghost btn-sm" data-tk-place="${id}">${sl.placed ? "Bet details" : "I placed this"}</button>` : ""}<button type="button" class="btn btn-ghost btn-sm" data-tk-restore="${id}">Move back to open</button>
          <span class="tk-spacer"></span>
          ${sl.legs.length ? `${postBtn(sl)}<button type="button" class="link-btn" data-tk-share="${id}">Share</button>` : ""}
          ${moreMenu(`<button type="button" class="danger-link" data-tk-del="${id}">Delete</button>`)}` : `
        ${sl.legs.length ? `<button type="button" class="btn btn-sm" data-tk-place="${id}">${sl.placed ? "Bet details" : "Place it"}</button>` : ""}
        ${sl.placed ? "" : sl.id === state.active ? `<button type="button" class="btn ${sl.legs.length ? "btn-ghost" : ""} btn-sm" data-tk-add="${id}">+ Add legs</button>`
          : `<button type="button" class="btn btn-ghost btn-sm" data-tk-work="${id}">Work on this</button>`}
        <button type="button" class="btn btn-ghost btn-sm" data-tk-edit="${id}" aria-pressed="${editing}">${editing ? "Done" : "Edit"}</button>
        ${editing ? `<label class="tk-stake"><span class="muted small">Stake</span><input class="input stake" data-tk-stake="${id}" value="${sl.stake}" inputmode="decimal"></label>
          <button type="button" class="link-btn" data-tk-rename="${id}">Rename</button>` : ""}
        <span class="tk-spacer"></span>
        ${sl.legs.length ? `${postBtn(sl)}<button type="button" class="link-btn" data-tk-share="${id}">Share</button>` : ""}
        ${moreMenu(`${!sl.placed && sl.id === state.active && sl.legs.length ? `<button type="button" data-bookmark>Bookmark for later</button>` : ""}${sl.legs.length ? `<button type="button" data-tk-done="${id}">Move to history</button>` : ""}<button type="button" class="danger-link" data-tk-del="${id}">Delete</button>`)}`}
      </footer>
    </article>`;
  }

  // the actions people rarely need, behind ⋯
  const moreMenu = (inner) => `<details class="tk-more"><summary class="icon-btn" aria-label="More actions">⋯</summary><div class="tk-menu card">${inner}</div></details>`;
  document.addEventListener("click", (e) => {
    document.querySelectorAll(".tk-more[open]").forEach((d) => { if (!d.contains(e.target) || e.target.closest(".tk-menu button")) d.open = false; });
  });
  // Post to Social, or a link to it once posted
  const postBtn = (sl) => (!soc.on ? "" : sl.posted ? `<a class="link-btn" href="#social">Posted ✓</a>` : `<button type="button" class="link-btn" data-tk-post="${esc(sl.id)}">Post</button>`);
  function renderTrack() {
    const openAll = state.slips.filter((sl) => !sl.done && (sl.legs.length || ui.editing[sl.id] || ui.fresh === sl.id));
    const past = state.slips.filter((sl) => sl.done).sort((a, b) => b.done.localeCompare(a.done));
    const hist = ui.tab === "history";
    const empty = hist ? !past.length : !openAll.length;
    $("#trackEmpty").hidden = hist || !empty;
    if (!hist && empty) {
      const el = $("#emptySports");
      if (!el.childElementCount) el.innerHTML = SPORTS.map((sp) => `<a class="sport-tile" href="#${sp.key}"><img src="${esc(sp.logo)}" alt=""><span>${esc(sp.label)}</span></a>`).join("");
    }
    if (hist) { $("#tickets").innerHTML = past.length ? historyHTML(past) + past.map(ticketHTML).join("") : `<p class="muted pad center">Nothing here yet. Use "Move to history" on a parlay when you're done with it.</p>`; return; }
    const done = openAll.filter(isSettled), cur = state.slip;
    const sec = (title, list, note = "") => list.length ? `<h2 class="tk-sec">${title}${note ? ` <span class="muted small">${note}</span>` : ""}</h2>${list.map(ticketHTML).join("")}` : "";
    $("#tickets").innerHTML = (done.length ? `<div class="tk-clear card"><span>${done.length === 1 ? `${esc(done[0].name)} is finished.` : `${done.length} parlays are finished.`}</span><button type="button" class="btn btn-sm" data-done-all>Move to history</button></div>` : "")
      + (openAll.includes(cur) ? `${openAll.some((sl) => sl !== cur) ? `<h2 class="tk-sec">Building now</h2>` : ""}${ticketHTML(cur)}` : "")   // a blank parlay waiting for picks isn't shown
      + sec("Placed", openAll.filter((sl) => sl.placed), "bets you placed, followed live")
      + sec("Bookmarked", openAll.filter((sl) => sl !== cur && !sl.placed), "saved for later");
  }
  const isSettled = (sl) => sl.legs.length > 0 && (slipStatus(sl.legs).cls === "lost" || slipStatus(sl.legs).results.every((r) => SETTLED.test(r.cls)));
  // history at a glance: record, money in and out, and how often you beat the closing number
  function historyHTML(past) {
    let w = 0, l = 0, inn = 0, out = 0, beat = 0, seen = 0, noOdds = 0;
    past.forEach((sl) => {
      sl.legs.forEach((g) => { const v = clv(g); if (v) { seen++; if (v > 0) beat++; } });
      if (!isSettled(sl)) return;
      const st = slipStatus(sl.legs), c = slipPrice(sl), live = sl.legs.length - st.voided;
      if (st.cls === "lost") l++; else if (live) w++;
      if (st.cls !== "lost" && live && !c) { noOdds++; return; }
      inn += sl.stake; out += st.cls === "lost" ? 0 : live ? sl.stake * c.dec : sl.stake;
    });
    const net = out - inn, box = (v, k, cls = "") => `<div class="card"><b class="mono ${cls}">${v}</b><span>${k}</span></div>`;
    return `<div class="an-nums">${box(`${w}–${l}`, "won and lost")}${box(money(inn), "staked")}${box(`${net < 0 ? "–" : "+"}${money(Math.abs(net))}`, noOdds ? `net on paper, ${noOdds} without odds left out` : "net on paper", net > 0 ? "up" : net < 0 ? "down" : "")}${seen ? box(`${beat} of ${seen}`, "legs beat the closing line") : ""}</div><p class="muted small">On paper counts every parlay here, placed or not. Real bets are in <a class="link-btn" href="#money">Money</a>.</p>`;
  }

  function cardShell(leg, res, head, body) {
    return `
      <article class="leg-card is-${res.cls}">
        <div class="leg-top"><span class="tag">${esc(leg.sportLabel || "")}</span><span class="muted small">${esc(leg.matchup || "")}</span>
          <button type="button" class="x" data-remove="${leg.id}" aria-label="Remove leg">×</button></div>
        <div class="leg-head">${head}
          <div class="leg-right"><span class="pill ${res.cls}">${esc(res.label)}</span>${leg.odds != null ? `<span class="mono muted small">${fmtOdds(leg.odds)}</span>` : ""}</div>
        </div>
        ${body}
      </article>`;
  }
  const title = (img, name, sub, cls = "") => `${img ? `<img class="${cls}" src="${esc(img)}" alt="" loading="lazy">` : ""}
    <div class="leg-title"><div class="name">${esc(name)}</div><div class="pick">${esc(sub)}</div></div>`;

  function legCard(leg, g, res) {
    if (leg.kind === "team" && leg.market === "prop") return propCard(leg, g, res);
    if (leg.kind === "team") return teamCard(leg, g, res);
    if (leg.kind === "fight") return fightCard(leg, g, res);
    if (leg.kind === "tennis") return tennisCard(leg, g, res);
    return fieldCard(leg, g, res);
  }

  function situationText(g) {
    const s = g?.situation;
    if (!s || g.state !== "in") return "";
    if (s.downDistanceText) {
      const pos = g.teams.find((t) => t.id === String(s.possession));
      return `${pos ? pos.abbr + " ball · " : ""}${s.downDistanceText}${s.isRedZone ? " · Red zone" : ""}`;
    }
    if (s.outs != null || s.balls != null) {
      const bases = [s.onFirst && "1st", s.onSecond && "2nd", s.onThird && "3rd"].filter(Boolean);
      const parts = [`${s.balls ?? 0}-${s.strikes ?? 0} count, ${s.outs ?? 0} out`, bases.length ? "On " + bases.join(", ") : "Bases empty"];
      if (s.batter?.athlete?.displayName) parts.push("At bat: " + s.batter.athlete.displayName);
      if (s.pitcher?.athlete?.displayName) parts.push("Pitching: " + s.pitcher.athlete.displayName);
      return parts.join(" · ");
    }
    return "";
  }

  function lineScore(g) {
    const n = Math.max(...g.teams.map((t) => t.lines.length));
    if (!n || g.state === "pre") return "";
    const head = Array.from({ length: n }, (_, i) => `<th>${i + 1}</th>`).join("");
    const rows = g.teams.map((t) => `<tr><th>${esc(t.abbr)}</th>${Array.from({ length: n }, (_, i) => `<td>${esc(t.lines[i] ?? "")}</td>`).join("")}<td class="tot">${t.score}</td></tr>`).join("");
    return `<div class="linescore"><table class="mono"><thead><tr><th></th>${head}<th>T</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function onFloor(leg, g) {
    const fam = famOf(leg);
    if (g.state !== "in" || !(fam === FAMILIES.basketball || fam === FAMILIES.hockey)) return "";
    const rows = g.teams.map((t) => {
      const on = Object.values(g.players).filter((p) => p.teamId === t.id && p.on).map((p) => esc(p.short));
      return on.length ? `<div><b>${esc(t.abbr)}:</b> ${on.join(", ")}</div>` : "";
    }).join("");
    return rows ? `<div class="floor"><span class="tag">${esc(fam.onLabel[0])}</span>${rows}</div>` : "";
  }

  function teamCard(leg, g, res) {
    const mine = g?.teams?.find((t) => t.id === String(leg.teamId));
    const head = leg.market === "total" || leg.market === "draw"
      ? title("", leg.matchup, betText(leg))
      : title(mine?.logo || leg.logo, mine?.name || leg.pick, betText(leg), "logo");
    if (!g || g.error) return cardShell(leg, res, head, "");
    const team = (t) => `<button type="button" class="team team-link ${t.id === String(leg.teamId) ? "mine" : ""}" ${teamLink(leg.sport, leg.path, t.id)} title="Schedule and roster">
      <img src="${esc(t.logo)}" alt="" loading="lazy"><div class="abbr">${esc(t.abbr)}</div><div class="pts mono">${g.state === "pre" ? "–" : t.score}</div></button>`;
    const [a, b] = g.teams;
    const fam = famOf(leg);
    const extra = leg.market === "total" && g.state !== "pre" ? `<p class="center muted small">Combined: <b class="strong">${res.current}</b> (line ${leg.line})</p>` : "";
    const sit = situationText(g);
    return cardShell(leg, res, head, `
      <div class="bigscore">${team(a)}<div class="clock ${g.state}">${esc(g.detail)}</div>${team(b)}</div>
      ${extra}${sit ? `<p class="situation">${esc(sit)}</p>` : ""}
      ${lineScore(g)}${onFloor(leg, g)}`);
  }

  const CAT_TITLES = { passing: "Passing", rushing: "Rushing", receiving: "Receiving", defensive: "Defense", interceptions: "Interceptions", kicking: "Kicking", kickReturns: "Kick returns", puntReturns: "Punt returns", batting: "Batting", pitching: "Pitching", skater: "Skater", goalies: "Goalie" };

  function statGroups(leg, p) {
    const fam = famOf(leg);
    const pr = propOf(fam, leg.stat);
    const hl = new Set((pr?.sum || []).map((k) => k));
    let cats = p.cats;
    if (fam.showCats) cats = cats.filter((c) => fam.showCats.includes(c.name));
    const multi = cats.length > 1;
    return cats.map((c) => {
      let cells;
      if (fam.cells?.[c.name]) {
        const byKey = Object.fromEntries(c.cells.map(([k, , v]) => [k, v]));
        cells = fam.cells[c.name].filter(([k]) => byKey[k] != null && (c.name !== "soccer" || k !== "saves" || num(byKey[k]) > 0 || p.pos === "G")).map(([k, label]) => [k, label, byKey[k]]);
      } else cells = c.cells.filter(([k]) => !(fam.hideKeys || []).includes(k));
      const isHl = (k) => (k === "fullInnings.partInnings" ? hl.has(c.name + ".outs") : k.split(/[\/-]/).some((part) => hl.has(c.name + "." + part)));
      return `${multi ? `<div class="cat-title">${esc(CAT_TITLES[c.name] || c.name)}</div>` : ""}
        <div class="statgrid">${cells.map(([k, label, v]) => `<div class="stat ${isHl(k) ? "hl" : ""}"><div class="k">${esc(label)}</div><div class="v mono">${esc(v ?? "0")}</div></div>`).join("")}</div>`;
    }).join("");
  }

  function gameStrip(g, leg) {
    if (!g || g.error || !g.teams) return "";
    const [a, b] = g.teams;
    const sit = situationText(g);
    const logo = (t) => `<button type="button" class="logo-btn" ${teamLink(leg.sport, leg.path, t.id)} title="${esc(t.name)} schedule"><img src="${esc(t.logo)}" alt="${esc(t.abbr)}" loading="lazy"></button>`;
    return `<div class="gamestrip">
      <div class="score">${logo(a)}${esc(a.abbr)} <b class="mono">${g.state === "pre" ? "" : a.score}</b>
        <span class="muted">${g.state === "pre" ? "at" : "–"}</span>
        <b class="mono">${g.state === "pre" ? "" : b.score}</b> ${esc(b.abbr)}${logo(b)}</div>
      <div class="clock ${g.state}">${esc(g.detail)}</div>
      ${sit ? `<div class="situation small">${esc(sit)}</div>` : ""}
    </div>`;
  }

  function propCard(leg, g, res) {
    const fam = famOf(leg);
    const p = g?.players?.[String(leg.playerId)];
    const pr = propOf(fam, leg.stat);
    let badge = "";
    if (p && g.state === "in" && p.on != null && fam.onLabel) badge = `<span class="pill ${p.on ? "oncourt" : ""}">${esc(p.on ? fam.onLabel[0] : fam.onLabel[1])}</span>`;
    else if (p && g.state === "post" && p.dnp) badge = `<span class="pill">Did not play</span>`;
    const teamAbbr = g?.teams?.find((t) => t.id === String(leg.teamId))?.abbr || "";
    const head = title(p?.headshot || leg.headshot, p?.name || leg.pick, `${teamAbbr ? teamAbbr + " · " : ""}${betText(leg)}`, "face") + (badge ? `<div class="badge-slot">${badge}</div>` : "");
    const target = res.target ?? propLine(leg);
    const cur = res.current ?? 0;
    const pct = target ? Math.min(100, (cur / (pr?.yes ? 1 : target)) * 100) : 0;
    const progress = `<div class="progress"><div class="bar"><div class="fill" style="width:${pct}%"></div></div>
      <div class="nums"><span><b class="mono">${cur}</b> ${esc((pr?.label || "").toLowerCase())}</span><span class="muted">${pr?.yes ? "needs 1" : "line " + target}</span></div></div>`;
    let body = "";
    if (p && !p.dnp && p.cats.length) body = statGroups(leg, p);
    else if (p && p.dnp && g.state !== "pre") body = `<p class="muted small">${esc(p.reason || "Hasn't played yet")}</p>`;
    else if (g?.state === "in") body = `<p class="muted small">No stats yet.</p>`;
    const logLink = `<div class="card-links"><button type="button" class="link-btn" ${playerLink(leg.sport, leg.path, leg.playerId, leg.stat, leg.line)}>Last 10 games →</button></div>`;
    return cardShell(leg, res, head, progress + body + logLink + gameStrip(g, leg));
  }

  function fightCard(leg, g, res) {
    const head = title(leg.flag, leg.market === "winner" ? leg.pick : leg.matchup, betText(leg), "flag-lg");
    if (!g || g.error) return cardShell(leg, res, head, "");
    const rows = g.fighters.map((f) => `<div class="vs-row ${f.id === leg.pickId ? "mine" : ""}">
      ${f.flag ? `<img src="${esc(f.flag)}" alt="" class="flag" loading="lazy">` : ""}<span class="vs-name">${esc(f.name)}</span>
      <span class="muted small">${esc(f.record)}</span>${f.winner ? `<b class="up">Winner</b>` : ""}</div>`).join("");
    return cardShell(leg, res, head, `<div class="vs">${rows}</div>
      <div class="gamestrip"><span class="muted small">${esc(g.weight)} · ${g.rounds} rounds</span><div class="clock ${g.state}">${esc(g.detail)}</div></div>`);
  }

  function tennisCard(leg, g, res) {
    const head = title(leg.flag, leg.market === "winner" ? leg.pick : leg.matchup, betText(leg), "flag-lg");
    if (!g || g.error) return cardShell(leg, res, head, "");
    const n = Math.max(...g.players.map((p) => p.sets.length), 0);
    const rows = g.players.map((p) => `<tr class="${p.id === leg.pickId ? "mine" : ""}"><th>${p.flag ? `<img src="${esc(p.flag)}" alt="" class="flag" loading="lazy">` : ""}${esc(p.name)}${p.winner ? ` <span class="up">✓</span>` : ""}</th>
      ${Array.from({ length: n }, (_, i) => { const s = p.sets[i]; return `<td>${s ? s.g + (s.tb != null ? `<sup>${s.tb}</sup>` : "") : ""}</td>`; }).join("")}</tr>`).join("");
    const extra = leg.market === "games" && g.state !== "pre" ? `<p class="center muted small">Total games: <b class="strong">${res.current}</b> (line ${leg.line})</p>` : "";
    return cardShell(leg, res, head, `${n ? `<div class="linescore"><table class="mono sets"><tbody>${rows}</tbody></table></div>` : ""}${extra}
      <div class="gamestrip"><span class="muted small">${esc([g.group, g.round].filter(Boolean).join(" · "))}</span><div class="clock ${g.state}">${esc(g.detail)}</div></div>`);
  }

  function fieldCard(leg, g, res) {
    const head = title(leg.flag, leg.pick, betText(leg), "flag-lg");
    if (!g || g.error) return cardShell(leg, res, head, "");
    const me = g.entrants.find((x) => x.id === leg.pickId);
    const golf = g.unit === "golf";
    const stats = me ? `<div class="statgrid">
        <div class="stat hl"><div class="k">Position</div><div class="v mono">${g.state === "pre" ? "–" : posLabel(me)}</div></div>
        ${golf ? `<div class="stat"><div class="k">To par</div><div class="v mono">${esc(me.scoreText || "–")}</div></div>
        <div class="stat"><div class="k">Thru</div><div class="v mono">${esc(me.thru)}</div></div>
        <div class="stat"><div class="k">Today</div><div class="v mono">${esc(me.today || "–")}</div></div>` : ""}
      </div>` : "";
    const top = g.state === "pre" ? "" : `<div class="mini-board">${g.entrants.slice(0, 5).map((p) => `<div class="${p.id === leg.pickId ? "mine" : ""}">
      <span class="mono">${posLabel(p)}</span><span>${esc(p.name)}</span><span class="mono">${golf ? esc(p.scoreText) : ""}</span></div>`).join("")}</div>`;
    return cardShell(leg, res, head, stats + top + `<div class="gamestrip"><span class="muted small">${esc(g.eventName)}</span><div class="clock ${g.state}">${esc(g.detail)}</div></div>`);
  }

  // ================================================================ TEAMS
  // Standings -> team page (full schedule + roster) -> player page (game log + hit rate).
  const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/";
  const tm = { sport: board.sport, league: 0, mode: "list", teamId: null, playerId: null, tab: "schedule", stat: "", line: "", all: false, q: "", range: "10" };
  const tmSport = () => window.sportByKey(tm.sport) || window.sportByKey("nba");
  const tmPath = () => { const s = tmSport(); return s.leagues ? (s.leagues[tm.league] || s.leagues[0]).path : s.path; };
  const tmLabel = () => { const s = tmSport(); return s.leagues ? (s.leagues[tm.league] || s.leagues[0]).label : s.label; };
  function leagueIdx(sport, path) {
    if (!sport?.leagues) return 0;
    const i = sport.leagues.findIndex((l) => l.path === path);
    return i < 0 ? 0 : i;
  }
  function teamLink(sk, path, id) { return `data-team-link="${esc([sk, path, id].join("|"))}"`; }
  function playerLink(sk, path, id, stat, line) { return `data-player-link="${esc([sk, path, id, stat || "", line ?? ""].join("|"))}"`; }

  // fetch once per session, re-render when it lands
  const cache = {};
  function load(url) {
    let c = cache[url];
    if (!c) {
      c = cache[url] = {};
      c.p = getJSON(url).then((d) => (c.data = d), (e) => { c.err = true; throw e; });
      c.p.catch(() => {});
    }
    return c;
  }
  const urls = {
    standings: (s, path) => `https://site.api.espn.com/apis/v2/sports/${path}/standings${s.groups ? "?group=" + s.groups : ""}`,
    schedule: (path, id) => `${API}${path}/teams/${id}/schedule`,
    roster: (path, id) => `${API}${path}/teams/${id}/roster`,
    athlete: (path, id) => `${WEB}${path}/athletes/${id}`,
    teamStats: (path, id) => `https://site.web.api.espn.com/apis/site/v2/sports/${path}/teams/${id}/athletes/statistics?seasontype=2`,
    gamelog: (path, id, season) => `${WEB}${path}/athletes/${id}/gamelog${season ? "?season=" + season : ""}`,
  };

  // ---- routes: every tab has its own address, so links and the back button work.
  // #parlays, #nba, #nba/hot, #soccer/3/teams, #team/nba/0/15, #player/nba/0/6606
  const SLUG = { build: "games", hot: "hot", props: "props", teams: "teams", news: "news" };
  const subTabs = (s) => [
    ["build", { team: "Games", fight: "Fights", tennis: "Matches", field: "Event" }[s.kind]],
    ["hot", "Hot " + (s.kind === "fight" ? "fighters" : s.unit === "race" ? "drivers" : s.unit === "golf" ? "golfers" : "players")],
    s.kind === "team" && ["props", s.props ? "Top props" : "Top players"],
    ["teams", s.kind === "team" ? "Teams" : s.kind === "fight" ? "Fighters" : "Rankings"],
    ["news", "News"],
  ].filter(Boolean);
  const hashFor = (v, sk = board.sport, li = board.league) => {
    if (v === "track") return "#parlays";
    const s = window.sportByKey(sk);
    return `#${sk}${s.leagues ? "/" + li : ""}${v === "build" ? "" : "/" + SLUG[v]}`;
  };
  function setLeague(sk, li) {
    const s = window.sportByKey(sk);
    li = s.leagues ? Math.min(Math.max(0, li || 0), s.leagues.length - 1) : 0;
    if (board.sport === sk && board.league === li && tm.sport === sk) return;
    board.sport = tm.sport = news.sport = sk;
    board.league = tm.league = news.league = li;
    Object.assign(board, { data: null, loading: false, tok: null, err: false, draft: null, replace: null, date: ymdLocal(), auto: true });
    news.q = tm.q = ""; hot.stat = ""; hot.all = false; top10.game = ""; top10.n = 24;
    store.set("pa-sport", sk);
  }
  function routeFromHash() {
    const h = location.hash;
    if (cash.route(h)) { setLeague(board.sport, board.league); view = "money"; return; }
    if (h === "#feedback" && fb.on) { setLeague(board.sport, board.league); view = "feedback"; return; }
    if (soc.on && soc.route(h)) { setLeague(board.sport, board.league); view = "social"; return; }
    const other = ext.route(h);   // home, questions, games, stories, athletes (search.js)
    if (other) { if (other !== "game" && other !== "athlete") setLeague(board.sport, board.league); view = other; return; }
    let m = h.match(/^#(teams|team|player)\/([^/]+)(?:\/(\d+))?(?:\/([^/]+))?/);
    if (m) {
      setLeague(window.sportByKey(m[2])?.key || "nba", Number(m[3]));
      tm.mode = m[1] === "teams" || !m[4] ? "list" : m[1];
      if (m[1] === "team") tm.teamId = m[4];
      if (m[1] === "player") tm.playerId = m[4];
      view = "teams";
      return;
    }
    m = h.match(/^#([a-z0-9]+)(?:\/(\d+))?(?:\/([a-z]+))?$/);
    const sp = m && window.sportByKey(m[1]);
    if (sp) {
      setLeague(sp.key, Number(m[2]));
      tm.mode = "list";
      const v = Object.keys(SLUG).find((k) => SLUG[k] === m[3]) || "build";
      view = subTabs(sp).some(([k]) => k === v) ? v : "build";
      return;
    }
    setLeague(board.sport, board.league);
    ui.tab = h === "#parlays/history" ? "history" : "open";
    view = "track";
  }
  function show() {
    routeFromHash();
    renderAll();
    loadView();
    if (scrollY > 0) window.scrollTo({ top: 0 });
  }
  function loadView() {
    if (view === "build") { if (!board.data && !board.loading) loadBoard(); else renderBoard(); }
    if (view === "hot") renderHot();
    if (view === "props") renderTop();
    if (view === "teams") loadTeams();
    if (view === "news") renderNews();
    ext.render(view);
    cash.render();
    if (view === "feedback") fb.render();
    if (view === "social") soc.render();
  }
  function nav(hash) {
    if (location.hash !== hash) history.pushState(null, "", hash);
    show();
  }
  function go(kind, sk, league, id, extra) {
    if (extra) Object.assign(tm, extra);
    if (kind === "player" && !extra) { tm.stat = ""; tm.line = ""; }
    tm.all = false;
    nav("#" + [kind, sk, league ?? 0, id].join("/"));
  }
  window.addEventListener("popstate", show);

  function loadTeams() {
    const s = tmSport(), path = tmPath();
    const need = [];
    if (tm.mode === "list" && s.kind === "team") need.push(urls.standings(s, path));
    if (tm.mode === "team") need.push(urls.schedule(path, tm.teamId), urls.roster(path, tm.teamId));
    if (tm.mode === "player") need.push(urls.athlete(path, tm.playerId), urls.gamelog(path, tm.playerId));
    renderTeams();
    need.forEach((u) => load(u).p.then(renderTeams, renderTeams));
  }

  function renderTeams() {
    const el = $("#teamsView");
    if (view !== "teams") return;
    if (tm.mode === "list") {
      const q = $("#teamSearch");
      if (q && q === document.activeElement) { $("#teamList").innerHTML = teamsListHTML(); return; }
      el.innerHTML = tmSport().kind === "team"
        ? `<input class="input team-search" id="teamSearch" type="search" placeholder="Find a team" value="${esc(tm.q)}" autocomplete="off"><div id="teamList">${teamsListHTML()}</div>`
        : rankingsHTML();
    } else if (tm.mode === "team") el.innerHTML = teamPageHTML();
    else { el.innerHTML = playerPageHTML(); renderPlayerStats(); }
  }
  const crumbAll = () => `<button type="button" class="crumb" data-go-teams>‹ ${esc(tmLabel())} teams</button>`;

  // ---- standings
  function standingsGroups(d) {
    const out = [];
    const walk = (n) => {
      if (n.standings?.entries?.length) {
        const teams = n.standings.entries.map((e) => {
          const v = {}, dv = {};
          (e.stats || []).forEach((s) => { const k = s.name || s.type; v[k] = s.value; dv[k] = s.displayValue; });
          const rec = dv.overall || [dv.wins, dv.ties, dv.losses].filter((x) => x != null).join("-");
          return {
            id: String(e.team.id), name: e.team.displayName, short: e.team.shortDisplayName || e.team.abbreviation || e.team.displayName,
            logo: e.team.logos?.[0]?.href || "", record: rec + (dv.points && /soccer/.test(tmPath()) ? ` · ${dv.points} pts` : ""),
            seed: v.playoffSeed, pct: v.winPercent, pts: v.points,
          };
        });
        const bySeed = teams.every((t) => t.seed != null && t.seed > 0);
        teams.sort((a, b) => (bySeed ? a.seed - b.seed : (b.pct ?? 0) - (a.pct ?? 0) || (b.pts ?? 0) - (a.pts ?? 0)));
        out.push({ name: n.name || n.abbreviation || "", teams });
      }
      (n.children || []).forEach(walk);
    };
    walk(d);
    return out;
  }
  function teamsListHTML() {
    const c = load(urls.standings(tmSport(), tmPath()));
    if (c.err) return `<p class="muted pad">Couldn't load ${esc(tmLabel())} teams. Try again in a minute.</p>`;
    if (!c.data) return `<p class="muted pad">Loading ${esc(tmLabel())} teams…</p>`;
    const groups = standingsGroups(c.data);
    if (!groups.length) return `<p class="muted pad">No standings for ${esc(tmLabel())} right now.</p>`;
    const q = tm.q.trim().toLowerCase();
    const shown = groups.map((g) => ({ ...g, teams: g.teams.map((t, i) => ({ ...t, n: i + 1 })).filter((t) => !q || t.name.toLowerCase().includes(q)) })).filter((g) => g.teams.length);
    if (!shown.length) return `<p class="muted pad">No team matches "${esc(tm.q)}".</p>`;
    return shown.map((g) => `
      <section class="conf"><h3 class="conf-name">${esc(g.name)}</h3>
        <div class="team-grid">${g.teams.map((t) => `
          <button type="button" class="team-tile" ${teamLink(tm.sport, tmPath(), t.id)}>
            <span class="tile-rank mono">${t.n}</span>
            <span class="tile-logo"><img src="${esc(t.logo)}" alt="" loading="lazy"></span>
            <span class="tile-name">${esc(t.short)}</span>
            <span class="tile-rec mono">${esc(t.record)}</span>
          </button>`).join("")}</div></section>`).join("");
  }

  // ---- team page
  function schedRow(e) {
    const c = e.competitions?.[0];
    if (!c) return null;
    const me = c.competitors.find((x) => String(x.team?.id ?? x.id) === String(tm.teamId));
    const op = c.competitors.find((x) => x !== me);
    if (!me || !op) return null;
    const st = (c.status || e.status || {}).type || {};
    const sc = (x) => String(x.score?.displayValue ?? x.score?.value ?? x.score ?? "");
    const ms = sc(me), os = sc(op);
    let res = "";
    if (st.state === "post") {
      res = me.winner ? "W" : op.winner ? "L" : Number(ms) > Number(os) ? "W" : Number(ms) < Number(os) ? "L" : FAMILIES[tmSport().family]?.draw ? "D" : "T";
    }
    const d = new Date(e.date);
    return {
      id: String(e.id), state: st.state, detail: st.shortDetail || "", date: d, ymd: ymdLocal(d),
      dateTxt: d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
      vs: me.homeAway === "home" ? "vs" : "@", ms, os, res, season: e.seasonType?.name || "",
      opp: { id: String(op.team?.id ?? ""), abbr: op.team?.abbreviation || "", name: op.team?.displayName || op.team?.shortDisplayName || "", logo: op.team?.logos?.[0]?.href || op.team?.logo || "" },
    };
  }
  function schedRowHTML(g, cls = "") {
    const open = ext.gameHref(tm.sport, tm.league, g.id);
    const right = g.state === "post"
      ? `<a class="sched-open" href="${open}"><b class="res res-${g.res}">${g.res}</b> <span class="mono">${esc(g.ms)}–${esc(g.os)}</span> <span aria-hidden="true">›</span></a>`
      : g.state === "in"
        ? `<a class="sched-open txt-live mono" href="${open}">${g.ms !== "" && g.os !== "" ? `${esc(g.ms)}–${esc(g.os)} · ` : "Live · "}${esc(g.detail)} ›</a>`
        : `<span class="muted mono">${esc(g.date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</span><button type="button" class="mk mk-text mk-sm" data-bet-date="${g.ymd}">Bet</button>`;
    return `<div class="sched-row ${cls}">
      <span class="sched-date">${esc(g.dateTxt)}</span>
      <span class="sched-vs muted">${g.vs}</span>
      <button type="button" class="team-link sched-opp" ${teamLink(tm.sport, tmPath(), g.opp.id)}>${g.opp.logo ? `<img src="${esc(g.opp.logo)}" alt="" loading="lazy">` : ""}<span>${esc(g.opp.name)}</span></button>
      <span class="sched-res">${right}</span>
    </div>`;
  }
  const GROUP_NAMES = { offense: "Offense", defense: "Defense", specialTeam: "Special teams", injuredReserveOrOut: "Injured reserve / out" };

  // Season stats shown on each roster row. ESPN's team stats feed groups players by category;
  // each family lists the columns per category, and pickCat chooses the category for a player.
  const ROSTER_COLS = {
    basketball: { game: [["gamesPlayed", "GP"], ["avgMinutes", "MIN"], ["avgPoints", "PTS"], ["avgRebounds", "REB"], ["avgAssists", "AST"], ["avgThreePointFieldGoalsMade", "3PM"]] },
    football: {
      passing: [["gamesPlayed", "GP"], ["passingYards", "YDS"], ["passingTouchdowns", "TD"], ["interceptions", "INT"]],
      rushing: [["gamesPlayed", "GP"], ["rushingAttempts", "CAR"], ["rushingYards", "YDS"], ["rushingTouchdowns", "TD"]],
      receiving: [["gamesPlayed", "GP"], ["receptions", "REC"], ["receivingYards", "YDS"], ["receivingTouchdowns", "TD"]],
      defensive: [["gamesPlayed", "GP"], ["totalTackles", "TCKL"], ["sacks", "SACK"], ["interceptions", "INT"]],
      kicking: [["gamesPlayed", "GP"], ["fieldGoalsMade", "FGM"], ["fieldGoalAttempts", "FGA"], ["totalKickingPoints", "PTS"]],
      punting: [["gamesPlayed", "GP"], ["punts", "PUNTS"], ["grossAvgPuntYards", "AVG"]],
    },
    hockey: {
      team: [["games", "GP"], ["goals", "G"], ["assists", "A"], ["points", "PTS"], ["shotsTotal", "SOG"], ["plusMinus", "+/-"]],
      goalkeeping: [["games", "GP"], ["wins", "W"], ["savePct", "SV%"], ["avgGoalsAgainst", "GAA"]],
    },
    baseball: {
      batting: [["gamesPlayed", "G"], ["avg", "AVG"], ["hits", "H"], ["homeRuns", "HR"], ["RBIs", "RBI"]],
      pitching: [["gamesPlayed", "G"], ["ERA", "ERA"], ["innings", "IP"], ["strikeouts", "K"], ["wins", "W"]],
    },
  };
  const POS_CAT = { QB: "passing", RB: "rushing", FB: "rushing", WR: "receiving", TE: "receiving", PK: "kicking", K: "kicking", P: "punting", G: "goalkeeping", SP: "pitching", RP: "pitching", CP: "pitching" };
  function teamStatsMap(d) {
    const m = {};
    (d?.results || []).forEach((c) => (c.leaders || []).forEach((l) => {
      const id = String(l.athlete?.id || "");
      if (!id) return;
      const vals = {};
      (l.statistics || []).forEach((g) => (g.stats || []).forEach((s) => { if (vals[s.name] == null) vals[s.name] = s.displayValue; }));
      (m[id] ||= {})[c.name] = vals;
    }));
    return m;
  }
  function rosterStatCols(a, mine) {
    const fam = ROSTER_COLS[tmSport().family];
    if (!fam || !mine) return "";
    const pos = a.position?.abbreviation || "";
    let cat = POS_CAT[pos] && mine[POS_CAT[pos]] ? POS_CAT[pos] : null;
    if (!cat && /^(P|SP|RP)$/.test(pos)) cat = mine.pitching ? "pitching" : null;
    if (!cat && mine.defensive && !/^(QB|RB|FB|WR|TE|OT|OG|G|C|T)$/.test(pos)) cat = "defensive";
    if (!cat) cat = Object.keys(fam).find((k) => mine[k]);
    if (!cat) return "";
    return fam[cat].map(([k, label]) => `<span class="pt-col"><em>${label}</em>${esc(mine[cat][k] ?? "–")}</span>`).join("");
  }

  function rosterHTML(ro, stats) {
    if (ro.err) return `<p class="muted pad">Couldn't load the roster.</p>`;
    if (!ro.data) return `<p class="muted pad">Loading roster…</p>`;
    const groups = [];
    const ATT = /^(QB|RB|FB|HB|WR|TE|OT|OG|OL|C|G|T)$/, SPEC = /^(K|PK|P|LS)$/;
    const moved = [];
    (ro.data.athletes || []).forEach((g) => {
      if (g.items) {
        if (/practice|suspend/i.test(g.position || "")) return;
        let items = g.items;
        // ESPN sometimes files healthy players under injured reserve with no injury listed: put them back with their unit
        if (g.position === "injuredReserveOrOut") { moved.push(...items.filter((a) => !a.injuries?.length)); items = items.filter((a) => a.injuries?.length); }
        if (items.length) groups.push({ key: g.position, name: GROUP_NAMES[g.position] || g.position || "", players: items });
      }
      else (groups[0] ||= { name: "", players: [] }).players.push(g);
    });
    const listed = new Set(groups.flatMap((g) => g.players.map((a) => String(a.id))));
    moved.filter((a) => !listed.has(String(a.id))).forEach((a) => {
      const pos = a.position?.abbreviation || "", unit = ATT.test(pos) ? "offense" : SPEC.test(pos) ? "specialTeam" : "defense";
      const g = groups.find((x) => x.key === unit);
      if (g) g.players.push(a); else groups.unshift({ key: unit, name: GROUP_NAMES[unit], players: [a] });
    });
    if (!groups.length) return `<p class="muted pad">No roster listed.</p>`;
    return groups.map((g) => `
      ${g.name ? `<h3 class="conf-name">${esc(g.name)}</h3>` : ""}
      <div class="roster-list card">${g.players.map((a) => `
        <button type="button" class="player-row" ${playerLink(tm.sport, tmPath(), a.id)}>
          <span class="pt-img">${a.headshot?.href ? `<img src="${esc(thumb(a.headshot.href))}" alt="" loading="lazy" data-ini="${esc(initials(a.displayName))}">` : esc(initials(a.displayName))}</span>
          <span class="pt-text"><span class="pt-name">${esc(a.displayName)}</span>
            <span class="pt-meta">${esc(a.position?.displayName || a.position?.abbreviation || "")}</span></span>
          <span class="pt-cols mono">
            <span class="pt-col"><em>No.</em>${esc(a.jersey || "–")}</span>
            <span class="pt-col"><em>Pos</em>${esc(a.position?.abbreviation || "–")}</span>
            ${stats ? `<span class="pt-stats">${rosterStatCols(a, stats[String(a.id)]) || `<span class="pt-none muted">No stats yet</span>`}</span>` : ""}
          </span>
          ${a.injuries?.length ? `<span class="pill lost">${esc(a.injuries[0].status || "Injured")}</span>` : `<span></span>`}
          <span class="pt-go" aria-hidden="true">›</span>
        </button>`).join("")}</div>`).join("");
  }
  function teamPageHTML() {
    const path = tmPath();
    const sc = load(urls.schedule(path, tm.teamId));
    const ro = load(urls.roster(path, tm.teamId));
    if (sc.err) return crumbAll() + `<p class="muted pad">Couldn't load this team.</p>`;
    if (!sc.data) return crumbAll() + `<p class="muted pad">Loading schedule…</p>`;
    const team = sc.data.team || {};
    const games = (sc.data.events || []).map(schedRow).filter(Boolean).sort((a, b) => a.date - b.date);
    let done = games.filter((g) => g.state === "post").reverse();
    // offseason: this season hasn't started, so show last season's results
    let prevLabel = "";
    const yr = sc.data.requestedSeason?.year;
    if (!done.length && yr) {
      const pc = load(urls.schedule(path, tm.teamId) + "?season=" + (yr - 1));
      if (!pc.data && !pc.err) pc.p.then(renderTeams, renderTeams);
      if (pc.data) {
        done = (pc.data.events || []).map(schedRow).filter((g) => g && g.state === "post").sort((a, b) => b.date - a.date);
        prevLabel = pc.data.requestedSeason?.displayName || String(yr - 1);
      }
    }
    const live = games.filter((g) => g.state === "in");
    const upcoming = games.filter((g) => g.state === "pre");
    const form = done.slice(0, 10).reverse().map((g) => `<span class="form res-${g.res}" title="${esc(`${g.dateTxt} ${g.vs} ${g.opp.abbr}: ${g.ms}-${g.os}`)}">${g.res}</span>`).join("");
    const season = sc.data.requestedSeason?.displayName || sc.data.season?.displayName || "";
    const head = `
      <div class="team-head">
        ${team.logo ? `<img class="th-logo" src="${esc(team.logo)}" alt="">` : ""}
        <div><h2>${esc(team.displayName || "Team")}</h2>
          <p class="muted">${esc([team.recordSummary, team.standingSummary, season].filter(Boolean).join(" · "))}</p>
          ${form ? `<div class="form-row"><span class="muted small">Last ${Math.min(10, done.length)}</span>${form}</div>` : ""}</div>
      </div>
      <div class="seg" role="tablist" aria-label="Team">
        <button type="button" role="tab" data-ttab="schedule" aria-selected="${tm.tab === "schedule"}">Schedule</button>
        <button type="button" role="tab" data-ttab="roster" aria-selected="${tm.tab === "roster"}">Roster</button>
        <button type="button" role="tab" data-ttab="news" aria-selected="${tm.tab === "news"}">News &amp; injuries</button>
      </div>`;
    let body;
    if (tm.tab === "news") body = teamNewsHTML(path, tm.teamId);
    else if (tm.tab === "roster") {
      const stc = load(urls.teamStats(path, tm.teamId));
      if (!stc.data && !stc.err) stc.p.then(renderTeams, renderTeams);
      body = rosterHTML(ro, stc.data ? teamStatsMap(stc.data) : null);
    }
    else body = `
      ${live.length ? `<h3 class="conf-name">Live now</h3><div class="sched card">${live.map((g) => schedRowHTML(g, "is-now")).join("")}</div>` : ""}
      ${upcoming.length ? `<h3 class="conf-name">Next game</h3><div class="sched card">${schedRowHTML(upcoming[0], "is-next")}</div>` : ""}
      <h3 class="conf-name">${prevLabel ? `${esc(prevLabel)} results` : "Results"} <span class="muted small">${done.length} games, newest first</span></h3>
      <div class="sched card">${done.map((g) => schedRowHTML(g)).join("") || `<p class="muted small pad">No games played yet this season.</p>`}</div>
      ${upcoming.length > 1 ? `<h3 class="conf-name">Upcoming <span class="muted small">${upcoming.length - 1} more</span></h3><div class="sched card">${upcoming.slice(1).map((g) => schedRowHTML(g)).join("")}</div>` : ""}`;
    return crumbAll() + head + `<div class="team-body">${body}</div>`;
  }

  // ---- player page + game logs
  const LOG_ALIAS = { rebounds: "totalRebounds" };
  function logVal(r, part) {
    const k = part.split(".").pop();
    const v = r.vals["g." + k];
    if (v !== undefined) return v;
    const a = LOG_ALIAS[k];
    return a ? r.vals["g." + a] : undefined;
  }
  function parseLog(d, prev) {
    const names = d.names || [];
    const rows = [];
    const seen = new Set();
    (d.seasonTypes || []).forEach((st) => {
      if (/preseason|spring/i.test(st.displayName || "")) return;
      (st.categories || []).forEach((c) => (c.events || []).forEach((ev) => {
        if (!ev.eventId || seen.has(ev.eventId)) return;
        seen.add(ev.eventId);
        const meta = d.events?.[ev.eventId] || {};
        const raw = {}, vals = {};
        names.forEach((k, i) => { raw[k] = ev.stats?.[i]; addVals(vals, "g", k, ev.stats?.[i]); });
        rows.push({ id: ev.eventId, date: meta.gameDate, atVs: meta.atVs || "", opp: meta.opponent || {}, result: meta.gameResult || "", score: meta.score || "", raw, vals, prev: !!prev });
      }));
    });
    return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  }
  // this season's games; if there are fewer than 10, add last season's
  function playerRows(path, pid, ld = load, min = 10) {
    const cur = ld(urls.gamelog(path, pid));
    if (cur.err) return { err: true };
    if (!cur.data) return { pending: cur };
    let rows = parseLog(cur.data);
    const so = (cur.data.filters || []).find((f) => f.name === "season");
    if (rows.length < min && so?.options?.length > 1) {
      const i = so.options.findIndex((o) => String(o.value) === String(so.value));
      const prevOpt = i >= 0 ? so.options[i + 1] : null;
      if (prevOpt) {
        const pc = ld(urls.gamelog(path, pid, prevOpt.value));
        if (!pc.data && !pc.err) return { pending: pc };
        if (pc.data) rows = rows.concat(parseLog(pc.data, true));
      }
    }
    return { rows, names: cur.data.names || [], labels: cur.data.labels || [] };
  }
  // Game logs share stat names across roles ("strikeouts" for a batter and a pitcher, "sacks" for a QB
  // and a pass rusher), so a prop's category only counts when the log has that role's signature column.
  const CAT_NEEDS = { pitching: "innings", batting: "atBats", defensive: "totalTackles", goalies: "saves", passing: "passingAttempts", receiving: "receptions", rushing: "rushingAttempts" };
  function availableProps(fam, rows, names) {
    const has = new Set();
    (names || []).forEach((n) => n.split(/[\/-]/).forEach((p) => has.add(p)));
    return fam.props.filter((p) => p.sum.some((part) => {
      const need = CAT_NEEDS[part.split(".")[0]];
      return (!need || has.has(need)) && rows.some((row) => logVal(row, part) !== undefined);
    }));
  }
  const defaultLine = (avg) => (avg == null ? 0.5 : Math.max(0.5, Math.floor(avg) + 0.5));

  function playerData() {
    const s = tmSport(), fam = FAMILIES[s.family];
    const r = playerRows(tmPath(), tm.playerId);
    if (r.pending) r.pending.p.then(renderTeams, renderTeams);
    if (!r.rows) return r;
    const props = availableProps(fam, r.rows, r.names);
    const sumOf = (p, row) => p.sum.reduce((a, k) => a + (logVal(row, k) || 0), 0);
    // default: the first regular prop this player actually produces (passing yards for a QB, not anytime TD)
    const prop = props.find((p) => p.k === tm.stat)
      || props.find((p) => !p.yes && r.rows.slice(0, 10).some((row) => sumOf(p, row) > 0))
      || props[0];
    const val = (row) => (prop ? sumOf(prop, row) : 0);
    const avg = (arr) => (arr.length ? +(arr.reduce((a, row) => a + val(row), 0) / arr.length).toFixed(1) : null);
    const a10 = avg(r.rows.slice(0, 10));
    const typed = parseFloat(tm.line);
    const line = prop?.yes ? 0.5 : isFinite(typed) ? typed : defaultLine(a10);
    return { ...r, fam, props, prop, val, avg, a10, line, sumOf };
  }

  function playerPageHTML() {
    const path = tmPath();
    const a = load(urls.athlete(path, tm.playerId)).data?.athlete;
    const team = a?.team;
    const crumb = team?.id ? `<button type="button" class="crumb" ${teamLink(tm.sport, path, team.id)}>‹ ${esc(team.displayName || "Team")}</button>` : crumbAll();
    const tlogo = team?.logos?.[0]?.href || team?.logo || "";
    const head = `
      <div class="team-head">
        ${a?.headshot?.href ? `<img class="th-face" src="${esc(thumb(a.headshot.href, 240))}" alt="">` : ""}
        <div><h2>${esc(a?.displayName || "Player")}</h2>
          <p class="muted">${esc([a?.position?.displayName, a?.jersey ? "#" + a.jersey : "", team?.displayName].filter(Boolean).join(" · "))}</p></div>
        ${tlogo && team?.id ? `<button type="button" class="logo-btn th-team" ${teamLink(tm.sport, path, team.id)} title="${esc(team.displayName)} schedule"><img src="${esc(tlogo)}" alt=""></button>` : ""}
      </div>`;
    const pd = playerData();
    let controls = "";
    if (pd.err) controls = `<p class="muted pad">Couldn't load this player's games.</p>`;
    else if (!pd.rows) controls = `<p class="muted pad">Loading game log…</p>`;
    else if (pd.prop) controls = `
      <div class="pl-tabs" role="group" aria-label="Stat">${choiceHTML('data-tm="stat"', pd.props.map((p) => [p.k, p.label]), pd.prop.k, "tabs")}</div>
      ${pd.prop.yes ? "" : `<div class="player-controls"><span class="pl-line-k">Line</span>${stepperHTML(`<input class="input" data-tm="line" value="${esc(tm.line)}" placeholder="${defaultLine(pd.a10)}" inputmode="decimal" autocomplete="off" aria-label="Line">`)}
        <span class="muted small">Set it to your sportsbook's line. Everything below updates.</span></div>`}`;
    tm.next = team?.id && s0(tm.sport).kind === "team" ? nextGameOf(path, team.id) : null;
    return crumb + head + controls + `<div id="playerBody"></div>`;
  }
  const s0 = (k) => window.sportByKey(k) || {};
  // the team's next game that hasn't started (for Build a bet on the player page)
  function nextGameOf(path, teamId) {
    const sc = load(urls.schedule(path, teamId));
    if (!sc.data) { if (!sc.err && sc.p) sc.p.then(renderTeams, () => {}); return null; }
    const st = (e) => ((e.competitions?.[0]?.status || e.status || {}).type || {}).state;
    const ev = (sc.data.events || []).filter((e) => st(e) === "pre" && new Date(e.date) > Date.now() - 36e5).sort((a, b) => new Date(a.date) - new Date(b.date))[0];
    if (!ev) return null;
    const c = ev.competitions[0], me = c.competitors.find((x) => String(x.team?.id ?? x.id) === String(teamId)), op = c.competitors.find((x) => x !== me);
    return { id: String(ev.id), date: ev.date, vs: me?.homeAway === "home" ? "vs" : "at", opp: op?.team?.abbreviation || "", logo: op?.team?.logos?.[0]?.href || op?.team?.logo || "" };
  }
  function buildFromPlayer(side = "over") {
    const nx = tm.next, pd = playerData();
    if (!nx) return;
    const line = pd.prop && !pd.prop.yes ? pd.line : "";
    openBuild([tm.sport, tmPath(), nx.id, apiDate(ymdLocal(new Date(nx.date))), tm.playerId, pd.prop?.k || "", side === "under" ? "under" : "over", line].join("|"));
  }

  function renderPlayerStats() {
    const el = $("#playerBody");
    if (!el) return;
    const pd = playerData();
    if (!pd.rows) { el.innerHTML = ""; return; }
    const { rows, prop, val, avg, line, names, labels, props, sumOf } = pd;
    if (!prop || !rows.length) { el.innerHTML = `<p class="muted pad">No games logged for this player yet.</p>`; return; }
    const last10 = rows.slice(0, 10), season = rows.filter((r) => !r.prev), thisYear = season.length ? season : rows;
    const over = (r) => val(r) > line, hits = (arr) => arr.filter(over).length;
    const lineTxt = prop.yes ? "1 or more" : `over ${line}`;
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    const fmtD = (r) => new Date(r.date).toLocaleDateString([], { month: "short", day: "numeric" });
    const nx = tm.next;

    // which games: last 5, 10, 20, this season, or against the next opponent
    const vsOpp = nx?.opp ? rows.filter((r) => r.opp.abbreviation === nx.opp) : [];
    const RANGES = [["5", "Last 5"], ["10", "Last 10"], ["20", "Last 20"], ["season", "This season"], ...(vsOpp.length ? [["opp", `vs ${nx.opp}`]] : [])];
    const range = RANGES.some(([k]) => k === tm.range) ? tm.range : "10";
    const pick = range === "season" ? thisYear : range === "opp" ? vsOpp : rows.slice(0, Number(range));
    const rLabel = RANGES.find(([k]) => k === range)[1];

    // one tap to put it in a parlay, FanDuel style
    const who = esc((load(urls.athlete(tmPath(), tm.playerId)).data?.athlete?.displayName || "").split(" ").slice(-1)[0] || "Player");
    const place = nx ? `<div class="pl-place card"><div class="pl-next"><span class="muted small">Next game</span><b>${nx.vs} ${nx.opp ? `<img src="${esc(nx.logo)}" alt="">${esc(nx.opp)}` : ""}</b><span class="muted small">${esc(fmtWhen(nx.date))}</span></div>
        <div class="pl-sides">${prop.yes
          ? `<button type="button" class="btn pl-side" data-build-player data-side="over"><span>${who} ${esc(prop.label.toLowerCase())}</span><b>Add to parlay</b></button>`
          : `<button type="button" class="btn pl-side" data-build-player data-side="over"><span>Over</span><b class="mono">${line}</b></button><button type="button" class="btn btn-ghost pl-side" data-build-player data-side="under"><span>Under</span><b class="mono">${line}</b></button>`}</div></div>`
      : `<p class="muted small pl-nonext">No upcoming game on the schedule yet, so there's nothing to add to a parlay.</p>`;

    // a streak: how many games in a row went the same way
    let streak = 0;
    for (const r of rows) { if (over(r) === over(rows[0])) streak++; else break; }
    const streakTxt = streak > 1 ? `${streak} ${over(rows[0]) ? (prop.yes ? "games with one" : "overs") : prop.yes ? "games without" : "unders"} in a row` : over(rows[0]) ? "Hit last game" : "Missed last game";
    const tile = (k, v, sub, cls = "") => `<div class="stat-tile card ${cls}"><span class="st-k">${k}</span><span class="st-v mono">${v}</span>${sub ? `<span class="st-sub muted small">${sub}</span>` : ""}</div>`;
    const hr = pct(hits(pick), pick.length);
    const tiles = `<div class="tiles">
      ${tile(`Hit rate · ${esc(rLabel)}`, `${hits(pick)}/${pick.length}`, `${hr}% ${lineTxt}`, hr >= 60 ? "is-good" : hr <= 40 ? "is-bad" : "")}
      ${tile(`Average · ${esc(rLabel)}`, avg(pick) ?? "–", esc(prop.label.toLowerCase()))}
      ${tile("Season average", season.length ? avg(season) : "–", season.length ? `${season.length} games` : "no games yet this season")}
      ${tile("Streak", streak, esc(streakTxt), over(rows[0]) ? "is-good" : "is-bad")}
    </div>`;
    const ranges = `<div class="pl-ranges">${choiceHTML('data-tm="range"', RANGES, range, "seg")}</div>`;

    // bar chart, oldest on the left; dashed line = the bet line
    const games = pick.slice(0, 30).reverse();
    const vmax = Math.max(line, ...games.map(val), 1) * 1.15;
    const bars = games.map((r) => {
      const v = val(r);
      const cls = v > line ? "over" : v < line ? "under" : "push";
      const tip = `${fmtD(r)} ${r.atVs} ${r.opp.abbreviation || ""}: ${v} (${cls === "over" ? "over" : cls === "under" ? "under" : "on"} ${prop.yes ? "1+" : line})`;
      return `<div class="bar-col" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}">
        <div class="plot"><span class="bar-v mono" style="bottom:${v > 0 ? Math.max((v / vmax) * 100, 2) : 0}%">${v}</span><div class="bar ${cls}" style="height:${v > 0 ? Math.max((v / vmax) * 100, 2) : 0}%"></div><div class="bline" style="bottom:${(line / vmax) * 100}%"></div></div>
        <span class="bar-x mono">${esc(r.opp.abbreviation || "")}</span></div>`;
    }).join("");
    const chart = `<div class="chart-card card${games.length > 15 ? " is-dense" : ""}">
      <div class="chart-head"><h3>${esc(prop.label)} · ${esc(rLabel)}${pick.length > games.length ? ` (latest ${games.length})` : ""}</h3>
        <span class="chart-key small"><i class="k-over"></i>Over ${prop.yes ? "0.5" : line}<i class="k-under"></i>Under</span></div>
      <div class="chart" style="grid-template-columns:repeat(${games.length},minmax(0,1fr))">${bars}</div>
    </div>`;

    // splits: home and away, in wins and losses, against the next opponent
    const split = (name, arr) => (arr.length ? `<div class="sp-row"><span class="sp-k">${name}</span><span class="sp-bar" aria-hidden="true"><i style="width:${pct(hits(arr), arr.length)}%"></i></span>
      <span class="sp-v mono"><b>${hits(arr)}/${arr.length}</b> · avg ${avg(arr)}</span></div>` : "");
    const splits = `<div class="card sp-card"><h3>Splits <span class="muted small">this season · ${esc(lineTxt)}</span></h3>
      ${split("Home", thisYear.filter((r) => r.atVs === "vs"))}${split("Away", thisYear.filter((r) => r.atVs === "@"))}
      ${split("In wins", thisYear.filter((r) => /^W/.test(r.result)))}${split("In losses", thisYear.filter((r) => /^L/.test(r.result)))}
      ${vsOpp.length ? split(`vs ${esc(nx.opp)}`, vsOpp) : ""}</div>`;

    // every stat at a glance: tap one to switch to it
    const glance = `<h3 class="pl-h">Every stat at a glance <span class="muted small">last 10 games</span></h3><div class="gl-grid">${props.map((p) => {
      const vs = last10.map((r) => sumOf(p, r)), sv = thisYear.map((r) => sumOf(p, r));
      const a10 = vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0, aS = sv.length ? sv.reduce((a, b) => a + b, 0) / sv.length : 0;
      const a5 = vs.slice(0, 5).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(5, vs.length));
      const trend = aS > 0 && a5 >= aS * 1.15 ? `<span class="gl-tr up">▲ hot</span>` : aS > 0 && a5 <= aS * 0.85 ? `<span class="gl-tr down">▼ cold</span>` : "";
      const mx = Math.max(...vs, 1);
      const spark = vs.slice().reverse().map((v) => `<i style="height:${Math.max((v / mx) * 100, v > 0 ? 8 : 3)}%"></i>`).join("");
      const big = p.yes ? `${vs.filter((v) => v > 0).length}/${vs.length}` : (+a10.toFixed(1)).toString();
      return `<button type="button" class="gl card" data-choice data-tm="stat" data-value="${esc(p.k)}" aria-pressed="${p === prop}">
        <span class="gl-k">${esc(p.label)}</span><span class="gl-v mono">${big}</span>
        <span class="gl-sub muted">${p.yes ? "games with one" : `season ${(+aS.toFixed(1))}`}${trend}</span><span class="gl-spark" aria-hidden="true">${spark}</span></button>`;
    }).join("")}</div>`;

    // game log table
    const HIDE = /Pct$|^avg|ERA$|production|avgGameScore|yardsPer|QBRating|adjQBR|ytd|gameStarted/i;
    const cols = names.map((n, i) => [n, labels[i] || n]).filter(([n]) => !HIDE.test(n));
    const shown = tm.all ? rows : last10;
    const body = shown.map((r) => {
      const v = val(r);
      const cls = v > line ? "won" : v < line ? "lost" : "push";
      return `<tr>
        <td class="nowrap">${esc(fmtD(r))}${r.prev ? ` <span class="muted small">prev</span>` : ""}</td>
        <td class="nowrap"><button type="button" class="team-link log-opp" ${r.opp.id ? teamLink(tm.sport, tmPath(), r.opp.id) : ""}>${esc(r.atVs)} ${r.opp.logo ? `<img src="${esc(r.opp.logo)}" alt="" loading="lazy">` : ""}${esc(r.opp.abbreviation || "")}</button></td>
        <td class="nowrap"><a class="sched-open" href="${ext.gameHref(tm.sport, tm.league, r.id)}">${r.result ? `<b class="res res-${esc(r.result)}">${esc(r.result)}</b> ` : ""}<span class="mono">${esc(r.score)}</span> ›</a></td>
        <td><span class="pill ${cls}">${v}</span></td>
        ${cols.map(([n]) => `<td class="mono">${esc(r.raw[n] ?? "")}</td>`).join("")}
      </tr>`;
    }).join("");
    const table = `<div class="card log-card"><div class="log-wrap"><table class="log">
      <thead><tr><th>Date</th><th>Opp</th><th>Result</th><th>${esc(prop.label)}</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody></table></div>
      ${rows.length > 10 ? `<button type="button" class="btn btn-ghost btn-sm" data-tm-all>${tm.all ? "Show last 10" : `Show all ${rows.length} games`}</button>` : ""}
    </div>`;
    el.innerHTML = place + ranges + tiles + chart + splits + glance + `<h3 class="pl-h">Game log</h3>` + table;
  }

  // compact "last 10" strip shown in the bet editor once a player is picked
  function recentHTML(sport, path, pid, statK, lineStr) {
    const wrap = (inner) => `<div class="recent" id="recentStrip">${inner}</div>`;
    const prop = propOf(FAMILIES[sport.family], statK);
    const r = playerRows(path, pid);
    if (r.pending) {
      r.pending.p.then(() => { if (board.draft?.player === pid) renderBoardList(); }, () => {});
      return wrap(`<span class="muted small">Loading recent games…</span>`);
    }
    if (!r.rows || !prop) return wrap("");
    const rows = r.rows.slice(0, 10);
    if (!rows.length || !prop.sum.some((k) => rows.some((x) => logVal(x, k) !== undefined))) return wrap(`<span class="muted small">No recent games with this stat.</span>`);
    const val = (x) => prop.sum.reduce((a, k) => a + (logVal(x, k) || 0), 0);
    const line = prop.yes ? 0.5 : parseFloat(lineStr);
    const has = isFinite(line);
    const chips = rows.slice().reverse().map((x) => {
      const v = val(x);
      return `<span class="chip ${has ? (v > line ? "over" : v < line ? "under" : "") : ""}" title="${esc(`${x.atVs} ${x.opp.abbreviation || ""}`)}">${v}</span>`;
    }).join("");
    const hits = has ? rows.filter((x) => val(x) > line).length : 0;
    const avg = +(rows.reduce((a, x) => a + val(x), 0) / rows.length).toFixed(1);
    return wrap(`<span class="recent-k">Last ${rows.length}</span><span class="chips">${chips}</span>
      <span class="small">${has ? `<b>${hits}/${rows.length}</b> ${prop.yes ? "with 1+" : "over " + line} · ` : ""}avg ${avg}</span>
      <button type="button" class="link-btn" ${playerLink(sport.key, path, pid, statK, has && !prop.yes ? line : "")}>Full game log →</button>`);
  }

  // ================================================================ NEWS + INJURIES
  // Headlines and injury reports per league (ESPN news + injuries feeds).
  const news = { sport: board.sport, league: 0, q: "" };
  const INJ_URL = (path) => `${API}${path}/injuries`;
  const NEWS_URL = (path, team) => `${API}${path}/news?limit=${team ? 15 : 30}${team ? "&team=" + team : ""}`;
  function reload(url) { delete cache[url]; return load(url); }
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (!isFinite(m)) return "";
    if (m < 60) return `${Math.max(1, m)}m ago`;
    if (m < 1440) return `${Math.round(m / 60)}h ago`;
    return `${Math.round(m / 1440)}d ago`;
  };
  const injClass = (st) => (/out|injured reserve|suspen/i.test(st) ? "lost" : /doubt|question|day-to-day|probable/i.test(st) ? "live" : "pending");

  function injuryIndex(d) {
    const byId = {}, teams = [];
    (d?.injuries || []).forEach((t) => {
      const list = (t.injuries || []).filter((x) => !/^active$/i.test(x.status || "")).map((x) => {
        const a = x.athlete || {};
        const href = a.links?.[0]?.href || "";
        const id = String(a.id || (href.match(/\/id\/(\d+)/) || (a.headshot?.href || "").match(/full\/(\d+)\./) || [])[1] || "");
        const it = {
          id, name: a.displayName || "", pos: a.position?.abbreviation || "", headshot: a.headshot?.href || "",
          status: x.status || x.type?.description || "", short: x.shortComment || "", long: x.longComment || "",
          date: x.date, teamId: String(t.id), teamName: t.displayName || "",
        };
        if (id) byId[id] = it;
        return it;
      });
      const logo = (t.injuries || []).map((x) => x.athlete?.team?.logos?.[0]?.href).find(Boolean) || "";
      if (list.length) teams.push({ id: String(t.id), name: t.displayName || "", logo, list });
    });
    teams.sort((a, b) => a.name.localeCompare(b.name));
    return { byId, teams };
  }
  const injCache = {};
  function injuriesFor(path) {
    const c = load(INJ_URL(path));
    if (!c.data) return null;
    return (injCache[path] ||= injuryIndex(c.data));
  }
  // load injury reports for every team-sport league that has a leg in a slip
  function loadSlipInjuries() {
    const paths = [...new Set(allLegs().filter((l) => l.kind === "team").map((l) => l.path))];
    paths.forEach((p) => {
      const c = load(INJ_URL(p));
      if (!c.data && !c.err) c.p.then(() => { delete injCache[p]; renderAll(); if (view === "news") renderNews(); }, () => {});
    });
  }
  function injuryFor(leg) {
    if (leg.kind !== "team" || leg.market !== "prop") return null;
    return injuriesFor(leg.path)?.byId[String(leg.playerId)] || null;
  }
  // ---- injury impact: how much the player matters (season role) x how likely he is to miss
  // Role comes from the team's season stats (one request per team, fetched a few at a time).
  const roleQueue = [];
  let roleActive = 0;
  function enqueue(fn) {
    return new Promise((res, rej) => {
      roleQueue.push(() => fn().then(res, rej).finally(() => { roleActive--; pumpRoles(); rolesChanged(); }));
      pumpRoles();
    });
  }
  function loadQ(url) {
    if (cache[url]) return cache[url];
    const c = (cache[url] = {});
    c.p = enqueue(() => getJSON(url)).then((d) => (c.data = d), (e) => { c.err = true; throw e; });
    c.p.catch(() => {});
    return c;
  }
  function pumpRoles() { while (roleActive < 6 && roleQueue.length) { roleActive++; roleQueue.shift()(); } }
  let roleT;
  function rolesChanged() {   // redraw the open tab once per burst of loads
    clearTimeout(roleT);
    roleT = setTimeout(() => {
      if (view === "news") { const col = $(".inj-col"); const top = col?.scrollTop || 0; renderNews(); const c2 = $(".inj-col"); if (c2) c2.scrollTop = top; }
      else if (view === "teams") renderTeams();
      else if (view === "track") { syncOdds(); renderTrack(); }
      else if (view === "build") { if (!board.draft && !board.loading) renderBoardList(); }
      else if (view === "hot") renderHot();
      else if (view === "props") renderTop();
      else ext.render(view);
    }, 250);
  }
  const roleCache = {};
  // playerId -> { tier: 3 key | 2 rotation | 1 depth, reason }
  function rolesFor(path, teamId) {
    const sp = SPORTS.find((x) => x.path === path || x.leagues?.some((l) => l.path === path));
    const fam = sp && FAMILIES[sp.family];
    if (!fam || fam === FAMILIES.soccer || !teamId) return null;          // no team stats feed for soccer
    const c = loadQ(urls.teamStats(path, teamId));
    if (!c.data) return c.err ? {} : null;
    const key = path + "|" + teamId;
    return (roleCache[key] ||= computeRoles(teamStatsMap(c.data), fam));
  }
  function computeRoles(m, fam) {
    const ids = Object.keys(m);
    const rank = (cat, k, low) => {
      const arr = ids.map((id) => [id, num0(m[id][cat]?.[k])]).filter(([, v]) => v > 0).sort((a, b) => (low ? a[1] - b[1] : b[1] - a[1]));
      const r = {};
      arr.forEach(([id, v], i) => (r[id] = { rank: i + 1, v }));
      return r;
    };
    const out = {};
    const set = (id, tier, reason) => { if (!out[id] || out[id].tier < tier) out[id] = { tier, reason }; };
    const f1 = (v) => (Math.round(v * 10) / 10).toString();
    const big = (v) => Math.round(v).toLocaleString();
    if (fam === FAMILIES.basketball) {
      const pts = rank("game", "avgPoints"), min = rank("game", "avgMinutes"), reb = rank("game", "avgRebounds"), ast = rank("game", "avgAssists");
      ids.forEach((id) => {
        const p = pts[id], mi = min[id];
        if (p?.rank === 1) set(id, 3, `Leads the team in scoring (${f1(p.v)} pts)`);
        else if (p?.rank <= 3) set(id, 3, `#${p.rank} scorer on the team (${f1(p.v)} pts)`);
        else if (mi?.v >= 28) set(id, 3, `Plays big minutes (${f1(mi.v)} a game)`);
        if (reb[id]?.rank === 1) set(id, 2, `Leads the team in rebounds (${f1(reb[id].v)})`);
        if (ast[id]?.rank === 1) set(id, 2, `Leads the team in assists (${f1(ast[id].v)})`);
        if (mi?.v >= 18 || p?.rank <= 6) set(id, 2, `Rotation player (${f1(mi?.v || 0)} min, ${f1(p?.v || 0)} pts)`);
        if (mi) set(id, 1, `Bench minutes (${f1(mi.v)} a game)`);
      });
    } else if (fam === FAMILIES.football) {
      const pass = rank("passing", "passingYards"), rush = rank("rushing", "rushingYards"), rec = rank("receiving", "receivingYards");
      const tkl = rank("defensive", "totalTackles"), sck = rank("defensive", "sacks"), kick = rank("kicking", "totalKickingPoints");
      ids.forEach((id) => {
        if (pass[id]?.rank === 1) set(id, 3, `Starting QB (${big(pass[id].v)} pass yds)`);
        if (rush[id]?.rank === 1) set(id, 3, `Lead rusher (${big(rush[id].v)} yds)`);
        else if (rush[id]?.rank === 2) set(id, 2, `#2 rusher (${big(rush[id].v)} yds)`);
        if (rec[id]?.rank <= 2) set(id, 3, `#${rec[id].rank} receiver (${big(rec[id].v)} yds)`);
        else if (rec[id]?.rank <= 4) set(id, 2, `#${rec[id].rank} receiver (${big(rec[id].v)} yds)`);
        if (sck[id]?.rank === 1 && sck[id].v >= 3) set(id, 3, `Leads the team in sacks (${f1(sck[id].v)})`);
        if (tkl[id]?.rank <= 3) set(id, 2, `Top-3 tackler (${big(tkl[id].v)})`);
        if (kick[id]?.rank === 1) set(id, 2, "Starting kicker");
        if (pass[id] || rush[id] || rec[id] || tkl[id]) set(id, 1, "Depth / role player");
      });
    } else if (fam === FAMILIES.hockey) {
      const pts = rank("team", "points"), gk = rank("goalkeeping", "games");
      ids.forEach((id) => {
        if (gk[id]?.rank === 1) set(id, 3, `Starting goalie (${big(gk[id].v)} games)`);
        else if (gk[id]) set(id, 2, "Backup goalie");
        if (pts[id]?.rank <= 3) set(id, 3, `#${pts[id].rank} in team scoring (${big(pts[id].v)} pts)`);
        else if (pts[id]?.rank <= 9) set(id, 2, `Top-9 scorer (${big(pts[id].v)} pts)`);
        else if (pts[id]) set(id, 1, "Depth skater");
      });
    } else if (fam === FAMILIES.baseball) {
      const pa = rank("batting", "plateAppearances"), hr = rank("batting", "homeRuns"), inn = rank("pitching", "innings"), sv = rank("pitching", "saves");
      ids.forEach((id) => {
        if (inn[id]?.rank <= 3) set(id, 3, `Top-3 starter by innings (${f1(inn[id].v)} IP)`);
        else if (inn[id]?.rank <= 6) set(id, 2, `Rotation / bulk arm (${f1(inn[id].v)} IP)`);
        if (sv[id]?.rank === 1 && sv[id].v >= 5) set(id, 2, `Closer (${big(sv[id].v)} saves)`);
        if (hr[id]?.rank <= 3 || pa[id]?.rank <= 3) set(id, 3, `Core bat (${big(hr[id]?.v || 0)} HR)`);
        else if (pa[id]?.rank <= 9) set(id, 2, "Everyday lineup player");
        if (pa[id] || inn[id]) set(id, 1, "Bench / depth");
      });
    }
    return out;
  }
  const missOdds = (st) => (/out|injured reserve|suspen/i.test(st) ? 1 : /doubt/i.test(st) ? 0.75 : /question/i.test(st) ? 0.5 : /day-to-day/i.test(st) ? 0.4 : /probable/i.test(st) ? 0.15 : 0.3);
  // overall impact on the game: role tier x chance he misses
  function impactOf(it, role) {
    if (!role) return null;
    const score = role.tier * missOdds(it.status);
    const level = score >= 2.2 ? "high" : score >= 1.2 ? "med" : "low";
    return { score, level, role };
  }
  const IMP_LABEL = { high: "High impact", med: "Medium impact", low: "Low impact" };
  const TIER_LABEL = { 3: "Key player", 2: "Rotation", 1: "Depth" };
  const impBadge = (imp) => imp
    ? `<span class="imp imp-${imp.level}" title="${esc(`${IMP_LABEL[imp.level]}: ${TIER_LABEL[imp.role.tier]}, ${imp.role.reason}`)}"><i class="imp-bars" aria-hidden="true"><b></b><b></b><b></b></i>${IMP_LABEL[imp.level]}</span>` : "";
  function injImpact(it, path) {
    const roles = rolesFor(path, it.teamId);
    if (!roles) return null;
    return impactOf(it, roles[it.id] || { tier: 1, reason: "No stats this season" });
  }

  const injRow = (it, extra = "", imp = null) => `
    <div class="inj-row">
      <span class="pk-img">${it.headshot ? `<img src="${esc(thumb(it.headshot))}" alt="" loading="lazy" data-ini="${esc(initials(it.name))}">` : esc(initials(it.name))}</span>
      <div class="inj-text"><div class="inj-name">${esc(it.name)} <span class="muted small">${esc(it.pos)}</span>${extra}</div>
        ${imp ? `<div class="inj-role">${impBadge(imp)}${imp.role.tier > 1 ? `<span>${esc(imp.role.reason)}</span>` : ""}</div>` : ""}
        <div class="inj-note">${esc(it.short || it.long || "")}</div>
        ${it.date ? `<div class="muted small">${esc(ago(it.date))}</div>` : ""}</div>
      <span class="pill ${injClass(it.status)}">${esc(it.status)}</span>
    </div>`;
  const newsMem = {};   // stories already loaded, so videos (which have no story feed) still open here
  const storyId = (a) => { const id = String(a.id || (a.links?.web?.href || "").match(/\/id\/(\d+)/)?.[1] || ""); if (id) newsMem[id] = a; return id; };
  const newsItem = (a, flag) => {
    const img = (a.images || [])[0]?.url;
    const id = storyId(a);
    return `<a class="news-item" href="${id ? `#story/${id}` : esc(a.links?.web?.href || "#")}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="news-noimg"></span>`}
      <div><h4>${esc(a.headline || "")}</h4><p>${esc(a.description === a.headline ? "" : String(a.description || "").replace(/^[—–-]\s*/, ""))}</p>
      <span class="muted small">${esc(ago(a.published))}${flag ? ` · <b class="txt-live">${esc(flag)}</b>` : ""}</span></div></a>`;
  };
  // which of your parlays a story touches (ESPN tags stories with athletes and teams)
  function storyFlag(a) {
    const ath = new Set(), tms = new Set();
    (a.categories || []).forEach((c) => { const aid = c.athleteId || c.athlete?.id; const tid = c.teamId || c.team?.id; if (aid) ath.add(String(aid)); if (tid) tms.add(String(tid)); });
    for (const sl of state.slips) for (const l of sl.legs) {
      if (l.playerId && ath.has(String(l.playerId))) return `About ${l.pick} (${slipLabel(sl, 40)})`;
      if (l.teamId && tms.has(String(l.teamId)) && l.market !== "prop") return `About a team in ${slipLabel(sl, 40)}`;
    }
    return "";
  }

  function renderNews() {
    const el = $("#newsView");
    if (!el || view !== "news") return;
    const sp = window.sportByKey(news.sport);
    const path = sp.leagues ? (sp.leagues[news.league] || sp.leagues[0]).path : sp.path;
    const label = sp.leagues ? (sp.leagues[news.league] || sp.leagues[0]).label : sp.label;
    // headlines
    const nc = load(NEWS_URL(path));
    if (!nc.data && !nc.err) nc.p.then(renderNews, renderNews);
    const arts = nc.data?.articles || [];
    const heads = nc.err ? `<p class="muted pad">Couldn't load ${esc(label)} news.</p>` : !nc.data ? `<p class="muted pad">Loading headlines…</p>`
      : arts.length ? arts.map((a) => newsItem(a, storyFlag(a))).join("") : `<p class="muted pad">No ${esc(label)} headlines right now.</p>`;
    // injury report
    let inj = "";
    if (sp.kind === "team") {
      const ic = load(INJ_URL(path));
      if (!ic.data && !ic.err) ic.p.then(renderNews, renderNews);
      inj = `<aside class="inj-col card">
        <div class="inj-headrow"><h3>Injury report</h3><input class="input" id="injSearch" type="search" placeholder="Find a team or player" value="${esc(news.q)}"></div>
        <label class="imp-toggle"><input type="checkbox" id="keyOnly" ${news.keyOnly ? "checked" : ""}> Key players only</label>
        <div id="injList">${injListHTML(path)}</div></aside>`;
    }
    el.innerHTML = `<div class="news-grid ${inj ? "" : "single"}">
        <section class="news-col">${heads}</section>
        ${inj}
      </div>`;
  }
  function injListHTML(path) {
    const ic = load(INJ_URL(path));
    if (ic.err) return `<p class="muted small pad">No injury report for this league.</p>`;
    const idx = injuriesFor(path);
    if (!idx) return `<p class="muted small pad">Loading injuries…</p>`;
    const q = news.q.trim().toLowerCase();
    const mine = new Set(allLegs().map((l) => String(l.playerId || "")));
    const html = idx.teams.map((t) => {
      let list = t.list.filter((x) => !q || x.name.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
        .map((it) => ({ it, imp: injImpact(it, path) }))
        .sort((a, b) => (b.imp?.score ?? 0) - (a.imp?.score ?? 0));
      if (news.keyOnly) list = list.filter((x) => !x.imp || x.imp.level !== "low");
      if (!list.length) return "";
      const highs = list.filter((x) => x.imp?.level === "high").length;
      return `<div class="inj-team"><div class="inj-teamname">${t.logo ? `<img src="${esc(t.logo)}" alt="">` : ""}${esc(t.name)} <span class="muted small">${list.length}</span>
        ${highs ? `<span class="imp-sum" title="High-impact injuries">⚠ ${highs} key ${highs === 1 ? "absence" : "absences"}</span>` : ""}</div>
        ${list.map(({ it, imp }) => injRow(it, mine.has(it.id) ? ` <span class="pill live">In your parlay</span>` : "", imp)).join("")}</div>`;
    }).join("");
    return html || `<p class="muted small pad">${q ? `Nothing matches "${esc(news.q)}".` : "No injuries reported."}</p>`;
  }

  // team page: that team's headlines + injuries
  function teamNewsHTML(path, teamId) {
    const nc = load(NEWS_URL(path, teamId));
    const ic = load(INJ_URL(path));
    [nc, ic].forEach((c) => { if (!c.data && !c.err) c.p.then(renderTeams, renderTeams); });
    const idx = injuriesFor(path);
    const team = idx?.teams.find((t) => t.id === String(teamId));
    const injs = ic.err ? "" : !idx ? `<p class="muted small pad">Loading injuries…</p>`
      : team?.list.length ? team.list.map((it) => ({ it, imp: injImpact(it, path) })).sort((a, b) => (b.imp?.score ?? 0) - (a.imp?.score ?? 0)).map(({ it, imp }) => injRow(it, "", imp)).join("")
      : `<p class="muted small pad">No injuries reported.</p>`;
    const arts = nc.data?.articles || [];
    const heads = nc.err ? `<p class="muted small pad">Couldn't load news.</p>` : !nc.data ? `<p class="muted small pad">Loading headlines…</p>`
      : arts.length ? arts.map((a) => newsItem(a, storyFlag(a))).join("") : `<p class="muted small pad">No recent headlines.</p>`;
    return `<div class="news-grid">
      <section class="news-col"><h3 class="conf-name">Headlines</h3>${heads}</section>
      ${ic.err ? "" : `<aside class="inj-col card"><h3 class="conf-name">Injuries</h3>${injs}</aside>`}</div>`;
  }

  // ================================================================ PLAYER LINES (DraftKings, via ESPN)
  // One feed per game lists every player market: "Total Points" comes as an over/under pair (over
  // first), "Points Milestones" as 15+, 20+, … The NFL feed has the lines but no prices.
  const CORE = "https://sports.core.api.espn.com/v2/sports/";
  const PROP_TYPES = {
    basketball: {
      "Total Points": "PTS", "Total Rebounds": "REB", "Total Assists": "AST", "Total 3-Point Field Goals": "3PM",
      "Total Points, Rebounds, and Assists": "PRA", "Total Points and Rebounds": "PR", "Total Points and Assists": "PA",
      "Total Assists and Rebounds": "RA", "Total Steals": "STL", "Total Blocks": "BLK", "Total Steals and Blocks": "SB", "Total Turnovers": "TO",
      "Points Milestones": "+PTS", "Rebounds Milestones": "+REB", "Assists Milestones": "+AST", "3-Point Field Goals Milestones": "+3PM",
      "Points + Assists + Rebounds Milestones": "+PRA", "Points + Rebounds Milestones": "+PR", "Points + Assists Milestones": "+PA",
      "Steals Milestones": "+STL", "Blocks Milestones": "+BLK",
    },
    football: {
      "Total Passing Yards": "PYD", "Total Passing Touchdowns": "PTD", "Total Pass Completions": "CMP", "Total Passing Attempts": "ATT",
      "Total Passing Interceptions": "INT", "Total Rushing Yards": "RYD", "Total Carries": "CAR", "Total Receptions": "REC",
      "Total Receiving Yards": "RCY", "Total Rushing Plus Receiving Yards": "RRY", "Total Passing Plus Rushing Yards": "PRY",
      "Longest Reception": "LREC", "Longest Rush": "LRUSH", "Total Tackles Plus Assists": "TKL", "Total Sacks": "SCK",
      "Total Kicking Points": "KPT", "Total Field Goals Made": "FGM", "Anytime Touchdown Scorer": "!ATD",
    },
    hockey: {
      "Total Points": "PTS", "Total Assists": "A", "Total Shots on Goal": "SOG", "Total Blocked Shots": "BLK", "Total Saves": "SV", "Anytime Goalscorer": "!AGS",
      "Points Milestones": "+PTS", "Assists Milestones": "+A", "Shots on Goal Milestones": "+SOG", "Blocked Shots Milestones": "+BLK", "Goals Milestones": "+G", "Goalkeeper Saves Milestones": "+SV",
    },
    baseball: {
      "Total Hits": "H", "Total Hits + Runs + RBIs": "HRR", "Total Runs Scored": "R", "Total RBIs": "RBI", "Total Walks (Batter)": "BB",
      "Total Strikeouts": "K", "Total Hits Allowed": "HA", "Earned Runs Allowed": "ER", "Total Outs Recorded": "OUTS", "Total Walks Allowed": "PBB",
      "Hits Milestones": "+H", "Home Runs Milestones": "+HR", "RBIs Milestones": "+RBI", "Runs Milestones": "+R", "Strikeouts (Batter) Milestones": "+BK", "Strikeouts Thrown Milestones": "+K",
    },
    soccer: {
      "Anytime Goalscorer": "!AGS", "To Receive a Card": "!CARD", "Shots Milestones": "+SH", "Shots on Target Milestones": "+SOT",
      "Assists Milestones": "+A", "Goalkeeper Saves Milestones": "+SV", "Fouls Committed Milestones": "+FC",
    },
  };
  function parseProps(items, family) {
    const map = PROP_TYPES[family] || {};
    const by = {};
    const raw = {};
    items.forEach((x) => {
      const pid = (x.athlete?.$ref?.match(/athletes\/(\d+)/) || [])[1];
      if (!pid) return;
      const P = (by[pid] ||= { n: 0, lines: {} });
      P.n++;
      const key = map[String(x.type?.name || "").replace(" (incl. overtime)", "")];
      if (!key) return;
      const odds = parseOddsInput(x.odds?.american?.value ?? x.current?.over?.american ?? "");
      const line = x.current?.target?.value ?? null;
      ((raw[pid] ||= {})[key] ||= []).push({ odds, line, open: x.open?.target?.value ?? null });
    });
    const prob = (o) => 1 / toDec(o);
    Object.entries(raw).forEach(([pid, keys]) => {
      const L = by[pid].lines;
      Object.entries(keys).forEach(([key, arr]) => {
        if (key[0] === "!") { L[key.slice(1)] = { yes: true, over: arr[0].odds }; return; }
        if (key[0] === "+") return;
        const [a, b] = arr;
        if (a.line == null || (a.line * 2) % 1) return;
        const pair = b && b.line === a.line;
        L[key] = { line: a.line, openLine: a.open, over: pair ? a.odds : null, under: pair ? b.odds : null };
      });
      // milestones: prices for other lines, or the main line where no over/under is offered
      Object.entries(keys).forEach(([key, arr]) => {
        if (key[0] !== "+") return;
        const k = key.slice(1), alts = {};
        arr.forEach((x) => { if (x.line != null && x.odds != null) alts[x.line - 0.5] = x.odds; });
        if (!Object.keys(alts).length) return;
        if (L[k]) { L[k].alts = alts; return; }
        const main = Object.entries(alts).sort((p, q) => Math.abs(prob(p[1]) - 0.5) - Math.abs(prob(q[1]) - 0.5))[0];
        L[k] = { line: Number(main[0]), over: main[1], under: null, alts, alt: true };
      });
    });
    return by;
  }
  // price for a line and side, when the book has one
  function bookOdds(pl, line, side) {
    if (pl.yes) return pl.over;
    if (line === pl.line) { const o = side === "under" ? pl.under : pl.over; if (o != null) return o; }
    return side !== "under" ? pl.alts?.[line] ?? null : null;
  }
  const lineCache = {};
  function propLines(path, eventId, family) {
    const key = path + "|" + eventId;
    const old = lineCache[key];
    if (old && (old.busy || Date.now() - old.at < 180000)) return old;
    const c = (lineCache[key] = { busy: true, at: Date.now(), by: old?.by || null });
    const [sp, lg] = path.split("/");
    const url = (n) => `${CORE}${sp}/leagues/${lg}/events/${eventId}/competitions/${eventId}/odds/100/propBets?limit=1000&page=${n}`;
    c.p = enqueue(async () => {
      const first = await getJSON(url(1));
      const rest = await Promise.all(Array.from({ length: (first.pageCount || 1) - 1 }, (_, i) => getJSON(url(i + 2))));
      return [first, ...rest].flatMap((d) => d.items || []);
    }).then((items) => { c.by = parseProps(items, family); }, () => { c.by ||= {}; }).finally(() => { c.busy = false; rolesChanged(); });
    return c;
  }

  // ================================================================ LEADERS (who to look at, per stat)
  // [prop key, ESPN season-leader sort, college sort (totals, so one-game averages don't lead)]
  const LEAD = {
    basketball: [["PTS", "offensive.avgPoints", "offensive.points"], ["REB", "general.avgRebounds", "general.rebounds"], ["AST", "offensive.avgAssists", "offensive.assists"], ["3PM", "offensive.avgThreePointFieldGoalsMade", "offensive.threePointFieldGoalsMade"]],
    football: [["PYD", "passing.passingYards"], ["RYD", "rushing.rushingYards"], ["RCY", "receiving.receivingYards"], ["REC", "receiving.receptions"], ["TD", "scoring.totalTouchdowns"]],
    hockey: [["PTS", "offensive.points"], ["G", "offensive.goals"], ["A", "offensive.assists"], ["SOG", "offensive.shotsTotal"]],
    baseball: [["H", "batting.hits"], ["HR", "batting.homeRuns"], ["RBI", "batting.RBIs"], ["K", "pitching.strikeouts"]],
    soccer: [["G", "goalsLeaders"], ["A", "assistsLeaders"], ["SOT", "goalsLeaders"]],
  };
  const SHORT = { PTS: "Points", REB: "Rebounds", AST: "Assists", "3PM": "Threes", PYD: "Pass yards", RYD: "Rush yards", RCY: "Rec yards", REC: "Receptions", TD: "Touchdowns", G: "Goals", A: "Assists", SOG: "Shots", H: "Hits", HR: "Home runs", RBI: "RBIs", K: "Strikeouts", SOT: "Shots on target", ATD: "Anytime TD", AGS: "Anytime goal", SH: "Shots", PRA: "Pts+Reb+Ast" };
  const hot = { stat: "", all: false };
  const hotCache = {};
  const leadRow = (sport) => LEAD[sport.family].find((r) => r[0] === hot.stat) || LEAD[sport.family][0];
  const statChips = (sport, sel) => `<div class="stat-chips tab-chips" role="group" aria-label="Stat">${LEAD[sport.family].map(([k]) =>
    `<button type="button" class="chip-btn" data-hot-stat="${k}" aria-pressed="${k === sel}">${esc(SHORT[k])}</button>`).join("")}</div>`;

  // season leaders for a stat: null while loading
  function leaders(sport, path, row) {
    const college = /college/.test(path);
    const sort = (college && row[2]) || row[1];
    if (sport.family === "soccer") {
      const c = loadQ(`${API}${path}/statistics`);
      if (c.err) return [];
      if (!c.data) return null;
      const cat = (c.data.stats || []).find((x) => x.name === sort);
      return (cat?.leaders || []).map(({ athlete: a, value }) => ({
        id: String(a.id), name: a.displayName, pos: a.position?.abbreviation || "", team: a.team?.abbreviation || "", logo: a.team?.logos?.[0]?.href || "",
        src: a.headshot?.href || headshot(path, a.id), val: value,
      }));
    }
    const c = loadQ(`${WEB}${path}/statistics/byathlete?limit=48&sort=${sort}:desc`);
    if (c.err) return [];
    if (!c.data) return null;
    const [cat, name] = sort.split(".");
    const i = (c.data.categories || []).find((x) => x.name === cat)?.names.indexOf(name);
    return (c.data.athletes || []).map(({ athlete: a, categories }) => ({
      id: String(a.id), name: a.displayName, pos: a.position?.abbreviation || "", team: a.teamShortName || "", logo: a.teamLogos?.[0]?.href || "",
      src: a.headshot?.href || headshot(path, a.id), val: categories?.find((x) => x.name === cat)?.totals?.[i] ?? "",
    })).filter((p) => p.logo);
  }

  // ================================================================ HOT PLAYERS
  // The league's leaders in a stat, ranked by how far their last 5 games run above their last 10.
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const f1 = (v) => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(+v.toFixed(1)));
  const skeleton = (n = 9, done = 0, total = 0) => `<div class="hot-grid" aria-busy="true">${Array.from({ length: n }, () => `<div class="hot-card card sk"></div>`).join("")}</div>
    ${total ? `<p class="muted small center">Loading ${done} of ${total}</p>` : ""}`;

  function hotTeam(sport, path) {
    const row = leadRow(sport), key = path + "|" + row[0];
    if (hotCache[key]) return hotCache[key];
    const list = leaders(sport, path, row);
    if (!list) return { wait: true };
    const prop = propOf(FAMILIES[sport.family], row[0]);
    const pool = list.slice(0, 36);
    let done = 0;
    const out = [];
    pool.forEach((p) => {
      const r = playerRows(path, p.id, loadQ, 6);
      if (!r.rows && !r.err) return;
      done++;
      if (!r.rows) return;
      const rows = r.rows.slice(0, 10);
      if (rows.length < 6) return;
      const vals = rows.map((x) => prop.sum.reduce((a, k) => a + (logVal(x, k) || 0), 0));
      const l5 = mean(vals.slice(0, 5)), l10 = mean(vals);
      if (l10 > 0) out.push({ ...p, l5, l10, up: (l5 - l10) / l10, vals: vals.reverse(), n: rows.length, last: rows[0].date });
    });
    if (done < pool.length) return { wait: true, done, total: pool.length };
    if (!out.length) return (hotCache[key] = { list: [] });
    // hot = above his own last 10 AND in the top half of the league's leaders over the last 5.
    // The gain is measured against the group's average so small counts (goals, home runs) don't swing it.
    const mid = out.map((p) => p.l5).sort((a, b) => a - b)[Math.floor(out.length / 2)];
    const base = mean(out.map((p) => p.l10));
    const list2 = out.filter((p) => p.up > 0.005 && p.l5 >= mid).sort((a, b) => (b.l5 - b.l10) / (b.l10 + base) - (a.l5 - a.l10) / (a.l10 + base));
    return (hotCache[key] = { list: list2, low: base < 1.2 });
  }

  // golf, racing, tennis, UFC: form comes from the league's past results
  const ago10 = (days) => apiDate(addDays(ymdLocal(), -days));
  const PAST_DAYS = { "golf/pga": 170, "golf/lpga": 200, "golf/liv": 330, "racing/f1": 330, "racing/nascar-premier": 330, "mma/ufc": 1000, "tennis/atp": 200, "tennis/wta": 200 };
  function results(sport, path) {
    const key = path + "|results";
    if (hotCache[key]) return hotCache[key];
    // ESPN takes at most a year per request
    const parts = [];
    for (let to = 0, all = PAST_DAYS[path] || 200; to < all; to += 360) parts.push(loadQ(`${API}${path}/scoreboard?dates=${ago10(Math.min(all, to + 359))}-${ago10(to)}&limit=300`));
    if (parts.some((c) => !c.data && !c.err)) return null;
    if (parts.every((c) => c.err)) return [];
    const by = {};
    const add = (x, r) => {
      if (!x.athlete?.displayName) return;
      const id = String(x.id);
      (by[id] ||= { id, name: x.athlete.displayName, flag: x.athlete.flag?.href || "", src: headshot(path, id), rows: [] }).rows.push(r);
    };
    parts.flatMap((c) => c.data?.events || []).forEach((e) => {
      if (sport.kind === "field") {
        if ((e.status || {}).type?.state !== "post") return;
        const comp = pickFieldComp(e);
        if (!comp || (comp.competitors || []).length < 8) return;
        comp.competitors.forEach((x) => { if (x.order) add(x, { date: e.date, v: x.order, label: e.shortName || e.name }); });
        return;
      }
      if (/contender series/i.test(e.name || "")) return;
      allComps(e).forEach((comp) => {
        if (stateOf(comp, e) !== "post" || /doubles/i.test(comp._group || "")) return;
        const [a, b] = comp.competitors || [];
        if (!a || !b || a.winner === b.winner) return;   // draws and no-contests don't count
        [[a, b], [b, a]].forEach(([x, y]) => add(x, { date: comp.date || e.date, v: x.winner ? 1 : 0, label: y.athlete?.displayName || "", oid: String(y.id), oflag: y.athlete?.flag?.href || "", record: x.records?.[0]?.summary, cls: comp.type?.abbreviation || "" }));
      });
    });
    const list = Object.values(by);
    list.forEach((p) => p.rows.sort((x, y) => new Date(y.date) - new Date(x.date)));
    return (hotCache[key] = list);
  }
  function hotSolo(sport, path) {
    const all = results(sport, path);
    if (!all) return { wait: true };
    const field = sport.kind === "field", ufc = sport.kind === "fight";
    const newest = Math.max(0, ...all.map((p) => +new Date(p.rows[0].date)));
    const list = all.map((p) => {
      const rows = p.rows.slice(0, 10), vals = rows.map((r) => r.v);
      return { ...p, n: rows.length, l5: mean(vals.slice(0, 5)), l10: mean(vals), chips: rows.slice().reverse(), last: rows[0].date, wins5: vals.slice(0, 5).filter(Boolean).length, wins: vals.filter(Boolean).length };
    }).filter((p) => p.n >= (ufc ? 4 : 5) && Date.now() - new Date(p.last) < (ufc ? 365 : 200) * 864e5 && (sport.kind !== "tennis" || newest - new Date(p.last) < 45 * 864e5));
    if (field) list.sort((a, b) => a.l5 - b.l5);
    else list.sort((a, b) => b.wins5 / Math.min(5, b.n) - a.wins5 / Math.min(5, a.n) || b.wins - a.wins || new Date(b.last) - new Date(a.last));
    return { list };
  }
  const athletePage = (id) => `#athlete/${board.sport}/${board.league}/${id}`;

  function renderHot() {
    const el = $("#hotView");
    if (view !== "hot") return;
    const sport = curSport(), path = curPath();
    const team = sport.kind === "team";
    const r = team ? hotTeam(sport, path) : hotSolo(sport, path);
    const stat = team ? leadRow(sport)[0] : "";
    const head = team ? statChips(sport, stat) : "";
    if (r.wait) { el.innerHTML = head + skeleton(9, r.done, r.total); return; }
    if (!r.list.length) { el.innerHTML = head + `<p class="muted pad">Not enough recent ${esc(curLabel())} results yet.</p>`; return; }
    const inj = team ? injuriesFor(path) : null;
    if (team) { const ic = load(INJ_URL(path)); if (!ic.data && !ic.err) ic.p.then(renderHot, () => {}); }
    const newest = Math.max(...r.list.map((p) => +new Date(p.last)));
    const over = Date.now() - newest > 25 * 864e5;
    const avail = r.list.filter((p) => !/^out|injured reserve|suspen/i.test(inj?.byId[p.id]?.status || ""));   // can't bet on someone who's out
    const shown = avail.slice(0, hot.all ? 60 : 18);
    const cards = shown.map((p) => {
      if (team) {
        const max = Math.max(...p.vals, 1);
        const it = inj?.byId[p.id];
        return `<button type="button" class="hot-card card" ${playerLink(sport.key, path, p.id, stat)}>
          <span class="hot-top">${face(p.name, p.src, p.logo, "face-lg")}
            <span class="hot-id"><b>${esc(p.name)}</b><span>${esc([p.pos, p.team].filter(Boolean).join(" · "))}</span>${it ? `<span class="pill ${injClass(it.status)}">${esc(it.status)}</span>` : ""}</span>
            ${r.low ? "" : `<span class="hot-up">▲ ${Math.round(p.up * 100)}%</span>`}</span>
          <span class="hot-bars" aria-hidden="true">${p.vals.map((v, i) => `<i class="${i >= p.vals.length - 5 ? "on" : ""}" style="height:${Math.max(4, (v / max) * 100)}%"></i>`).join("")}</span>
          <span class="hot-nums"><span><em>Last 5</em><b class="mono">${f1(r.low ? p.l5 * 5 : p.l5)}</b></span><span><em>Last ${p.n}</em><b class="mono dim">${f1(r.low ? p.l10 * p.n : p.l10)}</b></span></span>
        </button>`;
      }
      const field = sport.kind === "field";
      const rec = (k) => `${p.chips.slice(-k).filter((x) => x.v).length}–${p.chips.slice(-k).filter((x) => !x.v).length}`;
      const n5 = Math.min(5, p.n);
      return `<a class="hot-card card" href="${athletePage(p.id)}">
        <span class="hot-top">${face(p.name, p.src, p.flag, "face-lg")}<span class="hot-id"><b>${esc(p.name)}</b>${sport.kind === "fight" && p.rows[0].record ? `<span class="mono">${esc(p.rows[0].record)}</span>` : ""}</span></span>
        <span class="hot-chips">${p.chips.map((x, i) => `<i class="${i >= p.n - 5 ? "on" : ""} ${field ? (x.v <= 3 ? "w" : "") : x.v ? "w" : "l"}" title="${esc(x.label)}">${field ? x.v : x.v ? "W" : "L"}</i>`).join("")}</span>
        <span class="hot-nums"><span><em>${field ? "Avg finish, last 5" : `Last ${n5}`}</em><b class="mono">${field ? f1(p.l5) : rec(5)}</b></span>${p.n > 5 ? `<span><em>Last ${p.n}</em><b class="mono dim">${field ? f1(p.l10) : rec(10)}</b></span>` : ""}</span>
      </a>`;
    }).join("");
    el.innerHTML = head + (over ? `<p class="muted small">Through ${new Date(newest).toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}, the last day of play.</p>` : "")
      + `<div class="hot-grid">${cards}</div>${avail.length > shown.length && !hot.all ? `<button type="button" class="btn btn-ghost btn-sm more-btn" data-hot-all>Show more</button>` : ""}`;
  }

  // ================================================================ TOP PROPS
  // Players in the next games, ranked by how many bets DraftKings has up on them. (No public feed
  // counts bets per player, so this is the closest real measure of who gets the action.)
  const top10 = { game: "", n: 24 };
  const upCache = {};
  function upcoming(sport, path) {
    const old = upCache[path];
    if (old && (old.busy || Date.now() - old.at < 180000)) return old;
    const c = (upCache[path] = { busy: true, at: Date.now(), events: old?.events || [] });
    (async () => {
      const days = [null, ...Array.from({ length: 8 }, (_, i) => apiDate(addDays(ymdLocal(), i)))];
      for (const d of days) {
        const r = await getJSON(sbURL(sport, path, d));
        const pre = (r.events || []).filter((e) => e.status.type.state === "pre" && new Date(e.date) - Date.now() < 9 * 864e5);
        if (pre.length) {
          c.events = pre.sort((a, b) => new Date(a.date) - new Date(b.date)).slice(0, 16)
            .map((e) => { const teams = awayHome(e.competitions[0].competitors.map(teamOf)); return { id: String(e.id), date: e.date, teams, odds: parseOdds(e.competitions[0].odds?.[0], teams, FAMILIES[sport.family]) }; });
          break;
        }
      }
    })().catch(() => {}).finally(() => { c.busy = false; renderTop(); });
    return c;
  }
  // the lines to show for a player: his main stats first
  function topLines(sport, pos, lines) {
    const fam = FAMILIES[sport.family];
    const keys = propsFor(fam, pos, null).map((p) => p.k).filter((k) => lines[k]);
    const rank = sport.family === "basketball" ? ["PTS", "REB", "AST", "3PM", "PRA"] : sport.family === "soccer" ? ["AGS", "SOT", "SH", "SV"] : sport.family === "hockey" ? ["SOG", "PTS", "AGS", "SV"] : keys;
    return [...new Set([...rank.filter((k) => lines[k]), ...keys])].slice(0, 3);
  }
  // key teammates who are out, with the games they did play (to split a player's numbers with and without them)
  function outsFor(path, teamId, pid) {
    const E = ext.edge, T = E.table(path);
    return E.injuries(path, teamId, T || null).list.filter((x) => x.it.id !== pid && /^out|injured reserve|suspen/i.test(x.it.status) && (x.p?.raw >= 1)).slice(0, 2)
      .map((x) => ({ name: x.it.name.split(" ").slice(1).join(" ") || x.it.name, r: playerRows(path, x.it.id, loadQ, 0) })).filter((x) => x.r.rows?.length).map((x) => ({ name: x.name, rows: x.r.rows }));
  }
  function propInfo(sport, path, p) {   // everything a card needs: who, recent games, and the checks for each line
    const a = loadQ(urls.athlete(path, p.id)).data?.athlete, tid = String(a?.team?.id || "");
    const me = p.ev.teams.find((t) => t.id === tid), opp = me && p.ev.teams.find((t) => t.id !== tid);
    const gl = playerRows(path, p.id, loadQ, 6), keys = topLines(sport, a?.position?.abbreviation, p.lines);
    const outs = me ? outsFor(path, tid, p.id) : [];
    const lines = keys.map((k) => {
      const L = p.lines[k];
      if (L.over == null && L.under == null && a) { const d = prices.offers(path, sport.family, p.ev, a.displayName, k).find((o) => o.book === "draftkings" && (L.yes || o.line === L.line)); if (d) { L.over = d.over ?? null; if (!L.yes) L.under = d.under ?? null; } }
      const ck = gl.rows && me ? ext.edge.checks({ path, stat: k, L, rows: gl.rows, teamId: tid, oppId: opp.id, oppAbbr: opp.abbr, odds: p.ev.odds, outs }) : [];
      return { k, L, ck, sc: ext.edge.score(ck) };
    });
    return { a, me, opp, gl, lines, best: Math.max(0, ...lines.map((x) => Math.abs(x.sc.up - x.sc.down))) };
  }
  const whyOpen = {};
  function tpCard(sport, path, p, info = propInfo(sport, path, p)) {
    const fam = FAMILIES[sport.family], { a, me, opp, gl } = info, name = a?.displayName || "", it = injuriesFor(path)?.byId[p.id];
    const rows = info.lines.map(({ k, L, ck, sc }) => {
      const pr = propOf(fam, k), wk = `${p.ev.id}|${p.id}|${k}`, off = name ? prices.offers(path, sport.family, p.ev, name, k) : [];
      const vals = (gl.rows || []).slice(0, 10).map((x) => pr.sum.reduce((t, s) => t + (logVal(x, s) || 0), 0));
      const known = vals.length && pr.sum.some((s) => gl.rows.some((x) => logVal(x, s) !== undefined));
      const hits = known ? vals.filter((v) => v > (L.yes ? 0.5 : L.line)).length : null;
      const btn = (side, txt, o) => {
        const on = !!findLeg({ eventId: p.ev.id, market: "prop", player: p.id, stat: k, side: L.yes ? "" : side });
        return `<button type="button" class="mk mk-side" data-prop="${p.ev.id}|${p.id}|${k}|${side}" ${a ? "" : "disabled"} ${on ? 'aria-pressed="true"' : ""} aria-label="${esc(`${name} ${L.yes ? pr.label : `${side} ${L.line} ${pr.label}`}`)}">${txt}${o != null ? `<small>${fmtOdds(o)}</small>` : ""}</button>`;
      };
      const lean = sc.up > sc.down ? "up" : sc.down > sc.up ? "down" : "";
      const yes = L.yes ? "yes" : "over", no = L.yes ? "no" : "under";
      const bld = buildAttr(sport.key, path, p.ev.id, p.ev.date, p.id, k, !L.yes && lean === "down" ? "under" : "over", L.yes ? "" : L.line);
      return `<div class="tp-line"><span class="tp-stat"><button type="button" class="tp-statbtn" ${bld} title="Build a bet on ${esc(name)} ${esc(pr.label)}"><b>${esc(SHORT[k] || pr.label)}${L.yes ? "" : ` <span class="mono">${L.line}</span>`}</b><span class="tp-go" aria-hidden="true">›</span></button>
          ${ck.length ? `<button type="button" class="why ${lean}" data-why="${wk}" aria-expanded="${!!whyOpen[wk]}">${sc.up === sc.down ? `Even, ${sc.up} each way` : lean === "up" ? `${sc.up} for the ${yes}, ${sc.down} against` : `${sc.down} for the ${no}, ${sc.up} against`}</button>`
            : hits != null ? `<span class="tp-hit">${L.yes ? "Yes" : "Over"} in ${hits} of last ${vals.length}</span>` : ""}</span>
        ${L.yes ? btn("over", "Yes", L.over) : btn("over", "Over", L.over) + (L.alt ? "" : btn("under", "Under", L.under))}</div>
        ${prices.propLine(off, L)}${whyOpen[wk] ? `${prices.propTable(off, L)}<ul class="why-list">${ck.map((c) => `<li class="${c.v > 0 ? "up" : c.v < 0 ? "down" : ""}"><i aria-hidden="true">${c.v > 0 ? "▲" : c.v < 0 ? "▼" : "–"}</i><span><b>${esc(c.k)}</b>${esc(c.t)}</span></li>`).join("")}</ul>
        <button type="button" class="btn btn-sm why-build" ${bld}>Build this bet ›</button>` : ""}`;
    }).join("");
    const first = info.lines[0];
    const head = buildAttr(sport.key, path, p.ev.id, p.ev.date, p.id, first?.k, first && !first.L.yes && first.sc?.down > first.sc?.up ? "under" : "over", first && !first.L.yes ? first.L.line : "");
    return `<article class="tp-card card">
      <button type="button" class="tp-head" ${head} title="Build a bet on ${esc(name)}">${face(name, a?.headshot?.href || headshot(path, p.id), me?.logo, "face-lg")}
        <span class="hot-id"><b>${esc(name || "…")}</b><span>${me && opp ? `${me.homeAway === "home" ? "vs" : "at"} ${esc(opp.abbr)} · ` : ""}${esc(fmtWhen(p.ev.date))}</span>${it ? `<span class="pill ${injClass(it.status)}">${esc(it.status)}</span>` : ""}</span>
        <span class="tp-n" title="Bets DraftKings offers on this player"><b class="mono">${p.n}</b>bets</span></button>
      ${rows}
      <div class="tp-foot"><button type="button" class="btn btn-sm" ${head}>${name ? `Build a bet on ${esc(name.split(" ").slice(-1)[0])}` : "Build a bet"} ›</button>
        <button type="button" class="link-btn" ${playerLink(sport.key, path, p.id, first?.k)}>Last 10 games</button></div></article>`;
  }
  // props for one match
  const gameEvs = {};
  const evOf = (eid) => gameEvs[eid] || Object.values(upCache).flatMap((c) => c.events).find((e) => e.id === eid);
  const gp = { sort: "checks", n: 12 };
  function gamePropsHTML(sport, path, ev) {
    const c = propLines(path, ev.id, sport.family);
    if (!c.by) return skeleton(6);
    const list = Object.entries(c.by).filter(([, P]) => Object.keys(P.lines).length).map(([id, P]) => ({ id, ev, ...P })).sort((a, b) => b.n - a.n);
    if (!list.length) return `<p class="muted pad center">DraftKings hasn't posted player lines for this game yet.</p>`;
    const infos = list.slice(0, 30).map((p) => ({ p, i: propInfo(sport, path, p) })).filter((x) => !x.i.a || x.i.me);
    const busy = infos.some((x) => !x.i.a && !cache[urls.athlete(path, x.p.id)]?.err) || infos.some((x) => !x.i.gl.rows && !x.i.gl.err);
    if (busy) return skeleton(6, infos.filter((x) => x.i.a && (x.i.gl.rows || x.i.gl.err)).length, infos.length);
    if (gp.sort === "checks") infos.sort((x, y) => y.i.best - x.i.best || y.p.n - x.p.n);
    const ic = load(INJ_URL(path));
    if (!ic.data && !ic.err) ic.p.then(rolesChanged, () => {});
    return `<div class="stat-chips tab-chips" role="group" aria-label="Sort">${[["checks", "Strongest case"], ["bets", "Most bets"]].map(([k, l]) => `<button type="button" class="chip-btn" data-gp-sort="${k}" aria-pressed="${gp.sort === k}">${l}</button>`).join("")}${prices.bar(path, ev)}</div>
      <div class="tp-grid">${infos.slice(0, gp.n).map((x) => tpCard(sport, path, x.p, x.i)).join("")}</div>
      ${infos.length > gp.n ? `<button type="button" class="btn btn-ghost btn-sm more-btn" data-gp-more>Show more</button>` : ""}`;
  }
  // spread, moneyline and total for one match, one tap each
  function gameLinesHTML(sport, ev) {
    const fam = FAMILIES[sport.family], o = ev.odds;
    if (!o) return "";
    const b = (market, pick, side, top, sub) => `<button type="button" class="mk" data-gline="${ev.id}|${market}|${pick}|${side}" ${findLeg({ eventId: ev.id, market, pick, side }) ? 'aria-pressed="true"' : ""}>${top}${sub ? `<small>${sub}</small>` : ""}</button>`;
    return `<div class="card gm-bets"><div class="match-grid"><span></span><span class="mh">${esc(fam.spreadName)}</span><span class="mh">Moneyline</span><span class="mh">Total</span>${ev.teams.map((t, i) => {
      const sp = o.sp?.[t.id], side = i ? "under" : "over", tot = o.total;
      return `<div class="mt"><img src="${esc(t.logo)}" alt="" class="gm-bl"><span class="mt-name">${esc(t.abbr)}</span></div>${sp ? b("spread", t.id, "", fmtLine(sp.line), fmtOdds(sp.odds)) : "<span></span>"}${o.ml?.[t.id] != null ? b("ml", t.id, "", fmtOdds(o.ml[t.id])) : "<span></span>"}${tot ? b("total", "", side, `${i ? "U" : "O"} ${tot.line}`, fmtOdds(tot[side])) : "<span></span>"}`;
    }).join("")}${fam.draw && o.draw != null ? `<div class="mt"><span class="mt-name muted">Draw</span></div><span></span>${b("draw", "", "", fmtOdds(o.draw))}<span></span>` : ""}</div></div>`;
  }
  function toggleLine(key) {
    const [eid, market, pick, side] = key.split("|"), ev = evOf(eid), sport = curSport();
    if (!ev) return;
    const had = findLeg({ eventId: eid, market, pick, side });
    if (had) { state.legs = state.legs.filter((l) => l !== had); toast(`Removed from ${slipLabel(state.slip, 40)}`); }
    else {
      const t = ev.teams.find((x) => x.id === pick), o = ev.odds;
      const leg = { id: uid(), sport: sport.key, sportLabel: curLabel(), path: curPath(), kind: "team", eventId: eid, compId: null, date: apiDate(ymdLocal(new Date(ev.date))), market, matchup: `${ev.teams[0].abbr} at ${ev.teams[1].abbr}`, teams: ev.teams.map((x) => ({ id: x.id, abbr: x.abbr, logo: x.logo })) };
      if (t) Object.assign(leg, { teamId: t.id, pick: t.name, logo: t.logo });
      if (side) leg.side = side;
      leg.odds = (market === "ml" ? o.ml[pick] : market === "draw" ? o.draw : market === "spread" ? o.sp[pick].odds : o.total[side]) ?? null;
      if (market === "spread") leg.line = o.sp[pick].line;
      if (market === "total") leg.line = o.total.line;
      state.legs.push(leg);
      showAdded(leg);
    }
    save(); redrawPicks(); refresh();
  }
  function renderTop() {
    const el = $("#propsView");
    if (view !== "props") return;
    const sport = curSport(), path = curPath();
    if (!sport.props) { el.innerHTML = leadersHTML(sport, path); return; }
    const up = upcoming(sport, path);
    if (up.busy && !up.events.length) { el.innerHTML = skeleton(6); return; }
    const books = up.events.map((ev) => ({ ev, c: propLines(path, ev.id, sport.family) }));
    const ready = books.filter((b) => b.c.by).length;
    if (ready < books.length) { el.innerHTML = skeleton(6, ready, books.length); return; }
    const players = books.flatMap(({ ev, c }) => Object.entries(c.by).filter(([, P]) => Object.keys(P.lines).length).map(([id, P]) => ({ id, ev, ...P }))).sort((a, b) => b.n - a.n);
    if (!players.length) { el.innerHTML = leadersHTML(sport, path, "No player lines are up yet. Season leaders:"); return; }
    const withLines = books.filter((b) => players.some((p) => p.ev === b.ev));
    if (!withLines.some((b) => b.ev.id === top10.game)) top10.game = "";
    const list = players.filter((p) => !top10.game || p.ev.id === top10.game);
    const chips = withLines.length > 1 ? `<div class="game-chips" role="group" aria-label="Game"><button type="button" class="game-chip" data-top-game="" aria-pressed="${!top10.game}">All</button>${withLines.map(({ ev }) =>
      `<button type="button" class="game-chip" data-top-game="${ev.id}" aria-pressed="${top10.game === ev.id}" title="${esc(ev.teams.map((t) => t.name).join(" at "))}">${ev.teams.map((t) => `<img src="${esc(t.logo)}" alt="${esc(t.abbr)}">`).join("")}</button>`).join("")}</div>` : "";
    const cards = list.slice(0, top10.n).map((p) => tpCard(sport, path, p)).join("");
    const ic = load(INJ_URL(path));
    if (!ic.data && !ic.err) ic.p.then(renderTop, () => {});
    const gc = $(".game-chips")?.scrollLeft || 0;
    el.innerHTML = `${chips}<p class="muted small tp-note">Ranked by how many bets DraftKings offers on each player.</p><div class="tp-grid">${cards}</div>
      ${list.length > top10.n ? `<button type="button" class="btn btn-ghost btn-sm more-btn" data-top-more>Show more</button>` : ""}`;
    if (gc) $(".game-chips").scrollLeft = gc;
  }
  // tap Over / Under / Yes on a card: adds that bet, tap again removes it
  function toggleProp(key) {
    const [eid, pid, stat, side] = key.split("|");
    const sport = curSport(), path = curPath();
    const ev = evOf(eid);
    const L = lineCache[path + "|" + eid]?.by?.[pid]?.lines[stat];
    const a = cache[urls.athlete(path, pid)]?.data?.athlete;
    if (!ev || !L || !a) return;
    const had = findLeg({ eventId: eid, market: "prop", player: pid, stat, side: L.yes ? "" : side });
    if (had) { state.legs = state.legs.filter((l) => l !== had); toast(`Removed from ${slipLabel(state.slip, 40)}`); }
    else {
      const leg = {
        id: uid(), sport: sport.key, sportLabel: curLabel(), path, kind: "team", eventId: eid, compId: null, date: apiDate(ymdLocal(new Date(ev.date))),
        market: "prop", matchup: `${ev.teams[0].abbr} at ${ev.teams[1].abbr}`, odds: bookOdds(L, L.line, side),
        teams: ev.teams.map((t) => ({ id: t.id, abbr: t.abbr, logo: t.logo })), playerId: pid, pick: a.displayName, headshot: a.headshot?.href || "",
        teamId: String(a.team?.id || ""), stat, pos: a.position?.abbreviation || "",
      };
      if (!L.yes) Object.assign(leg, { line: L.line, side });
      state.legs.push(leg);
      showAdded(leg);
    }
    save(); renderTop(); ext.render(view); renderAll(); refresh();
  }

  function leadersHTML(sport, path, note = "") {
    const row = leadRow(sport);
    const list = leaders(sport, path, row);
    const head = (note ? `<p class="muted small">${note}</p>` : "") + statChips(sport, row[0]);
    if (!list) return head + skeleton(6);
    if (!list.length) return head + `<p class="muted pad">No ${esc(curLabel())} stats yet this season.</p>`;
    const big = (v) => { const n = num0(v); return n >= 1000 ? n.toLocaleString() : v; };
    return head + `<div class="face-grid">${list.slice(0, 36).map((p, i) => `
      <button type="button" class="face-tile" ${playerLink(sport.key, path, p.id, row[0])}>
        <span class="tile-rank mono">${i + 1}</span>${face(p.name, p.src, p.logo, "face-xl")}
        <b>${esc(p.name)}</b><span class="face-sub">${esc([p.pos, p.team].filter(Boolean).join(" · "))}</span>
        <span class="face-val"><b class="mono">${esc(big(p.val))}</b> ${esc(SHORT[row[0]].toLowerCase())}</span>
      </button>`).join("")}</div>`;
  }

  // ================================================================ RANKINGS (UFC, tennis, golf, racing)
  function rankGroups(sport, path) {
    const std = /^racing/.test(path) ? `https://site.api.espn.com/apis/v2/sports/${path}/standings`
      : path === "golf/pga" ? `${WEB}${path}/statistics/byathlete?limit=48&sort=general.amount:desc`
      : /^golf/.test(path) ? null : `${API}${path}/rankings`;
    const person = (a, sub, rank) => ({ id: String(a.id), name: a.displayName, flag: a.flag?.href || (typeof a.flag === "string" ? a.flag : ""), src: a.headshot?.href || (typeof a.headshot === "string" ? a.headshot : "") || headshot(path, a.id), sub, rank });
    if (sport.kind === "fight") {   // ESPN's UFC rankings are years out of date, so rank each weight class by recent results
      const all = results(sport, path);
      if (!all) return null;
      const order = ["Heavyweight", "Light Heavyweight", "Middleweight", "Welterweight", "Lightweight", "Featherweight", "Bantamweight", "Flyweight", "W Bantamweight", "W Flyweight", "W Strawweight"];
      const list = all.map((p) => { const w = p.rows.filter((r) => r.v).length; return { ...p, w, l: p.rows.length - w, cls: p.rows[0].cls, record: p.rows[0].record }; })
        .filter((p) => p.w >= 2 && p.w > p.l && Date.now() - new Date(p.rows[0].date) < 500 * 864e5);
      return order.map((c) => ({
        name: `${c.replace(/^W /, "Women's ")}: most wins since ${new Date(Date.now() - PAST_DAYS[path] * 864e5).toLocaleDateString([], { month: "short", year: "numeric" })}`,
        list: list.filter((p) => p.cls === c).sort((a, b) => (b.w - b.l) - (a.w - a.l) || b.w - a.w).slice(0, 12).map((p, i) => ({ ...p, rank: i + 1, sub: `${p.w}–${p.l}` })),
      }));
    }
    if (!std) {   // LPGA and LIV publish no rankings: most top-10s in recent events
      const all = results(sport, path);
      if (!all) return null;
      return [{ name: "Most top 10s in recent events", list: all.map((p) => ({ ...p, t: p.rows.filter((r) => r.v <= 10).length })).filter((p) => p.t).sort((a, b) => b.t - a.t || a.rows.length - b.rows.length).slice(0, 40).map((p, i) => ({ ...p, rank: i + 1, sub: `${p.t} in ${p.rows.length} events` })) }];
    }
    const c = loadQ(std);
    if (c.err) return [];
    if (!c.data) return null;
    if (/^racing/.test(path)) return (c.data.children || []).map((g) => ({
      name: g.name || "Standings",
      list: (g.standings?.entries || []).map((e, i) => {
        const pts = (e.stats || []).find((s) => /^(championshipPts|points)$/.test(s.name))?.displayValue;
        if (e.athlete) return person(e.athlete, pts ? `${pts} pts` : "", i + 1);
        return { name: e.team?.displayName || "", color: e.team?.color, sub: pts ? `${pts} pts` : "", rank: i + 1, team: true };
      }).slice(0, 40),
    }));
    if (path === "golf/pga") return [{ name: "Season earnings", list: (c.data.athletes || []).map(({ athlete: a, categories }, i) => person(a, "$" + (num0(String(categories?.[0]?.totals?.[0] || "").replace("$", "")) / 1e6).toFixed(1) + "M", i + 1)) }];
    const groups = (c.data.rankings || []).map((g) => ({ name: String(g.name || "").replace(/ \(Up to .*\)| Rankings$/g, "").replace(/ Rankings$/, ""), list: (g.ranks || []).slice(0, 48).map((r) => person(r.athlete, r.recordSummary || (r.points ? `${Math.round(r.points).toLocaleString()} pts` : ""), r.current)) }));
    return groups;
  }
  function rankingsHTML() {
    const sport = tmSport(), path = tmPath();
    const groups = rankGroups(sport, path);
    if (!groups) return skeleton(6);
    if (!groups.some((g) => g.list.length)) return `<p class="muted pad">No ${esc(tmLabel())} rankings right now.</p>`;
    return groups.filter((g) => g.list.length).map((g) => `<section class="conf"><h3 class="conf-name">${esc(g.name)}</h3><div class="face-grid">${g.list.map((p) => {
      const inner = `<span class="tile-rank mono">${p.rank}</span>${p.team ? `<span class="face face-xl"><span class="face-img" style="background:#${esc(p.color || "888")};color:#fff">${esc(initials(p.name))}</span></span>` : face(p.name, p.src, p.flag, "face-xl")}<b>${esc(p.name)}</b><span class="face-sub mono">${esc(p.sub)}</span>`;
      return p.team ? `<div class="face-tile">${inner}</div>` : `<a class="face-tile" href="${athletePage(p.id)}">${inner}</a>`;
    }).join("")}</div></section>`).join("");
  }

  // ============================================================ RENDER: all
  function renderAll() {
    const track = view === "track";
    ["home", "ask", "game", "story", "athlete", "money", "feedback", "social", "track", "build", "hot", "props", "teams", "news"].forEach((v) => ($(`#${v}View`).hidden = view !== v));
    ensureOpen();
    const nOpen = state.legs.length;   // picks in the parlay you're building
    const open = /^(home|ask|story|money|feedback|social)$/.test(view);   // pages that don't belong to one sport
    window.PATabs?.set(track ? "parlays" : /^(home|money|feedback|social)$/.test(view) ? view : open ? "" : board.sport, nOpen);
    document.body.classList.toggle("no-hsearch", view === "home" || view === "ask");
    renderHead();
    renderTray();
    const sport = curSport();
    const lb = $("#leagueBar");
    lb.innerHTML = !track && !/^(money|feedback|social)$/.test(view) && !ext.has(view) && sport.leagues && !(view === "teams" && tm.mode !== "list") ? leagueNav(sport, board.league) : "";
    lb.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    if (track) { hideAdded(); renderTrack(); }
    cash.render();
    if (view === "social") soc.draw();
    if (view === "home") soc.rail();
  }
  let headHTML = "";
  function renderHead() {
    const sport = curSport();
    const anyLive = Object.values(games).some((g) => g.state === "in");
    const tabOf = { game: "build", athlete: "teams" }[view] || view;
    const html = view === "home" ? `<div class="hm-hero"><h1 class="h-page">Ask about any player, team or game</h1>${window.PATabs.searchBox("", true)}<button type="button" class="hm-tour" data-tour-start>New here? Take the tour</button></div>`
      : view === "money" ? cash.head()
      : view === "feedback" ? fb.head()
      : view === "social" ? soc.head()
      : view === "ask" ? `<div class="hm-hero">${window.PATabs.searchBox(ext.ask.q, true)}</div>`
      : view === "game" || (view === "athlete" && /^#bout/.test(location.hash)) ? `<div class="ph-row"><span class="ph-logo"><img src="${esc(sport.logo)}" alt=""></span><a class="btn btn-ghost btn-sm" href="${hashFor("build")}">‹ All ${esc(sport.label)} ${esc(subTabs(sport)[0][1].toLowerCase())}</a>
          <button type="button" class="icon-btn ph-refresh" id="refreshBtn" aria-label="Refresh" title="Refresh"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6"/></svg></button></div>`
      : view === "story" ? `<div class="ph-row"><button type="button" class="btn btn-ghost btn-sm" data-back>‹ Back</button></div>`
      : view === "track"
      ? `<div class="ph-row"><h1 class="h-page">My Parlays</h1>
          ${allLegs().length && lastUpdate && anyLive ? `<span class="live-pill" data-state="${anyLive ? "live" : ""}"><span class="live-dot"></span>${anyLive ? "Live" : "Updated"} ${lastUpdate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>` : ""}
          <span class="ph-new"><button type="button" class="btn btn-ghost btn-sm" data-slip-in>Copy a slip in</button><button type="button" class="btn btn-sm" data-slip-add>+ New parlay</button></span></div>
         <div class="head-row"><div class="seg" role="tablist" aria-label="Parlays">${[["open", "Open"], ["history", "History"]].map(([k, l]) => `<button type="button" role="tab" data-ptab="${k}" aria-selected="${ui.tab === k}">${l}</button>`).join("")}</div></div>`
      : `<div class="ph-row"><span class="ph-logo"><img src="${esc(sport.logo)}" alt=""></span><h1 class="h-page">${esc(sport.label)}</h1>
          <button type="button" class="icon-btn ph-refresh" id="refreshBtn" aria-label="Refresh" title="Refresh"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6"/></svg></button></div>
         <div class="head-row"><div class="seg" role="tablist" aria-label="${esc(sport.label)}">${subTabs(sport).map(([v, l]) =>
           `<button type="button" role="tab" data-view="${v}" aria-selected="${v === tabOf}">${esc(l)}</button>`).join("")}</div></div>`;
    if (html === headHTML) return;
    headHTML = html;
    const el = $("#pageHead");
    el.innerHTML = html;
    document.title = view === "home" ? "BettorsData: build, share and track your parlays" : `${view === "track" ? "My Parlays" : view === "money" ? "Money" : view === "feedback" ? "Feedback" : view === "social" ? "Social" : view === "ask" ? ext.ask.q || "Search" : view === "story" ? "Story" : sport.label} · BettorsData`;
    const on = el.querySelector('.seg [aria-selected="true"]');
    if (on) on.parentNode.scrollLeft = on.offsetLeft - 40;
  }

  const setView = (v) => nav(hashFor(v));

  let toastTimer;
  function toast(msg, undo) {
    const t = $("#toast");
    t.textContent = msg;
    if (undo) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = "Undo";
      b.onclick = () => { t.classList.remove("show"); undo(); };
      t.append(b);
    }
    t.classList.toggle("has-undo", !!undo);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), undo ? 7000 : 2400);
  }

  // ================================================================ events
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, [data-act]");
    if (!t) {   // anywhere else on a match card opens the match
      const card = e.target.closest("[data-open]");
      if (card && !e.target.closest("a, input, select, label, .editor")) nav(card.dataset.open);
      return;
    }
    if (t.hasAttribute("data-choice")) { if (t.getAttribute("aria-pressed") !== "true") onField({ dataset: t.dataset, value: t.dataset.value, tagName: "BUTTON" }); return; }
    if (t.dataset.step) return stepLine(t);
    if (t.dataset.view) return setView(t.dataset.view);
    if (t.hasAttribute("data-back")) return history.length > 1 ? history.back() : nav("#home");
    if (t.dataset.teamLink) {
      const [sk, path, id] = t.dataset.teamLink.split("|");
      const sp = window.sportByKey(sk);
      tm.tab = "schedule";
      return go("team", sk, leagueIdx(sp, path), id);
    }
    if (t.dataset.build) return openBuild(t.dataset.build);
    if (t.hasAttribute("data-build-player")) return buildFromPlayer(t.dataset.side);
    if (t.dataset.playerLink) {
      const [sk, path, id, stat, line] = t.dataset.playerLink.split("|");
      return go("player", sk, leagueIdx(window.sportByKey(sk), path), id, { stat: stat || "", line: line || "" });
    }
    if (t.hasAttribute("data-go-teams")) return setView("teams");
    if (t.dataset.ttab) { tm.tab = t.dataset.ttab; return renderTeams(); }
    if (t.dataset.tmAll != null) { tm.all = !tm.all; return renderPlayerStats(); }
    if (t.dataset.betDate) {
      Object.assign(board, { date: t.dataset.betDate < ymdLocal() ? ymdLocal() : t.dataset.betDate, auto: false, data: null, loading: false });
      return setView("build");
    }
    if (t.dataset.league) return nav(hashFor(view, board.sport, Number(t.dataset.league)));
    if (t.dataset.hotStat) { hot.stat = t.dataset.hotStat; hot.all = false; return view === "props" ? renderTop() : renderHot(); }
    if (t.hasAttribute("data-hot-all")) { hot.all = true; return renderHot(); }
    if (t.hasAttribute("data-top-game")) { top10.game = t.dataset.topGame; top10.n = 24; return renderTop(); }
    if (t.hasAttribute("data-top-more")) { top10.n += 24; return renderTop(); }
    if (t.dataset.prop) return toggleProp(t.dataset.prop);
    if (t.dataset.gline) return toggleLine(t.dataset.gline);
    if (t.dataset.why) { whyOpen[t.dataset.why] = !whyOpen[t.dataset.why]; return view === "props" ? renderTop() : ext.render(view); }
    if (t.dataset.gpSort) { gp.sort = t.dataset.gpSort; return ext.render(view); }
    if (t.hasAttribute("data-gp-more")) { gp.n += 12; return ext.render(view); }
    if (t.dataset.day) {
      const d = addDays(board.date, Number(t.dataset.day));
      board.date = d < ymdLocal() ? ymdLocal() : d;   // never before today
      board.auto = Number(t.dataset.day) > 0;         // forward skips days with no games
      return loadBoard();
    }
    if (t.dataset.ptab) return nav(t.dataset.ptab === "history" ? "#parlays/history" : "#parlays");
    if (t.hasAttribute("data-undo-add")) {
      const sl = addedLeg && slipOfLeg(addedLeg.id);
      if (sl) sl.legs = sl.legs.filter((l) => l !== addedLeg);
      hideAdded(); save(); redrawPicks(); return schedule();
    }
    if (t.hasAttribute("data-done-all")) return toHistory(state.slips.filter((x) => !x.done && isSettled(x)));
    if (t.dataset.tkDone) return toHistory(state.slips.filter((x) => x.id === t.dataset.tkDone));
    if (t.dataset.tkRestore) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkRestore);
      if (!sl) return;
      delete sl.done; sl.legs.forEach((l) => delete l.final);
      save(); renderAll(); refresh();
      return toast(`${slipLabel(sl, 40)} is open again`);
    }
    if (t.hasAttribute("data-slip-add")) {
      // a fresh parlay (the one you were on stays, bookmarked), then straight to the games to fill it
      const had = state.legs.length ? slipLabel(state.slip, 30) : "";
      if (had) newSlip();
      nav(hashFor("build"));
      return toast(had ? `${had} is bookmarked. Tap any line to start your new parlay.` : "Tap any line to start your parlay. Switch sports up top.");
    }
    if (t.dataset.remove) {
      const sl = slipOfLeg(t.dataset.remove);
      if (sl) sl.legs = sl.legs.filter((l) => l.id !== t.dataset.remove);
      save(); renderAll(); schedule();
      return;
    }
    // ---- My Parlays tickets
    if (t.dataset.toggleLeg) { ui.open[t.dataset.toggleLeg] = !ui.open[t.dataset.toggleLeg]; return renderTrack(); }
    if (t.dataset.tkEdit) { ui.editing[t.dataset.tkEdit] = !ui.editing[t.dataset.tkEdit]; return renderTrack(); }
    if (t.dataset.swap) return swapLeg(t.dataset.swap);
    if (t.hasAttribute("data-bookmark")) return bookmark();
    if (t.hasAttribute("data-tray")) { ui.tray = !ui.tray; return renderTray(); }
    if (t.dataset.tkWork) {
      const was = state.active, sl = state.slips.find((x) => x.id === t.dataset.tkWork);
      if (!sl) return;
      workOn(sl.id); save(); renderAll(); scrollTo({ top: 0, behavior: "smooth" });
      return toast(`Now working on ${slipLabel(sl, 40)}`);
    }
    if (t.dataset.tkAdd) {
      state.active = t.dataset.tkAdd; save();
      const last = state.legs[state.legs.length - 1];   // back to the sport this parlay was on
      if (last) { const sp = sportOf(last); return nav(hashFor("build", sp.key, leagueIdx(sp, last.path))); }
      return setView("build");
    }
    if (t.dataset.tkShare) return share(state.slips.find((x) => x.id === t.dataset.tkShare));
    if (t.dataset.tkPost) return soc.post(state.slips.find((x) => x.id === t.dataset.tkPost));
    if (t.dataset.tkRename) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkRename);
      const n = sl && prompt("Name this parlay (leave it empty to show its legs):", AUTO.test(sl.name) ? "" : sl.name);
      if (n != null) { sl.name = n.trim().slice(0, 30) || "Parlay"; save(); renderAll(); }
      return;
    }
    if (t.dataset.tkDel) {
      const i = state.slips.findIndex((x) => x.id === t.dataset.tkDel), sl = state.slips[i];
      if (!sl) return;
      const was = state.active;
      const unkeep = sl.placed && sl.legs.length ? cash.keep(sl) : null;
      state.slips.splice(i, 1);
      ensureOpen(); save(); renderAll(); schedule();
      return toast(unkeep ? `${slipLabel(sl, 40)} deleted. The bet stays in Money.` : `${slipLabel(sl, 40)} deleted`, () => { unkeep?.(); state.slips.splice(i, 0, sl); if (!sl.done) state.active = was; save(); renderAll(); schedule(); });
    }
    if (t.hasAttribute("data-cancel-replace")) { board.replace = null; board.draft = null; renderBoardList(); return setView("track"); }
    const act = t.dataset.act;
    if (act === "pick") {
      const m = board.byId[t.dataset.mid];
      if (!m) return;
      const { market, pick = "", side = "" } = t.dataset;
      const quick = ["ml", "draw", "spread", "total", "winner"].includes(market) && !board.replace;
      const had = quick && findLeg({ eventId: m.eventId, compId: m.compId, market, pick, side });
      if (had) {   // tap again to take it off
        state.legs = state.legs.filter((l) => l !== had);
        save(); renderBoardList(); renderAll(); schedule();
        return toast(`Removed from ${slipLabel(state.slip, 40)}`);
      }
      board.draft = { mid: m.mid, market, pick, side, player: "", stat: "" };
      applyDefaults(m, board.draft);
      // one tap adds it; the form only opens when there's no line to take yet
      if (quick && (!["spread", "total"].includes(market) || board.draft.line !== "")) return addFromDraft();
      renderBoardList();
      const ed = $("[data-editor]");
      if (ed) ed.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    if (act === "player" && board.draft) {
      const d = board.draft;
      const m = board.byId[d.mid];
      const found = m && findPlayer(board.rosters[m.mid], t.dataset.player);
      if (!found) return;
      d.player = found.p.id; d.picking = false; board.pq = "";
      const opts = propsFor(FAMILIES[curSport().family], found.p.pos, found.p.sv);
      d.stat = opts[0]?.k || d.stat;   // their main stat: passing yards for a QB, points for a guard
      d.line = ""; fillProp(m);
      return renderBoardList();
    }
    if (act === "change-player" && board.draft) { board.draft.picking = true; return renderBoardList(); }
    if (act === "stat" && board.draft) { Object.assign(board.draft, { stat: t.dataset.stat, line: "", odds: "" }); fillProp(board.byId[board.draft.mid]); return renderBoardList(); }
    if (act === "cancel") {
      board.draft = null;
      if (board.replace) { board.replace = null; renderBoardList(); return setView("track"); }
      return renderBoardList();
    }
    if (act === "add") return addFromDraft();
    if (t.id === "refreshBtn") {
      if (allLegs().length) refresh();
      if (view === "build") return loadBoard();
      Object.keys(cache).forEach((k) => delete cache[k]);
      [lineCache, injCache, roleCache, upCache, hotCache].forEach((o) => Object.keys(o).forEach((k) => delete o[k]));
      ext.clear();
      return loadView();
    }
  });

  // a drop-down's change, or a tap on one of the buttons that replaced it (choiceHTML): same handling
  document.addEventListener("change", (e) => onField(e.target));
  function onField(t) {
    if (t.id === "keyOnly") {
      news.keyOnly = t.checked;
      const sp = window.sportByKey(news.sport);
      const el = $("#injList");
      if (el) el.innerHTML = injListHTML(sp.leagues ? sp.leagues[news.league].path : sp.path);
      return;
    }
    if (t.dataset.tm === "stat") { tm.stat = t.value; tm.line = ""; return renderTeams(); }
    if (t.dataset.tm === "range") { tm.range = t.value; return renderPlayerStats(); }
    if (t.id === "boardDate" && t.value) { board.date = t.value < ymdLocal() ? ymdLocal() : t.value; board.auto = false; return loadBoard(); }
    if (t.dataset.d && board.draft) {
      const k = t.dataset.d;
      board.draft[k] = t.value;
      const m = board.byId[board.draft.mid];
      if (["market", "pick", "side"].includes(k) && m) {
        // switching over/under keeps a typed line (except game totals, where the line comes with the odds)
        const keep = k === "side" && board.draft.market !== "total" ? board.draft.line : null;
        applyDefaults(m, board.draft);
        if (keep != null) board.draft.line = keep;
        fillProp(m);
      }
      if (["market", "pick", "side", "stat", "player"].includes(k)) renderBoardList();
      return;
    }
    if (t.dataset.le && t.dataset.leg) {
      const leg = legById(t.dataset.leg);
      if (!leg) return;
      const k = t.dataset.le, v = t.value.trim();
      if (k === "odds") {
        const o = parseOddsInput(v);
        if (v && o == null) { toast("Odds should look like -110 or +150."); t.value = fmtOdds(leg.odds); return; }
        leg.odds = o; leg.oddsAuto = false;
      } else if (k === "line") {
        const n = parseFloat(v);
        if (!isFinite(n)) { toast("The line should be a number, like 4.5."); t.value = leg.line ?? ""; return; }
        leg.line = n;
        if (leg.oddsAuto) { leg.odds = null; leg.oddsAuto = false; }   // market odds were for the old line
      } else if (k === "side") {
        leg.side = v;
        if (leg.oddsAuto) { leg.odds = null; leg.oddsAuto = false; }
      } else if (k === "stat") {
        leg.stat = v;
        const pr = propOf(famOf(leg), v);
        if (!pr?.yes) { if (leg.line == null) leg.line = 0.5; if (!leg.side) leg.side = "over"; }
      }
      save(); syncOdds(); renderAll();
      toast("Parlay updated");
      return;
    }
    if (t.dataset.tkStake) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkStake);
      const v = parseFloat(t.value.replace(/[$,]/g, ""));
      if (sl && v > 0) sl.stake = v;
      save(); renderAll();
      return;
    }
 }

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.d && board.draft && (t.tagName === "INPUT")) {
      board.draft[t.dataset.d] = t.value;
      const strip = $("#recentStrip");
      const d = board.draft;
      if (t.dataset.d === "odds") d.autoOdds = false;
      if (t.dataset.d === "line" && d.market === "prop" && (d.autoOdds || !d.odds) && d.line !== "") {   // a different line has a different price
        fillProp(board.byId[d.mid]);
        const oi = $('[data-d="odds"]');
        if (oi) oi.value = d.odds;
      }
      if (t.dataset.d === "line" && strip && d.player) strip.outerHTML = recentHTML(curSport(), curPath(), d.player, d.stat, d.line);
    }
    if (t.dataset.tm === "line") { tm.line = t.value; renderPlayerStats(); }
    if (t.id === "teamSearch") { tm.q = t.value; $("#teamList").innerHTML = teamsListHTML(); return; }
    if (t.id === "injSearch") {
      news.q = t.value;
      const sp = window.sportByKey(news.sport);
      const el = $("#injList");
      if (el) el.innerHTML = injListHTML(sp.leagues ? sp.leagues[news.league].path : sp.path);
      return;
    }
    if (t.id === "pickSearch") {
      board.pq = t.value;
      const m = board.draft && board.byId[board.draft.mid];
      const list = $("#pickList");
      if (m && list) list.innerHTML = pickListHTML(board.rosters[m.mid]);
      return;
    }
    if (t.id === "fieldSearch") {
      board.search = t.value;
      board.draft = null;
      renderBoardList();
    }
  });

  // redraw whatever shows which bets are picked
  function redrawPicks() { if (view === "build") renderBoardList(); if (view === "props") renderTop(); ext.render(view); renderAll(); }
  function toHistory(list) {
    if (!list.length) return;
    const now = new Date().toISOString();
    list.forEach((sl) => { sl.done = now; ui.editing[sl.id] = false; });
    ensureOpen(); freeze(); save(); renderAll(); schedule();
    toast(list.length === 1 ? `${list[0].name} moved to history` : `${list.length} parlays moved to history`, () => {
      list.forEach((sl) => { delete sl.done; sl.legs.forEach((l) => delete l.final); });
      save(); renderAll(); refresh();
    });
  }
  const slipOfLeg = (id) => state.slips.find((sl) => sl.legs.some((l) => l.id === id));
  const legById = (id) => slipOfLeg(id)?.legs.find((l) => l.id === id);

  // change a leg in the builder (switch player, team or bet): open that game's bet form prefilled
  async function swapLeg(legId) {
    const sl = slipOfLeg(legId), leg = legById(legId);
    if (!leg) return;
    const g = games[gameKey(leg)];
    if (g && g.state === "post") return toast("That game is over, so this leg can't be changed.");
    const sport = sportOf(leg);
    setLeague(sport.key, leagueIdx(sport, leg.path));
    board.auto = false;
    if (usesDate(sport)) {
      const d = leg.date ? `${leg.date.slice(0, 4)}-${leg.date.slice(4, 6)}-${leg.date.slice(6, 8)}` : ymdLocal();
      board.date = d < ymdLocal() ? ymdLocal() : d;
    }
    board.replace = legId;
    view = "build";
    history.pushState(null, "", hashFor("build"));
    renderAll();
    window.scrollTo({ top: 0 });
    await loadBoard();
    const mid = leg.kind === "team" ? String(leg.eventId) : String(leg.compId);
    const m = board.byId[mid];
    if (!m) { board.replace = null; return toast("That game isn't open for betting anymore."); }
    board.draft = {
      mid, market: leg.market, pick: String(leg.teamId || leg.pickId || ""), side: leg.side || "", line: leg.line ?? "",
      odds: leg.odds != null ? fmtOdds(leg.odds) : "", player: String(leg.playerId || ""), stat: leg.stat || "", picking: leg.market === "prop",
    };
    if (leg.kind === "team" && leg.market === "prop") loadRosters(m);
    renderBoardList();
    const ed = $("[data-editor]");
    if (ed) ed.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // open Build a bet on a game with the player (and stat, side, line) already chosen:
  // used from Top props, a game's Props tab and the player page, so a player is always one tap from a bet
  const buildAttr = (sk, path, eid, date, pid, stat, side, line) => `data-build="${esc([sk, path, eid, date ? apiDate(ymdLocal(new Date(date))) : "", pid, stat || "", side || "", line ?? ""].join("|"))}"`;
  async function openBuild(key) {
    const [sk, path, eid, ymd, pid, stat, side, line] = key.split("|");
    const sport = window.sportByKey(sk);
    if (!sport || !eid || !pid) return;
    setLeague(sport.key, leagueIdx(sport, path));
    board.auto = false; board.replace = null; board.pq = "";
    if (usesDate(sport)) {
      const d = ymd ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : ymdLocal();
      board.date = d < ymdLocal() ? ymdLocal() : d;
    }
    view = "build";
    history.pushState(null, "", hashFor("build"));
    renderAll();
    window.scrollTo({ top: 0 });
    await loadBoard();
    const m = board.byId[String(eid)];
    if (!m) return toast("That game isn't open for betting anymore.");
    board.draft = { mid: m.mid, market: "prop", pick: "", side: side === "under" ? "under" : "over", line: line ?? "", odds: "", player: String(pid), stat: stat || FAMILIES[sport.family].props[0].k, picking: false };
    loadRosters(m);
    if (sport.props) {
      const c = propLines(curPath(), m.eventId, sport.family);
      const fill = () => { if (board.draft?.mid === m.mid && board.draft.player === String(pid)) { fillProp(m); renderBoardList(); } };
      if (c.busy && c.p) c.p.then(fill, () => {}); else fill();
    }
    renderBoardList();
    const ed = $("[data-editor]");
    if (ed) ed.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // the Share window (share.js): a draft message, and buttons for each app
  const share = (sl = state.slip) => shr.share(sl);

  const prices = window.PAPrices({ esc, store, fmtOdds, fmtLine, toDec, redraw: (now) => (now ? ext.render(view) : rolesChanged()) });
  const live = window.PALive({ esc, toast });
  const ext = window.PASearch({ prices, live,
    $, esc, face, headshot, getJSON, loadQ, enqueue, parseLog, logVal, propsFor, propOf, FAMILIES, SPORTS, urls, teamLink, playerLink, fmtWhen, fmtOdds, fmtLine, API, num0,
    availableProps, injuriesFor, injImpact, injRow, leaders, results, ago, normSummary, awayHome, teamOf, ymdLocal, NEWS_URL, storyId, newsMem, setLeague, nav, cache,
    redraw: rolesChanged, view: () => view,
    injPending: (path) => { const c = load(INJ_URL(path)); return !c.data && !c.err; },
    teamStatsMap, rolesFor, usageOf, gamePropsHTML, gameLinesHTML, flagChips, parseOdds, playerRows, newsItem, storyFlag, skeleton, STATNAME: SHORT, LEAD, INJ_URL,
    regEvent: (ev) => { if (gameEvs[ev.id]?.id !== ev.id) gp.n = 12; gameEvs[ev.id] = ev; },
    needInjuries: (path) => { const c = load(INJ_URL(path)); if (!c.data && !c.err) c.p.then(rolesChanged, () => {}); },
    replace: (hash) => { history.replaceState(null, "", hash); show(); },
  });

  const cash = window.PAMoney({
    $, esc, store, uid, ymdLocal, fmtOdds, toDec, parseOddsInput, toast, nav, SPORTS, slipTitle, slipPrice, slipResult, slipStatus, combined, dkLink,
    fanduelAll: prices.fanduelAll, draftkingsAll: prices.draftkingsAll,
    legLinks: (leg) => { const g = games[gameKey(leg)]; return g?.teams && g.state === "pre" ? prices.legLinks(leg, { date: g.date, teams: g.teams }, sportOf(leg).family) : Promise.resolve([]); },
    slips: () => state.slips, view: () => view, changed: () => { save(); renderAll(); },
    placeCheck: placeCheckHTML, placeWaiting, freshen: () => refresh(),
  });

  const fb = window.PAFeedback({ $, esc, toast });
  const addSlip = (sl) => { if (!addOther(sl)) toast(`${slipLabel(sl, 40)} is bookmarked in My Parlays`); };
  const soc = window.PASocial({ $, esc, toast, nav, legPic, slipTitle, slipLabel, legMini, slipStatus, combined, fmtOdds, money, addSlip,
    game: (leg) => games[gameKey(leg)], legProof, view: () => view, changed: () => refresh(), slips: () => state.slips,
    gameHref: (sk, path, id) => ext.gameHref(sk, leagueIdx(window.sportByKey(sk), path), id),
    posted: (sl, id) => { sl.posted = id; save(); renderAll(); },
    unposted: (id) => { state.slips.forEach((sl) => { if (sl.posted === id) delete sl.posted; }); save(); },
  });
  socialLegs = soc.legs;
  const shr = window.PAShare({ esc, toast, fmtOdds, money, slipTitle, slipLabel, slipStatus, slipPrice, slipResult, post: soc.on ? (sl) => soc.post(sl) : null });

  window.PASlipInApi = window.PASlipIn({
    $, esc, getJSON, urls, teamOf, awayHome, propOf, FAMILIES, fmtOdds, fmtWhen, parseOddsInput, ymdLocal, uid, toast, nav, slipTitle, legPic, ...ext._, form: cash.form, fld: cash.fld, bookSel: cash.bookSel,
    addSlip: (sl) => { addOther(sl); },
  });

  // ================================================================= start
  if (location.hash.startsWith("#p=")) { save(); history.replaceState(null, "", "#parlays"); }
  const tour = window.PATour({ store, replace: (h) => { history.replaceState(null, "", h); show(); } });
  show();
  if (allLegs().length) refresh();
  // first visit to the home page: not when someone opens a shared parlay or a link to a game
  else if (view === "home" && !store.get("pa-money:v1")) tour.first();
})();
