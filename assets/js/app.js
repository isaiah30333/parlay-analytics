/* =====================================================================
   PARLAY ANALYTICS — build a slip like a sportsbook, then track it live.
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

  async function getJSON(url) {
    const r = await fetch(url + (url.includes("?") ? "&" : "?") + "pa=" + Date.now().toString(36));
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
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
  let view = state.slips.some((sl) => sl.legs.length) ? "track" : "build";

  const board = {
    sport: window.sportByKey(store.get("pa-sport")) ? store.get("pa-sport") : "nfl",
    league: 0,
    date: ymdLocal(),
    data: null,
    loading: false,
    err: false,
    draft: null,
    byId: {},
    rosters: {},
    search: "",
  };

  // Saved shape: { slips: [{ id, name, legs, stake }], active }. Older saves held one slip
  // ({ legs, stake }) and become "Slip 1". state.legs / state.stake always mean the open slip.
  function loadState() {
    let s = null;
    try { s = JSON.parse(store.get(STORE)); } catch (_) {}
    if (!s) { try { s = JSON.parse(store.get("parlay-analytics:v1")); } catch (_) {} }
    if (Array.isArray(s)) s = { legs: s };
    if (!s || typeof s !== "object") s = {};
    const clean = (sl, i) => ({
      id: sl.id || uid(), name: String(sl.name || `Slip ${i + 1}`).slice(0, 30),
      legs: (Array.isArray(sl.legs) ? sl.legs : []).map(migrate).filter(Boolean),
      stake: Number(sl.stake) > 0 ? Number(sl.stake) : 10,
    });
    const slips = (Array.isArray(s.slips) ? s.slips : [{ name: "Slip 1", legs: s.legs || [], stake: s.stake }]).map(clean);
    if (!slips.length) slips.push(clean({}, 0));
    const out = { slips, active: slips.some((x) => x.id === s.active) ? s.active : slips[0].id };
    // a shared link (#p=...) adds its slip as a new tab instead of replacing yours
    const m = location.hash.match(/^#p=(.+)$/);
    if (m) {
      try {
        let sh = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
        if (Array.isArray(sh)) sh = { legs: sh };
        const sl = clean({ ...sh, id: null, name: sh.name || "Shared slip" }, slips.length);
        if (sl.legs.length) { out.slips.push(sl); out.active = sl.id; }
      } catch (_) {}
    }
    return wireSlips(out);
  }
  function wireSlips(s) {
    const cur = () => s.slips.find((x) => x.id === s.active) || s.slips[0];
    Object.defineProperty(s, "slip", { get: cur, enumerable: false });
    Object.defineProperty(s, "legs", { get: () => cur().legs, set: (v) => { cur().legs = v; }, enumerable: false });
    Object.defineProperty(s, "stake", { get: () => cur().stake, set: (v) => { cur().stake = v; }, enumerable: false });
    return s;
  }
  function newSlip() {
    const used = state.slips.map((x) => Number((x.name.match(/^Slip (\d+)$/) || [])[1]) || 0);
    const sl = { id: uid(), name: `Slip ${Math.max(0, ...used) + 1}`, legs: [], stake: state.stake || 10 };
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

  // every leg in every slip (My slips shows them all at once)
  const allLegs = () => state.slips.flatMap((sl) => sl.legs);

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
    lastUpdate = new Date();
    renderAll();
    schedule();
  }

  // ---- market odds: follow the sportsbook line until the game starts, then keep the closing number
  function marketOdds(leg, o) {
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
      if (!mk || mk.odds == null) continue;
      const same = leg.mkt && leg.mkt.odds === mk.odds && leg.mkt.line === mk.line;
      if (!same) { leg.mkt = { ...mk, at: new Date().toISOString() }; changed = true; }
      // fill odds the user left blank (and keep following the market) when the line matches theirs
      const lineOk = mk.line == null || mk.line === leg.line;
      if (lineOk && (leg.odds == null || leg.oddsAuto) && leg.odds !== mk.odds) { leg.odds = mk.odds; leg.oddsAuto = true; changed = true; }
    }
    if (changed) save();
  }
  // short note under a leg's odds: where the market is now, or where it closed
  function oddsNote(leg) {
    const mk = leg.mkt;
    const g = games[gameKey(leg)];
    if (!mk) return leg.kind === "team" && leg.market === "prop" ? "" : "";
    const bits = [];
    const started = g && g.state !== "pre";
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

  async function loadBoard() {
    const sport = curSport();
    board.loading = true; board.err = false; board.draft = null; board.search = "";
    renderBoard();
    try {
      board.data = await getJSON(sbURL(sport, curPath(), usesDate(sport) ? apiDate(board.date) : null));
    } catch (_) { board.data = null; board.err = true; }
    board.loading = false;
    renderBoard();
  }

  // Sport picker: round league-logo tiles, like a sportsbook's top bar
  function logoNav(list, selKey, attr) {
    return `<div class="logo-nav" role="group" aria-label="Sport">${list.map((s) => `
      <button type="button" class="lg" ${attr}="${s.key}" aria-pressed="${s.key === selKey}">
        <span class="lg-img"><img src="${esc(s.logo)}" alt="" loading="lazy"></span><span class="lg-label">${esc(s.label)}</span>
      </button>`).join("")}</div>`;
  }
  function leagueNav(sport, sel, attr) {
    if (!sport.leagues) return "";
    return `<div class="league-nav" role="group" aria-label="League">${sport.leagues.map((l, i) => `
      <button type="button" class="lg-chip" ${attr}="${i}" aria-pressed="${i === sel}">${l.logo ? `<span class="chip-img"><img src="${esc(l.logo)}" alt="" loading="lazy"></span>` : ""}${esc(l.label)}</button>`).join("")}</div>`;
  }

  function renderBoard() {
    const sport = curSport();
    const tabs = logoNav(SPORTS, board.sport, "data-sport");
    const league = leagueNav(sport, board.league, "data-league");
    const date = usesDate(sport)
      ? `<div class="date-nav"><button type="button" class="icon-btn" data-day="-1" aria-label="Previous day" ${board.date <= ymdLocal() ? "disabled" : ""}>‹</button>
         <input type="date" id="boardDate" class="input" value="${board.date}" min="${ymdLocal()}">
         <button type="button" class="icon-btn" data-day="1" aria-label="Next day">›</button></div>` : `<span class="muted small">Current event</span>`;
    const search = sport.kind === "field" ? `<input id="fieldSearch" class="input" type="search" placeholder="Find a ${sport.unit === "golf" ? "golfer" : "driver"}" value="${esc(board.search)}">` : "";
    $("#board").innerHTML = `
      <div class="board-controls">
        ${tabs}${league}
        <div class="board-sub">${date}${search}</div>
      </div>
      <div id="boardList" class="board-list"></div>`;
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

  const mk = (attrs, top, sub, cls = "") => `<button type="button" class="mk ${cls}" data-act="pick" ${attrs}>${top}${sub ? `<small>${sub}</small>` : ""}</button>`;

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
    const rows = teams.map((t, i) => {
      const sp = o.sp?.[t.id];
      const side = i === 0 ? "over" : "under";
      const tot = o.total;
      return `
        <div class="mt"><button type="button" class="team-link" ${teamLink(sport.key, curPath(), t.id)} title="${esc(t.name)} schedule and roster">
          <img src="${esc(t.logo)}" alt="" loading="lazy"><span class="mt-name">${esc(t.name)}</span></button>
          ${t.record ? `<span class="mt-rec">${esc(t.record)}</span>` : ""}${state !== "pre" ? `<b class="mt-score">${t.score}</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="spread" data-pick="${t.id}"`, sp ? fmtLine(sp.line) : "—", sp?.odds != null ? fmtOdds(sp.odds) : "")}
        ${mk(`data-mid="${m.mid}" data-market="ml" data-pick="${t.id}"`, o.ml?.[t.id] != null ? fmtOdds(o.ml[t.id]) : "Win", "")}
        ${mk(`data-mid="${m.mid}" data-market="total" data-side="${side}"`, tot ? `${i === 0 ? "O" : "U"} ${tot.line}` : i === 0 ? "Over" : "Under", tot?.[side] != null ? fmtOdds(tot[side]) : "")}`;
    }).join("");
    const draw = fam.draw ? `<div class="mt"><span class="mt-name muted">Draw</span></div><span></span>${mk(`data-mid="${m.mid}" data-market="draw"`, o.draw != null ? fmtOdds(o.draw) : "Draw", "")}<span></span>` : "";
    return `
      <div class="match card ${board.draft?.mid === m.mid ? "is-open" : ""}" data-mid="${m.mid}">
        <div class="match-meta"><span class="${state === "in" ? "txt-live" : ""}">${status}</span>${o.provider ? `<span class="muted">Lines: ${esc(o.provider)}</span>` : ""}</div>
        <div class="match-grid">
          <span></span><span class="mh">${esc(fam.spreadName)}</span><span class="mh">Moneyline</span><span class="mh">Total</span>
          ${rows}${draw}
        </div>
        <div class="match-more">
          ${mk(`data-mid="${m.mid}" data-market="prop"`, "Player props", "", "mk-text")}
          ${mk(`data-mid="${m.mid}" data-market="teamTotal" data-pick="${teams[0].id}"`, "Team totals", "", "mk-text")}
        </div>
        ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
      </div>`;
  }

  function fightEvent(e) {
    const comps = [...allComps(e)].reverse();   // ESPN lists prelims first; show the main event first
    const fights = comps.filter((c) => stateOf(c, e) !== "post").map((c) => {
      const f = normFight(e, c);
      const m = { ...f, mid: f.id, eventId: String(e.id), compId: f.id, label: f.fighters.map((x) => x.name).join(" vs. ") };
      board.byId[m.mid] = m;
      const rows = f.fighters.map((x) => `
        <div class="mt">${x.flag ? `<img src="${esc(x.flag)}" alt="" class="flag" loading="lazy">` : ""}<span class="mt-name">${esc(x.name)}</span>
          ${x.record ? `<span class="mt-rec">${esc(x.record)}</span>` : ""}${x.winner ? `<b class="mt-score up">W</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="winner" data-pick="${x.id}"`, "To win", "")}`).join("");
      return `
        <div class="match card ${board.draft?.mid === m.mid ? "is-open" : ""}">
          <div class="match-meta"><span class="${f.state === "in" ? "txt-live" : ""}">${esc(f.detail)}</span><span class="muted">${esc(f.weight)} · ${f.rounds} rds</span></div>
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
      const ps = t.players.map((p) => `
        <div class="mt">${p.flag ? `<img src="${esc(p.flag)}" alt="" class="flag" loading="lazy">` : ""}<span class="mt-name">${esc(p.name)}</span>
          ${t.state !== "pre" ? `<span class="mt-sets mono">${p.sets.map((s) => s.g).join(" ")}</span>` : ""}${p.winner ? `<b class="mt-score up">W</b>` : ""}</div>
        ${mk(`data-mid="${m.mid}" data-market="winner" data-pick="${p.id}"`, "To win", "")}`).join("");
      return `
        <div class="match card ${board.draft?.mid === m.mid ? "is-open" : ""}">
          <div class="match-meta"><span class="${t.state === "in" ? "txt-live" : ""}">${esc(t.detail)}</span><span class="muted">${esc([t.group, t.round].filter(Boolean).join(" · "))}</span></div>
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
        <span class="ent-name">${p.flag ? `<img src="${esc(p.flag)}" alt="" class="flag" loading="lazy">` : ""}${esc(p.name)}</span>
        ${golf && f.state !== "pre" ? `<span class="mono">${esc(p.scoreText)}</span><span class="mono muted">${esc(p.thru)}</span>` : "<span></span><span></span>"}
      </button>`).join("");
    return `
      <div class="match card ${board.draft?.mid === m.mid ? "is-open" : ""}">
        <div class="event-head inside"><h3>${esc(e.name)}</h3><span class="muted small ${f.state === "in" ? "txt-live" : ""}">${esc(f.detail)}</span></div>
        ${board.draft?.mid === m.mid ? editorHTML(m) : ""}
        <p class="muted small">Tap a ${golf ? "golfer" : "driver"} to bet them to win or finish top 3, 5, 10 or 20.</p>
        <div class="entrants">
          <div class="entrant head"><span>Pos</span><span>${golf ? "Golfer" : "Driver"}</span>${golf ? "<span>Score</span><span>Thru</span>" : "<span></span><span></span>"}</div>
          ${rows || `<p class="muted small pad">No one matches "${esc(board.search)}".</p>`}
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
      if (d.market === "prop") { d.stat ||= FAMILIES[curSport().family].props[0].k; loadRosters(m); }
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
          if (!a?.id) return;
          const pos = a.position?.abbreviation || "";
          if (fam === FAMILIES.football && NO_PROPS_FB.test(pos)) return;
          const sv = stats[String(a.id)];
          players.push({
            id: String(a.id), name: a.displayName || a.fullName || "", pos, headshot: a.headshot?.href || "",
            out: a.injuries?.[0]?.status || "", line: statLine(fam, pos, sv), use: usageOf(fam, pos, sv), sv,
          });
        };
        (r.athletes || []).forEach((g) => {
          if (g.items) { if (!/practice|suspend|injuredReserve/i.test(g.position || "")) g.items.forEach(add); } else add(g);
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
    const face = (p) => `<span class="pk-img">${p.headshot ? `<img src="${esc(p.headshot)}" alt="" loading="lazy">` : esc(p.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>`;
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
          <span class="pk-img">${p.headshot ? `<img src="${esc(p.headshot)}" alt="" loading="lazy">` : esc(p.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>
          <span class="pk-text"><span class="pk-name">${esc(p.name)}</span><span class="pk-meta">${esc(p.line || "No stats yet")}</span></span>
          <span class="pk-pos mono">${esc(p.pos)}</span>
          ${p.out ? `<span class="pill lost">${esc(p.out)}</span>` : ""}
        </button>`).join("");
      return rows ? `<div class="pk-head">${tt.logo ? `<img src="${esc(tt.logo)}" alt="">` : ""}<span>${esc(team)}</span><span class="pk-kind">${esc(kind)}</span></div>${rows}` : "";
    }).join("");
    return html || `<p class="muted small pad">No players match "${esc(board.pq)}".</p>`;
  }

  function editorHTML(m) {
    const d = board.draft;
    const fam = FAMILIES[curSport().family];
    const opts = (arr, sel) => arr.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? "selected" : ""}>${esc(l)}</option>`).join("");
    const field = (label, inner, wide) => `<label class="fld ${wide ? "wide" : ""}"><span>${label}</span>${inner}</label>`;
    const sel = (name, arr, val) => `<select class="input" data-d="${name}">${opts(arr, val)}</select>`;
    const inp = (name, val, ph, mode = "decimal") => `<input class="input" data-d="${name}" value="${esc(val)}" placeholder="${ph}" inputmode="${mode}" autocomplete="off">`;
    const pr = d.market === "prop" ? propOf(fam, d.stat) : null;
    const betField = field("Bet", sel("market", marketsFor(m), d.market));
    let f = "";

    if (m.kind === "team" && ["ml", "spread", "teamTotal"].includes(d.market)) f += field("Team", sel("pick", m.teams.map((t) => [t.id, t.name]), d.pick));
    let pre = "";
    if (d.market === "prop") {
      pre = `<div class="ed-label">Player</div>` + pickerHTML(m);
      const chosen = d.player && !d.picking ? findPlayer(board.rosters[m.mid], d.player) : null;
      if (chosen) {
        const opts = propsFor(fam, chosen.p.pos, chosen.p.sv);
        pre += `<div class="ed-label">Stat</div><div class="stat-chips">${opts.map((p) =>
          `<button type="button" class="chip-btn" data-act="stat" data-stat="${p.k}" aria-pressed="${p.k === d.stat}">${esc(p.label)}</button>`).join("")}</div>`;
      }
    }
    if (m.kind === "fight" && d.market === "winner") f += field("Fighter", sel("pick", m.fighters.map((x) => [x.id, x.name]), d.pick));
    if (m.kind === "tennis" && d.market === "winner") f += field("Player", sel("pick", m.players.map((x) => [x.id, x.name]), d.pick));
    if (m.kind === "field") {
      f += field(m.unit === "golf" ? "Golfer" : "Driver", sel("pick", m.entrants.map((x) => [x.id, x.name]), d.pick), true);
      if (d.market === "top") f += field("Finish", sel("line", [[3, "Top 3"], [5, "Top 5"], [10, "Top 10"], [20, "Top 20"]], d.line));
    }
    const needsSide = ["total", "teamTotal", "rounds", "games"].includes(d.market) || (d.market === "prop" && !pr?.yes);
    if (needsSide) f += field("Over / under", sel("side", [["over", "Over"], ["under", "Under"]], d.side));
    if (d.market === "distance") f += field("Pick", sel("side", [["yes", "Yes, goes the distance"], ["no", "No, ends early"]], d.side));
    const needsLine = ["spread", "total", "teamTotal", "rounds", "games"].includes(d.market) || (d.market === "prop" && !pr?.yes);
    if (needsLine) f += field("Line", inp("line", d.line, d.market === "spread" ? "-3.5" : "4.5"));
    f += field("Odds <em>(optional)</em>", inp("odds", d.odds, "-110", "text"));

    const hints = {
      prop: !d.player || d.picking ? "Starters are listed first, then the bench, for each team." : pr?.yes ? "Graded as 1 or more." : "Tip: \"5 or more\" is Over 4.5.",
      spread: "Minus for the favorite, plus for the underdog.",
      ml: fam?.draw ? "Soccer moneylines are settled on 90 minutes plus stoppage time." : "",
      top: "Ties at the cutoff can be paid at a reduced rate (dead heat) by your sportsbook.",
    };
    return `
      <div class="editor" data-editor>
        ${board.replace ? `<p class="replace-banner">Changing a leg in <b>${esc(state.slip.name)}</b>. Pick the new player or bet, then Save change.</p>` : ""}
        ${d.market === "prop"
          ? `<div class="editor-row">${betField}</div>${pre}${d.player && !d.picking ? `<div class="editor-row">${f}</div>` : ""}`
          : `<div class="editor-row">${betField}${f}</div>`}
        ${d.market === "prop" && d.player && !d.picking ? recentHTML(curSport(), curPath(), d.player, d.stat, d.line) : ""}
        <div class="editor-foot">
          <span class="muted small">${esc(hints[d.market] || "Lines are pre-filled when available. Change them to match your sportsbook.")}</span>
          <span class="editor-err" id="editorErr"></span>
          <div class="editor-btns"><button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
          <button type="button" class="btn btn-sm" data-act="add">${board.replace ? "Save change" : "Add to slip"}</button></div>
        </div>
      </div>`;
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
      toast(`Updated ${sl?.name || state.slip.name}: ${slipTitle(leg)}`);
      renderBoardList();
      setView("track");
      refresh();
      return;
    }
    state.legs.push(leg);
    save();
    // props: keep the form open on the same game so the next player is one tap away
    board.draft = d.market === "prop" ? { ...d, player: "", picking: false, line: "", odds: "" } : null;
    toast(`Added to ${state.slip.name}: ${slipTitle(leg)}${d.market === "prop" ? ". Pick another player or Cancel." : ""}`);
    renderBoardList();
    renderAll();
    refresh();
  }

  // ============================================================ RENDER: slip
  function combined(legs) {
    const counted = legs.filter((l) => !["void", "push"].includes(grade(l, games[gameKey(l)]).cls));
    if (!counted.length || counted.some((l) => l.odds == null)) return null;
    const dec = counted.reduce((p, l) => p * toDec(l.odds), 1);
    return { dec, am: toAm(dec) };
  }

  // slip tabs (Slip 1, Slip 2, … and +), shared by Build and Track
  function slipTabsHTML() {
    return `<div class="slip-tabs" role="tablist" aria-label="Slips">
      ${state.slips.map((sl) => `<button type="button" role="tab" class="slip-tab" data-slip="${sl.id}" aria-selected="${sl.id === state.active}">
        ${esc(sl.name)}<span class="cnt">${sl.legs.length}</span></button>`).join("")}
      <button type="button" class="slip-add" data-slip-add title="New slip" aria-label="New slip">+</button>
    </div>`;
  }

  function renderSlip() {
    const el = $("#slip");
    const legs = state.legs;
    const c = combined(legs);
    const rows = legs.map((l) => {
      const r = grade(l, games[gameKey(l)]);
      return `
        <div class="slip-leg">
          <div class="slip-main">
            <div class="slip-pick">${esc(slipTitle(l))}</div>
            <div class="slip-sub">${esc(l.matchup || "")} · ${esc(l.sportLabel || "")}</div>
            <span class="pill ${r.cls}">${esc(r.label)}</span>
          </div>
          <input class="input odds-in" data-odds-for="${l.id}" value="${esc(fmtOdds(l.odds))}" placeholder="Odds" aria-label="Odds" inputmode="text">
          <button type="button" class="x" data-remove="${l.id}" aria-label="Remove leg">×</button>
        </div>`;
    }).join("");
    el.innerHTML = `
      <div class="slip-head">
        <h3>Your slips</h3>
        <div class="slip-manage">
          <button type="button" class="link-btn" data-slip-rename>Rename</button>
          <button type="button" class="link-btn danger-link" data-slip-del>Delete slip</button>
        </div>
      </div>
      ${slipTabsHTML()}
      ${legs.length ? `<div class="slip-legs">${rows}</div>` : `<p class="muted small slip-empty">${esc(state.slip.name)} is empty. Tap a line above to add it. Every leg goes into the slip that's open here; use + to start another slip.</p>`}
      ${legs.length ? `
      <div class="slip-foot">
        <div class="slip-line"><span>Parlay odds</span><b class="mono">${c ? fmtOdds(c.am) : "—"}</b></div>
        <label class="slip-line"><span>Stake</span><input id="stakeIn" class="input stake" value="${state.stake}" inputmode="decimal" aria-label="Stake"></label>
        <div class="slip-line"><span>Pays</span><b class="mono">${c ? money(state.stake * c.dec) : "—"}</b></div>
        <div class="slip-btns">
          <button type="button" class="btn slip-go" data-view="track">See my slips</button>
          <button type="button" class="btn btn-ghost btn-sm" id="clearBtn">Clear slip</button>
        </div>
        ${c ? "" : `<p class="muted small slip-note">Add odds to every leg to see the payout.</p>`}
      </div>` : ""}`;
    const at = $("#addingTo");
    if (at) at.innerHTML = board.replace
      ? `Changing a leg in <b>${esc(state.slip.name)}</b> · <button type="button" class="link-btn" data-cancel-replace>Cancel</button>`
      : `Adding to <b>${esc(state.slip.name)}</b> (${legs.length} ${legs.length === 1 ? "leg" : "legs"}) · <button type="button" class="link-btn" data-jump-slip>See slip ↓</button>`;
    const bar = $("#slipBar");
    bar.hidden = view !== "build" || !state.slips.some((x) => x.legs.length);
    bar.innerHTML = `<span>${esc(state.slip.name)} · ${legs.length} ${legs.length === 1 ? "leg" : "legs"}${c ? " · " + fmtOdds(c.am) : ""}</span><span aria-hidden="true">↓</span>`;
  }

  // ========================================================== RENDER: my slips
  // Every slip on one page as a ticket: legs grouped as rows (status, live line, odds),
  // a row opens for the full box score, and Edit lets you change, switch or remove legs.
  const ui = { open: {}, editing: {} };

  function slipStatus(legs) {
    const results = legs.map((l) => grade(l, games[gameKey(l)]));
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
    const opts = (arr, v) => arr.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("");
    if (leg.market === "prop" && fam) {
      // older legs didn't save the player's position: offer every stat for them
      let list = leg.pos ? propsFor(fam, leg.pos, null) : fam.props;
      if (!list.some((x) => x.k === leg.stat)) list = [propOf(fam, leg.stat), ...list].filter(Boolean);
      f.push(`<label class="fld"><span>Stat</span><select class="input" data-le="stat" data-leg="${id}">${opts(list.map((x) => [x.k, x.label]), leg.stat)}</select></label>`);
    }
    const ou = ["total", "teamTotal", "rounds", "games"].includes(leg.market) || (leg.market === "prop" && !pr?.yes);
    if (ou) f.push(`<label class="fld"><span>Over / under</span><select class="input" data-le="side" data-leg="${id}">${opts([["over", "Over"], ["under", "Under"]], leg.side || "over")}</select></label>`);
    if (leg.market === "distance") f.push(`<label class="fld"><span>Pick</span><select class="input" data-le="side" data-leg="${id}">${opts([["yes", "Goes the distance"], ["no", "Ends early"]], leg.side)}</select></label>`);
    if (leg.market === "top") f.push(`<label class="fld"><span>Finish</span><select class="input" data-le="line" data-leg="${id}">${opts([[3, "Top 3"], [5, "Top 5"], [10, "Top 10"], [20, "Top 20"]], leg.line)}</select></label>`);
    else if (leg.market === "spread" || ou) f.push(`<label class="fld"><span>Line</span><input class="input" data-le="line" data-leg="${id}" value="${esc(leg.line ?? "")}" inputmode="decimal" autocomplete="off"></label>`);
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
    return bits.length ? ` <span class="imp imp-high" title="High-impact injuries in this game"><i class="imp-bars" aria-hidden="true"><b></b><b></b><b></b></i>Key out · ${esc(bits.join(" · "))}</span>` : "";
  }

  function legRowHTML(sl, leg, res) {
    const g = games[gameKey(leg)];
    const open = !!ui.open[leg.id];
    const inj = injuryFor(leg);
    const pr = leg.market === "prop" ? propOf(famOf(leg), leg.stat) : null;
    const bar = pr && res.current != null ? `<span class="tk-bar"><i style="width:${Math.min(100, (res.current / (pr.yes ? 1 : res.target || 1)) * 100)}%"></i></span>` : "";
    const note = oddsNote(leg);
    return `<li class="tk-leg is-${res.cls} ${open ? "open" : ""}">
      <button type="button" class="tk-row" data-toggle-leg="${esc(leg.id)}" aria-expanded="${open}">
        <span class="tk-dot" aria-hidden="true"></span>
        <span class="tk-main">
          <span class="tk-pick">${esc(slipTitle(leg))}${inj ? ` <span class="pill ${injClass(inj.status)}" title="${esc(inj.short)}">${esc(inj.status)}</span>` : ""}${keyAbsences(leg)}</span>
          <span class="tk-sub">${esc(leg.sportLabel || "")} · ${esc(leg.matchup || "")}</span>
          <span class="tk-mini">${esc(legMini(leg, g, res))}</span>${bar}
        </span>
        <span class="tk-right">
          ${res.cls === "pending" ? "" : `<span class="pill ${res.cls}">${esc(res.label)}</span>`}
          <span class="mono tk-odds">${leg.odds != null ? fmtOdds(leg.odds) : "—"}</span>
          ${note ? `<span class="tk-note">${esc(note)}</span>` : ""}
        </span>
        <span class="tk-chev" aria-hidden="true">›</span>
      </button>
      ${ui.editing[sl.id] ? editRowHTML(leg) : ""}
      ${open ? `<div class="tk-detail">${inj && (inj.long || inj.short) ? `<p class="inj-banner"><b>${esc(inj.status)}:</b> ${esc(inj.long || inj.short)}</p>` : ""}${legCard(leg, g, res)}</div>` : ""}
    </li>`;
  }

  function ticketHTML(sl) {
    const st = slipStatus(sl.legs);
    const c = combined(sl.legs);
    const editing = !!ui.editing[sl.id];
    const id = esc(sl.id);
    return `<article class="ticket card is-${st.cls} ${sl.id === state.active ? "is-active" : ""}">
      <header class="tk-head">
        <div class="tk-title">
          <h3>${esc(sl.name)}</h3>
          <span class="pill ${st.cls}">${esc(st.title)}</span>
          <span class="muted small">${sl.legs.length} ${sl.legs.length === 1 ? "leg" : "legs"}${st.live ? ` · ${st.live} live` : ""}</span>
        </div>
        <div class="tk-pay">
          <b class="mono">${c ? fmtOdds(c.am) : "—"}</b>
          <span class="muted small">${c ? `${money(sl.stake)} pays ${money(sl.stake * c.dec)}` : "Add odds to see the payout"}</span>
        </div>
      </header>
      ${sl.legs.length ? `<ol class="tk-legs">${sl.legs.map((l, i) => legRowHTML(sl, l, st.results[i])).join("")}</ol>`
        : `<p class="muted small tk-empty">No legs yet.</p>`}
      <footer class="tk-foot">
        <button type="button" class="btn btn-sm" data-tk-add="${id}">+ Add legs</button>
        <button type="button" class="btn btn-ghost btn-sm" data-tk-edit="${id}" aria-pressed="${editing}">${editing ? "Done editing" : "Edit slip"}</button>
        ${editing ? `<label class="tk-stake"><span class="muted small">Stake</span><input class="input stake" data-tk-stake="${id}" value="${sl.stake}" inputmode="decimal"></label>
          <button type="button" class="link-btn" data-tk-rename="${id}">Rename</button>
          <button type="button" class="link-btn danger-link" data-tk-del="${id}">Delete slip</button>` : ""}
        <span class="tk-spacer"></span>
        ${sl.legs.length ? `<button type="button" class="link-btn" data-tk-share="${id}">Share</button>` : ""}
      </footer>
    </article>`;
  }

  function renderTrack() {
    const any = state.slips.some((sl) => sl.legs.length);
    $("#trackEmpty").hidden = any;
    const slips = state.slips.filter((sl) => sl.legs.length || ui.editing[sl.id] || state.slips.length === 1);
    $("#tickets").innerHTML = any ? slips.map(ticketHTML).join("") + `<button type="button" class="new-ticket" data-slip-add>+ New slip</button>` : "";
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
  // Routes live in the URL hash so the back button works: #teams/nba/0, #team/nba/0/15, #player/nba/0/6606
  const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/";
  const teamSports = () => SPORTS.filter((s) => s.kind === "team");
  const tm = {
    sport: window.sportByKey(board.sport)?.kind === "team" ? board.sport : "nba",
    league: 0, mode: "list", teamId: null, playerId: null, tab: "schedule", stat: "", line: "", all: false,
  };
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

  const isTeamsHash = () => /^#(teams|team|player)\//.test(location.hash);
  function routeFromHash() {
    const m = location.hash.match(/^#(teams|team|player)\/([^/]+)(?:\/(\d+))?(?:\/([^/]+))?/);
    if (!m) return false;
    const sp = window.sportByKey(m[2]);
    tm.sport = sp && sp.kind === "team" ? sp.key : "nba";
    tm.league = Number(m[3]) || 0;
    tm.mode = m[1] === "teams" ? "list" : m[1];
    if (m[1] === "team") tm.teamId = m[4];
    if (m[1] === "player") tm.playerId = m[4];
    view = "teams";
    return true;
  }
  function go(kind, sk, league, id, extra) {
    if (extra) Object.assign(tm, extra);
    if (kind === "player" && !extra) { tm.stat = ""; tm.line = ""; }
    tm.all = false;
    const hash = "#" + [kind, sk, league ?? 0, id].filter((x) => x !== undefined && x !== null && x !== "").join("/");
    if (location.hash !== hash) history.pushState(null, "", hash);
    routeFromHash();
    renderAll();
    loadTeams();
    const sheet = $(".sheet");
    const top = sheet.getBoundingClientRect().top + scrollY - 70;
    if (scrollY > top || kind !== "teams") window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
  window.addEventListener("popstate", () => {
    if (!routeFromHash()) {
      const v = store.get("pa-view");
      view = ["track", "build", "news"].includes(v) ? v : "build";
      if (view === "build" && !board.data) loadBoard();
    }
    renderAll();
    if (view === "teams") loadTeams();
  });

  function loadTeams() {
    const s = tmSport(), path = tmPath();
    const need = [];
    if (tm.mode === "list") need.push(urls.standings(s, path));
    if (tm.mode === "team") need.push(urls.schedule(path, tm.teamId), urls.roster(path, tm.teamId));
    if (tm.mode === "player") need.push(urls.athlete(path, tm.playerId), urls.gamelog(path, tm.playerId));
    renderTeams();
    need.forEach((u) => load(u).p.then(renderTeams, renderTeams));
  }

  function renderTeams() {
    const el = $("#teamsView");
    if (view !== "teams") return;
    if (tm.mode === "list") {
      el.innerHTML = logoNav(teamSports(), tm.sport, "data-tsport") + leagueNav(tmSport(), tm.league, "data-tleague") + teamsListHTML();
    } else if (tm.mode === "team") el.innerHTML = teamPageHTML();
    else { el.innerHTML = playerPageHTML(); renderPlayerStats(); }
  }
  const crumbAll = () => `<button type="button" class="crumb" data-go-teams>‹ All ${esc(tmLabel())} teams</button>`;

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
    return `<p class="muted small teams-hint">Tap a team for its full schedule, results and roster. Teams are listed in standings order.</p>` +
      groups.map((g) => `
      <section class="conf"><h3 class="conf-name">${esc(g.name)}</h3>
        <div class="team-grid">${g.teams.map((t, i) => `
          <button type="button" class="team-tile" ${teamLink(tm.sport, tmPath(), t.id)}>
            <span class="tile-rank mono">${i + 1}</span>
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
      state: st.state, detail: st.shortDetail || "", date: d, ymd: ymdLocal(d),
      dateTxt: d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
      vs: me.homeAway === "home" ? "vs" : "@", ms, os, res, season: e.seasonType?.name || "",
      opp: { id: String(op.team?.id ?? ""), abbr: op.team?.abbreviation || "", name: op.team?.displayName || op.team?.shortDisplayName || "", logo: op.team?.logos?.[0]?.href || op.team?.logo || "" },
    };
  }
  function schedRowHTML(g, cls = "") {
    const right = g.state === "post"
      ? `<b class="res res-${g.res}">${g.res}</b> <span class="mono">${esc(g.ms)}–${esc(g.os)}</span>`
      : g.state === "in"
        ? `<span class="txt-live mono">${g.ms !== "" && g.os !== "" ? `${esc(g.ms)}–${esc(g.os)} · ` : "Live · "}${esc(g.detail)}</span>`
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
    (ro.data.athletes || []).forEach((g) => {
      if (g.items) { if (!/practice|suspend/i.test(g.position || "")) groups.push({ name: GROUP_NAMES[g.position] || g.position || "", players: g.items }); }
      else (groups[0] ||= { name: "", players: [] }).players.push(g);
    });
    if (!groups.length) return `<p class="muted pad">No roster listed.</p>`;
    return `<p class="muted small teams-hint">Tap a player for their last 10 games and how often they clear a line.</p>` + groups.map((g) => `
      ${g.name ? `<h3 class="conf-name">${esc(g.name)}</h3>` : ""}
      <div class="roster-list card">${g.players.map((a) => `
        <button type="button" class="player-row" ${playerLink(tm.sport, tmPath(), a.id)}>
          <span class="pt-img">${a.headshot?.href ? `<img src="${esc(a.headshot.href)}" alt="" loading="lazy">` : esc((a.displayName || "?").split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>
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
  function playerRows(path, pid) {
    const cur = load(urls.gamelog(path, pid));
    if (cur.err) return { err: true };
    if (!cur.data) return { pending: cur };
    let rows = parseLog(cur.data);
    const so = (cur.data.filters || []).find((f) => f.name === "season");
    if (rows.length < 10 && so?.options?.length > 1) {
      const i = so.options.findIndex((o) => String(o.value) === String(so.value));
      const prevOpt = i >= 0 ? so.options[i + 1] : null;
      if (prevOpt) {
        const pc = load(urls.gamelog(path, pid, prevOpt.value));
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
    return { ...r, fam, props, prop, val, avg, a10, line };
  }

  function playerPageHTML() {
    const path = tmPath();
    const a = load(urls.athlete(path, tm.playerId)).data?.athlete;
    const team = a?.team;
    const crumb = team?.id ? `<button type="button" class="crumb" ${teamLink(tm.sport, path, team.id)}>‹ ${esc(team.displayName || "Team")}</button>` : crumbAll();
    const tlogo = team?.logos?.[0]?.href || team?.logo || "";
    const head = `
      <div class="team-head">
        ${a?.headshot?.href ? `<img class="th-face" src="${esc(a.headshot.href)}" alt="">` : ""}
        <div><h2>${esc(a?.displayName || "Player")}</h2>
          <p class="muted">${esc([a?.position?.displayName, a?.jersey ? "#" + a.jersey : "", team?.displayName].filter(Boolean).join(" · "))}</p></div>
        ${tlogo && team?.id ? `<button type="button" class="logo-btn th-team" ${teamLink(tm.sport, path, team.id)} title="${esc(team.displayName)} schedule"><img src="${esc(tlogo)}" alt=""></button>` : ""}
      </div>`;
    const pd = playerData();
    let controls = "";
    if (pd.err) controls = `<p class="muted pad">Couldn't load this player's games.</p>`;
    else if (!pd.rows) controls = `<p class="muted pad">Loading game log…</p>`;
    else if (pd.prop) controls = `
      <div class="player-controls">
        <label class="fld"><span>Stat</span><select class="input" data-tm="stat">${pd.props.map((p) => `<option value="${p.k}" ${p === pd.prop ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></label>
        ${pd.prop.yes ? "" : `<label class="fld"><span>Line (over)</span><input class="input" data-tm="line" value="${esc(tm.line)}" placeholder="${defaultLine(pd.a10)}" inputmode="decimal" autocomplete="off"></label>`}
      </div>`;
    return crumb + head + controls + `<div id="playerBody"></div>`;
  }

  function renderPlayerStats() {
    const el = $("#playerBody");
    if (!el) return;
    const pd = playerData();
    if (!pd.rows) { el.innerHTML = ""; return; }
    const { rows, prop, val, avg, line, names, labels } = pd;
    if (!prop || !rows.length) { el.innerHTML = `<p class="muted pad">No games logged for this player yet.</p>`; return; }
    const last10 = rows.slice(0, 10), last5 = rows.slice(0, 5), season = rows.filter((r) => !r.prev);
    const hits = (arr) => arr.filter((r) => val(r) > line).length;
    const lineTxt = prop.yes ? "1 or more" : `over ${line}`;
    const tile = (k, v, sub) => `<div class="stat-tile card"><span class="st-k">${k}</span><span class="st-v mono">${v}</span>${sub ? `<span class="st-sub muted small">${sub}</span>` : ""}</div>`;
    const tiles = `<div class="tiles">
      ${tile(`Hit rate, last ${last10.length}`, `${hits(last10)}/${last10.length}`, `${Math.round((hits(last10) / last10.length) * 100)}% ${lineTxt}`)}
      ${tile(`Last ${last5.length}`, `${hits(last5)}/${last5.length}`, lineTxt)}
      ${tile(`Avg, last ${last10.length}`, avg(last10), esc(prop.label.toLowerCase()))}
      ${tile("Season avg", season.length ? avg(season) : "–", season.length ? `${season.length} games` : "no games yet this season")}
    </div>`;

    // bar chart: last 10 games, oldest on the left, dashed line = the bet line
    const games = last10.slice().reverse();
    const vmax = Math.max(line, ...games.map(val), 1) * 1.15;
    const fmtD = (r) => new Date(r.date).toLocaleDateString([], { month: "short", day: "numeric" });
    const bars = games.map((r) => {
      const v = val(r);
      const cls = v > line ? "over" : v < line ? "under" : "push";
      const tip = `${fmtD(r)} ${r.atVs} ${r.opp.abbreviation || ""}: ${v} (${cls === "over" ? "over" : cls === "under" ? "under" : "on"} ${prop.yes ? "1+" : line})`;
      return `<div class="bar-col" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}">
        <div class="plot"><div class="bar ${cls}" style="height:${v > 0 ? Math.max((v / vmax) * 100, 2) : 0}%"></div><div class="bline" style="bottom:${(line / vmax) * 100}%"></div></div>
        <span class="bar-x mono">${esc(r.opp.abbreviation || "")}</span></div>`;
    }).join("");
    const chart = `<div class="chart-card card">
      <div class="chart-head"><h3>${esc(prop.label)}, last ${games.length} games</h3>
        <span class="chart-key small"><i class="k-over"></i>Over ${prop.yes ? "0.5" : line}<i class="k-under"></i>Under</span></div>
      <div class="chart" style="grid-template-columns:repeat(${games.length},minmax(0,1fr))">${bars}</div>
      <p class="muted small">Dashed line: ${prop.yes ? "1 or more" : "line " + line}. Oldest game on the left. Hover or tap a bar for the game.</p>
    </div>`;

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
        <td class="nowrap">${r.result ? `<b class="res res-${esc(r.result)}">${esc(r.result)}</b> ` : ""}<span class="mono">${esc(r.score)}</span></td>
        <td><span class="pill ${cls}">${v}</span></td>
        ${cols.map(([n]) => `<td class="mono">${esc(r.raw[n] ?? "")}</td>`).join("")}
      </tr>`;
    }).join("");
    const table = `<div class="card log-card"><div class="log-wrap"><table class="log">
      <thead><tr><th>Date</th><th>Opp</th><th>Result</th><th>${esc(prop.label)}</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody></table></div>
      ${rows.length > 10 ? `<button type="button" class="btn btn-ghost btn-sm" data-tm-all>${tm.all ? "Show last 10" : `Show all ${rows.length} games`}</button>` : ""}
    </div>`;
    el.innerHTML = tiles + chart + table;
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
  // Headlines and injury reports per league (ESPN news + injuries feeds). Anything touching a
  // player or team in your slips is pulled to the top and flagged on the slip itself.
  const news = { sport: window.sportByKey(board.sport)?.kind === "team" ? board.sport : "nba", league: 0, q: "" };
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
  // injuries that touch your slips: prop players, plus injured players on teams you bet
  function slipImpacts() {
    const out = [];
    state.slips.forEach((sl) => sl.legs.forEach((leg) => {
      if (leg.kind !== "team") return;
      const idx = injuriesFor(leg.path);
      if (!idx) return;
      if (leg.market === "prop") {
        const it = idx.byId[String(leg.playerId)];
        if (it) out.push({ sl, leg, items: [it], kind: "player" });
      } else {
        const teamIds = leg.teamId ? [String(leg.teamId)] : (leg.teams || []).map((t) => String(t.id));
        const items = idx.teams.filter((t) => teamIds.includes(t.id)).flatMap((t) => t.list).filter((x) => injClass(x.status) !== "pending");
        if (items.length) out.push({ sl, leg, items, kind: "team" });
      }
    }));
    return out;
  }
  // ---- injury impact: how much the player matters (season role) x how likely he is to miss
  // Role comes from the team's season stats (one request per team, fetched a few at a time).
  const roleQueue = [];
  let roleActive = 0;
  function loadQ(url) {
    if (cache[url]) return cache[url];
    const c = (cache[url] = {});
    c.p = new Promise((res, rej) => {
      roleQueue.push(() => getJSON(url).then((d) => { c.data = d; res(d); }, (e) => { c.err = true; rej(e); })
        .finally(() => { roleActive--; pumpRoles(); rolesChanged(); }));
      pumpRoles();
    });
    c.p.catch(() => {});
    return c;
  }
  function pumpRoles() { while (roleActive < 4 && roleQueue.length) { roleActive++; roleQueue.shift()(); } }
  let roleT;
  function rolesChanged() {   // redraw whatever shows injuries, once per burst of loads
    clearTimeout(roleT);
    roleT = setTimeout(() => {
      if (view === "news") { const col = $(".inj-col"); const top = col?.scrollTop || 0; renderNews(); const c2 = $(".inj-col"); if (c2) c2.scrollTop = top; }
      else if (view === "teams") renderTeams();
      else if (view === "track") renderTrack();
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
      <span class="pk-img">${it.headshot ? `<img src="${esc(it.headshot)}" alt="" loading="lazy">` : esc(it.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>
      <div class="inj-text"><div class="inj-name">${esc(it.name)} <span class="muted small">${esc(it.pos)}</span>${extra}</div>
        ${imp ? `<div class="inj-role">${impBadge(imp)}<span>${esc(TIER_LABEL[imp.role.tier])} · ${esc(imp.role.reason)}</span></div>` : ""}
        <div class="inj-note">${esc(it.short || it.long || "")}</div>
        ${it.date ? `<div class="muted small">${esc(ago(it.date))}</div>` : ""}</div>
      <span class="pill ${injClass(it.status)}">${esc(it.status)}</span>
    </div>`;
  const newsItem = (a, flag) => {
    const img = (a.images || [])[0]?.url;
    const href = a.links?.web?.href || "#";
    return `<a class="news-item" href="${esc(href)}" target="_blank" rel="noopener">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="news-noimg"></span>`}
      <div><h4>${esc(a.headline || "")}</h4><p>${esc(a.description || "")}</p>
      <span class="muted small">${esc(ago(a.published))}${flag ? ` · <b class="txt-live">${esc(flag)}</b>` : ""}</span></div></a>`;
  };
  // which of your slips a story touches (ESPN tags stories with athletes and teams)
  function storyFlag(a) {
    const ath = new Set(), tms = new Set();
    (a.categories || []).forEach((c) => { const aid = c.athleteId || c.athlete?.id; const tid = c.teamId || c.team?.id; if (aid) ath.add(String(aid)); if (tid) tms.add(String(tid)); });
    for (const sl of state.slips) for (const l of sl.legs) {
      if (l.playerId && ath.has(String(l.playerId))) return `About ${l.pick} (${sl.name})`;
      if (l.teamId && tms.has(String(l.teamId)) && l.market !== "prop") return `About a team in ${sl.name}`;
    }
    return "";
  }

  function renderNews() {
    const el = $("#newsView");
    if (!el || view !== "news") return;
    const sp = window.sportByKey(news.sport);
    const path = sp.leagues ? (sp.leagues[news.league] || sp.leagues[0]).path : sp.path;
    const label = sp.leagues ? (sp.leagues[news.league] || sp.leagues[0]).label : sp.label;
    // your slips first
    const impacts = slipImpacts();
    const slipBox = allLegs().length ? `
      <section class="impact card">
        <h3>Affects your slips</h3>
        ${impacts.length ? impacts.map((x) => `
          <div class="impact-grp">
            <div class="impact-head"><span class="tag">${esc(x.sl.name)}</span> ${esc(slipTitle(x.leg))} <span class="muted small">${esc(x.leg.matchup || "")}</span></div>
            ${x.items.map((it) => ({ it, imp: injImpact(it, x.leg.path) })).sort((a, b) => (b.imp?.score ?? 0) - (a.imp?.score ?? 0)).slice(0, 6).map(({ it, imp }) => injRow(it, "", imp)).join("")}
          </div>`).join("") : `<p class="muted small">No injuries reported for players or teams in your slips${allLegs().some((l) => l.kind !== "team") ? " (injury reports cover team sports only)" : ""}.</p>`}
      </section>` : "";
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
        <div class="imp-legend">
          ${impBadge({ level: "high", role: { tier: 3, reason: "example" } })}${impBadge({ level: "med", role: { tier: 2, reason: "example" } })}${impBadge({ level: "low", role: { tier: 1, reason: "example" } })}
          <span class="muted small">Impact = the player's role on his team this season × how likely he is to miss (Out counts most, then Doubtful, Questionable, Day-to-day).</span>
          <label class="imp-toggle"><input type="checkbox" id="keyOnly" ${news.keyOnly ? "checked" : ""}> Only high and medium impact</label>
        </div>
        <div id="injList">${injListHTML(path)}</div></aside>`;
    }
    el.innerHTML = `
      ${logoNav(SPORTS, news.sport, "data-nsport")}${leagueNav(sp, news.league, "data-nleague")}
      ${slipBox}
      <div class="news-grid ${inj ? "" : "single"}">
        <section class="news-col"><div class="news-headrow"><h3>${esc(label)} headlines</h3><button type="button" class="btn btn-ghost btn-sm" data-news-refresh>Refresh</button></div>${heads}</section>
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
        ${list.map(({ it, imp }) => injRow(it, mine.has(it.id) ? ` <span class="pill live">In your slip</span>` : "", imp)).join("")}</div>`;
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

  // ================================================================ GUIDE
  // The steps at the top of the page. Each card opens the tab for that step; steps get a
  // check once you've done them (legs on a slip, or the tab visited this session).
  const visited = new Set();
  const GUIDE = [
    { n: 1, title: "Build a practice slip", text: "Pick a sport, then tap the lines and player props you like. Nothing is placed.", view: "build" },
    { n: 2, title: "Check the odds", text: "See your price next to the market: where each line opened and how it's moved.", view: "track" },
    { n: 3, title: "Read the news", text: "Headlines for the league, with stories about your players and teams flagged.", view: "news" },
    { n: 4, title: "Check who's playing", text: "Injury report with impact ratings. Watch for key players out on either side.", view: "news", scroll: ".inj-col" },
    { n: 5, title: "Look at recent form", text: "Team results and every player's last 10 games against your line.", view: "teams" },
    { n: 6, title: "Track it live", text: "Follow every leg: the score, the clock, minutes and stats as they happen.", view: "track" },
  ];
  function guideDone(st) {
    if (st.n === 1) return allLegs().length > 0;
    if (st.n === 2) return visited.has("track") && allLegs().some((l) => l.odds != null);
    if (st.n === 6) return visited.has("track") && Object.values(games).some((g) => g.state !== "pre");
    return visited.has(st.view);
  }
  function renderGuide() {
    visited.add(view);
    const el = $("#guide");
    const hidden = store.get("pa-guide") === "hidden";
    el.hidden = hidden;
    $("#guideShow").hidden = !hidden;
    if (hidden) return;
    el.innerHTML = `
      <div class="guide-head"><h2>How to use it</h2><button type="button" class="link-btn" data-guide-hide>Hide guide</button></div>
      <ol class="guide-steps">
        ${GUIDE.map((st) => {
          const done = guideDone(st);
          const here = view === st.view;
          return `<li><button type="button" class="g-step ${here ? "is-here" : ""} ${done ? "is-done" : ""}" data-guide="${st.n}">
            <span class="g-num" aria-hidden="true">${done ? "✓" : st.n}</span>
            <span class="g-title">${esc(st.title)}</span>
            <span class="g-text">${esc(st.text)}</span>
          </button></li>`;
        }).join("")}
        <li class="g-final">
          <span class="g-num" aria-hidden="true">★</span>
          <span class="g-title">Bet smarter</span>
          <span class="g-text">Place it with your sportsbook knowing the whole picture. Set a budget and stick to it.</span>
          <span class="g-help">Gambling problem? Call 1-800-GAMBLER.</span>
        </li>
      </ol>`;
  }

  // ============================================================ RENDER: all
  function renderAll() {
    $$("[data-view-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.viewTab === view)));
    $("#buildView").hidden = view !== "build";
    $("#trackView").hidden = view !== "track";
    $("#teamsView").hidden = view !== "teams";
    $("#newsView").hidden = view !== "news";
    const nSlips = state.slips.filter((sl) => sl.legs.length).length;
    $("#legCount").textContent = nSlips ? `(${nSlips})` : "";
    $("#shareBtn").hidden = view !== "build" || !state.legs.length;
    renderSlip();
    renderTrack();
    renderGuide();
    const anyLive = Object.values(games).some((g) => g.state === "in");
    const pill = $("#livePill");
    pill.dataset.state = anyLive ? "live" : "";
    $("#liveText").textContent = !allLegs().length ? "No legs yet"
      : lastUpdate ? `${anyLive ? "Live · " : ""}Updated ${lastUpdate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : "Loading…";
  }

  function setView(v) {
    if (v === "teams") return go(tm.mode === "list" ? "teams" : tm.mode, tm.sport, tm.league, tm.mode === "team" ? tm.teamId : tm.mode === "player" ? tm.playerId : "");
    view = v;
    store.set("pa-view", v);
    if (isTeamsHash()) history.pushState(null, "", location.pathname + location.search);
    renderAll();
    if (v === "build" && !board.data && !board.loading) loadBoard();
    if (v === "news") renderNews();
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  // ================================================================ events
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, [data-act]");
    if (!t) return;
    if (t.dataset.viewTab || t.dataset.view) return setView(t.dataset.viewTab || t.dataset.view);
    if (t.dataset.guide) {
      const st = GUIDE.find((x) => String(x.n) === t.dataset.guide);
      setView(st.view);
      setTimeout(() => {
        const target = st.scroll && $(st.scroll);
        (target || $(".guide")).scrollIntoView({ behavior: "smooth", block: "start" });
        if (target) { target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1600); }
      }, st.scroll ? 400 : 0);
      return;
    }
    if (t.hasAttribute("data-guide-hide")) { store.set("pa-guide", "hidden"); return renderGuide(); }
    if (t.id === "guideShow") { store.set("pa-guide", ""); renderGuide(); return $(".guide").scrollIntoView({ behavior: "smooth" }); }
    if (t.dataset.teamLink) {
      const [sk, path, id] = t.dataset.teamLink.split("|");
      const sp = window.sportByKey(sk);
      tm.tab = "schedule";
      return go("team", sk, leagueIdx(sp, path), id);
    }
    if (t.dataset.playerLink) {
      const [sk, path, id, stat, line] = t.dataset.playerLink.split("|");
      return go("player", sk, leagueIdx(window.sportByKey(sk), path), id, { stat: stat || "", line: line || "" });
    }
    if (t.dataset.tsport) return go("teams", t.dataset.tsport, 0);
    if (t.dataset.tleague) return go("teams", tm.sport, Number(t.dataset.tleague));
    if (t.dataset.goTeams != null) return go("teams", tm.sport, tm.league);
    if (t.dataset.ttab) { tm.tab = t.dataset.ttab; return renderTeams(); }
    if (t.dataset.tmAll != null) { tm.all = !tm.all; return renderPlayerStats(); }
    if (t.dataset.betDate) {
      board.sport = tm.sport; board.league = tm.league; board.date = t.dataset.betDate < ymdLocal() ? ymdLocal() : t.dataset.betDate;
      store.set("pa-sport", board.sport);
      setView("build");
      return loadBoard();
    }
    if (t.dataset.league) { board.league = Number(t.dataset.league); return loadBoard(); }
    if (t.dataset.sport) {
      board.sport = t.dataset.sport; board.league = 0; store.set("pa-sport", board.sport);
      return loadBoard();
    }
    if (t.dataset.day) {
      const d = new Date(board.date + "T12:00:00");
      d.setDate(d.getDate() + Number(t.dataset.day));
      board.date = ymdLocal(d) < ymdLocal() ? ymdLocal() : ymdLocal(d);   // never before today
      return loadBoard();
    }
    if (t.dataset.slip) {
      if (t.dataset.slip === state.active) return;
      state.active = t.dataset.slip; save(); renderAll(); refresh();
      return;
    }
    if (t.hasAttribute("data-slip-add")) {
      const sl = newSlip(); renderAll(); schedule();
      toast(`${sl.name} started. New legs go here.`);
      return;
    }
    if (t.hasAttribute("data-slip-rename")) {
      const n = prompt("Name this slip:", state.slip.name);
      if (n && n.trim()) { state.slip.name = n.trim().slice(0, 30); save(); renderAll(); }
      return;
    }
    if (t.hasAttribute("data-slip-del")) {
      if (state.slips.length === 1) { if (state.legs.length && confirm("Clear every leg from this slip?")) { state.legs = []; save(); renderAll(); } return; }
      if (!confirm(`Delete ${state.slip.name}${state.legs.length ? ` and its ${state.legs.length} legs` : ""}?`)) return;
      state.slips = state.slips.filter((x) => x.id !== state.active);
      state.active = state.slips[0].id;
      save(); renderAll(); refresh();
      return;
    }
    if (t.dataset.remove) {
      const sl = slipOfLeg(t.dataset.remove);
      if (sl) sl.legs = sl.legs.filter((l) => l.id !== t.dataset.remove);
      save(); renderAll(); schedule();
      return;
    }
    // ---- My slips tickets
    if (t.dataset.toggleLeg) { ui.open[t.dataset.toggleLeg] = !ui.open[t.dataset.toggleLeg]; return renderTrack(); }
    if (t.dataset.tkEdit) { ui.editing[t.dataset.tkEdit] = !ui.editing[t.dataset.tkEdit]; return renderTrack(); }
    if (t.dataset.swap) return swapLeg(t.dataset.swap);
    if (t.dataset.tkAdd) {
      state.active = t.dataset.tkAdd; save();
      setView("build");
      $(".sheet").scrollIntoView({ behavior: "smooth" });
      return toast(`Adding to ${state.slip.name}. Tap any line to add it.`);
    }
    if (t.dataset.tkShare) return share(state.slips.find((x) => x.id === t.dataset.tkShare));
    if (t.dataset.tkRename) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkRename);
      const n = sl && prompt("Name this slip:", sl.name);
      if (n && n.trim()) { sl.name = n.trim().slice(0, 30); save(); renderAll(); }
      return;
    }
    if (t.dataset.tkDel) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkDel);
      if (!sl || !confirm(`Delete ${sl.name}${sl.legs.length ? ` and its ${sl.legs.length} legs` : ""}?`)) return;
      state.slips = state.slips.filter((x) => x !== sl);
      if (!state.slips.length) state.slips.push({ id: uid(), name: "Slip 1", legs: [], stake: 10 });
      if (!state.slips.some((x) => x.id === state.active)) state.active = state.slips[0].id;
      save(); renderAll(); schedule();
      return;
    }
    if (t.hasAttribute("data-jump-slip")) return $("#slip").scrollIntoView({ behavior: "smooth" });
    if (t.hasAttribute("data-cancel-replace")) { board.replace = null; board.draft = null; renderBoardList(); return setView("track"); }
    // ---- News
    if (t.dataset.nsport) { news.sport = t.dataset.nsport; news.league = 0; return renderNews(); }
    if (t.dataset.nleague) { news.league = Number(t.dataset.nleague); return renderNews(); }
    if (t.hasAttribute("data-news-refresh")) {
      const sp = window.sportByKey(news.sport);
      const path = sp.leagues ? sp.leagues[news.league].path : sp.path;
      reload(NEWS_URL(path)); reload(INJ_URL(path)); delete injCache[path];
      return renderNews();
    }
    const act = t.dataset.act;
    if (act === "pick") {
      const m = board.byId[t.dataset.mid];
      if (!m) return;
      board.draft = { mid: m.mid, market: t.dataset.market, pick: t.dataset.pick || "", side: t.dataset.side || "", player: "", stat: "" };
      applyDefaults(m, board.draft);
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
      return renderBoardList();
    }
    if (act === "change-player" && board.draft) { board.draft.picking = true; return renderBoardList(); }
    if (act === "stat" && board.draft) { board.draft.stat = t.dataset.stat; return renderBoardList(); }
    if (act === "cancel") {
      board.draft = null;
      if (board.replace) { board.replace = null; renderBoardList(); return setView("track"); }
      return renderBoardList();
    }
    if (act === "add") return addFromDraft();
    if (t.id === "clearBtn") {
      if (!confirm(`Remove every leg from ${state.slip.name}?`)) return;
      state.legs = []; save(); renderAll(); schedule();
      return;
    }
    if (t.id === "refreshBtn") { if (allLegs().length) refresh(); if (view === "build") loadBoard(); if (view === "news") $("[data-news-refresh]")?.click(); return; }
    if (t.id === "shareBtn") return share();
    if (t.id === "slipBar") return $("#slip").scrollIntoView({ behavior: "smooth" });
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "keyOnly") {
      news.keyOnly = t.checked;
      const sp = window.sportByKey(news.sport);
      const el = $("#injList");
      if (el) el.innerHTML = injListHTML(sp.leagues ? sp.leagues[news.league].path : sp.path);
      return;
    }
    if (t.dataset.tm === "stat") { tm.stat = t.value; tm.line = ""; return renderTeams(); }
    if (t.id === "boardDate" && t.value) { board.date = t.value < ymdLocal() ? ymdLocal() : t.value; return loadBoard(); }
    if (t.dataset.d && board.draft) {
      const k = t.dataset.d;
      board.draft[k] = t.value;
      const m = board.byId[board.draft.mid];
      if (["market", "pick", "side"].includes(k) && m) {
        // switching over/under keeps a typed line (except game totals, where the line comes with the odds)
        const keep = k === "side" && board.draft.market !== "total" ? board.draft.line : null;
        applyDefaults(m, board.draft);
        if (keep != null) board.draft.line = keep;
      }
      if (["market", "pick", "side", "stat", "player"].includes(k)) renderBoardList();
      return;
    }
    if (t.dataset.oddsFor) {
      const leg = legById(t.dataset.oddsFor);
      if (!leg) return;
      const v = t.value.trim();
      const o = parseOddsInput(v);
      if (v && o == null) { toast("Odds should look like -110 or +150."); t.value = fmtOdds(leg.odds); return; }
      leg.odds = o; leg.oddsAuto = false; save(); renderAll();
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
      toast("Slip updated");
      return;
    }
    if (t.dataset.tkStake) {
      const sl = state.slips.find((x) => x.id === t.dataset.tkStake);
      const v = parseFloat(t.value.replace(/[$,]/g, ""));
      if (sl && v > 0) sl.stake = v;
      save(); renderAll();
      return;
    }
    if (t.id === "stakeIn") {
      const v = parseFloat(t.value.replace(/[$,]/g, ""));
      if (v > 0) state.stake = v;
      save(); renderAll();
    }
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.d && board.draft && (t.tagName === "INPUT")) {
      board.draft[t.dataset.d] = t.value;
      const strip = $("#recentStrip");
      const d = board.draft;
      if (t.dataset.d === "line" && strip && d.player) strip.outerHTML = recentHTML(curSport(), curPath(), d.player, d.stat, d.line);
    }
    if (t.dataset.tm === "line") { tm.line = t.value; renderPlayerStats(); }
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

  const slipOfLeg = (id) => state.slips.find((sl) => sl.legs.some((l) => l.id === id));
  const legById = (id) => slipOfLeg(id)?.legs.find((l) => l.id === id);

  // change a leg in the builder (switch player, team or bet): open that game's bet form prefilled
  async function swapLeg(legId) {
    const sl = slipOfLeg(legId), leg = legById(legId);
    if (!leg) return;
    const g = games[gameKey(leg)];
    if (g && g.state === "post") return toast("That game is over, so this leg can't be changed.");
    state.active = sl.id; save();
    const sport = sportOf(leg);
    board.sport = sport.key; board.league = leagueIdx(sport, leg.path); store.set("pa-sport", board.sport);
    if (usesDate(sport)) {
      const d = leg.date ? `${leg.date.slice(0, 4)}-${leg.date.slice(4, 6)}-${leg.date.slice(6, 8)}` : ymdLocal();
      board.date = d < ymdLocal() ? ymdLocal() : d;
    }
    board.replace = legId;
    view = "build"; store.set("pa-view", "build");
    if (isTeamsHash()) history.pushState(null, "", location.pathname + location.search);
    renderAll();
    await loadBoard();
    const mid = leg.kind === "team" ? String(leg.eventId) : String(leg.compId);
    const m = board.byId[mid];
    if (!m) { board.replace = null; renderSlip(); return toast("That game isn't open for betting anymore."); }
    board.draft = {
      mid, market: leg.market, pick: String(leg.teamId || leg.pickId || ""), side: leg.side || "", line: leg.line ?? "",
      odds: leg.odds != null ? fmtOdds(leg.odds) : "", player: String(leg.playerId || ""), stat: leg.stat || "", picking: leg.market === "prop",
    };
    if (leg.kind === "team" && leg.market === "prop") loadRosters(m);
    renderBoardList();
    renderSlip();
    const ed = $("[data-editor]");
    if (ed) ed.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  async function share(sl = state.slip) {
    const code = btoa(unescape(encodeURIComponent(JSON.stringify({ name: sl.name, legs: sl.legs, stake: sl.stake }))));
    const url = `${location.origin}${location.pathname}#p=${code}`;
    try { await navigator.clipboard.writeText(url); toast("Link copied. Anyone with it sees this slip."); }
    catch (_) { prompt("Copy this link:", url); }
  }

  // ================================================================= start
  if (location.hash.startsWith("#p=")) save();
  // hide the "jump to slip" bar while the slip itself is on screen
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([e]) => document.body.classList.toggle("slip-visible", e.isIntersecting), { threshold: 0.1 }).observe($("#slip"));
  }
  routeFromHash();
  renderAll();
  if (allLegs().length) refresh();
  if (view === "build") loadBoard();
  else renderBoard();
  if (view === "teams") loadTeams();
})();
