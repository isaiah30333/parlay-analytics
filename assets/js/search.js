/* =====================================================================
   SEARCH — the home page, the question box, and the pages it opens:
   #ask/<question>, #game/<sport>/<league>/<id>, #story/<id>, #athlete/<sport>/<league>/<id>.
   Questions are matched by rules (no AI): find the players and teams named, the stat, the
   line and the span, then compute the answer from ESPN's game logs and schedules.
   app.js passes its helpers in as S.
   ===================================================================== */
window.PASearch = function (S) {
  "use strict";
  const { $, esc, face, headshot, getJSON, loadQ, enqueue, parseLog, logVal, propsFor, propOf, FAMILIES, SPORTS, urls, teamLink, playerLink, fmtWhen, fmtOdds, fmtLine, API, num0, redraw } = S;
  const E = window.PAEdge(S);
  const SEARCH = "https://site.web.api.espn.com/apis/common/v3/search";
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const f1 = (v) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : String(+v.toFixed(v && Math.abs(v) < 1 ? 2 : 1)));
  const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’]/g, "").replace(/[^a-z0-9&+ ]+/g, " ").replace(/\s+/g, " ").trim();
  const sportOf = (L) => window.sportByKey(L.sk);
  const last = (n) => { const w = String(n).replace(/\s+(Jr|Sr|II|III|IV)\.?$/i, "").split(" "); return w[w.length - 1]; };
  const poss = (n) => (/s$/i.test(n) ? n + "'" : n + "'s");
  const day = (d, y) => new Date(d).toLocaleDateString([], { month: "short", day: "numeric", ...(y ? { year: "numeric" } : {}) });

  // ------------------------------------------------------------ links
  const the = (e) => (/^soccer/.test(e.path) ? "" : "the ") + e.short, The = (e) => cap(the(e));   // "the Lakers", but "Arsenal"
  const href = (e) => (e.kind === "team" ? `#team/${e.sk}/${e.li}/${e.id}` : sportOf(e).kind === "team" ? `#player/${e.sk}/${e.li}/${e.id}` : `#athlete/${e.sk}/${e.li}/${e.id}`);
  const gameHref = (sk, li, id) => `#game/${sk}/${li}/${id}`;
  const askHref = (q) => "#ask/" + encodeURIComponent(q);

  // ------------------------------------------------------------ who or what is named
  const ALIAS = {
    philly: "philadelphia", pats: "patriots", niners: "49ers", bucs: "buccaneers", cavs: "cavaliers", mavs: "mavericks", wolves: "timberwolves", blazers: "trail blazers", dubs: "warriors", habs: "canadiens", barca: "barcelona", bron: "lebron james", kd: "kevin durant", sga: "shai gilgeous-alexander", cp3: "chris paul", cmc: "christian mccaffrey", "steph curry": "stephen curry", steph: "stephen curry", ohtani: "shohei ohtani", "man u": "manchester united", "man utd": "manchester united",
  };
  const bySlug = {};
  SPORTS.forEach((s) => (s.leagues || [{ path: s.path }]).forEach((l, li) => (bySlug[l.path] = { sk: s.key, li, path: l.path })));
  function leagueOf(i) {
    const slugs = [i.defaultLeagueSlug, i.league, ...(i.leagueRelationships || []).map((x) => x.core?.slug)].filter(Boolean).map((x) => x.toLowerCase());
    if (i.sport === "mma") return bySlug["mma/ufc"];
    return slugs.map((x) => bySlug[`${i.sport}/${x}`]).find(Boolean) || null;
  }
  // star soccer players are often filed under a cup or national team: find their club's league
  async function soccerLeague(id) {
    try {
      const d = await getJSON(urls.gamelog("soccer/eng.1", id));
      const opts = (d.filters || []).find((f) => f.name === "league")?.options || [];
      return opts.map((o) => bySlug["soccer/" + o.value]).find((L) => L && !/uefa/.test(L.path)) || null;
    } catch (_) { return null; }
  }
  const found = {};
  // "allens" typed without the apostrophe: try again without the trailing s
  async function lookup(text, limit = 10) {
    const r = await lookupOne(text, limit), bare = plain(text).replace(/(\w{3,})s(?= |$)/g, "$1");
    return r.some((e) => e.match) || bare === plain(text) ? r : [...(await lookupOne(bare, limit)).filter((e) => e.match), ...r];
  }
  async function lookupOne(text, limit) {
    const q = plain(text), key = q + limit;
    if (!q) return [];
    if (found[key]) return found[key];
    // ESPN's search needs a name's apostrophe ("D'Andre Swift" finds him, "dandre swift" doesn't)
    const query = ALIAS[q] || (/['’]/.test(text) ? plain(String(text).replace(/[’‘]/g, "'").replace(/'/g, "QQ")).replace(/qq/g, "'") : q);
    const want = plain(query).split(" ");
    const run = (async () => {
      const d = await getJSON(`${SEARCH}?type=player,team&limit=${limit}&query=${encodeURIComponent(query)}`);
      const out = [];
      for (const i of d.items || []) {
        const rel = Math.max(0, Number(i.relevance) || 0) / 1e8;
        let L = leagueOf(i);
        if (!L && i.sport === "soccer" && i.type === "player" && rel > 6.5) L = await soccerLeague(i.id);
        if (!L) continue;
        const words = plain([i.displayName, i.abbreviation].filter(Boolean).join(" ")).split(" ");
        const all = want.every((w) => words.some((x) => x.startsWith(w)));
        const exact = want.every((w) => words.includes(w));
        const nick = i.type === "team" && [i.name, i.displayName, i.abbreviation, i.location].some((x) => plain(x) === want.join(" "));
        out.push({
          ...L, kind: i.type, id: String(i.id), name: i.displayName, short: i.type === "team" ? i.name || i.displayName : last(i.displayName), abbr: i.abbreviation || "",
          pos: i.position?.abbreviation || "", team: i.teamRelationships?.[0]?.core?.displayName || "", teamId: String(i.teamRelationships?.[0]?.core?.id || ""),
          img: i.type === "team" ? i.logos?.[0]?.href || "" : i.headshot?.href || headshot(L.path, i.id), label: String(i.label || "").replace(/^.* - /, ""),
          badge: i.type === "player" && i.teamRelationships?.[0]?.core?.logos?.[0]?.href || "",
          match: all, score: rel + (all ? 6 : 0) + (exact ? 3 : 0) + (nick ? 4 : 0),
        });
      }
      return out.filter((e) => e.match || e.score > 6).sort((a, b) => b.score - a.score);
    })();
    found[key] = run;
    run.catch(() => delete found[key]);
    return run;
  }

  // ------------------------------------------------------------ what is asked
  const STATS = [
    [/\bpra\b|points,? rebounds,? (and|&) assists/, { basketball: "PRA" }],
    [/\bpass(ing)? (yards|yds)\b|\bpassers?\b/, { football: "PYD" }], [/\bpass(ing)? (tds?|touchdowns?)\b|\btouchdown passes\b/, { football: "PTD" }],
    [/\bcompletions?\b/, { football: "CMP" }], [/\binterceptions?\b|\bpicks\b/, { football: "INT" }],
    [/\brush(ing)? (yards|yds)\b|\brushers?\b/, { football: "RYD" }], [/\brec(eiving)? (yards|yds)\b|\breceivers?\b/, { football: "RCY" }],
    [/\breceptions?\b|\bcatches\b/, { football: "REC" }], [/\btouchdowns?\b|\btds?\b/, { football: "TD" }], [/\bsacks?\b/, { football: "SCK" }], [/\btackles?\b/, { football: "TKL" }],
    [/\b(three|3)[- ]?(pointers?|pt|pts)( made)?\b|\bthrees\b|\b3s\b|\b3pm\b/, { basketball: "3PM" }],
    [/\bscor(ing|ers?)\b/, { basketball: "PTS", hockey: "PTS", soccer: "G" }], [/\bpoints?\b|\bpts\b/, { basketball: "PTS", hockey: "PTS" }], [/\brebounds?\b|\brebounders?\b|\bboards\b/, { basketball: "REB" }],
    [/\bassists?\b|\bdimes\b/, { basketball: "AST", hockey: "A", soccer: "A" }], [/\bsteals?\b/, { basketball: "STL" }], [/\bblocks?\b/, { basketball: "BLK", hockey: "BLK" }], [/\bturnovers?\b/, { basketball: "TO" }],
    [/\bshots on goal\b/, { hockey: "SOG", soccer: "SOT" }], [/\bshots on target\b/, { soccer: "SOT" }], [/\bshots\b/, { hockey: "SOG", soccer: "SH" }], [/\bsaves\b/, { hockey: "SV", soccer: "SV" }],
    [/\bgoals?\b|\bgoal ?scorers?\b/, { hockey: "G", soccer: "G" }], [/\bhome runs?\b|\bhomers?\b|\bhrs?\b/, { baseball: "HR" }], [/\bhits\b/, { baseball: "H" }], [/\brbis?\b/, { baseball: "RBI" }], [/\bstrikeouts?\b/, { baseball: "K" }],
  ];
  const LEAGUES = [
    [/\bwnba\b/, "basketball/wnba"], [/\bnba\b/, "basketball/nba"], [/\bnfl\b/, "football/nfl"], [/\bnhl\b|\bhockey\b/, "hockey/nhl"], [/\bmlb\b|\bbaseball\b/, "baseball/mlb"],
    [/\bncaaf\b|\bcfb\b|\bcollege football\b/, "football/college-football"], [/\bncaaw\b|\bwomens college basketball\b/, "basketball/womens-college-basketball"], [/\bncaab\b|\bcbb\b|\bcollege basketball\b/, "basketball/mens-college-basketball"],
    [/\bpremier league\b|\bepl\b/, "soccer/eng.1"], [/\bchampions league\b|\bucl\b/, "soccer/uefa.champions"], [/\bla liga\b/, "soccer/esp.1"], [/\bserie a\b/, "soccer/ita.1"], [/\bbundesliga\b/, "soccer/ger.1"], [/\bligue 1\b/, "soccer/fra.1"], [/\bmls\b/, "soccer/usa.1"], [/\bliga mx\b/, "soccer/mex.1"],
  ];
  const HOME_LEAGUE = { basketball: "basketball/nba", football: "football/nfl", hockey: "hockey/nhl", baseball: "baseball/mlb", soccer: "soccer/eng.1" };
  const LEAD_SORT = {
    basketball: { PTS: ["offensive.avgPoints", "offensive.points"], REB: ["general.avgRebounds", "general.rebounds"], AST: ["offensive.avgAssists", "offensive.assists"], "3PM": ["offensive.avgThreePointFieldGoalsMade", "offensive.threePointFieldGoalsMade"], STL: ["defensive.avgSteals", "defensive.steals"], BLK: ["defensive.avgBlocks", "defensive.blocks"], TO: ["offensive.avgTurnovers", "offensive.turnovers"] },
    football: { PYD: ["passing.passingYards"], PTD: ["passing.passingTouchdowns"], CMP: ["passing.completions"], INT: ["passing.interceptions"], RYD: ["rushing.rushingYards"], RCY: ["receiving.receivingYards"], REC: ["receiving.receptions"], TD: ["scoring.totalTouchdowns"], SCK: ["defensive.sacks"], TKL: ["defensive.totalTackles"] },
    hockey: { PTS: ["offensive.points"], G: ["offensive.goals"], A: ["offensive.assists"], SOG: ["offensive.shotsTotal"], SV: ["defensive.saves"] },
    baseball: { H: ["batting.hits"], HR: ["batting.homeRuns"], RBI: ["batting.RBIs"], K: ["pitching.strikeouts"] },
    soccer: { G: ["goalsLeaders"], A: ["assistsLeaders"] },
  };
  const STOP = new Set("what whats which when where is are was were how hows does do did has have had been many much the a an of in on for by as it its stats stat statistics numbers number average averages averaging avg per game games gm look looks looking like show me tell about give get find search pull up see his her their him he she they this that season seasons career history record records recap summary box boxscore all time ever last past previous recent recently tonight today yesterday next play plays played playing player players team teams perform performs performance performing doing who whos compare compared comparison better best worse than each other eachother one another head often usually usually go goes going hit hits score scores scored final result results put puts make makes please can you i want know info information news article articles story stories highlights match matchup matchups meeting meetings injured injury injuries hurt out available status schedule most leads lead leader leaders top between will over under line".split(" "));
  function parse(raw) {
    let q = " " + plain(raw.replace(/(\d)\.(\d)/g, "$1dot$2").replace(/['’]s\b/gi, "")) + " ";
    const out = { raw, stat: null, line: null, side: "over", n: null, span: null, league: null };
    const take = (re, fn) => { const m = q.match(re); if (m) { fn(m); q = q.replace(m[0], " "); } return !!m; };
    const n = (s) => Number(s.replace("dot", "."));
    out.status = /\b(injur\w*|hurt|status|available|playing (today|tonight)|is .* playing|is .* out)\b/.test(q);
    out.lead = /\b(who|whos) (leads?|has the most|is leading|are the top|is the top)\b|\bleaders?\b|\bmost\b|\btop\b/.test(q);
    take(/\b(?:last|past|previous|recent) (\d{1,2})\b(?: games?)?/, (m) => { out.n = Math.max(1, +m[1]); });
    take(/\b(over|under|more than|less than|fewer than|at least)\s+(\d+(?:dot\d+)?)\b/, (m) => { out.side = /under|less|fewer/.test(m[1]) ? "under" : "over"; out.line = n(m[2]); if (m[1] === "at least") out.line -= 0.5; });
    if (out.line == null) take(/\b(\d+(?:dot\d+)?)\+/, (m) => { out.line = n(m[1]) - 0.5; });
    if (/\bthis (season|year)\b/.test(q)) out.span = "season";
    if (/\b(career|all time|ever)\b/.test(q)) out.span = "career";
    for (const [re, fam] of STATS) { const m = q.match(re); if (m) { out.stat = fam; q = q.replace(m[0], " "); break; } }
    for (const [re, path] of LEAGUES) { const m = q.match(re); if (m) { out.league = path; q = q.replace(m[0], " "); break; } }
    take(/\b(football|basketball|baseball|soccer|tennis|golf)\b/, (m) => { out.sport = m[1]; });
    q = q.replace(/\b(against|with|to|versus|vs) (each ?other|one another)\b|\bhead to head\b|\bh2h\b/g, " ").replace(/\bcompared? (to|with)\b/g, " vs ");
    const clean = (c) => c.split(" ").filter((w) => w && !STOP.has(w)).join(" ");
    out.parts = q.split(/\s+(?:vs|versus|v|against|facing|and|or|at|&|to|with)(?=\s)/).map(clean).filter(Boolean);
    return out;
  }
  async function interpret(raw) {
    const p = parse(raw);
    if (!p.parts.length && p.stat && (p.lead || p.league)) {
      const fam = Object.keys(p.stat).find((f) => !p.league || p.league.split("/")[0] === (f === "soccer" ? "soccer" : f)) || Object.keys(p.stat)[0];
      const path = p.league || HOME_LEAGUE[fam], L = bySlug[path];
      if (L && LEAD_SORT[fam]?.[p.stat[fam]]) return { ...p, type: "leaders", L, fam, key: p.stat[fam] };
    }
    if (!p.parts.length && p.league) return { ...p, type: "league", L: bySlug[p.league] };
    let lists = await Promise.all(p.parts.slice(0, 2).map((c) => lookup(c)));
    // "curry lakers" without a connecting word: try every place the two names could split
    if (p.parts.length === 1 && !lists[0].some((e) => e.match)) {
      const w = p.parts[0].split(" ");
      if (w.length > 1 && w.length < 7) {
        let best = null;
        for (let i = 1; i < w.length; i++) {
          const [a, b] = await Promise.all([lookup(w.slice(0, i).join(" ")), lookup(w.slice(i).join(" "))]);
          if (a[0]?.score > 13 && b[0]?.score > 13 && (!best || a[0].score + b[0].score > best[0][0].score + best[1][0].score)) best = [a, b];
        }
        if (best) lists = best;
      }
    }
    if (p.league) lists = lists.map((l) => (l.some((e) => e.path === p.league) ? l.filter((e) => e.path === p.league) : l));
    if (p.sport) lists = lists.map((l) => (l.some((e) => e.path.startsWith(p.sport)) ? l.filter((e) => e.path.startsWith(p.sport)) : l));
    if (p.stat) lists = lists.map((l) => (l.some((e) => p.stat[sportOf(e).family]) ? l.filter((e) => p.stat[sportOf(e).family]) : l));
    const missing = p.parts.slice(0, 2).filter((_, i) => lists.length === p.parts.length && !lists[i]?.length);
    lists = lists.filter((l) => l.length);
    if (!lists.length) return { ...p, type: "none", missing };
    if (lists.length === 2) {
      let best = null;
      lists[0].slice(0, 8).forEach((a) => lists[1].slice(0, 8).forEach((b) => {
        if (a.id === b.id && a.path === b.path && a.kind === b.kind) return;
        const s = a.score + b.score + (a.path === b.path ? 12 : 0);
        if (!best || s > best.s) best = { s, a, b };
      }));
      if (best) {
        let { a, b } = best;
        if (a.kind === "team" && b.kind === "player") [a, b] = [b, a];
        if (a.path === b.path || (sportOf(a).family && sportOf(a).family === sportOf(b).family && a.kind === "player" && b.kind === "player")) {
          return { ...p, type: a.kind === "team" ? "teams" : b.kind === "team" ? "vsteam" : "players", a, b };
        }
        return { ...p, type: "apart", a, b };
      }
    }
    const a = lists[0][0];
    return { ...p, type: a.kind, a, missing, also: lists[0].slice(1).filter((e) => e.match && e.score > 5).slice(0, 4) };
  }

  // ------------------------------------------------------------ careers: every game a player has logged
  // the league's real team ids, so All-Star games (filed in the regular season) don't count
  async function realTeams(e) {
    if (/college|^soccer/.test(e.path)) return null;
    try {
      const d = await loadQ(urls.standings(sportOf(e), e.path)).p, ids = new Set();
      (function walk(n) { (n.standings?.entries || []).forEach((x) => ids.add(String(x.team.id))); (n.children || []).forEach(walk); })(d);
      return ids.size > 10 ? ids : null;
    } catch (_) { return null; }
  }
  const careers = {};
  function career(e) {
    const key = e.path + "|" + e.id;
    if (careers[key]) return careers[key];
    const c = (careers[key] = { rows: [], names: new Set(), done: 0, total: 1, missed: 0, ready: false });
    const add = (d, label) => {
      (d.names || []).forEach((x) => c.names.add(x));
      (d.seasonTypes || []).forEach((st) => {
        if (/preseason|spring|all-?star/i.test(st.displayName || "")) return;
        parseLog({ ...d, seasonTypes: [st] }).forEach((r) => {
          r.season = label; r.team = d.events?.[r.id]?.team || null;
          if ((!c.teams || c.teams.has(String(r.opp.id))) && !c.rows.some((x) => x.id === r.id)) c.rows.push(r);
        });
      });
    };
    (async () => {
      c.teams = await realTeams(e);
      const first = await enqueue(() => getJSON(urls.gamelog(e.path, e.id)));
      const so = (first.filters || []).find((f) => f.name === "season");
      const opts = so?.options || [];
      const cur = opts.find((o) => String(o.value) === String(so.value));
      add(first, cur?.displayValue || "");
      c.current = cur?.displayValue || "";
      // ESPN's older soccer logs mix competitions, so soccer answers cover this season only
      const rest = /^soccer/.test(e.path) ? [] : opts.filter((o) => o !== cur);
      c.total = rest.length + 1; c.done = 1;
      await Promise.all(rest.map((o) => enqueue(() => getJSON(urls.gamelog(e.path, e.id, o.value))).then((d) => add(d, o.displayValue), () => { c.missed++; }).finally(() => { c.done++; redraw(); })));
      c.rows.sort((x, y) => new Date(y.date) - new Date(x.date));
    })().catch(() => { c.err = true; }).finally(() => { c.ready = true; redraw(); });
    return c;
  }
  const famOf = (e) => FAMILIES[sportOf(e).family];
  const val = (row, pr) => pr.sum.reduce((a, k) => a + (logVal(row, k) || 0), 0);
  const COMBO = /^(PRA|PR|PA|RA|SB|RRY|PRY|LREC|LRUSH|HRR|GA|ATD|AGS|AHR|CARD|OUTS|BB|BK|FC)$/;
  const NAMES = { PTS: "points", REB: "rebounds", AST: "assists", "3PM": "threes", STL: "steals", BLK: "blocks", TO: "turnovers", PYD: "passing yards", PTD: "passing TDs", CMP: "completions", ATT: "pass attempts", INT: "interceptions", RYD: "rushing yards", CAR: "carries", REC: "catches", RCY: "receiving yards", TD: "touchdowns", TKL: "tackles", SCK: "sacks", KPT: "kicking points", FGM: "field goals", G: "goals", A: "assists", SOG: "shots on goal", SV: "saves", HIT: "hits", H: "hits", HR: "home runs", RBI: "RBIs", R: "runs", K: "strikeouts", HA: "hits allowed", ER: "earned runs", PBB: "walks allowed", SH: "shots", SOT: "shots on target", PRA: "points, rebounds and assists" };
  const nm = (pr) => NAMES[pr.k] || pr.label.toLowerCase();
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  function keysFor(e, c) {
    const fam = famOf(e);
    const ok = S.availableProps(fam, c.rows, [...c.names]);
    let list = propsFor(fam, e.pos, null).filter((p) => ok.includes(p) && !COMBO.test(p.k));
    if (!list.length) list = ok.filter((p) => !COMBO.test(p.k));
    if (fam === FAMILIES.basketball) list = ["PTS", "REB", "AST", "3PM", "STL", "BLK", "TO"].map((k) => list.find((p) => p.k === k) || ok.find((p) => p.k === k)).filter(Boolean);
    if (fam === FAMILIES.hockey && e.pos !== "G") list = ["PTS", "G", "A", "SOG"].map((k) => ok.find((p) => p.k === k)).filter(Boolean);
    if (fam === FAMILIES.soccer && e.pos !== "G") list = ["G", "A", "SH", "SOT"].map((k) => ok.find((p) => p.k === k)).filter(Boolean);
    if (fam === FAMILIES.baseball && list.some((p) => p.k === "K")) list = list.filter((p) => p.k !== "H");
    return list.slice(0, 7);
  }
  const statFor = (p, e, c) => (p.stat?.[sportOf(e).family] ? S.availableProps(famOf(e), c.rows, [...c.names]).find((x) => x.k === p.stat[sportOf(e).family]) : null);
  const avgOf = (rows, pr) => mean(rows.map((r) => val(r, pr)));
  const wl = (rows) => { const w = rows.filter((r) => r.result === "W").length, l = rows.filter((r) => r.result === "L").length, t = rows.filter((r) => /^[DT]$/.test(r.result)).length; return `${w}–${l}${t ? "–" + t : ""}`; };
  const listAvg = (rows, keys, k = 3) => {
    const b = keys.slice(0, k).map((pr) => `${f1(avgOf(rows, pr))} ${nm(pr)}`);
    return b.length > 1 ? `${b.slice(0, -1).join(", ")} and ${b[b.length - 1]}` : b[0] || "";
  };

  // ------------------------------------------------------------ answer building blocks
  const pic = (e, cls = "face-hero") => (e.kind === "team" ? `<span class="face face-logo ${cls}"><span class="face-img"><img src="${esc(e.img)}" alt=""></span></span>` : face(e.name, e.img, e.badge, cls));
  const who = (e) => `<a class="an-who" href="${href(e)}">${pic(e)}<b>${esc(e.name)}</b><span>${esc([e.pos, e.kind === "player" ? e.team : e.label].filter(Boolean).join(" · "))}</span></a>`;
  const hero = (a, b, mid = "vs") => `<div class="an-hero">${who(a)}${b ? `<span class="an-vs">${mid}</span>${who(b)}` : ""}</div>`;
  const say = (big, sub) => `<div class="an-say"><p class="an-big">${big}</p>${sub ? `<p class="an-sub">${sub}</p>` : ""}</div>`;
  const wait = (txt, done, total) => `<div class="an-wait"><span class="spin" aria-hidden="true"></span>${esc(txt)}${total > 1 ? ` <span class="mono">${done}/${total}</span>` : ""}</div>`;
  const note = (c) => (c.missed ? `<p class="muted small">${c.missed} of ${c.total} seasons didn't load, so this is partial. Reload to try again.</p>` : "");
  // rows of numbers side by side, with a bar for each and the higher one marked
  function duel(cols, rows) {
    return `<div class="duel card"><div class="duel-row duel-head"><span></span>${cols.map((c) => `<b>${esc(c)}</b>`).join("")}</div>${rows.map(({ label, v, low, none }) => {
      const max = Math.max(...v.map((x) => Math.abs(x)), 0.0001);
      const best = !none && v.length > 1 && new Set(v.map(f1)).size > 1 ? (low ? Math.min(...v) : Math.max(...v)) : null;   // none: neither side is "better"
      return `<div class="duel-row"><span>${esc(cap(label))}</span>${v.map((x) => `<span class="duel-v ${x === best ? "best" : ""}"><b class="mono">${f1(x)}</b><i style="width:${(Math.abs(x) / max) * 100}%"></i></span>`).join("")}</div>`;
    }).join("")}</div>`;
  }
  const COUNT = new Set(["HR", "G", "TD", "SCK", "INT", "PTD", "RBI", "FGM"]);   // better told as a total
  const LOWER = new Set(["TO", "INT", "HA", "ER", "PBB"]);
  const numBoxes = (arr) => `<div class="an-nums">${arr.map(([v, l]) => `<div class="card"><b class="mono">${esc(v)}</b><span>${esc(l)}</span></div>`).join("")}</div>`;
  function gameTable(e, rows, keys, max = 15, title = "Games") {
    if (!rows.length) return "";
    return `<h2 class="an-h">${esc(title)}</h2><div class="card log-card"><div class="log-wrap"><table class="log an-log"><thead><tr><th>Date</th><th>Opponent</th><th>Result</th>${keys.map((k) => `<th>${esc(nm(k))}</th>`).join("")}</tr></thead><tbody>${rows.slice(0, max).map((r) => `
      <tr data-href="${gameHref(e.sk, e.li, r.id)}" tabindex="0"><td class="nowrap">${esc(day(r.date, true))}</td>
      <td class="nowrap"><span class="log-opp">${esc(r.atVs)} ${r.opp.logo ? `<img src="${esc(r.opp.logo)}" alt="" loading="lazy">` : ""}${esc(r.opp.abbreviation || "")}</span></td>
      <td class="nowrap"><b class="res res-${esc(r.result)}">${esc(r.result)}</b> <span class="mono">${esc(r.score)}</span></td>
      ${keys.map((k) => `<td class="mono">${f1(val(r, k))}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>${rows.length > max ? `<p class="muted small">Newest ${max} of ${rows.length}.</p>` : ""}`;
  }
  function lineChart(rows, pr, line) {   // newest on the right, bar per game, dashed line = the bet line
    const g = rows.slice().reverse(), vs = g.map((r) => val(r, pr)), max = Math.max(...vs, line ?? 0, 1) * 1.1;
    return `<div class="an-chart card"><h3>${esc(cap(nm(pr)))}, last ${g.length} games</h3><div class="an-bars">${g.map((r, i) => `<span class="an-bar" title="${esc(`${day(r.date)} ${r.atVs} ${r.opp.abbreviation || ""}`)}"><em class="mono">${f1(vs[i])}</em><span class="an-col"><i class="${line == null ? "on" : vs[i] > line ? "over" : "under"}" style="height:${(vs[i] / max) * 100}%"></i></span><small>${esc(r.opp.abbreviation || "")}</small></span>`).join("")}${line != null ? `<u style="bottom:calc(22px + (100% - 42px) * ${line / max})"></u>` : ""}</div></div>`;
  }

  // ------------------------------------------------------------ answers
  function ansVsTeam(p) {
    const { a, b } = p, c = career(a);
    const top = hero(a, b);
    if (!c.ready) return top + wait(`Reading ${poss(a.name)} game logs`, c.done, c.total);
    if (c.err) return top + say(`Couldn't load ${esc(poss(a.name))} games.`, "Try again in a minute.");
    let rows = c.rows.filter((r) => String(r.opp.id) === b.id);
    if (p.span === "season") rows = rows.filter((r) => r.season === c.current);
    if (p.n) rows = rows.slice(0, p.n);
    const own = a.teamId === b.id;
    if (!rows.length) return top + say(own ? `${esc(a.name)} plays for ${esc(the(b))}.` : `${esc(a.name)} has no games against ${esc(the(b))}${/^soccer/.test(a.path) || p.span === "season" ? " this season" : ""}.`) + (own ? "" : note(c));
    const keys = keysFor(a, c), pr = statFor(p, a, c), season = c.rows.filter((r) => r.season === c.current);
    const since = rows[rows.length - 1].season, scope = p.n ? `last ${rows.length}` : `${rows.length} ${rows.length === 1 ? "game" : "games"}`;
    let big;
    if (pr && p.line != null) {
      const hit = rows.filter((r) => (p.side === "under" ? val(r, pr) < p.line : val(r, pr) > p.line)).length;
      big = `${esc(a.name)} went ${p.side} ${p.line} ${esc(nm(pr))} in <b>${hit} of ${rows.length}</b> games against ${esc(the(b))}.`;
    } else if (pr) big = `${esc(a.name)} averages <b>${f1(avgOf(rows, pr))} ${esc(nm(pr))}</b> against ${esc(the(b))}, and ${f1(avgOf(c.rows, pr))} against everyone.`;
    else big = `${esc(a.name)} averages <b>${esc(listAvg(rows, keys))}</b> against ${esc(the(b))}.`;
    const main = pr || keys[0];
    const best = rows.slice().sort((x, y) => val(y, main) - val(x, main))[0];
    const show = pr && !keys.includes(pr) ? [pr, ...keys].slice(0, 7) : keys;
    return top + say(big, `${esc(scope)}${p.n ? "" : since && since !== c.current ? ` since ${esc(since)}` : " this season"}, playoffs included. ${esc(poss(a.short))} team is ${wl(rows)}. Best: ${f1(val(best, main))} ${esc(nm(main))} on ${esc(day(best.date, true))}.`)
      + duel([`vs ${b.abbr || b.short}`, /^soccer/.test(a.path) ? "All games" : "Career", "This season"], show.map((k) => ({ label: nm(k), low: LOWER.has(k.k), v: [avgOf(rows, k), avgOf(c.rows, k), avgOf(season, k)] })))
      + gameTable(a, rows, show.slice(0, 6), 15, `Games against ${the(b)}`) + note(c);
  }

  const cmp = { tab: "" };
  function ansPlayers(p) {
    const { a, b } = p;
    if (sportOf(a).kind !== "team") return ansSolos(p);
    const ca = career(a), cb = career(b), top = hero(a, b);
    if (!ca.ready || !cb.ready) return top + wait("Reading both players' game logs", ca.done + cb.done, ca.total + cb.total);
    if (ca.err || cb.err) return top + say("Couldn't load one of these players' games.", "Try again in a minute.");
    const bId = new Map(cb.rows.map((r) => [r.id, r]));
    const h2h = ca.rows.filter((r) => bId.has(r.id) && String(bId.get(r.id).opp.id) !== String(r.opp.id)).map((r) => ({ a: r, b: bId.get(r.id) }));
    const kb = keysFor(b, cb), ka = keysFor(a, ca);
    const shared = ka.filter((k) => kb.includes(k));
    const pr = statFor(p, a, ca);
    let keys = shared.length >= 3 ? shared : [...new Set([...ka, ...kb])].slice(0, 8);
    if (pr) keys = [pr, ...keys.filter((k) => k !== pr)];
    const soccer = /^soccer/.test(a.path);
    const N = p.n || 10;
    const spans = {
      ...(soccer ? {} : { career: ["Career", ca.rows, cb.rows] }),
      season: ["This season", ca.rows.filter((r) => r.season === ca.current), cb.rows.filter((r) => r.season === cb.current)],
      last: [`Last ${N}`, ca.rows.slice(0, N), cb.rows.slice(0, N)],
      ...(h2h.length ? { h2h: ["Against each other", h2h.map((x) => x.a), h2h.map((x) => x.b)] } : {}),
    };
    const tab = spans[cmp.tab] ? cmp.tab : p.n ? "last" : p.span && spans[p.span] ? p.span : /each ?other|head to head|h2h|faced|matchup/i.test(p.raw) && h2h.length ? "h2h" : soccer ? "season" : "career";
    const [label, ra, rb] = spans[tab];
    const k0 = keys[0], va = avgOf(ra, k0), vb = avgOf(rb, k0);
    const [hi, lo, vh, vl] = va >= vb ? [a, b, va, vb] : [b, a, vb, va];
    const span = { career: "for their careers", season: "this season", last: `over the last ${N} games`, h2h: "when they play each other" }[tab];
    const big = ra.length && rb.length ? (f1(vh) === f1(vl) ? `${esc(a.name)} and ${esc(b.name)} both average <b>${f1(vh)} ${esc(nm(k0))}</b> ${span}.` : `${esc(hi.name)} averages <b>${f1(vh)} ${esc(nm(k0))}</b> to ${esc(poss(lo.name))} <b>${f1(vl)}</b> ${span}.`)
      : `${esc(!ra.length ? a.name : b.name)} hasn't played ${span}.`;
    const sub = h2h.length ? `They've faced each other ${h2h.length} ${h2h.length === 1 ? "time" : "times"}. ${esc(poss(a.short))} team is ${wl(h2h.map((x) => x.a))} in those games.` : soccer ? "" : "They haven't played against each other.";
    const seg = `<div class="seg an-seg" role="tablist" aria-label="Span">${Object.entries(spans).map(([k, v]) => `<button type="button" role="tab" data-cmp="${k}" aria-selected="${k === tab}">${esc(v[0])}</button>`).join("")}</div>`;
    const t = h2h.length ? `<h2 class="an-h">Games against each other</h2><div class="card log-card"><div class="log-wrap"><table class="log an-log"><thead><tr><th>Date</th><th>Result</th>${[a, b].map((e) => `<th>${esc(e.short)}</th>`).join("")}</tr></thead><tbody>${h2h.slice(0, 15).map((x) => {
      const ln = (r, ks) => ks.slice(0, 3).map((k) => `${f1(val(r, k))} ${esc(nm(k))}`).join(", ");
      return `<tr data-href="${gameHref(a.sk, a.li, x.a.id)}" tabindex="0"><td class="nowrap">${esc(day(x.a.date, true))}</td><td class="nowrap">${esc(x.a.result === "W" ? a.short : x.b.result === "W" ? b.short : "Tie")} won <span class="mono">${esc(x.a.score)}</span></td><td>${ln(x.a, ka)}</td><td>${ln(x.b, kb)}</td></tr>`;
    }).join("")}</tbody></table></div></div>${h2h.length > 15 ? `<p class="muted small">Newest 15 of ${h2h.length}.</p>` : ""}` : "";
    return top + say(big, sub) + seg + duel([a.short, b.short], [{ label: "Games", v: [ra.length, rb.length] }, ...keys.map((k) => ({ label: nm(k), low: LOWER.has(k.k), v: [avgOf(ra, k), avgOf(rb, k)] }))]) + t + note(ca) + note(cb);
  }

  function ansPlayer(p) {
    const e = p.a;
    if (sportOf(e).kind !== "team") return soloHTML(e);
    const c = career(e), top = hero(e);
    if (!c.ready) return top + wait(`Reading ${poss(e.name)} game logs`, c.done, c.total);
    if (c.err || !c.rows.length) return top + say(`No games logged for ${esc(e.name)} yet.`);
    const keys = keysFor(e, c), pr = statFor(p, e, c), season = c.rows.filter((r) => r.season === c.current);
    const inj = S.injuriesFor(e.path);
    S.needInjuries(e.path);
    const it = inj?.byId[e.id];
    const injNote = it ? `<p class="inj-banner"><b>${esc(it.status)}:</b> ${esc(it.short || it.long || "")}</p>` : "";
    const N = p.n || 10, lastN = c.rows.slice(0, N), main = pr || keys[0];
    if (!main) return top + say(`No stats logged for ${esc(e.name)} yet.`);
    let big, sub = "";
    const spanRows = p.span === "career" ? c.rows : p.n ? lastN : p.span === "season" || season.length >= 3 ? (season.length ? season : c.rows) : c.rows;
    const spanTxt = spanRows === c.rows ? "for a career average" : spanRows === lastN ? `over the last ${lastN.length} games` : "this season";
    if (p.status && S.injPending(e.path)) return top + wait("Checking the injury report", 0, 0);
    if (p.status) big = it ? `${esc(e.name)} is listed as <b>${esc(it.status.toLowerCase())}</b>.` : inj ? `${esc(e.name)} isn't on the injury report.` : "The injury report isn't available right now.";
    else if (p.line != null) {
      const R = p.n ? lastN : p.span === "career" ? c.rows : c.rows.slice(0, 10);
      const test = (r) => (p.side === "under" ? val(r, main) < p.line : val(r, main) > p.line);
      const hit = R.filter(test).length;
      big = `${esc(e.name)} went ${p.side} ${p.line} ${esc(nm(main))} in <b>${hit} of the last ${R.length}</b> games.`.replace(`the last ${c.rows.length}</b> games`, `${c.rows.length}</b> career games`);
      if (season.length) { const sh = season.filter(test).length; sub = `This season: ${sh} of ${season.length} (${Math.round((sh / season.length) * 100)}%).`; }
    } else if (pr && COUNT.has(pr.k)) {
      const t = spanRows.reduce((x, r) => x + val(r, pr), 0);
      big = `${esc(e.name)} has <b>${f1(t)} ${esc(nm(pr))}</b> in ${spanRows.length} ${spanRows === c.rows ? "career " : ""}games${spanRows === season ? " this season" : spanRows === lastN ? ", counting back from the latest" : ""}.`;
      sub = `That's ${f1(t / spanRows.length)} a game.`;
    } else if (pr) { big = `${esc(e.name)} averages <b>${f1(avgOf(spanRows, pr))} ${esc(nm(pr))}</b> ${spanTxt}.`; sub = `${spanRows.length} ${spanRows.length === 1 ? "game" : "games"}, ${f1(spanRows.reduce((t, r) => t + val(r, pr), 0))} in total.`; }
    else big = `${esc(e.name)} averages <b>${esc(listAvg(spanRows, keys))}</b> ${spanTxt}.`;
    const show = pr && !keys.includes(pr) ? [pr, ...keys].slice(0, 7) : keys;
    return top + say(big, sub) + injNote + lineChart(c.rows.slice(0, Math.min(N, 15)), main, p.line)
      + duel([`Last ${lastN.length}`, "This season", ...(/^soccer/.test(e.path) ? [] : ["Career"])], show.map((k) => ({ label: nm(k), low: LOWER.has(k.k), v: [avgOf(lastN, k), avgOf(season, k), ...(/^soccer/.test(e.path) ? [] : [avgOf(c.rows, k)])] })))
      + gameTable(e, lastN, show.slice(0, 6), N, `Last ${lastN.length} games`) + note(c);
  }

  // ---- teams
  const scheds = {};
  function teamGames(e, back) {
    const key = `${e.path}|${e.id}|${back}`;
    if (scheds[key]) return scheds[key];
    const c = (scheds[key] = { ready: false, games: [], team: null });
    const u = urls.schedule(e.path, e.id);
    const norm = (d) => (d.events || []).forEach((ev) => {
      const k = ev.competitions?.[0], me = k?.competitors.find((x) => String(x.team?.id ?? x.id) === e.id), op = k?.competitors.find((x) => x !== me);
      if (!me || !op || c.games.some((g) => g.id === String(ev.id))) return;
      const sc = (x) => Number(x.score?.displayValue ?? x.score?.value ?? x.score);
      const st = (k.status || ev.status || {}).type || {};
      if (/postponed|cancell?ed/i.test(`${st.name} ${st.description}`)) return;
      c.games.push({ id: String(ev.id), date: ev.date, state: st.state, detail: st.shortDetail || "", home: me.homeAway === "home", ms: sc(me), os: sc(op), res: st.state !== "post" ? "" : me.winner ? "W" : op.winner ? "L" : sc(me) === sc(op) ? "D" : sc(me) > sc(op) ? "W" : "L", post: /post|playoff/i.test(ev.seasonType?.name || ""), opp: { id: String(op.team?.id ?? ""), name: op.team?.displayName || "", abbr: op.team?.abbreviation || "", logo: op.team?.logos?.[0]?.href || op.team?.logo || "" } });
    });
    (async () => {
      const d = await enqueue(() => getJSON(u));
      c.team = d.team; norm(d);
      const yr = d.requestedSeason?.year || d.season?.year;
      const more = [];
      for (let i = 0; i <= back && yr; i++) { if (i) more.push(`${u}?season=${yr - i}`); if (!/^soccer/.test(e.path)) more.push(`${u}?season=${yr - i}&seasontype=3`); }
      await Promise.all(more.map((x) => enqueue(() => getJSON(x)).then(norm, () => {})));
      c.since = yr - back;
      c.games.sort((x, y) => new Date(y.date) - new Date(x.date));
    })().catch(() => { c.err = true; }).finally(() => { c.ready = true; redraw(); });
    return c;
  }
  const gameCard = (e, g, me) => `<a class="gcard card" href="${gameHref(e.sk, e.li, g.id)}"><span class="gcard-top ${g.state === "in" ? "txt-live" : ""}">${esc(g.state === "pre" ? fmtWhen(g.date) : g.state === "in" ? g.detail : day(g.date, true))}${g.post ? " · Playoffs" : ""}</span>
    ${[[{ logo: me.img, name: me.short }, g.ms, g.res === "W"], [{ logo: g.opp.logo, name: g.opp.name }, g.os, g.res === "L"]].sort(() => (g.home ? -1 : 1)).map(([t, s, w]) => `<span class="gcard-t ${g.state === "post" && !w ? "dim" : ""}"><img src="${esc(t.logo)}" alt=""><b>${esc(t.name)}</b>${g.state === "pre" || isNaN(s) ? "" : `<em class="mono">${s}</em>`}</span>`).join("")}</a>`;
  function ansTeams(p) {
    const { a, b } = p, c = teamGames(a, 4), top = hero(a, b);
    if (!c.ready) return top + wait("Reading both teams' schedules", 0, 0);
    if (c.err) return top + say("Couldn't load these schedules.", "Try again in a minute.");
    const all = c.games.filter((g) => g.opp.id === b.id);
    const met = all.filter((g) => g.state === "post" && isFinite(g.ms)), next = all.filter((g) => g.state === "pre").sort((x, y) => new Date(x.date) - new Date(y.date))[0], live = all.find((g) => g.state === "in");
    const w = met.filter((g) => g.res === "W").length, l = met.filter((g) => g.res === "L").length, d = met.length - w - l;
    const [hi, hw, hl] = w >= l ? [a, w, l] : [b, l, w];
    const lg = met[0];
    const big = !met.length ? `${esc(The(a))} and ${esc(the(b))} haven't met in the last five seasons.` : w === l ? `${esc(The(a))} and ${esc(the(b))} are even at <b>${w}–${l}${d ? `, with ${d} ${d === 1 ? "draw" : "draws"}` : ""}</b> over the last five seasons.` : `${esc(The(hi))} lead <b>${hw}–${hl}${d ? `, with ${d} ${d === 1 ? "draw" : "draws"}` : ""}</b> over the last five seasons.`;
    const sub = lg ? `Last meeting: ${esc(lg.res === "D" ? `a ${lg.ms}–${lg.os} draw` : `${lg.res === "W" ? a.short : b.short} won ${Math.max(lg.ms, lg.os)}–${Math.min(lg.ms, lg.os)}`)} on ${esc(day(lg.date, true))}.` : "";
    const tot = met.map((g) => g.ms + g.os);
    return top + say(big, sub)
      + (live || next ? `<h2 class="an-h">${live ? "Live now" : "Next meeting"}</h2><div class="gcards">${gameCard(a, live || next, a)}</div>` : "")
      + (met.length ? duel([a.short, b.short], [{ label: "Wins", v: [w, l] }, { label: "Average score", v: [mean(met.map((g) => g.ms)), mean(met.map((g) => g.os))] }]) + numBoxes([[f1(mean(tot)), "average total"], [f1(Math.max(...tot)), "highest total"], [f1(Math.min(...tot)), "lowest total"]]) + `<h2 class="an-h">Past meetings</h2><div class="gcards">${met.slice(0, 12).map((g) => gameCard(a, g, a)).join("")}</div>` : "");
  }
  function ansTeam(p) {
    const e = p.a, c = teamGames(e, 0), top = hero(e);
    if (!c.ready) return top + wait(`Reading the ${e.short} schedule`, 0, 0);
    if (c.err) return top + say(`Couldn't load the ${esc(e.short)}.`, "Try again in a minute.");
    const done = c.games.filter((g) => g.state === "post" && isFinite(g.ms)), live = c.games.find((g) => g.state === "in"), next = c.games.filter((g) => g.state === "pre").sort((x, y) => new Date(x.date) - new Date(y.date));
    const lg = done[0];
    const res = lg && `${lg.res === "W" ? "beat" : lg.res === "L" ? "lost to" : "drew with"} ${/^soccer/.test(e.path) ? "" : "the "}${lg.opp.name} ${lg.res === "L" ? `${lg.os}–${lg.ms}` : `${lg.ms}–${lg.os}`}`;
    const rec = c.team?.recordSummary;
    const hiInj = (S.injuriesFor(e.path)?.teams.find((t) => t.id === e.id)?.list || []).map((it) => ({ it, imp: S.injImpact(it, e.path) })).sort((x, y) => (y.imp?.score ?? 0) - (x.imp?.score ?? 0)).slice(0, 5);
    S.needInjuries(e.path);
    const injAll = S.injuriesFor(e.path)?.teams.find((t) => t.id === e.id)?.list || [];
    const injSec = hiInj.length ? `<h2 class="an-h">Injuries</h2><div class="card an-inj">${hiInj.map(({ it, imp }) => S.injRow(it, "", imp)).join("")}</div>` : "";
    if (p.status && S.injPending(e.path)) return top + wait("Checking the injury report", 0, 0);
    if (p.status && S.injuriesFor(e.path)) return top + say(injAll.length ? `${esc(The(e))} have <b>${injAll.length} ${injAll.length === 1 ? "player" : "players"}</b> on the injury report.` : `${esc(The(e))} have nobody on the injury report.`) + injSec + (next.length ? `<h2 class="an-h">Next</h2><div class="gcards">${next.slice(0, 3).map((g) => gameCard(e, g, e)).join("")}</div>` : "");
    return top + say(lg ? `${/^soccer/.test(e.path) ? "" : "The "}${esc(e.name)} ${esc(res)} on ${esc(day(lg.date))}.` : `The ${esc(e.name)} haven't played yet this season.`, [rec && `${esc(rec)} this season`, c.team?.standingSummary && esc(c.team.standingSummary)].filter(Boolean).join(", "))
      + (live ? `<h2 class="an-h">Live now</h2><div class="gcards">${gameCard(e, live, e)}</div>` : "")
      + (next.length ? `<h2 class="an-h">Next</h2><div class="gcards">${next.slice(0, 3).map((g) => gameCard(e, g, e)).join("")}</div>` : "")
      + (done.length ? `<h2 class="an-h">Recent</h2><div class="gcards">${done.slice(0, 6).map((g) => gameCard(e, g, e)).join("")}</div>` : "")
      + injSec + `<p><a class="btn btn-ghost btn-sm" href="${href(e)}">Full schedule and roster</a></p>`;
  }
  function ansLeaders(p) {
    const sp = sportOf(p.L), path = p.L.path, pr = propOf(FAMILIES[p.fam], p.key);
    const list = S.leaders(sp, path, [p.key, ...LEAD_SORT[p.fam][p.key]]);
    if (!list) return wait("Loading the leaders", 0, 0);
    if (!list.length) return say("No stats for that league yet this season.");
    const avg = /\.avg/.test(LEAD_SORT[p.fam][p.key][0]) && !/college/.test(path);
    const fmt = (v) => (num0(v) >= 1000 ? num0(v).toLocaleString() : v);
    const label = sp.leagues ? sp.leagues[p.L.li].label : sp.label;
    const L = list[0];
    return `<div class="an-hero"><a class="an-who" href="#player/${sp.key}/${p.L.li}/${L.id}">${face(L.name, L.src, L.logo, "face-hero")}<b>${esc(L.name)}</b><span>${esc([L.pos, L.team].filter(Boolean).join(" · "))}</span></a></div>`
      + say(`${esc(L.name)} leads ${sp.key === "soccer" ? "the " : "the "}${esc(label)} with <b>${esc(fmt(L.val))} ${esc(nm(pr))}${avg ? " a game" : ""}</b>.`)
      + `<div class="face-grid">${list.slice(0, 12).map((x, i) => `<a class="face-tile" href="#player/${sp.key}/${p.L.li}/${x.id}"><span class="tile-rank mono">${i + 1}</span>${face(x.name, x.src, x.logo, "face-xl")}<b>${esc(x.name)}</b><span class="face-sub">${esc([x.pos, x.team].filter(Boolean).join(" · "))}</span><span class="face-val"><b class="mono">${esc(fmt(x.val))}</b></span></a>`).join("")}</div>`;
  }

  // ---- UFC, tennis, golf, racing
  // a fighter's whole career in one request (ESPN's athlete page): every fight with its method, round and time.
  // undefined while it loads, null if it can't be had (then the league's recent results stand in)
  const FIGHT_URL = (e) => `https://site.web.api.espn.com/apis/common/v3/sports/${e.path}/athletes/${e.id}`;
  const howOf = (n) => (/sub/.test(n) ? "Sub" : /ko|tko/.test(n) ? "KO" : /decision/.test(n) ? "Dec" : "Other");
  function fightRows(e) {
    const c = loadQ(FIGHT_URL(e));
    if (!c.data) return c.err ? null : undefined;
    const d = c.data, a = d.athlete || {}, st = (k) => (a.statsSummary?.statistics || []).find((x) => x.name === k)?.displayValue;
    const rows = (d.events || []).map((k) => d.eventsMap?.[k]).filter((x) => x && x.status?.result?.name && /^[WLD]$/.test(x.gameResult || "") && new Date(x.gameDate) < Date.now())
      .map((x) => ({ date: x.gameDate, v: x.gameResult === "W" ? 1 : x.gameResult === "L" ? 0 : null, label: x.opponent?.displayName || "", oid: String(x.opponent?.id || ""), oflag: "",
        how: howOf(x.status.result.name), method: x.status.result.shortDisplayName || x.status.result.displayName || "", round: x.status.period, time: x.status.displayClock || "", title: !!x.titleFight, event: x.name || "" }))
      .sort((x, y) => new Date(y.date) - new Date(x.date));
    if (rows.length) rows[0].record = st("wins-losses-draws");
    return { rows, full: true, name: a.displayName || "", flag: a.flag?.href || "", info: { record: st("wins-losses-draws"), ko: st("tkos-tkoLosses"), sub: st("submissions-submissionLosses"), style: (a.displayFightingStyle || "").replace(/,/g, ", "), reach: a.displayReach || "", height: a.displayHeight || "", age: a.age, stance: a.stance?.text || "", nick: a.nickname || "" } };
  }
  const soloRows = (e) => {
    if (sportOf(e).kind === "fight") { const h = fightRows(e); if (h === undefined) return null; if (h && h.rows.length) return h; }
    const all = S.results(sportOf(e), e.path); return all ? all.find((x) => x.id === e.id) || { rows: [] } : null;
  };
  const wlOf = (rows) => [rows.filter((r) => r.v === 1).length, rows.filter((r) => r.v === 0).length];
  const recOf = (rows) => { const [w, l] = wlOf(rows), d = rows.filter((r) => r.v == null).length; return `${w}–${l}${d ? `–${d}` : ""}`; };
  // how a fighter wins and loses: the numbers that matter for method and distance bets
  function fightNums(rows) {
    const w = rows.filter((r) => r.v === 1), l = rows.filter((r) => r.v === 0), c = (list, h) => list.filter((r) => r.how === h).length;
    return { ko: c(w, "KO"), sub: c(w, "Sub"), dec: c(w, "Dec"), koL: c(l, "KO"), subL: c(l, "Sub"), decL: c(l, "Dec"), dist: rows.filter((r) => r.how === "Dec").length, n: rows.length, w: w.length, l: l.length,
      finish: w.length ? (c(w, "KO") + c(w, "Sub")) / w.length : 0, r1: w.filter((r) => r.how !== "Dec" && r.round === 1).length };
  }
  const isField = (e) => sportOf(e).kind === "field";
  const soloList = (e, rows, n = 15) => `<div class="card an-results">${rows.slice(0, n).map((r) => `<div class="an-res"><span class="muted">${esc(day(r.date, true))}</span><span class="an-resn">${r.oid ? face(r.label, headshot(e.path, r.oid), r.oflag, "face-sm") : ""}<span>${esc(r.label)}${r.method ? `<small class="an-how">${esc(r.method)}${r.how !== "Dec" && r.round ? `, R${r.round} ${esc(r.time)}` : ""}${r.title ? " · Title fight" : ""}</small>` : ""}</span></span>${isField(e) ? `<b class="mono">${r.v}${["th", "st", "nd", "rd"][r.v % 100 > 10 && r.v % 100 < 14 ? 0 : r.v % 10] || "th"}</b>` : `<b class="res res-${r.v === 1 ? "W" : r.v === 0 ? "L" : "D"}">${r.v === 1 ? "Won" : r.v === 0 ? "Lost" : "Draw"}</b>`}</div>`).join("")}</div>`;
  function soloHTML(e) {
    const me = soloRows(e), top = hero(e);
    if (!me) return top + wait("Reading recent results", 0, 0);
    if (!me.rows.length) return top + say(`No recent results for ${esc(e.name)}.`);
    const R = me.rows, v = R.map((r) => r.v), l5 = v.slice(0, 5), l10 = v.slice(0, 10), rec = (x) => `${x.filter((y) => y === 1).length}–${x.filter((y) => y === 0).length}`;
    if (me.full) {   // UFC: the career, how they win, how they lose
      const t = R.slice(0, 10), N = fightNums(t), I = me.info, pc = (x) => Math.round(x * 100) + "%";
      const facts = [I.nick && `"${I.nick}"`, I.style, I.height, I.reach && `${I.reach} reach`, I.age && `${I.age} years old`].filter(Boolean).join(" · ");
      return top + say(`${esc(e.name)} is <b>${recOf(R.slice(0, 5))}</b> in the last ${Math.min(5, R.length)} fights and <b>${recOf(t)}</b> in the last ${t.length}.`, `${I.record ? `Career record ${esc(I.record)}. ` : ""}${esc(facts)}`)
        + numBoxes([[recOf(t), `last ${t.length} fights`], [`${N.ko}–${N.sub}–${N.dec}`, "wins by KO, sub, decision"], [N.w ? pc(N.finish) : "–", "of wins are finishes"], [`${N.dist}/${t.length}`, "went the distance"], [`${N.koL + N.subL}`, `times finished, last ${t.length}`]])
        + `<h2 class="an-h">Every fight <span class="muted small">${R.length} on record</span></h2>` + soloList(e, R, 40);
    }
    return top + (isField(e)
      ? say(`${esc(e.name)} has an average finish of <b>${f1(mean(l5))}</b> over the last ${l5.length} events.`) + numBoxes([[f1(mean(l10)), `average finish, last ${l10.length}`], [String(v.filter((x) => x === 1).length), "wins"], [String(v.filter((x) => x <= 10).length), `top 10s in ${v.length} events`]])
      : say(`${esc(e.name)} is <b>${rec(l5)}</b> in the last ${l5.length} ${sportOf(e).kind === "fight" ? "fights" : "matches"}.`, R[0].record ? `Career record ${esc(R[0].record)}.` : "") + numBoxes([[rec(l10), `last ${l10.length}`], [rec(v), `since ${day(R[R.length - 1].date, true)}`]]))
      + `<h2 class="an-h">Results</h2>` + soloList(e, R);
  }
  function ansSolos(p) {
    const { a, b } = p, ra = soloRows(a), rb = soloRows(b), top = hero(a, b);
    if (!ra || !rb) return top + wait("Reading recent results", 0, 0);
    if (!ra.rows.length || !rb.rows.length) { const [w, r, x] = ra.rows.length ? [a, ra, b] : [b, rb, a]; return top + say(`No recent results for ${esc(x.name)}.`) + (r.rows.length ? `<h2 class="an-h">${esc(w.name)}</h2>${soloList(w, r.rows)}` : ""); }
    const met = ra.rows.filter((r) => r.oid === b.id), f = isField(a), n = 10;
    const A = ra.rows.slice(0, n).map((r) => r.v), B = rb.rows.slice(0, n).map((r) => r.v), wins = (x) => x.filter((y) => y === 1).length, losses = (x) => x.filter((y) => y === 0).length;
    const rate = (x) => (wins(x) + losses(x) ? (wins(x) / (wins(x) + losses(x))) * 100 : 0);
    const big = f ? `${esc(a.name)} averages a finish of <b>${f1(mean(A))}</b> to ${esc(poss(b.name))} <b>${f1(mean(B))}</b> over recent events.` : met.length ? `${esc(a.name)} is <b>${recOf(met)}</b> against ${esc(b.name)}.` : `${esc(a.name)} is <b>${recOf(ra.rows.slice(0, n))}</b> in the last ${A.length}. ${esc(b.name)} is <b>${recOf(rb.rows.slice(0, n))}</b> in the last ${B.length}.`;
    const full = ra.full && rb.full, na = full && fightNums(ra.rows.slice(0, n)), nb = full && fightNums(rb.rows.slice(0, n));
    const rows = f ? [{ label: `Average finish, last ${n}`, low: true, v: [mean(A), mean(B)] }, { label: "Best finish", low: true, v: [Math.min(...A), Math.min(...B)] }, { label: "Top 10s", v: [A.filter((x) => x <= 10).length, B.filter((x) => x <= 10).length] }]
      : [{ label: `Wins, last ${n}`, v: [wins(A), wins(B)] }, { label: "Win rate %", v: [rate(A), rate(B)] },
        ...(full ? [{ label: "Wins by KO/TKO", v: [na.ko, nb.ko] }, { label: "Wins by submission", v: [na.sub, nb.sub] }, { label: "Wins by decision", v: [na.dec, nb.dec] },
          { label: "Finish rate of wins %", v: [na.finish * 100, nb.finish * 100] }, { label: "Went the distance", v: [na.dist, nb.dist], none: true }, { label: "Times finished", low: true, v: [na.koL + na.subL, nb.koL + nb.subL] }] : [])];
    const info = full ? `<div class="an-two an-facts">${[[a, ra], [b, rb]].map(([e, r]) => `<div class="card"><b>${esc(e.name)}</b><span>${esc([r.info.record && `${r.info.record} career`, r.info.style, r.info.height, r.info.reach && `${r.info.reach} reach`, r.info.age && `age ${r.info.age}`, r.info.stance].filter(Boolean).join(" · "))}</span></div>`).join("")}</div>` : "";
    return top + say(big, f || met.length ? "" : full ? "They haven't fought each other." : "They haven't met in the results on file.")
      + info + duel([a.short, b.short], rows)
      + `<div class="an-two"><div><h2 class="an-h">${esc(a.name)}</h2>${soloList(a, ra.rows, full ? 10 : 8)}</div><div><h2 class="an-h">${esc(b.name)}</h2>${soloList(b, rb.rows, full ? 10 : 8)}</div></div>`;
  }

  // ------------------------------------------------------------ example questions (the home page shows these)
  const nba = (id) => headshot("basketball/nba", id), T = (l, a) => `https://a.espncdn.com/i/teamlogos/${l}/500/${a}.png`;
  const EX = [
    ["What are Steph Curry's stats against the Lakers?", "Player vs team", [["f", nba(3975)], ["t", T("nba", "lal")]]],
    ["How do Curry and Kyrie look against each other?", "Player vs player", [["f", nba(3975)], ["f", nba(6442)]]],
    ["Mahomes passing yards last 10 games", "Recent games", [["f", headshot("football/nfl", 3139477)]]],
    ["How often does Jokic go over 9.5 assists?", "Check a line", [["f", nba(3112335)]]],
    ["Chiefs vs Bills", "Team vs team", [["t", T("nfl", "kc")], ["t", T("nfl", "buf")]]],
    ["Who leads the NBA in points?", "League leaders", [["t", "https://a.espncdn.com/i/teamlogos/leagues/500/nba.png"]]],
  ];
  const exHTML = () => `<div class="ex-grid">${EX.map(([q, k, pics]) => `<a class="ex card" href="${askHref(q)}"><span class="ex-pics">${pics.map(([t, u]) => (t === "t" ? `<span class="face face-logo face-lg"><span class="face-img"><img src="${esc(u)}" alt=""></span></span>` : face("", u, "", "face-lg"))).join("")}</span><span class="ex-t"><em>${esc(k)}</em><b>${esc(q)}</b></span></a>`).join("")}</div>`;
  const exChipsHTML = () => `<div class="ex-bar"><span class="ex-bar-k">Try asking</span><div class="ex-chips">${[EX[0], EX[3], EX[4]].map(([q, , pics]) => `<a class="ex-chip" href="${askHref(q)}"><span class="ex-chip-pics">${pics.slice(0, 2).map(([t, u]) => `<img src="${esc(u)}" alt=""${t === "t" ? ' class="ex-logo"' : ""}>`).join("")}</span><span>${esc(q)}</span></a>`).join("")}</div></div>`;

  // ------------------------------------------------------------ ask page
  const asks = {}, arts = {};
  const ask = { q: "" };
  function storiesFor(q) {
    const k = plain(q);
    if (!k) return [];
    if (arts[k]) return arts[k].list;
    const c = (arts[k] = { list: null });
    enqueue(() => getJSON(`https://site.web.api.espn.com/apis/search/v2?type=article&limit=12&query=${encodeURIComponent(q)}`))
      .then((d) => { c.list = (d.results || []).filter((r) => r.type === "article").flatMap((r) => r.contents || []).filter((x) => !x.isPremium).map((x) => ({ id: x.id, headline: x.displayName, published: x.date, description: x.description || "", img: x.images?.[0]?.url, tag: /recap|preview/.test(x.type) ? cap(x.type) : "" })); }, () => { c.list = []; }).finally(redraw);
    return null;
  }
  const storyCard = (s) => `<a class="story card" href="#story/${esc(s.id)}">${s.img ? `<img src="${esc(s.img)}" alt="" loading="lazy">` : `<span class="story-no"></span>`}<span class="story-t">${s.tag ? `<em>${esc(s.tag)}</em>` : ""}<b>${esc(s.headline)}</b><span class="muted small">${esc(S.ago(s.published))}</span></span></a>`;
  function renderAsk() {
    const el = $("#askView"), key = ask.q.trim().toLowerCase();
    if (!key) { el.innerHTML = exHTML(); return; }
    let p = asks[key];
    if (!p) {
      p = asks[key] = { busy: true, raw: ask.q };
      interpret(ask.q).then((r) => Object.assign(p, r), () => { p.type = "err"; delete asks[key]; }).finally(() => { p.busy = false; redraw(); });
    }
    let body;
    if (p.busy) body = wait("Looking that up", 0, 0);
    else if (p.type === "err") body = say("Couldn't reach the stats right now.", "Check your connection and search again.");
    else if (p.type === "vsteam") body = ansVsTeam(p);
    else if (p.type === "players") body = ansPlayers(p);
    else if (p.type === "teams") body = ansTeams(p);
    else if (p.type === "player") body = ansPlayer(p);
    else if (p.type === "team") body = ansTeam(p);
    else if (p.type === "leaders") body = ansLeaders(p);
    else if (p.type === "apart") body = hero(p.a, p.b, "and") + say(`${esc(p.a.name)} and ${esc(p.b.name)} play in different leagues.`, "Tap either one for stats.");
    else if (p.type === "league") { const s = sportOf(p.L); body = `<a class="an-who an-lg" href="#${s.key}${s.leagues ? "/" + p.L.li : ""}"><span class="face face-logo face-hero"><span class="face-img"><img src="${esc(s.logo)}" alt=""></span></span><b>${esc(s.leagues ? s.leagues[p.L.li].label : s.label)}</b><span>Games, players, teams and news</span></a>`; }
    else body = "";
    const names = p.a ? [p.a.name, p.b?.kind === "team" || p.type === "players" || p.type === "teams" ? p.b?.name : ""].filter(Boolean) : [];
    const st = p.busy || p.type === "err" ? [] : storiesFor(names.length ? names.join(" ") : (p.parts || []).join(" ") || p.raw);
    const more = st?.length ? `<h2 class="an-h">Stories and recaps</h2><div class="stories">${st.slice(0, 6).map(storyCard).join("")}</div>` : "";
    if (p.missing?.length) body = `<p class="an-miss">No active player or team matches "${esc(p.missing.join('" or "'))}". Retired players aren't covered.</p>` + body;
    if (p.type === "none") body += (p.missing?.length ? "" : say("Try naming a player, a team or a stat.")) + (more ? more : "") + `<h2 class="an-h">Ask it like this</h2>${exHTML()}`;
    const also = p.also?.length ? `<div class="an-also"><span class="muted small">Or did you mean</span>${p.also.map((x) => `<a href="${href(x)}">${pic(x, "face-sm")}${esc(x.name)} <span class="muted">${esc(x.kind === "team" ? sportOf(x).label : x.label || sportOf(x).label)}</span></a>`).join("")}</div>` : "";
    const y = el.querySelector(".log-wrap")?.scrollLeft;
    el.innerHTML = body + also + (p.type === "none" ? "" : more);
    if (y) el.querySelector(".log-wrap").scrollLeft = y;
  }

  // ------------------------------------------------------------ game page
  const game = { sk: "", li: 0, id: "", box: 0, tab: "", stat: "", info: false };
  const gcache = {};
  let gTimer;
  const pathOf = (sk, li) => { const s = window.sportByKey(sk); return s.leagues ? s.leagues[li].path : s.path; };
  function loadGame(force) {
    const url = `${API}${pathOf(game.sk, game.li)}/summary?event=${game.id}`;
    let c = gcache[url];
    if (c && !force) return c;
    c = gcache[url] = { data: c?.data || null };
    c.p = getJSON(url).then((d) => { c.data = d; }, () => { c.err = !c.data; }).finally(() => redraw());
    return c;
  }
  const PERIOD = { basketball: (n, c) => (c ? (n <= 2 ? `H${n}` : `OT${n - 2 > 1 ? n - 2 : ""}`) : n <= 4 ? `Q${n}` : `OT${n - 4 > 1 ? n - 4 : ""}`), football: (n) => (n <= 4 ? `Q${n}` : "OT"), hockey: (n) => (n <= 3 ? `P${n}` : n === 4 ? "OT" : "SO"), baseball: (n) => String(n), soccer: (n) => (n <= 2 ? `H${n}` : "ET") };
  const ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
  const TEAM_STATS = {
    basketball: [["fieldGoalPct", "Field goal %"], ["threePointFieldGoalPct", "Three-point %"], ["freeThrowPct", "Free throw %"], ["totalRebounds", "Rebounds"], ["assists", "Assists"], ["turnovers", "Turnovers", 1], ["pointsInPaint", "Points in the paint"], ["fastBreakPoints", "Fast break points"]],
    football: [["totalYards", "Total yards"], ["netPassingYards", "Passing yards"], ["rushingYards", "Rushing yards"], ["firstDowns", "First downs"], ["thirdDownEff", "Third downs"], ["turnovers", "Turnovers", 1], ["possessionTime", "Possession"]],
    hockey: [["shotsTotal", "Shots"], ["powerPlayGoals", "Power play goals"], ["hits", "Hits"], ["blockedShots", "Blocked shots"], ["faceoffPercent", "Faceoff win %"], ["giveaways", "Giveaways", 1]],
    baseball: [["hits", "Hits"], ["homeRuns", "Home runs"], ["strikeouts", "Strikeouts at bat", 1], ["walks", "Walks"], ["runnersLeftOnBase", "Left on base", 1], ["stolenBases", "Stolen bases"]],
    soccer: [["possessionPct", "Possession %"], ["totalShots", "Shots"], ["shotsOnTarget", "Shots on target"], ["wonCorners", "Corners"], ["foulsCommitted", "Fouls", 1], ["saves", "Saves"]],
  };
  function teamStat(d, tid, key) {
    const t = (d.boxscore?.teams || []).find((x) => String(x.team?.id) === tid);
    const flat = (t?.statistics || []).flatMap((s) => (s.stats ? (s.name === "batting" ? s.stats : []) : [s]));
    return flat.find((s) => s.name === key)?.displayValue;
  }
  // each team's leader line, from the summary's leaders
  function leadersOf(d, tid) {
    const t = (d.leaders || []).find((x) => String(x.team?.id) === tid);
    return (t?.leaders || []).map((c) => ({ cat: c.displayName || c.name, a: c.leaders?.[0]?.athlete, v: c.leaders?.[0]?.displayValue, main: c.leaders?.[0]?.mainStat?.value })).filter((x) => x.a && x.v);
  }
  function recap(d, g, fam, college) {
    const [A, H] = g.teams, W = A.score > H.score ? A : H.score > A.score ? H : null, L = W === A ? H : A;
    const s = [], venue = d.gameInfo?.venue?.fullName;
    const nick = (t) => t.name, T = fam === "soccer" ? "" : "The ", t_ = T.toLowerCase();
    if (!W) s.push(`${T}${nick(A)} and ${nick(H)} drew ${A.score}–${H.score}${venue ? ` at ${venue}` : ""}.`);
    else s.push(`${T}${nick(W)} beat ${t_}${nick(L)} ${W.score}–${L.score}${venue ? ` at ${venue}` : ""} on ${new Date(g.date).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}.`);
    const n = (t) => t.lines.map((x) => num0(x));
    if (W && n(W).length >= 2) {
      const w = n(W), l = n(L), per = { baseball: "inning", hockey: "period", soccer: "half", basketball: college ? "half" : "quarter", football: "quarter" }[fam];
      const half = { baseball: 6, hockey: 2, soccer: 1 }[fam] || (college && fam === "basketball" ? 1 : 2);
      const sum = (x) => x.slice(0, half).reduce((p, q) => p + q, 0);
      const at = { baseball: "after six innings", hockey: "after two periods" }[fam] || "at halftime";
      if (w.length > half) s.push(sum(w) < sum(l) ? `They came back from ${sum(l)}–${sum(w)} down ${at}.` : sum(w) > sum(l) ? `They led ${sum(w)}–${sum(l)} ${at}.` : `It was tied ${sum(w)}–${sum(l)} ${at}.`);
      const i = w.map((x, k) => x - l[k]).reduce((m, x, k, arr) => (x > arr[m] ? k : m), 0);
      if (ORD[i + 1] && w[i] - l[i] >= { basketball: 6, football: 7, hockey: 2, baseball: 3, soccer: 9 }[fam]) s.push(`Their best stretch was the ${ORD[i + 1]} ${per}, ${w[i]}–${l[i]}.`);
    }
    const top = Object.values(g.players).filter((p) => p.dnp === false);
    const fv = (p, k) => p.vals[k] || 0;
    const and = (b) => (b.length > 1 ? `${b.slice(0, -1).join(", ")} and ${b[b.length - 1]}` : b[0]);
    const pl = (v, w) => `${v} ${w}${v === 1 ? "" : "s"}`;
    [W, W ? L : null].filter(Boolean).forEach((t) => {
      const mine = top.filter((p) => p.teamId === t.id);
      if (!mine.length) return;
      const by = (fn) => mine.slice().sort((x, y) => fn(y) - fn(x))[0];
      const lead = t === W ? "led" : `led ${t_}${t.name} with`;
      if (fam === "basketball") { const p = by((x) => fv(x, "stats.points")); s.push(`${p.name} ${t === W ? "led the way with" : lead} ${and([pl(fv(p, "stats.points"), "point"), pl(fv(p, "stats.rebounds"), "rebound"), pl(fv(p, "stats.assists"), "assist")])}.`); }
      if (fam === "football") {
        const q = by((x) => fv(x, "passing.passingYards")), r = by((x) => fv(x, "rushing.rushingYards")), c = by((x) => fv(x, "receiving.receivingYards"));
        const b = [];
        if (fv(q, "passing.passingYards") > 0) b.push(`${q.name} threw for ${fv(q, "passing.passingYards")} yards${fv(q, "passing.passingTouchdowns") ? ` and ${pl(fv(q, "passing.passingTouchdowns"), "touchdown")}` : ""}`);
        if (fv(r, "rushing.rushingYards") > 0) b.push(`${r.name} ran for ${fv(r, "rushing.rushingYards")}`);
        if (fv(c, "receiving.receivingYards") > 0) b.push(`${c.name} had ${fv(c, "receiving.receivingYards")} receiving`);
        if (b.length) s.push(`For ${t_}${t.name}, ${and(b)}.`);
      }
      if (fam === "hockey" || fam === "soccer") { const k = fam === "hockey" ? "skater.goals" : "soccer.totalGoals"; const sc = mine.filter((p) => fv(p, k) > 0).sort((x, y) => fv(y, k) - fv(x, k)); if (sc.length) s.push(`${and(sc.slice(0, 4).map((p) => p.name + (fv(p, k) > 1 ? ` (${fv(p, k)})` : "")))} scored for ${t_}${t.name}.`); }
      if (fam === "baseball") { const h = by((x) => fv(x, "batting.RBIs") * 3 + fv(x, "batting.hits") + fv(x, "batting.homeRuns") * 2), k = by((x) => fv(x, "pitching.outs")); const b = []; if (fv(h, "batting.hits")) b.push(`${h.name} had ${pl(fv(h, "batting.hits"), "hit")} and ${pl(fv(h, "batting.RBIs"), "RBI").replace("RBIs", "RBIs")}`); if (fv(k, "pitching.outs")) b.push(`${k.name} struck out ${fv(k, "pitching.strikeouts")}`); if (b.length) s.push(`For ${t_}${t.name}, ${and(b)}.`); }
    });
    return s;
  }
  function betResult(g) {   // how the DraftKings lines came out
    const o = g.odds, [A, H] = g.teams, out = [];
    if (!o) return out;
    const sp = o.sp?.[H.id];
    if (sp) { const m = H.score + sp.line - A.score; out.push(["Spread", m === 0 ? "Push" : m > 0 ? `${H.abbr} ${fmtLine(sp.line)}` : `${A.abbr} ${fmtLine(-sp.line)}`, m === 0 ? "landed on the number" : "covered"]); }
    if (o.total) { const t = A.score + H.score; out.push(["Total", `${t > o.total.line ? "Over" : t < o.total.line ? "Under" : "Push"} ${o.total.line}`, `${t} scored`]); }
    const W = A.score > H.score ? A : H.score > A.score ? H : null;
    if (W && o.ml?.[W.id] != null) out.push(["Moneyline", `${W.abbr} ${fmtOdds(o.ml[W.id])}`, "won"]);
    return out;
  }
  function boxHTMLFor(d, g, fam, tid) {
    const p = (a) => `<a class="bx-p" href="#player/${game.sk}/${game.li}/${a.id}">${face(a.name, a.src, "", "face-sm")}<span>${esc(a.name)}</span></a>`;
    if (fam === "soccer") {
      const cells = FAMILIES.soccer.cells.soccer, rows = Object.values(g.players).filter((x) => x.teamId === tid && x.dnp === false);
      if (!rows.length) return "";
      return `<div class="card log-card"><div class="log-wrap"><table class="log box"><thead><tr><th>Player</th>${cells.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>${rows.map((x) => `<tr><td>${p({ id: x.id, name: x.name, src: x.headshot })}</td>${cells.map(([k]) => `<td class="mono">${x.vals["soccer." + k] ?? 0}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
    }
    const tp = (d.boxscore?.players || []).find((x) => String(x.team?.id) === tid);
    const hk = fam === "hockey" ? FAMILIES.hockey.cells : null;
    return (tp?.statistics || []).filter((c) => (c.athletes || []).some((a) => a.stats?.length)).filter((c) => !hk || c.name !== "skaters" || !tp.statistics.some((x) => x.name === "forwards" && x.athletes?.length)).map((c) => {
      const keys = c.keys || c.names || [], labels = c.labels || c.names || keys;
      let idx = keys.map((_, i) => i);
      if (hk) { const want = c.name === "goalies" ? hk.goalies : hk.skater; idx = want.map(([k]) => keys.indexOf(k)).filter((i) => i >= 0); }
      const name = { passing: "Passing", rushing: "Rushing", receiving: "Receiving", fumbles: "Fumbles", defensive: "Defense", interceptions: "Interceptions", kickReturns: "Kick returns", puntReturns: "Punt returns", kicking: "Kicking", punting: "Punting", forwards: "Forwards", defenses: "Defense", goalies: "Goalies", skaters: "Skaters" }[c.name] || (fam === "baseball" ? (keys.includes("fullInnings.partInnings") ? "Pitching" : "Batting") : "");
      return `${name ? `<h3 class="bx-h">${name}</h3>` : ""}<div class="card log-card"><div class="log-wrap"><table class="log box"><thead><tr><th>Player</th>${idx.map((i) => `<th>${esc(labels[i])}</th>`).join("")}</tr></thead><tbody>${c.athletes.filter((a) => a.stats?.length).map((a) => `<tr><td>${p({ id: a.athlete.id, name: a.athlete.shortName || a.athlete.displayName, src: a.athlete.headshot?.href || "" })}</td>${idx.map((i) => `<td class="mono">${esc(a.stats[i] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
    }).join("");
  }
  // ---- Matchup tab: the checklist for picking a side
  const EDGE_ROWS = {
    basketball: [["Net rating", (x) => x.net, 0, "points better than opponents per 100 possessions"], ["Offense per 100", (x) => x.off], ["Defense per 100", (x) => x.def, 1], ["Pace", (x) => x.pace, 2]],
    football: [["Net yards a play", (x) => x.net, 0], ["Offense, yards a play", (x) => x.off], ["Defense, yards a play", (x) => x.def, 1], ["Point margin", (x) => x.margin]],
    hockey: [["Goal margin", (x) => x.rate], ["Share of shots %", (x) => x.shots], ["Power play %", (x) => x.pp], ["Penalty kill %", (x) => x.pk]],
    baseball: [["Run margin", (x) => x.rate], ["Runs a game", (x) => x.for], ["Team ERA", (x) => x.era, 1], ["Team OPS", (x) => x.ops]],
    soccer: [["Goal margin", (x) => x.rate], ["Goals a game", (x) => x.for], ["Goals allowed", (x) => x.against, 1]],
  };
  const ent = (t) => ({ sk: game.sk, li: game.li, path: pathOf(game.sk, game.li), kind: "team", id: t.id, name: t.name, short: t.name, abbr: t.abbr, img: t.logo });
  // plain-words guide to the plus and minus signs, using this game's own numbers
  function infoHTML(A, H, line, o) {
    const pts = (n) => `${n} ${n === 1 ? "point" : "points"}`, row = (t, head, text) => `<li>${t ? `<img src="${esc(t.logo)}" alt="">` : ""}<span><b>${esc(head)}</b>${esc(text)}</span></li>`;
    let rows = "";
    if (line) {
      const F = line < 0 ? H : A, D = F === H ? A : H, n = Math.abs(line), half = n % 1 !== 0, lo = Math.floor(n);
      rows += row(F, `${F.abbr} -${n}`, `Minus means the favorite. A bet on the ${F.name} wins if they win by ${half ? `${lo + 1} or more` : `more than ${n}`}.${half ? "" : ` Win by exactly ${n} and you get your money back.`}`);
      rows += row(D, `${D.abbr} +${n}`, `Plus means the underdog. A bet on the ${D.name} wins if they win the game${lo < 1 ? "" : half ? `, or lose by ${lo} or fewer` : `, or lose by less than ${n}`}.`);
    } else rows += row(null, "Even", "Neither team is favored, so you're just picking the winner.");
    const ml = [A, H].map((t) => ({ t, v: o?.ml?.[t.id] })).filter((x) => x.v != null), neg = ml.find((x) => x.v < 0), pos = ml.find((x) => x.v > 0);
    if (neg) rows += row(neg.t, `${neg.t.abbr} ${neg.v} to win`, `A minus price is what you bet to win $100. Here you'd risk $${-neg.v}.`);
    if (pos) rows += row(pos.t, `${pos.t.abbr} +${pos.v} to win`, `A plus price is what you win on a $100 bet. Here that's $${pos.v}.`);
    return `<div class="our-guide" id="ourInfo"><ul>${rows}</ul><p><b>Our number</b> is how many points we think the favorite should win by, from how well each team plays, rest, home advantage and injuries. <b>DraftKings</b> is the line you can bet. If they're close, the line looks fair. If they're far apart, it's worth a closer look, but it isn't a sure thing.</p></div>`;
  }
  function matchupHTML(d, g, ev, path, fam) {
    const f1 = (v) => String(+(+v).toFixed(1));   // points and spreads: one decimal, always
    const [A, H] = g.teams, T = E.table(path), ca = teamGames(ent(A), 0), ch = teamGames(ent(H), 0);
    S.needInjuries(path);
    if (T === null || !ca.ready || !ch.ready) return wait("Comparing the teams", 0, 0);
    const sa = { ...ca, spot: E.spot(ca, g.date, fam, false) }, sh = { ...ch, spot: E.spot(ch, g.date, fam, true) };
    const inj = { a: E.injuries(path, A.id, T), h: E.injuries(path, H.id, T) };
    const o = g.odds, neutral = !!d.header.competitions[0].neutralSite, N = T && !inj.a.wait && !inj.h.wait && E.number(path, T, A, H, sa, sh, inj, neutral);
    const ta = T && T.by[A.id], th = T && T.by[H.id];
    // --- our number against the line
    const line = o?.sp?.[H.id]?.line, logo = (t) => `<img src="${esc(t.logo)}" alt="">`, fav = (m) => (Math.abs(m) < 0.25 ? `${logo(A)}${logo(H)}Even` : `${logo(m > 0 ? H : A)}${esc((m > 0 ? H : A).abbr)} -${f1(Math.abs(m))}`);
    let top = "";
    if (N) {
      const gap = line != null ? N.home + line : null;   // positive: the home side is getting the better of it
      const side = gap > 0 ? H : A, sideLine = gap > 0 ? line : -line;
      const read = gap == null ? "" : Math.abs(gap) < N.gap ? `That's ${f1(Math.abs(gap))} ${Math.abs(gap) === 1 ? "point" : "points"} apart, too close to call an edge.` : `That's ${f1(Math.abs(gap))} points apart, which leans ${side.abbr} ${fmtLine(sideLine)}. A gap this size can also mean the market knows something, so check the injuries below.`;
      top = `<div class="card our"><div class="our-nums"><span><em>Our number</em><b class="mono">${fav(N.home)}</b></span>${line != null ? `<span><em>DraftKings</em><b class="mono">${fav(-line)}</b></span>` : ""}</div>
        <button type="button" class="link-btn our-info" data-ginfo aria-expanded="${!!game.info}" aria-controls="ourInfo">What does this mean?</button>
        ${game.info ? infoHTML(A, H, line, o) : ""}
        ${read ? `<p>${esc(read)}</p>` : ""}
        <ul class="our-parts">${N.parts.map(([k, v]) => `<li><span>${esc(k)}</span><b class="mono">${Math.abs(v) < 0.05 ? "0" : `${logo(v > 0 ? H : A)}${esc((v > 0 ? H : A).abbr)} +${f1(Math.abs(v))}`}</b></li>`).join("")}</ul></div>`;
    }
    const pj = num0(d.predictor?.homeTeam?.gameProjection), fr = fam === "soccer" ? null : E.fair(o?.ml?.[H.id], o?.ml?.[A.id]);
    const ht = pj >= 50 ? H : A, hp = pj >= 50 ? pj : 100 - pj;
    const chance = pj && fr != null ? `<p class="our-win">ESPN's model gives ${esc(ht.abbr)} a <b>${Math.round(hp)}%</b> chance to win. The moneyline implies <b>${Math.round((ht === H ? fr : 1 - fr) * 100)}%</b>.</p>`
      : fr != null ? `<p class="our-win">The moneyline implies ${esc(fr >= 0.5 ? H.abbr : A.abbr)} wins <b>${Math.round(Math.max(fr, 1 - fr) * 100)}%</b> of the time.</p>` : "";
    // --- side by side, with the better side marked
    let na = 0, nh = 0;
    const row = (label, a, h, av, hv, low, sub) => {
      const w = low === 2 || av == null || hv == null || f1(av) === f1(hv) ? 0 : (low ? av < hv : av > hv) ? -1 : 1;
      if (w < 0) na++; if (w > 0) nh++;
      return `<div class="eg-row"><span class="${w < 0 ? "best" : ""}"><b class="mono">${a}</b>${sub?.[0] ? `<small>${sub[0]}</small>` : ""}</span><em>${esc(label)}</em><span class="${w > 0 ? "best" : ""}"><b class="mono">${h}</b>${sub?.[1] ? `<small>${sub[1]}</small>` : ""}</span></div>`;
    };
    const rows = [];
    if (ta && th) (EDGE_ROWS[fam] || []).forEach(([l, fn, low]) => {
      const a = fn(ta), h = fn(th);
      if (!isFinite(a) || !isFinite(h)) return;
      const dd = fam === "baseball" && /OPS/.test(l) ? 3 : fam === "football" && /play/.test(l) ? 1 : 1, v = (x) => (/margin|^Net/i.test(l) ? E.sgn(x) : String(+x.toFixed(dd)));
      const rk = (id) => `${E.ord(E.rankOf(T, fn, id, low === 1))} of ${T.n}`;
      rows.push(row(l, v(a), v(h), +a.toFixed(dd), +h.toFixed(dd), low, [rk(A.id), rk(H.id)]));
    });
    if (T && ta && th) { const a = E.strength(T, A.id, sa), h = E.strength(T, H.id, sh); if (a && h) rows.push(row("Schedule faced", E.sgn(a.sos), E.sgn(h.sos), a.sos, h.sos, 0)); }
    const l10 = (s) => { const r = s.spot.form; return { w: r.filter((x) => x.res === "W").length, t: r.length, txt: r.length ? (fam === "soccer" ? ["W", "D", "L"] : ["W", "L"]).map((k) => r.filter((x) => (fam === "soccer" ? x.res : x.res === "W" ? "W" : "L") === k).length).join("–") : "–" }; };
    const fa = l10(sa), fh = l10(sh);
    if (fa.t && fh.t) rows.push(row(fam === "soccer" ? "Last 10, W–D–L" : "Last 10", fa.txt, fh.txt, fa.w / fa.t, fh.w / fh.t));
    if (sa.spot.rest != null && sh.spot.rest != null && Math.max(sa.spot.rest, sh.spot.rest) < 25) rows.push(row("Days of rest", sa.spot.rest, sh.spot.rest, Math.min(sa.spot.rest, 4), Math.min(sh.spot.rest, 4)));
    if (/basketball|football/.test(fam) && S.injuriesFor(path)) { const r = (x) => +x.pts.toFixed(1), near = Math.abs(inj.a.pts - inj.h.pts) < 0.25; rows.push(row("Points lost to injury", r(inj.a), r(inj.h), near ? 0 : r(inj.a), near ? 0 : r(inj.h), 1)); }
    const lead = na === nh ? "Even" : na > nh ? `${A.name} better in ${na} of ${na + nh}` : `${H.name} better in ${nh} of ${na + nh}`;
    const side = rows.length ? `<div class="an-hrow"><h2 class="an-h">Side by side</h2><span class="muted">${esc(lead)}</span></div><div class="card eg"><div class="eg-row eg-head"><span><img src="${esc(A.logo)}" alt="${esc(A.abbr)}"></span><em></em><span><img src="${esc(H.logo)}" alt="${esc(H.abbr)}"></span></div>${rows.join("")}</div>` : "";
    // --- spots
    const dog = line == null || line === 0 ? null : line > 0 ? H : A;
    const spotList = (t, s) => {
      const fl = s.spot.flags.map(([x, v, kind]) => (kind === "blown" && dog === t ? [`${x}, and now an underdog. The public tends to sell teams here`, 1] : [x, v]));
      return `<div class="card sp"><h3><img src="${esc(t.logo)}" alt="">${esc(t.name)}</h3>${fl.length ? `<ul class="why-list">${fl.map(([x, v]) => `<li class="${v > 0 ? "up" : v < 0 ? "down" : ""}"><i aria-hidden="true">${v > 0 ? "▲" : v < 0 ? "▼" : "–"}</i><span>${esc(x)}</span></li>`).join("")}</ul>` : `<p class="muted">Normal rest and schedule.</p>`}</div>`;
    };
    const mv = E.flags(path, ev, o).filter((f) => /moved|Total/.test(f.t));
    const spots = `<h2 class="an-h">Schedule spots</h2>${S.flagChips(mv)}<div class="an-two">${spotList(A, sa)}${spotList(H, sh)}</div>`;
    return top + chance + side + spots + injHTML(g, inj, fam);
  }
  function injHTML(g, inj, fam) {
    const cols = [[g.teams[0], inj.a], [g.teams[1], inj.h]], priced = /basketball|football/.test(fam);
    if (!cols.some(([, x]) => x.list.length)) return "";
    return `<div class="an-hrow"><h2 class="an-h">Injuries</h2>${priced ? `<span class="muted">Points are estimates of what each absence costs the spread</span>` : ""}</div><div class="an-two">${cols.map(([t, x]) => `<div class="card an-inj"><h3><img src="${esc(t.logo)}" alt="">${esc(t.name)}</h3>${x.list.length ? x.list.slice(0, 7).map(({ it, p, imp }) => S.injRow(it, p?.pts >= 0.25 ? ` <span class="inj-pts mono">–${(+p.pts).toFixed(1)}</span>` : "", imp)).join("") : `<p class="muted">Nobody listed.</p>`}</div>`).join("")}</div>`;
  }

  // ---- Hot players tab: both teams' main players, last 5 against last 10
  const PER = { basketball: 8, hockey: 8, baseball: 8, football: 8, soccer: 8 };
  function mainPlayers(path, fam, t) {
    if (fam === "soccer") {
      const sp = window.sportByKey(game.sk), a = S.leaders(sp, path, ["G", "goalsLeaders"]), b = S.leaders(sp, path, ["A", "assistsLeaders"]);
      if (!a || !b) return null;
      return [...new Map([...a, ...b].filter((x) => x.team === t.abbr).map((x) => [x.id, x])).values()].slice(0, PER.soccer).map((x) => ({ id: x.id, name: x.name, pos: x.pos, src: x.src, t }));
    }
    const c = loadQ(urls.teamStats(path, t.id));
    if (c.err) return [];
    if (!c.data) return null;
    const m = S.teamStatsMap(c.data), who = {};
    (c.data.results || []).forEach((r) => (r.leaders || []).forEach((l) => { if (l.athlete?.id) who[l.athlete.id] = l.athlete; }));
    const inj = S.injuriesFor(path)?.byId || {};
    let L = Object.values(who).map((a) => ({ id: String(a.id), name: a.displayName || a.fullName || "", pos: a.position?.abbreviation || "", src: a.headshot?.href || headshot(path, a.id), t }))
      .filter((p) => !/^out|injured reserve|suspen/i.test(inj[p.id]?.status || "")).map((p) => ({ ...p, use: S.usageOf(FAMILIES[fam], p.pos, m[p.id]) })).filter((p) => p.use > 0).sort((a, b) => b.use - a.use);
    if (fam === "football") { const pick = (re, n) => L.filter((p) => re.test(p.pos)).slice(0, n); L = [...pick(/^QB$/, 1), ...pick(/^(RB|FB)$/, 2), ...pick(/^(WR|TE)$/, 5)]; }
    if (fam === "baseball") L = [...L.filter((p) => !/^(P|SP|RP)$/.test(p.pos)).slice(0, 8)];
    return L.slice(0, PER[fam]);
  }
  const MAIN = { basketball: ["PTS", "REB", "AST", "3PM"], hockey: ["PTS", "SOG", "G"], baseball: ["H", "RBI", "HR"], soccer: ["G", "SOT", "A"] };
  const mainKeys = (fam, pos) => (fam === "football" ? (pos === "QB" ? ["PYD", "PTD"] : /^(RB|FB)$/.test(pos) ? ["RYD", "RCY"] : ["RCY", "REC"]) : fam === "hockey" && pos === "G" ? ["SV"] : MAIN[fam]);
  function gameHotHTML(g, path, fam) {
    const F = FAMILIES[fam], lists = g.teams.map((t) => mainPlayers(path, fam, t));
    S.needInjuries(path);
    if (lists.some((l) => !l)) return S.skeleton(6);
    const pool = lists.flat();
    if (!pool.length) return `<p class="muted pad center">No player stats for these teams yet.</p>`;
    let done = 0;
    const out = [];
    pool.forEach((p) => {
      const r = S.playerRows(path, p.id, loadQ, 6);
      if (!r.rows && !r.err) return;
      done++;
      const rows = (r.rows || []).slice(0, 10);
      if (rows.length < 6) return;
      const keys = game.stat ? (mainKeys(fam, p.pos).includes(game.stat) || fam !== "football" ? [game.stat] : []) : mainKeys(fam, p.pos);
      const opts = keys.map((k) => propOf(F, k)).filter((pr) => pr && pr.sum.some((k) => rows.some((x) => logVal(x, k) !== undefined))).map((pr) => {
        const v = rows.map((x) => val(x, pr)), l5 = mean(v.slice(0, 5)), l10 = mean(v);
        return { pr, v, l5, l10, up: l10 > 0 ? (l5 - l10) / l10 : 0 };
      }).filter((x) => x.l10 >= (fam === "basketball" ? { PTS: 5, REB: 3, AST: 2, "3PM": 0.8 }[x.pr.k] || 0 : 0.2));
      if (!opts.length) return;
      // the stat that has moved the most is the one worth looking at
      out.push({ ...p, n: rows.length, ...opts.sort((a, b) => Math.abs(b.up) - Math.abs(a.up))[0] });
    });
    if (done < pool.length) return S.skeleton(6, done, pool.length);
    const card = (p) => { const max = Math.max(...p.v, 1), V = p.v.slice().reverse(); return `<button type="button" class="hot-card card" ${playerLink(game.sk, path, p.id, p.pr.k)}>
      <span class="hot-top">${face(p.name, p.src, p.t.logo, "face-lg")}<span class="hot-id"><b>${esc(p.name)}</b><span>${esc([p.pos, cap(nm(p.pr))].filter(Boolean).join(" · "))}</span></span><span class="hot-up ${p.up < 0 ? "cold" : ""}">${p.up < 0 ? "▼" : "▲"} ${Math.round(Math.abs(p.up) * 100)}%</span></span>
      <span class="hot-bars" aria-hidden="true">${V.map((v, i) => `<i class="${i >= V.length - 5 ? "on" : ""}" style="height:${Math.max(4, (v / max) * 100)}%"></i>`).join("")}</span>
      <span class="hot-nums"><span><em>Last 5</em><b class="mono">${f1(p.l5)}</b></span><span><em>Last ${p.n}</em><b class="mono dim">${f1(p.l10)}</b></span></span></button>`; };
    const hot = out.filter((p) => p.up >= 0.03).sort((a, b) => b.up - a.up), cold = out.filter((p) => p.up <= -0.03).sort((a, b) => a.up - b.up);
    const stats = [["", "Biggest change"], ...S.LEAD[fam].map(([k]) => [k, S.STATNAME[k]])];
    return `<div class="stat-chips tab-chips" role="group" aria-label="Stat">${stats.map(([k, l]) => `<button type="button" class="chip-btn" data-gstat="${k}" aria-pressed="${game.stat === k}">${esc(l)}</button>`).join("")}</div>
      ${hot.length ? `<h2 class="an-h">Heating up</h2><div class="hot-grid">${hot.map(card).join("")}</div>` : ""}${cold.length ? `<h2 class="an-h">Cooling off</h2><div class="hot-grid">${cold.map(card).join("")}</div>` : ""}${!hot.length && !cold.length ? `<p class="muted pad center">Everyone is close to their usual numbers.</p>` : ""}`;
  }

  // ---- News tab: both teams' stories and injuries
  function gameNewsHTML(g, path, fam) {
    const cs = g.teams.map((t) => loadQ(S.NEWS_URL(path, t.id)));
    S.needInjuries(path);
    if (cs.some((c) => !c.data && !c.err)) return wait("Loading both teams' news", 0, 0);
    const seen = new Set(), list = cs.flatMap((c) => c.data?.articles || []).filter((a) => { const k = S.storyId(a) || a.headline; return !seen.has(k) && seen.add(k); }).sort((a, b) => new Date(b.published) - new Date(a.published)).slice(0, 16);
    const T = E.table(path) || null, inj = { a: E.injuries(path, g.teams[0].id, T), h: E.injuries(path, g.teams[1].id, T) };
    return `${injHTML(g, inj, fam)}<h2 class="an-h">Stories</h2>${list.length ? list.map((a) => S.newsItem(a, S.storyFlag(a))).join("") : `<p class="muted pad">No recent stories about these teams.</p>`}`;
  }

  // ------------------------------------------------------------ live: play-by-play, X, and the chat
  // ESPN gives plays for basketball, hockey and baseball, drives of plays for football, and commentary for soccer
  function playsOf(d, fam) {
    const out = [], seen = new Set(), add = (x) => { const k = x.id || `${x.per}|${x.clock}|${x.text}`; if (x.text && !seen.has(k)) { seen.add(k); out.push(x); } };
    const pl = (p, team) => ({ id: p.id, per: p.period?.number, clock: p.clock?.displayValue || "", text: p.text || p.shortText || "", team: String(p.team?.id ?? team ?? ""), a: p.awayScore, h: p.homeScore, score: !!p.scoringPlay });
    if (d.plays?.length) d.plays.forEach((p) => { if (fam !== "baseball" || !/^(Ball|Strike|Foul|Pitch|Pickoff)\b/i.test(p.text || "")) add(pl(p)); });
    else if (d.drives) [...(d.drives.previous || []), ...(d.drives.current ? [d.drives.current] : [])].forEach((dr) => (dr.plays || []).forEach((p) => add(pl(p, dr.team?.id))));
    else if (d.commentary?.length) d.commentary.forEach((c) => add({ id: c.sequence, clock: c.time?.displayValue || "", text: c.text || "", team: String(c.play?.team?.id || ""), score: !!c.play?.scoringPlay }));
    else (d.keyEvents || []).forEach((k) => add(pl(k)));
    return out.reverse();   // newest first
  }
  // team nicknames, the way fans post them: "Red Wings" Bruins
  const xQuery = (A, H) => {
    const nick = (t) => { const w = t.name.split(" "); const two = w.length > 2 && /^(Red|Blue|White|Maple|Golden|Trail|Black|Blue|Sun|Fighting|Crimson|Demon|Tar|Yellow|Nittany|Golden|Mean|Horned|Scarlet|Green)$/.test(w[w.length - 2]); const n = two ? w.slice(-2).join(" ") : w[w.length - 1] || t.abbr; return two ? `"${n}"` : n; };
    return `${nick(A)} ${nick(H)}`;
  };
  function liveHTML(d, g, fam, college) {
    const [A, H] = g.teams, all = playsOf(d, fam), shown = game.allPlays ? all : all.slice(0, 40);
    const per = (n) => (n ? PERIOD[fam](n, college) : "");
    const list = g.state === "pre" ? `<p class="muted pad">Play-by-play starts when the game does. The chat is open now.</p>`
      : !all.length ? `<p class="muted pad">No play-by-play for this game.</p>`
      : `<ol class="lv-plays">${shown.map((p) => { const t = g.teams.find((y) => y.id === p.team); return `<li class="${p.score ? "is-score" : ""}">
          <span class="lv-t mono">${esc([per(p.per), p.clock].filter(Boolean).join(" "))}</span>${t ? `<img src="${esc(t.logo)}" alt="${esc(t.abbr)}">` : "<span></span>"}
          <span class="lv-txt">${esc(p.text)}</span>${p.score && p.a != null ? `<b class="mono">${p.a}–${p.h}</b>` : "<span></span>"}</li>`; }).join("")}</ol>
        ${all.length > shown.length ? `<button type="button" class="btn btn-ghost btn-sm more-btn" data-gplays>Show all ${all.length} plays</button>` : ""}`;
    const note = g.state === "in" ? `<span class="txt-live lv-dot">Live · updates every 20 seconds</span>` : g.state === "post" ? `<span class="muted small">Final</span>` : "";
    return `<div class="lv-top">${note}${S.live.xButton(xQuery(A, H))}</div>
      <div class="lv-grid"><section><h2 class="an-h">Play-by-play</h2><div class="card lv-card">${list}</div></section>
      ${S.live.chatHTML(`game:${game.sk}:${game.id}`, `${A.abbr} vs ${H.abbr} chat`)}</div>`;
  }
  function renderGame() {
    const el = $("#gameView"), sp = window.sportByKey(game.sk), path = pathOf(game.sk, game.li), fam = sp.family, c = loadGame();
    clearTimeout(gTimer);
    if (c.err) { el.innerHTML = say("Couldn't load this game.", "Try again in a minute."); return; }
    if (!c.data) { el.innerHTML = wait("Loading the game", 0, 0); return; }
    const d = c.data, g = S.normSummary(d, FAMILIES[fam]), [A, H] = g.teams, post = g.state === "post", pre = g.state === "pre", college = /mens-college/.test(path) && !/womens/.test(path);
    if (g.state === "in") gTimer = setTimeout(() => { if (S.view() === "game") loadGame(true); }, 20000);
    const side = (t) => `<button type="button" class="gm-team ${post && !t.winner && (A.winner || H.winner) ? "dim" : ""}" ${teamLink(game.sk, path, t.id)}><img src="${esc(t.logo)}" alt=""><b>${esc(t.name)}</b><span class="mono">${esc(t.record)}</span></button>`;
    const head = `<div class="gm-head card">${side(A)}<div class="gm-mid">${pre ? `<b class="gm-when">${esc(fmtWhen(g.date))}</b>` : `<b class="gm-score mono">${A.score}<i>–</i>${H.score}</b>`}<span class="${g.state === "in" ? "txt-live" : "muted"}">${esc(pre ? d.gameInfo?.venue?.fullName || "" : g.detail)}</span>${post ? `<span class="muted small">${esc(day(g.date, true))}</span>` : ""}</div>${side(H)}</div>`;
    const nP = Math.max(A.lines.length, H.lines.length);
    const line = nP ? `<div class="card log-card gm-line"><div class="log-wrap"><table class="log"><thead><tr><th></th>${Array.from({ length: nP }, (_, i) => `<th>${PERIOD[fam](i + 1, college)}</th>`).join("")}<th>Total</th></tr></thead><tbody>${[A, H].map((t) => `<tr><td class="nowrap"><span class="log-opp"><img src="${esc(t.logo)}" alt=""><b>${esc(t.abbr)}</b></span></td>${Array.from({ length: nP }, (_, i) => `<td class="mono">${esc(t.lines[i] ?? "")}</td>`).join("")}<td class="mono"><b>${t.score}</b></td></tr>`).join("")}</tbody></table></div></div>` : "";
    const art = d.article, web = art?.links?.web?.href;
    const rc = post ? `<section class="gm-recap"><h2 class="an-h">Recap</h2><p>${esc(recap(d, g, fam, college).join(" "))}</p>${web ? `<a class="link-btn" href="${esc(web)}" target="_blank" rel="noopener">Full recap on ESPN ↗</a>` : ""}</section>` : "";
    const br = post ? betResult(g) : [];
    const bets = br.length ? `<h2 class="an-h">How the bets landed</h2><div class="an-nums">${br.map(([k, v, s]) => `<div class="card"><span>${esc(k)}</span><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join("")}</div>` : "";
    const ev = { id: game.id, date: g.date, teams: g.teams, odds: g.odds };
    S.regEvent(ev);
    const lead = [A, H].map((t) => ({ t, l: leadersOf(d, t.id).slice(0, 3) })).filter((x) => x.l.length);
    const tops = lead.length ? `<h2 class="an-h">${pre ? "Season leaders" : "Top performers"}</h2><div class="an-two">${lead.map(({ t, l }) => `<div class="card gm-lead">${l.map((x) => `<a href="#player/${game.sk}/${game.li}/${x.a.id}">${face(x.a.displayName, x.a.headshot?.href || "", t.logo, "face-lg")}<span><em>${esc(x.cat)}</em><b>${esc(x.a.displayName)}</b><span>${esc(x.v)}</span></span></a>`).join("")}</div>`).join("")}</div>` : "";
    const pct = (v) => { const m = String(v).match(/^(\d+):(\d+)$/); if (m) return +m[1] * 60 + +m[2]; const f = String(v).match(/^(\d+)-(\d+)$/); return f ? (+f[2] ? +f[1] / +f[2] : 0) : num0(v); };
    const ts = pre ? [] : TEAM_STATS[fam].map(([k, l, low]) => ({ l, low, a: teamStat(d, A.id, k), h: teamStat(d, H.id, k) })).filter((x) => x.a != null && x.h != null);
    const stats = ts.length ? `<h2 class="an-h">Team stats</h2><div class="card tug"><div class="tug-row tug-head"><img src="${esc(A.logo)}" alt="${esc(A.abbr)}"><span></span><img src="${esc(H.logo)}" alt="${esc(H.abbr)}"></div>${ts.map((x) => { const a = pct(x.a), h = pct(x.h), t = a + h || 1; const aw = a !== h && (x.low ? a < h : a > h), hw = a !== h && !aw; return `<div class="tug-row"><b class="mono ${aw ? "best" : ""}">${esc(x.a)}</b><span class="tug-mid"><em>${esc(x.l)}</em><span class="tug-bar"><i class="${aw ? "best" : ""}" style="width:${(a / t) * 100}%"></i><i class="${hw ? "best" : ""}" style="width:${(h / t) * 100}%"></i></span></span><b class="mono ${hw ? "best" : ""}">${esc(x.h)}</b></div>`; }).join("")}</div>` : "";
    const sc = (d.scoringPlays || (d.keyEvents || []).filter((x) => x.scoringPlay)).concat(/hockey|baseball/.test(fam) ? (d.plays || []).filter((x) => x.scoringPlay) : []);
    const plays = sc.length ? `<h2 class="an-h">Scoring</h2><div class="card gm-plays">${sc.map((x) => { const t = g.teams.find((y) => y.id === String(x.team?.id)); return `<div>${t ? `<img src="${esc(t.logo)}" alt="${esc(t.abbr)}">` : "<span></span>"}<span class="mono muted">${esc(fam === "baseball" ? `${x.period?.type || ""} ${x.period?.number || ""}` : fam === "soccer" ? x.clock?.displayValue || "" : `${PERIOD[fam](x.period?.number || 1, college)} ${x.clock?.displayValue || ""}`)}</span><span>${esc(x.text || x.shortText || "")}</span>${x.awayScore != null ? `<b class="mono">${x.awayScore}–${x.homeScore}</b>` : "<span></span>"}</div>`; }).join("")}</div>` : "";
    const bt = g.teams[game.box] || A, box = pre ? "" : boxHTMLFor(d, g, fam, bt.id);
    const boxSec = box ? `<h2 class="an-h">Box score</h2><div class="seg an-seg" role="tablist" aria-label="Team">${g.teams.map((t, i) => `<button type="button" role="tab" data-gbox="${i}" aria-selected="${t === bt}"><img src="${esc(t.logo)}" alt="">${esc(t.name)}</button>`).join("")}</div>${box}` : "";
    const tabs = [["matchup", post ? "Recap" : "Matchup"], ["live", g.state === "in" ? "● Live" : "Live"], ["hot", "Hot players"], sp.props && !post && ["props", "Props"], !pre && ["box", "Box score"], ["news", "News"]].filter(Boolean);
    const tab = tabs.some(([k]) => k === game.tab) ? game.tab : g.state === "in" ? "live" : "matchup";   // a game in progress opens on Live
    const seg = `<div class="seg an-seg gm-tabs" role="tablist" aria-label="Match">${tabs.map(([k, l]) => `<button type="button" role="tab" data-gtab="${k}" aria-selected="${k === tab}">${l}</button>`).join("")}</div>`;
    const hist = `<p class="gm-hist"><a class="btn btn-ghost btn-sm" href="${askHref(`${A.name} vs ${H.name}`)}">${esc(A.abbr)} vs ${esc(H.abbr)} history</a></p>`;
    const body = tab === "live" ? liveHTML(d, g, fam, college) : tab === "hot" ? gameHotHTML(g, path, fam) : tab === "props" ? S.gamePropsHTML(sp, path, ev) : tab === "news" ? gameNewsHTML(g, path, fam)
      : tab === "box" ? stats + plays + boxSec
      : post ? line + rc + bets + tops + hist
      : (g.state === "in" ? line : "") + S.gameLinesHTML(sp, ev) + (pre ? S.prices.html(sp, path, ev) : "") + matchupHTML(d, g, ev, path, fam) + tops + hist;
    const keep = [".log-wrap", ".game-chips"].map((q) => el.querySelector(q)?.scrollLeft || 0);
    S.live.keep(el, () => { el.innerHTML = head + seg + body; });
    [".log-wrap", ".game-chips"].forEach((q, i) => { const x = el.querySelector(q); if (x && keep[i]) x.scrollLeft = keep[i]; });
  }

  // ------------------------------------------------------------ story page
  const story = { id: "" };
  function renderStory() {
    const el = $("#storyView"), c = loadQ(`https://content.core.api.espn.com/v1/sports/news/${story.id}`);
    if (c.err && !S.newsMem[story.id]) { el.innerHTML = say("Couldn't load this story."); return; }
    const a = c.data?.headlines?.[0] || S.newsMem[story.id];
    if (!a) { el.innerHTML = c.data ? say("This story isn't available anymore.") : wait("Loading the story", 0, 0); return; }
    const ids = (t) => [...new Map((a.categories || []).filter((x) => x.type === t && (x.uid || x.athlete?.uid || x.team?.uid)).map((x) => [x[t + "Id"] || x.id, x])).values()];
    // uid "s:40~l:46~a:3975" names the league by number
    const LG = { 46: "basketball/nba", 59: "basketball/wnba", 41: "basketball/mens-college-basketball", 54: "basketball/womens-college-basketball", 28: "football/nfl", 23: "football/college-football", 90: "hockey/nhl", 10: "baseball/mlb", 700: "soccer/eng.1", 740: "soccer/esp.1", 730: "soccer/ita.1", 720: "soccer/ger.1", 710: "soccer/fra.1", 770: "soccer/usa.1", 760: "soccer/mex.1", 775: "soccer/uefa.champions" };
    const uid = (x) => x.uid || x.athlete?.uid || x.team?.uid || "";
    const ent = (x, t) => { const L = bySlug[LG[(uid(x).match(/l:(\d+)/) || [])[1]]]; const id = (uid(x).match(/[at]:(\d+)$/) || [])[1]; return L && id ? { ...L, id, name: x.description || "", kind: t } : null; };
    const gid = a.gameId || (a.categories || []).find((x) => x.type === "event")?.eventId;
    const lg = bySlug[LG[(((a.categories || []).map(uid).find((u) => /l:\d+/.test(u)) || "").match(/l:(\d+)/) || [])[1]]];
    if (gid && lg && /^(recap|preview)$/i.test(a.type || "")) { S.replace(gameHref(lg.sk, lg.li, gid)); return; }
    const players = ids("athlete").map((x) => ent(x, "player")).filter(Boolean).slice(0, 6), teams = ids("team").map((x) => ent(x, "team")).filter(Boolean).slice(0, 4);
    const im = (a.images || []).find((x) => x.type === "header") || a.images?.[0];
    const web = a.links?.web?.href;
    const teamImg = (t) => { const r = loadQ(urls.schedule(t.path, t.id)); return r.data?.team?.logo || ""; };
    el.innerHTML = `<article class="st">
      <h1>${esc(a.headline)}</h1><p class="muted small">${esc([a.section, S.ago(a.published)].filter(Boolean).join(" · "))}</p>
      ${im ? `<figure><img src="${esc(im.url)}" alt="${esc(im.alt || "")}">${im.credit ? `<figcaption>${esc(im.credit)}</figcaption>` : ""}</figure>` : ""}
      <p class="st-lead">${esc(String(a.description || "").replace(/^[—–-]\s*/, ""))}</p>
      <p class="st-btns">${gid && lg ? `<a class="btn btn-sm" href="${gameHref(lg.sk, lg.li, gid)}">Game stats</a>` : ""}${web ? `<a class="btn btn-ghost btn-sm" href="${esc(web)}" target="_blank" rel="noopener">Read it all on ESPN ↗</a>` : ""}</p>
      ${players.length || teams.length ? `<h2 class="an-h">In this story</h2><div class="face-grid">${players.map((e) => `<a class="face-tile" href="${askHref(e.name)}">${face(e.name, headshot(e.path, e.id), "", "face-xl")}<b>${esc(e.name)}</b><span class="face-sub">Stats</span></a>`).join("")}${teams.map((e) => `<a class="face-tile" href="${href(e)}"><span class="face face-logo face-xl"><span class="face-img"><img src="${esc(teamImg(e))}" alt=""></span></span><b>${esc(e.name)}</b><span class="face-sub">Schedule and roster</span></a>`).join("")}</div>` : ""}
    </article>`;
  }

  // ------------------------------------------------------------ athlete page (UFC, tennis, golf, racing)
  const athlete = { sk: "", li: 0, id: "" };
  function renderAthlete() {
    const L = { sk: athlete.sk, li: athlete.li, path: pathOf(athlete.sk, athlete.li) };
    if (athlete.vs) {   // a fight or a tennis match: both sides, side by side, with their news
      const [a, b] = athlete.vs.map(([id, name]) => { const r = soloRows({ ...L, id }); return { ...L, kind: "player", id, name, short: last(name), img: headshot(L.path, id), badge: r?.flag || "", label: "", pos: "", team: "" }; });
      const st = [a, b].map((e) => storiesFor(e.name) || []).flat(), seen = new Set();
      const uniq = st.filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((x, y) => new Date(y.published) - new Date(x.published)).slice(0, 6);
      const ids = athlete.vs.map(([id]) => id).sort(), room = `bout:${athlete.sk}:${ids.join("-")}`;
      const lv = `<h2 class="an-h">Live</h2><div class="lv-top">${S.live.xButton(`${a.short} ${b.short}`)}</div>${S.live.chatHTML(room, `${a.short} vs ${b.short} chat`)}`;
      const el = $("#athleteView");
      S.live.keep(el, () => { el.innerHTML = ansSolos({ a, b }) + lv + (uniq.length ? `<h2 class="an-h">News</h2><div class="stories">${uniq.map(storyCard).join("")}</div>` : ""); });
      return;
    }
    const me = soloRows({ ...L, id: athlete.id });
    const e = { ...L, kind: "player", id: athlete.id, name: me?.name || "", short: last(me?.name || ""), img: headshot(L.path, athlete.id), badge: me?.flag || "", label: "", pos: "", team: "" };
    $("#athleteView").innerHTML = me ? (me.rows.length ? soloHTML(e) : say("No recent results on file.")) : wait("Reading recent results", 0, 0);
  }

  // ------------------------------------------------------------ home
  const HOME_GAMES = ["nfl", "nba", "nhl", "mlb", "ncaaf", "ncaab", "wnba"];
  const HOME_NEWS = ["nfl", "nba", "nhl", "mlb", "ncaaf", "soccer", "ufc"];
  const HOME_MAX = 20;
  // the same day's slate the sport's own Games tab shows: today's date, and every college game, not just the featured ones
  const dayURL = (sp) => `${API}${sp.path}/scoreboard?dates=${S.ymdLocal().replaceAll("-", "")}${sp.groups ? `&groups=${sp.groups}&limit=400` : ""}`;
  function renderHome() {
    const el = $("#homeView .hm-main"), today = S.ymdLocal();
    const strips = HOME_GAMES.map((k) => {
      const sp = window.sportByKey(k), c = loadQ(dayURL(sp));
      if (!c.data) return c.err ? "" : null;
      const all = (c.data.events || []).filter((e) => { const t = new Date(e.date); return e.status.type.state === "in" || S.ymdLocal(t) === today; })
        .sort((x, y) => ({ in: 0, pre: 1, post: 2 }[x.status.type.state] - { in: 0, pre: 1, post: 2 }[y.status.type.state]) || new Date(x.date) - new Date(y.date));
      if (!all.length) return "";
      const ev = all.slice(0, HOME_MAX), more = all.length - ev.length;
      const n = `${all.length} ${all.length === 1 ? "game" : "games"}`;
      return `<section class="hm-lg"><a class="hm-lgh" href="#${k}"><img src="${esc(sp.logo)}" alt="">${esc(sp.label)}<span class="hm-n">${n} ›</span></a><div class="hm-row">${ev.map((e) => {
        const st = e.status.type, ts = S.awayHome(e.competitions[0].competitors.map(S.teamOf));
        return `<a class="gcard card" href="${gameHref(k, 0, e.id)}"><span class="gcard-top ${st.state === "in" ? "txt-live" : ""}">${esc(st.state === "pre" ? fmtWhen(e.date) : st.shortDetail)}</span>${ts.map((t) => `<span class="gcard-t ${st.state === "post" && !t.winner ? "dim" : ""}"><img src="${esc(t.logo)}" alt=""><b>${esc(t.abbr)}</b>${st.state === "pre" ? `<small class="mono">${esc(t.record)}</small>` : `<em class="mono">${t.score}</em>`}</span>`).join("")}</a>`;
      }).join("")}${all.length > 2 ? `<a class="gcard card hm-all" href="#${k}"><b>${more ? `+${more} more` : "All games"}</b><span>See the full ${esc(sp.label)} slate ›</span></a>` : ""}</div></section>`;
    });
    // spots worth a look today, from the same scoreboards
    const spots = ["nba", "nfl", "nhl", "wnba"].flatMap((k) => {
      const sp = window.sportByKey(k), c = loadQ(dayURL(sp));
      return (c.data?.events || []).filter((e) => e.status.type.state === "pre" && S.ymdLocal(new Date(e.date)) === today).flatMap((e) => {
        const teams = S.awayHome(e.competitions[0].competitors.map(S.teamOf)), ev = { id: String(e.id), date: e.date, teams };
        return E.flags(sp.path, ev, S.parseOdds(e.competitions[0].odds?.[0], teams, FAMILIES[sp.family])).filter((f) => f.team || !/^Both/.test(f.t)).map((f) => ({ f, ev, k }));
      });
    });
    const spotSec = spots.length ? `<h2 class="an-h">Worth a look today</h2><div class="spots">${spots.slice(0, 9).map(({ f, ev, k }) => `<a class="card spot" href="${gameHref(k, 0, ev.id)}"><span class="face-pair">${ev.teams.map((t) => `<img src="${esc(t.logo)}" alt="">`).join("")}</span><span><b>${esc(f.t)}</b><em>${esc(`${ev.teams[0].abbr} at ${ev.teams[1].abbr}, ${fmtWhen(ev.date)}`)}</em></span></a>`).join("")}</div>` : "";
    const loading = strips.some((x) => x === null), games = strips.filter(Boolean).join("");
    const seen = new Set();
    const news = HOME_NEWS.flatMap((k) => {
      const sp = window.sportByKey(k), c = loadQ(S.NEWS_URL(sp.leagues ? sp.leagues[0].path : sp.path));
      return (c.data?.articles || []).filter((a) => a.type !== "Media" && a.images?.[0]?.url).slice(0, 4).map((a) => ({ id: S.storyId(a), headline: a.headline, published: a.published, img: a.images[0].url, tag: sp.leagues ? sp.leagues[0].label : sp.label }));
    }).filter((a) => a.id && !seen.has(a.id) && seen.add(a.id)).sort((x, y) => new Date(y.published) - new Date(x.published)).slice(0, 9);
    const keep = [...el.querySelectorAll(".hm-row")].map((x) => x.scrollLeft);
    el.innerHTML = `${exChipsHTML()}
      ${games || loading ? `<h2 class="an-h">Today's games</h2>${games ? `<div class="hm-games">${games}</div>` : wait("Loading games", 0, 0)}` : ""}
      ${spotSec}
      ${news.length ? `<h2 class="an-h">Top stories</h2><div class="stories">${news.map(storyCard).join("")}</div>` : ""}`;
    el.querySelectorAll(".hm-row").forEach((x, i) => (x.scrollLeft = keep[i] || 0));
  }
  setInterval(() => {   // keep today's scores moving while the home page is open
    if (S.view() !== "home" || document.hidden) return;
    HOME_GAMES.forEach((k) => { const u = dayURL(window.sportByKey(k)), c = S.cache[u]; if (c?.data?.events?.some((e) => e.status.type.state === "in")) getJSON(u).then((d) => { c.data = d; redraw(); }, () => {}); });
  }, 30000);

  // ------------------------------------------------------------ the search box: suggestions as you type
  let typed;
  document.addEventListener("input", (ev) => {
    const form = ev.target.closest?.("[data-ask-form]");
    if (!form) return;
    clearTimeout(typed);
    const q = ev.target.value.trim(), drop = form.querySelector(".ask-drop");
    if (q.length < 2) { drop.hidden = true; return; }
    typed = setTimeout(async () => {
      const p = parse(q), tail = p.parts[p.parts.length - 1] || "";
      let list = tail ? await lookup(tail, 10).catch(() => []) : [];
      if (p.parts.length > 1) {   // the second name is most likely from the first one's league
        const L = (await lookup(p.parts[0]).catch(() => []))[0]?.path;
        list = [...list].sort((x, y) => (y.path === L) - (x.path === L) || y.score - x.score);
      }
      if (ev.target.value.trim() !== q || document.activeElement !== ev.target) return;
      drop.innerHTML = `<a class="ask-go" href="${askHref(q)}"><span>Search</span><b>${esc(q)}</b></a>${list.slice(0, 6).map((e) => `<a href="${p.parts.length > 1 ? askHref(q.replace(/\S+$/, "") + e.name) : sportOf(e).kind === "team" && e.kind === "player" ? askHref(e.name) : href(e)}">${pic(e, "")}<span><b>${esc(e.name)}</b><em>${esc(e.kind === "team" ? sportOf(e).label : [e.pos, e.label || sportOf(e).label].filter(Boolean).join(" · "))}</em></span></a>`).join("")}`;
      drop.hidden = false;
    }, 170);
  });
  document.addEventListener("submit", (ev) => {
    const form = ev.target.closest?.("[data-ask-form]");
    if (!form) return;
    ev.preventDefault();
    clearTimeout(typed);
    const q = form.elements.q.value.trim();
    form.querySelector(".ask-drop").hidden = true;
    if (!q) return;
    form.elements.q.blur();
    S.nav(askHref(q));
  });
  const closeDrops = () => document.querySelectorAll(".ask-drop").forEach((x) => (x.hidden = true));
  document.addEventListener("click", (ev) => {
    const t = ev.target;
    if (t.closest(".ask-drop a")) { clearTimeout(typed); closeDrops(); } else if (!t.closest("[data-ask-form]")) closeDrops();
    if (t.closest("[data-gplays]")) { game.allPlays = true; return renderGame(); }
    const b = t.closest("[data-cmp],[data-gbox],[data-gtab],[data-gstat],[data-ginfo]");
    if (b && "ginfo" in b.dataset) { game.info = !game.info; renderGame(); return $("[data-ginfo]")?.focus(); }
    if (b?.dataset.gtab) { game.tab = b.dataset.gtab; history.replaceState(null, "", gameHref(game.sk, game.li, game.id) + (game.tab === "matchup" ? "" : "/" + game.tab)); return renderGame(); }
    if (b && "gstat" in b.dataset) { game.stat = b.dataset.gstat; return renderGame(); }
    if (b?.dataset.cmp) { cmp.tab = b.dataset.cmp; return renderAsk(); }
    if (b?.dataset.gbox) { game.box = Number(b.dataset.gbox); return renderGame(); }
    const row = t.closest("tr[data-href]");
    if (row && !t.closest("a,button")) S.nav(row.dataset.href);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeDrops();
    if (ev.key === "Enter" && ev.target.matches?.("tr[data-href]")) S.nav(ev.target.dataset.href);
    const form = ev.target.closest?.("[data-ask-form]");
    if (form && /^Arrow(Down|Up)$/.test(ev.key) && !form.querySelector(".ask-drop").hidden) {
      const it = [form.elements.q, ...form.querySelectorAll(".ask-drop a")], i = it.indexOf(document.activeElement);
      ev.preventDefault();
      it[(i + (ev.key === "ArrowDown" ? 1 : -1) + it.length) % it.length].focus();
    }
  });

  const VIEWS = { home: renderHome, ask: renderAsk, game: renderGame, story: renderStory, athlete: renderAthlete };
  // returns the view this address opens, or null
  function route(h) {
    let m;
    if (!h || h === "#home") return "home";
    if ((m = h.match(/^#ask\/?(.*)$/))) { let q = m[1]; try { q = decodeURIComponent(q); } catch (_) {} if (q !== ask.q) cmp.tab = ""; ask.q = q; return "ask"; }
    if ((m = h.match(/^#bout\/([a-z0-9]+)\/(\d+)\/(\d+)-(\d+)\/(.+)~(.+)$/))) {
      const sp = window.sportByKey(m[1]);
      if (!sp || !/fight|tennis/.test(sp.kind) || (sp.leagues && !sp.leagues[+m[2]])) return null;
      const dec = (x) => { try { return decodeURIComponent(x); } catch (_) { return x; } };
      Object.assign(athlete, { sk: m[1], li: sp.leagues ? +m[2] : 0, id: m[3], vs: [[m[3], dec(m[5])], [m[4], dec(m[6])]] });
      S.setLeague(m[1], +m[2]);
      return "athlete";
    }
    if ((m = h.match(/^#(game|athlete)\/([a-z0-9]+)\/(\d+)\/(\d+)(?:\/([a-z]+))?$/))) {
      athlete.vs = null;
      const sp = window.sportByKey(m[2]);
      if (!sp || (sp.leagues && !sp.leagues[+m[3]]) || (m[1] === "game") !== (sp.kind === "team")) return null;
      if (m[1] === "game") { if (game.id !== m[4]) { game.box = 0; game.stat = ""; } game.tab = m[5] || ""; game.allPlays = false; }
      Object.assign(m[1] === "game" ? game : athlete, { sk: m[2], li: sp.leagues ? +m[3] : 0, id: m[4] });
      S.setLeague(m[2], +m[3]);
      return m[1];
    }
    if ((m = h.match(/^#story\/(\d+)$/))) { story.id = m[1]; return "story"; }
    return null;
  }
  // the team side of a parlay leg: our number (NBA, WNBA, NFL), form, rest and injuries for both teams.
  // null while it loads; the Parlays tab redraws when it lands
  function teamCase(path, A, H, date) {
    const fam = E.famKey(path), T = E.table(path);
    S.needInjuries(path);
    const ca = teamGames({ path, id: String(A.id) }, 0), ch = teamGames({ path, id: String(H.id) }, 0);
    if (T === null || !ca.ready || !ch.ready) return null;
    const sa = { ...ca, spot: E.spot(ca, date, fam, false) }, sh = { ...ch, spot: E.spot(ch, date, fam, true) };
    const inj = T && S.injuriesFor(path) ? { a: E.injuries(path, String(A.id), T), h: E.injuries(path, String(H.id), T) } : null;
    if (inj && (inj.a.wait || inj.h.wait)) return null;
    const N = T && inj ? E.number(path, T, { id: String(A.id) }, { id: String(H.id) }, sa, sh, inj, false) : null;
    const tot = (s) => s.spot.form.filter((g) => isFinite(g.ms) && isFinite(g.os)).map((g) => g.ms + g.os);
    return { fam, N, sa, sh, inj, form: [sa.spot.form, sh.spot.form], totals: [...tot(sa), ...tot(sh)] };
  }
  return { route, render: (v) => VIEWS[v]?.(), has: (v) => !!VIEWS[v], ask, gameHref, edge: E, teamCase, clear: () => { E.clear(); [careers, scheds, gcache, asks, arts].forEach((o) => Object.keys(o).forEach((k) => delete o[k])); }, _: { parse, interpret, lookup } };
};
