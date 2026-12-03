/* =====================================================================
   EDGE — the checks sharp bettors run, computed from ESPN's data.
   Teams:   power rating from efficiency (not record), rest and travel spots,
            injuries priced in points, line movement, and our number vs the line.
   Players: volume, what the opponent allows, pace, blowout risk, who's out,
            and what the price implies.
   Not available free, so not shown: public betting splits, other sportsbooks'
   prices, EPA, expected goals and positional matchups.
   ===================================================================== */
window.PAEdge = function (S) {
  "use strict";
  const { loadQ, num0, SPORTS, propOf, FAMILIES, logVal, ymdLocal } = S;
  const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/";
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const f1 = (v) => String(+(+v).toFixed(1));
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "–" : "") + f1(Math.abs(v));
  const ord = (n) => n + (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  const famKey = (path) => SPORTS.find((s) => s.path === path || s.leagues?.some((l) => l.path === path))?.family;

  // ------------------------------------------------------------ league table of team and opponent stats
  const tables = {};
  function table(path) {   // null while loading, false when there's none
    if (tables[path] !== undefined) return tables[path];
    const fam = famKey(path), out = {};
    if (fam === "soccer") {
      const c = loadQ(S.urls.standings({}, path));
      if (c.err) return (tables[path] = false);
      if (!c.data) return null;
      (function walk(n) {
        (n.standings?.entries || []).forEach((e) => {
          const v = Object.fromEntries((e.stats || []).map((s) => [s.name || s.type, s.value])), gp = v.gamesPlayed || 0;
          if (gp) out[e.team.id] = { gp, for: v.pointsFor / gp, against: v.pointsAgainst / gp, rate: (v.pointsFor - v.pointsAgainst) / gp, allow: { G: v.pointsAgainst / gp } };
        });
        (n.children || []).forEach(walk);
      })(c.data);
    } else {
      const c = loadQ(`${WEB}${path}/statistics/byteam?limit=400`);
      if (c.err) return (tables[path] = false);
      if (!c.data) return null;
      const names = {};
      (c.data.categories || []).forEach((k) => { if (k.names) names[k.name] = k.names; });
      (c.data.teams || []).forEach((t) => {
        const own = {}, opp = {};
        (t.categories || []).forEach((k) => {
          const o = k.splitId === "900" ? opp : own;
          (names[k.name] || []).forEach((n, i) => { if (k.values?.[i] != null) o[`${k.name}.${n}`] = k.values[i]; });
        });
        const r = build(fam, own, opp);
        if (r) out[t.team.id] = r;
      });
      if (fam === "football") blend(out);
    }
    const list = Object.values(out);
    return (tables[path] = list.length > 5 ? { by: out, n: list.length, pace: mean(list.map((x) => x.pace || 0)) } : false);
  }
  function build(fam, o, d) {
    const g = (m, k) => num0(m[k]);
    if (fam === "basketball") {
      // possessions: shots + 0.44 x free throws - offensive boards + turnovers
      const poss = (m) => g(m, "offensive.avgFieldGoalsAttempted") + 0.44 * g(m, "offensive.avgFreeThrowsAttempted") - g(m, "offensive.avgOffensiveRebounds") + g(m, "offensive.avgTurnovers");
      const gp = g(o, "general.gamesPlayed"), pace = (poss(o) + poss(d)) / 2;
      if (!gp || !(pace > 30)) return null;
      const pf = g(o, "offensive.avgPoints"), pa = g(d, "offensive.avgPoints");
      return { gp, pace, off: (100 * pf) / pace, def: (100 * pa) / pace, net: (100 * (pf - pa)) / pace, margin: pf - pa, rate: pf - pa, for: pf, against: pa,
        allow: { PTS: pa, REB: g(d, "general.avgRebounds"), AST: g(d, "offensive.avgAssists"), "3PM": g(d, "offensive.avgThreePointFieldGoalsMade"), STL: g(o, "offensive.avgTurnovers"), BLK: g(d, "defensive.avgBlocks"), TO: g(d, "offensive.avgTurnovers") }, fg: g(d, "offensive.fieldGoalPct") };
    }
    if (fam === "football") {
      const gp = g(o, "general.gamesPlayed");
      if (!gp) return null;
      const plays = (m) => g(m, "passing.passingAttempts") + g(m, "rushing.rushingAttempts") + g(m, "passing.sacks");
      const yds = (m) => g(m, "passing.netTotalYards") || g(m, "passing.totalYards");
      const pf = (g(o, "passing.totalPoints") / gp), pa = g(d, "passing.totalPoints") / gp, per = (k) => g(d, k) / gp;
      return { gp, off: yds(o) / plays(o), def: yds(d) / plays(d), net: yds(o) / plays(o) - yds(d) / plays(d), margin: pf - pa, rate: pf - pa, for: pf, against: pa, pace: (plays(o) + plays(d)) / gp / 2,
        allow: { PYD: per("passing.passingYards"), PTD: per("passing.passingTouchdowns"), CMP: per("passing.completions"), ATT: per("passing.passingAttempts"), INT: per("passing.interceptions"), RYD: per("rushing.rushingYards"), CAR: per("rushing.rushingAttempts"), REC: per("passing.completions"), RCY: per("passing.passingYards") } };
    }
    if (fam === "hockey") {
      const gp = g(o, "general.games"), gf = g(o, "offensive.avgGoals"), ga = g(o, "defensive.avgGoalsAgainst"), sf = g(o, "offensive.shotsTotal") / gp, sa = g(o, "defensive.shotsAgainst") / gp;
      return gp ? { gp, for: gf, against: ga, rate: gf - ga, margin: gf - ga, shots: (100 * sf) / (sf + sa), pp: g(o, "offensive.powerPlayPct"), pk: g(o, "defensive.penaltyKillPct"), allow: { SOG: sa, G: ga, PTS: ga, A: ga, AGS: ga, SV: sf } } : null;
    }
    if (fam === "baseball") {
      const gp = g(o, "batting.gamesPlayed");
      if (!gp) return null;
      const rs = g(o, "batting.runs") / gp, ra = g(o, "pitching.earnedRuns") / gp;
      return { gp, for: rs, against: ra, rate: rs - ra, margin: rs - ra, era: g(o, "pitching.ERA"), ops: g(o, "batting.OPS"), allow: { H: g(o, "pitching.hits") / gp, HR: g(o, "pitching.homeRuns") / gp, AHR: g(o, "pitching.homeRuns") / gp, BB: g(o, "pitching.walks") / gp, BK: g(o, "pitching.strikeouts") / gp, K: g(o, "batting.strikeouts") / gp, HA: g(o, "batting.hits") / gp, PBB: g(o, "batting.walks") / gp } };
    }
    return null;
  }
  // football: points margin swings on turnovers, so half of the rating is the margin a team's
  // net yards per play would normally produce (line fitted to this season's teams)
  function blend(out) {
    const L = Object.values(out).filter((x) => isFinite(x.net));
    const mx = mean(L.map((x) => x.net)), my = mean(L.map((x) => x.margin));
    const b = L.reduce((t, x) => t + (x.net - mx) * (x.margin - my), 0) / (L.reduce((t, x) => t + (x.net - mx) ** 2, 0) || 1);
    L.forEach((x) => (x.rate = 0.5 * x.margin + 0.5 * (my + b * (x.net - mx))));
  }
  function rankOf(T, fn, id, low) {
    const v = fn(T.by[id] || {});
    if (!isFinite(v)) return null;
    return 1 + Object.values(T.by).filter((x) => (low ? fn(x) < v : fn(x) > v)).length;
  }

  // ------------------------------------------------------------ rest and schedule spots
  const dnum = (iso) => Math.round(new Date(ymdLocal(new Date(iso)) + "T12:00:00") / 864e5);
  const BLOWOUT = { basketball: 20, football: 21, hockey: 4, baseball: 8, soccer: 3 };
  function spot(sched, date, fam, home) {
    const d0 = dnum(date), past = sched.games.filter((g) => g.state === "post" && isFinite(g.ms) && new Date(g.date) < new Date(date) && dnum(g.date) <= d0).sort((a, b) => new Date(b.date) - new Date(a.date));
    const last = past[0], rest = last ? d0 - dnum(last.date) - 1 : null;
    const in4 = past.filter((g) => d0 - dnum(g.date) <= 3).length + 1;
    let road = home ? 0 : 1;
    if (!home) for (const g of past) { if (g.home) break; road++; }
    const next = sched.games.filter((g) => g.state === "pre" && new Date(g.date) - new Date(date) > 36e5).sort((a, b) => new Date(a.date) - new Date(b.date))[0];
    const flags = [];   // [text, good(1) bad(-1) note(0)]
    if (/basketball|hockey/.test(fam)) {
      if (rest === 0) flags.push(["Second night of a back-to-back", -1]);
      if (in4 >= 3) flags.push([`${ord(in4)} game in four nights`, -1]);
      if (rest != null && rest >= 3 && rest < 12) flags.push([`${rest} days of rest`, 1]);
      if (next && dnum(next.date) - d0 === 1) flags.push(["Plays again tomorrow", 0]);
    }
    if (fam === "football" && rest != null) { if (rest <= 4) flags.push([`Short week, ${rest} days of rest`, -1]); if (rest >= 10 && rest < 25) flags.push([`Extra rest, ${rest} days`, 1]); }
    if (fam === "soccer" && rest != null && rest <= 2) flags.push([`Only ${rest} days of rest`, -1]);
    if (road >= 3 && fam !== "football") flags.push([`${ord(road)} road game in a row`, -1]);
    if (last && rest < 25) {
      const m = last.ms - last.os;
      if (m <= -BLOWOUT[fam]) flags.push([`Lost the last one by ${-m}`, 0, "blown"]);
      if (m >= BLOWOUT[fam]) flags.push([`Won the last one by ${m}`, 0]);
    }
    return { rest, in4, road, last, flags, b2b: rest === 0, form: past.slice(0, 10), past };
  }

  // ------------------------------------------------------------ injuries in points
  const missOdds = (st) => (/out|injured reserve|suspen/i.test(st) ? 1 : /doubt/i.test(st) ? 0.75 : /question/i.test(st) ? 0.5 : /day-to-day/i.test(st) ? 0.4 : /probable/i.test(st) ? 0.1 : 0.3);
  // rough value to the spread, times the chance he sits, times how much of this season he's played
  // (a player who has missed most of it is already in the team's rating). null: no estimate for this sport.
  function price(it, path, T) {
    const fam = famKey(path);
    if (fam !== "basketball" && fam !== "football") return null;
    const c = loadQ(S.urls.teamStats(path, it.teamId));
    if (!c.data) return c.err ? { pts: 0 } : { wait: true, pts: 0 };
    const m = S.teamStatsMap(c.data)[it.id];
    if (!m) return { pts: 0 };
    let raw;
    if (fam === "basketball") raw = Math.min(4.5, Math.max(0, (num0(m.game?.avgPoints) - 6) / 6.5) * Math.min(1, num0(m.game?.avgMinutes) / 28));
    else { const r = S.rolesFor(path, it.teamId)?.[it.id]; raw = !r ? 0 : /^Starting QB/.test(r.reason) ? 5.5 : /^(Lead rusher|#1 receiver|Leads the team in sacks)/.test(r.reason) ? 1 : r.tier === 3 ? 0.7 : r.tier === 2 ? 0.3 : 0; }
    const gp = Math.max(...Object.values(m).map((x) => num0(x.gamesPlayed))), tg = T?.by[it.teamId]?.gp || gp || 1;
    const share = Math.min(1, gp / tg);
    return { raw, share, pts: raw * missOdds(it.status) * share };
  }
  function injuries(path, tid, T) {
    const list = (S.injuriesFor(path)?.teams.find((t) => t.id === tid)?.list || []).map((it) => ({ it, p: price(it, path, T), imp: S.injImpact(it, path) }));
    list.sort((a, b) => (b.p?.pts ?? 0) - (a.p?.pts ?? 0) || (b.imp?.score ?? 0) - (a.imp?.score ?? 0));
    return { list, pts: list.reduce((t, x) => t + (x.p?.pts || 0), 0), wait: list.some((x) => x.p?.wait) };
  }

  // ------------------------------------------------------------ our number
  // k: games of league-average play mixed in, so a hot start doesn't run the rating
  const MODEL = { "basketball/nba": { home: 2.2, k: 8, b2b: 1.5, gap: 2.5 }, "basketball/wnba": { home: 2, k: 8, b2b: 1.5, gap: 2.5 }, "football/nfl": { home: 1.7, k: 5, b2b: 0, gap: 2 } };
  function strength(T, id, sched) {   // rating adjusted for the opponents faced
    const t = T.by[id];
    if (!t) return null;
    const opp = sched.games.filter((g) => g.state === "post" && T.by[g.opp.id] && !g.old).map((g) => T.by[g.opp.id].rate);
    return { raw: t.rate, sos: mean(opp), rate: t.rate + mean(opp) };
  }
  function number(path, T, A, H, sa, sh, inj, neutral) {
    const M = MODEL[path], a = T && strength(T, A.id, sa), h = T && strength(T, H.id, sh);
    if (!M || !a || !h) return null;
    const shrink = (x, id) => (x.rate * T.by[id].gp) / (T.by[id].gp + M.k);
    const parts = [["Efficiency and schedule", shrink(h, H.id) - shrink(a, A.id)], ["Home court", neutral ? 0 : M.home]];
    if (path === "football/nfl") parts[1][0] = "Home field";
    const b = (sa.spot.b2b ? M.b2b : 0) - (sh.spot.b2b ? M.b2b : 0);
    if (b) parts.push(["Back-to-back", b]);
    const i = inj.a.pts - inj.h.pts;
    if (Math.abs(i) >= 0.05) parts.push(["Injuries", i]);
    return { parts, home: parts.reduce((t, x) => t + x[1], 0), gap: M.gap };   // home: points the home team should win by
  }
  const imp = (o) => (o > 0 ? 100 / (o + 100) : -o / (-o + 100));
  function fair(o1, o2) { if (o1 == null || o2 == null) return null; const a = imp(o1), b = imp(o2); return a / (a + b); }   // the first side's chance with the book's cut taken out

  // ------------------------------------------------------------ player prop checks
  const VOL = { basketball: () => ["Minutes", "minutes"], football: (k) => (/^(PYD|PTD|CMP|ATT|INT|PRY)$/.test(k) ? ["Pass attempts", "passingAttempts"] : /^(REC|RCY|LREC)$/.test(k) ? ["Targets", "receivingTargets"] : /^(RYD|CAR|LRUSH|RRY)$/.test(k) ? ["Carries", "rushingAttempts"] : null), hockey: (k) => (k === "SV" || k === "GA" ? null : ["Ice time", "timeOnIcePerGame"]), baseball: (k) => (/^(H|HR|AHR|RBI|R|HRR|BB|BK)$/.test(k) ? ["At bats", "atBats"] : ["Outs recorded", "outs"]), soccer: (k) => (/^(AGS|G|SOT)$/.test(k) ? ["Shots", "totalShots"] : null) };
  const NAME = { PTS: "points", REB: "rebounds", AST: "assists", "3PM": "threes", STL: "steals", BLK: "blocks", TO: "turnovers", PYD: "passing yards", PTD: "passing TDs", CMP: "completions", ATT: "pass attempts", INT: "interceptions", RYD: "rushing yards", CAR: "carries", REC: "catches", RCY: "receiving yards", SOG: "shots", G: "goals", A: "goals", AGS: "goals", SV: "shots", H: "hits", HR: "home runs", AHR: "home runs", BB: "walks", BK: "strikeouts", K: "strikeouts", HA: "hits", PBB: "walks" };
  const volVal = (r, key) => { const raw = r.raw[key]; if (/^\d+:\d\d$/.test(raw || "")) { const [m, s] = raw.split(":"); return +m + s / 60; } const v = r.vals["g." + key]; return v === undefined ? null : v; };
  const pct = (x) => Math.round(x * 100) + "%";
  /* q: { path, stat, L (book line), rows, teamId, oppId, oppAbbr, odds, outs: [{ name, rows }] }
     returns [{ k, v: 1 over | -1 under | 0 even, t }] */
  function checks(q) {
    const fam = famKey(q.path), F = FAMILIES[fam], pr = propOf(F, q.stat), out = [];
    const line = q.L.yes ? 0.5 : q.L.line, val = (r) => pr.sum.reduce((a, k) => a + (logVal(r, k) || 0), 0);
    const all = q.rows || [], season = all.filter((r) => !r.prev), base = season.length >= 5 ? season : all, l5 = all.slice(0, 5), l10 = all.slice(0, 10);
    if (!base.length) return out;
    const add = (k, v, t) => out.push({ k, v, t });
    // volume first
    const vol = VOL[fam]?.(q.stat);
    if (vol && base.length >= 6) {
      const a = l5.map((r) => volVal(r, vol[1])).filter((x) => x != null), b = base.map((r) => volVal(r, vol[1])).filter((x) => x != null);
      if (a.length > 3 && mean(b) > 0) { const d = mean(a) / mean(b) - 1; add("Volume", d > 0.05 ? 1 : d < -0.05 ? -1 : 0, `${vol[0]}: ${f1(mean(a))} over the last 5, ${f1(mean(b))} ${base === season ? "this season" : "before"}`); }
    }
    // what the opponent gives up
    const T = table(q.path), D = T && T.by[q.oppId];
    if (D && D.allow[q.stat] != null) {
      const n = T.n, rk = rankOf(T, (x) => x.allow?.[q.stat], q.oppId), third = n / 3;
      const given = { SV: "takes", K: "has", INT: "forces", TO: "forces", STL: "has", HA: "gets", PBB: "draws", BK: "records" }[q.stat] || "allows";
      add("Matchup", rk <= third ? 1 : rk > n - third ? -1 : 0, `${q.oppAbbr} ${given} ${f1(D.allow[q.stat])} ${NAME[q.stat] || "a game"} a game, ${rk <= n / 2 ? `${rk === 1 ? "" : ord(rk) + " "}most` : `${n - rk + 1 === 1 ? "" : ord(n - rk + 1) + " "}fewest`} of ${n}`);
    }
    // pace and game script
    if (fam === "basketball" && D && T.by[q.teamId]) {
      const p = (D.pace + T.by[q.teamId].pace) / 2, d = p / T.pace - 1;
      add("Pace", d > 0.012 ? 1 : d < -0.012 ? -1 : 0, `About ${f1(p)} possessions expected, league average ${f1(T.pace)}`);
    }
    const sp = q.odds?.sp?.[q.teamId]?.line;
    if (sp != null && fam === "basketball" && Math.abs(sp) >= 10) add("Game script", -1, `Blowout risk: the spread is ${f1(Math.abs(sp))}, so starters may sit late`);
    if (sp != null && fam === "football" && Math.abs(sp) >= 6.5 && vol) {
      const run = vol[1] === "rushingAttempts", fav = sp < 0;
      add("Game script", run === fav ? 1 : -1, fav ? `Favored by ${f1(-sp)}: ahead late means more ${run ? "carries" : "running, less passing"}` : `${f1(sp)}-point underdog: behind late means ${run ? "fewer carries" : "more passing"}`);
    }
    // who benefits when a teammate is out
    (q.outs || []).forEach((o) => {
      const ids = new Set(o.rows.map((r) => r.id));
      const without = season.filter((r) => !ids.has(r.id)), withHim = season.filter((r) => ids.has(r.id));
      if (without.length < 3 || withHim.length < 3) return;
      const a = mean(without.map(val)), b = mean(withHim.map(val)), d = b ? a / b - 1 : 0;
      add("Teammate out", d > 0.08 ? 1 : d < -0.08 ? -1 : 0, `${f1(a)} a game in ${without.length} without ${o.name}, ${f1(b)} with`);
    });
    // form, then price
    if (l10.length >= 5) { const h = l10.filter((r) => val(r) > line).length / l10.length; add("Recent form", h >= 0.6 ? 1 : h <= 0.4 ? -1 : 0, `Over in ${l10.filter((r) => val(r) > line).length} of the last ${l10.length}, averaging ${f1(mean(l10.map(val)))}`); }
    const p = q.L.yes ? (q.L.over != null ? imp(q.L.over) : null) : fair(q.L.over, q.L.under);
    if (p != null && base.length >= 10) { const h = base.filter((r) => val(r) > line).length / base.length; add("Price", h - p >= 0.06 ? 1 : h - p <= -0.06 ? -1 : 0, `The price implies ${pct(p)}. The over has hit ${pct(h)} in ${base.length} games${base === season ? " this season" : ""}`); }
    if (!q.L.yes && q.L.openLine != null && q.L.openLine !== q.L.line && !q.L.alt) add("Line move", q.L.line > q.L.openLine ? 1 : -1, `Opened at ${q.L.openLine}, now ${q.L.line}`);
    return out;
  }
  const score = (c) => ({ up: c.filter((x) => x.v > 0).length, down: c.filter((x) => x.v < 0).length });

  // ------------------------------------------------------------ quick flags for a game card (cheap: today's and yesterday's scoreboards)
  function played(path, ymd) {   // ids of teams that played the day before
    const d = new Date(ymd + "T12:00:00"); d.setDate(d.getDate() - 1);
    const sp = SPORTS.find((s) => s.path === path), y = ymdLocal(d).replaceAll("-", "");
    const c = loadQ(`${S.API}${path}/scoreboard?dates=${y}${sp?.groups ? `&groups=${sp.groups}&limit=400` : ""}`);
    if (!c.data) return null;
    const ids = new Map();
    (c.data.events || []).forEach((e) => { if (/postponed|cancell?ed/i.test(e.status.type.name)) return; const k = e.competitions[0].competitors; k.forEach((x) => ids.set(String(x.team.id), Number(x.score) - Number(k.find((z) => z !== x)?.score))); });
    return ids;
  }
  function flags(path, ev, odds) {   // [{ t, team }]
    const fam = famKey(path), out = [], [A, H] = ev.teams;
    if (/^basketball\/(nba|wnba)$|^hockey/.test(path)) {
      const ids = played(path, ymdLocal(new Date(ev.date)));
      if (ids) { const a = ids.has(A.id), h = ids.has(H.id); if (a && h) out.push({ t: "Both teams played last night" }); else if (a || h) out.push({ t: `${(a ? A : H).name} on a back-to-back`, team: a ? A : H }); }
    }
    const sp = odds?.sp?.[H.id]?.line, op = odds?.spOpen?.[H.id];
    if (sp != null && op != null && Math.abs(sp - op) >= (/hockey|baseball|soccer/.test(fam) ? 9 : 1.5)) { const to = sp < op ? H : A; out.push({ t: `Spread moved ${f1(Math.abs(sp - op))} toward ${to.name}`, team: to }); }
    const tl = odds?.total?.line, to = odds?.total?.openLine;
    if (tl != null && to != null && Math.abs(tl - to) >= ({ basketball: 3, football: 2 }[fam] || 1.5)) out.push({ t: `Total ${tl > to ? "up" : "down"} from ${to} to ${tl}` });
    if (sp != null && fam === "basketball" && Math.abs(sp) >= 12) out.push({ t: `Blowout risk, ${f1(Math.abs(sp))}-point spread` });
    return out;
  }
  return { table, rankOf, spot, injuries, number, fair, imp, checks, score, flags, strength, sgn, ord, famKey, MODEL, clear: () => Object.keys(tables).forEach((k) => delete tables[k]) };
};
