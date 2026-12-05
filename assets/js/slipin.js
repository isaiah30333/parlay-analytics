/* =====================================================================
   COPY A SLIP IN — turns a sportsbook bet slip (pasted text or a screenshot)
   into a parlay here. Screenshots are read in the browser with Tesseract;
   nothing is uploaded. Names are matched to ESPN players and teams, then to
   their game. Bets this site can't grade are listed, never guessed.
   ===================================================================== */
window.PASlipIn = function (S) {
  "use strict";
  const { $, esc, lookup, parse, interpret, getJSON, urls, teamOf, awayHome, propOf, FAMILIES, fmtOdds, ymdLocal, uid, toast, nav } = S;
  const OCR = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const BOOKS = [[/draft ?kings/i, "DraftKings"], [/fan ?duel/i, "FanDuel"], [/bet ?mgm/i, "BetMGM"], [/caesars/i, "Caesars"], [/fanatics/i, "Fanatics"], [/bet ?365/i, "bet365"], [/prize ?picks/i, "PrizePicks"], [/underdog/i, "Underdog"]];
  // bets on part of a game, or firsts, would be graded wrong against the full game
  const PARTIAL = /\b(1st|2nd|3rd|4th|first|second|third|fourth|last)\b.*\b(half|quarter|period|inning|innings|set|basket|touchdown|td|goal|goalscorer|scorer|team|to score)\b|\b[1-4][HQP]\b|\b(double|triple)[- ]double\b|\btotal bases\b|\bsingles\b|\bwinning margin\b|\brace to\b|\bboth teams\b/i;
  const SPECIAL = [
    [/\b(pts|points) ?(\+|and|&|,) ?(reb|rebs|rebounds) ?(\+|and|&|,|, and) ?(ast|asts|assists)\b|\bpra\b/i, { basketball: "PRA" }], [/\b(pts|points) ?(\+|and|&) ?(reb|rebs|rebounds)\b/i, { basketball: "PR" }], [/\b(pts|points) ?(\+|and|&) ?(ast|asts|assists)\b/i, { basketball: "PA" }],
    [/\b(reb|rebs|rebounds) ?(\+|and|&) ?(ast|asts|assists)\b/i, { basketball: "RA" }], [/\b(steals|stl) ?(\+|and|&) ?(blocks|blk)\b/i, { basketball: "SB" }], [/\bhits ?(\+|and|&) ?runs ?(\+|and|&) ?rbis?\b/i, { baseball: "HRR" }],
    [/\brush(ing)? ?(\+|and|&) ?rec(eiving)? ?(yards|yds)\b/i, { football: "RRY" }], [/\bpass(ing)? ?(\+|and|&) ?rush(ing)? ?(yards|yds)\b/i, { football: "PRY" }], [/\blongest rec(eption)?\b/i, { football: "LREC" }], [/\blongest rush\b/i, { football: "LRUSH" }], [/\b(rush(ing)? )?attempts\b|\bcarries\b/i, { football: "CAR" }],
    [/\bany ?time (td|touchdown)( scorer)?\b|\bto score (a |an )?(td|touchdown)\b/i, { football: "ATD" }], [/\bany ?time goal ?(scorer)?\b|\bto score a goal\b/i, { hockey: "AGS", soccer: "AGS" }], [/\bto hit a home run\b/i, { baseball: "AHR" }],
    [/\bmade threes\b|\b3[- ]?(point|pt)[a-z]* (fg|field goals?)( made)?\b/i, { basketball: "3PM" }], [/\brebs?\b/i, { basketball: "REB" }], [/\basts?\b/i, { basketball: "AST", hockey: "A" }],
  ];
  const WORDS = /\b(money ?line|ml|spread( betting)?|handicap|puck line|run line|alternate|alt|total|match|game|winner|to|win|record|score|scorer|player|over|under|more|less|higher|lower|parlay|sgpx?|same|leg|legs|picks?|open|settled|pending|active|live|final|won|lost|placed|bet|bets|slip|receipt|wager|stake|risk|payout|pays|potential|total odds|odds|cash|out|share|id|boost|boosted|profit|today|tomorrow|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|am|pm|et|est|ct|mt|pt|st|nd|rd|th|incl|including|overtime|draftkings|fanduel|betmgm|caesars|fanatics|prizepicks|underdog|bet365|sportsbook|my|new|nba|nfl|nhl|mlb|wnba|ncaaf|ncaab|gp|and|the|of|in|a|returned|return|yards|yds)\b/gi;

  function readLine(raw) {
    let t = raw.replace(/[−–—]/g, "-").replace(/[•·|]/g, " ").replace(/\b(early (payout|win)|odds boost|profit boost|reuse selections|cash ?out( available)?)\b/gi, " ").replace(/\s+/g, " ").trim();
    if (!/[a-z0-9]/i.test(t)) return null;
    const r = { raw: t };
    if (/^[A-Z]{2,4}\s*[-,/ ]\s*(?:#?\d{1,2}\s*[-,/ ]?\s*)?(?:[A-Z]{1,2}|[A-Z]{1,2}\/[A-Z]{1,2})$/.test(t)) return null;   // "SA - C": a player's team and position
    if (PARTIAL.test(t)) { r.partial = true; return r; }
    const take = (re, fn) => { const m = t.match(re); if (m) { fn(m); t = t.replace(m[0], " "); } return !!m; };
    if (/\$|payout|wager|stake|\bpays\b|bet id|receipt|total odds/i.test(t)) return null;      // money and receipt lines are read separately
    if (/\b(parlay|sgpx?|\d+ (legs?|picks?|selections?))\b/i.test(t)) return null;
    const g = t.replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b.*$|\d{1,2}:\d\d.*$/i, "").match(/^(.*?[a-z].*?)\s+(?:@|vs\.?|v|at)\s+(.*[a-z].*)$/i);
    if (g && !/\b(over|under|shots)\b/i.test(t)) { r.match = [g[1], g[2]].map((x) => x.replace(/[^A-Za-z0-9 .'&-]/g, " ").replace(/\s\d+\s*$|^\s*\d+\s/, " ").trim()); return r; }
    take(/(?:^|\s)([+-]\d{3,5})(?!\S)/, (m) => { r.odds = Number(m[1]); }) || take(/\beven\b/i, () => { r.odds = 100; });
    for (const [re, fam] of SPECIAL) if (take(re, () => { r.stat = fam; })) break;
    if (/\bmoney ?line\b|\bML\b|\bto win\b|\bwinner\b/i.test(t)) r.mkt = "ml";
    if (/\bspread\b|\bhandicap\b|\bpuck line\b|\brun line\b/i.test(t)) r.mkt = "spread";
    if (/\btotal\b/i.test(t)) r.total = true;
    take(/\b(over|more|higher|under|less|lower)\b(?: than)?(?:\s*\(?(\d{1,3}(?:\.\d)?)\)?)?/i, (m) => { r.side = /over|more|higher/i.test(m[1]) ? "over" : "under"; if (m[2]) r.line = Number(m[2]); }) || take(/(?:^|\s)([OU])\s?(\d{1,3}(?:\.\d)?)(?!\S)/, (m) => { r.side = m[1] === "O" ? "over" : "under"; r.line = Number(m[2]); });
    take(/(?:^|\s)(\d{1,3})\+/, (m) => { r.side = "over"; r.line = Number(m[1]) - 0.5; });
    take(/(?:^|\s)([+-]\d{1,2}(?:\.\d)?)(?![\d.])/, (m) => { r.hcap = Number(m[1]); });
    if (!r.stat) { const p = parse(t.replace(/\b(\d+)\s+(?=[a-z])/gi, " ")); if (p.stat) { r.stat = p.stat; t = t.replace(/\b(pass(ing)?|rush(ing)?|rec(eiving)?)\b ?(yards|yds|tds?|touchdowns?)?|\b(points?|pts|rebounds?|assists?|steals?|blocks?|turnovers?|completions?|interceptions?|receptions?|catches|touchdowns?|tds?|sacks?|tackles?|threes|three[- ]?pointers?|3[- ]?(pointers?|pts?|pm)( made)?|shots( on (goal|target))?|saves|goals?|home runs?|hits|rbis?|strikeouts?)\b/gi, " "); } }
    if (r.stat && r.line == null) take(/(?:^|\s)(\d{1,3}\.5)(?!\S)/, (m) => { r.line = Number(m[1]); });
    const name = t.replace(WORDS, " ").replace(/\([^)]*\)/g, " ").replace(/(?:^|\s)\d{1,4}(?:st|nd|rd|th)?(?=\s|$)(?!\S)/g, (m) => (/49|76/.test(m) ? m : " ")).replace(/[^\p{L}0-9 .'’-]/gu, " ").replace(/(^|\s)[-.']+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    if (/\p{L}{3}/u.test(name) || /^(49|76)ers$/i.test(name)) r.name = name.split(" ").slice(0, 6).join(" ");
    return r.name || r.side || r.stat || r.mkt || r.hcap != null || r.odds != null || r.line != null || r.total ? r : null;
  }

  function receipt(text) {   // stake, price and sportsbook, wherever they are on the slip
    const t = text.replace(/[−–—]/g, "-"), n = (m) => (m ? Number(m[1].replace(/,/g, "")) : null);
    const lines = t.split(/\n/).map((x) => x.trim());
    const head = lines.find((l) => /\b(parlay|sgpx?|picks|legs|selections|total odds)\b/i.test(l) && /[+-]\d{3,6}/.test(l)), i = lines.findIndex((l) => /\b(parlay|sgpx?|\d+ (legs|picks|selections))\b/i.test(l));
    const o = head || (i >= 0 && /^[+-]\d{3,6}$/.test(lines[i + 1] || "") ? lines[i + 1] : "");
    // bet365 puts the labels side by side: "Wager  To Return" over "$10.00  $481.95"
    const two = t.match(/\b(?:wager|stake|risk|bet amount)\s+(?:to (?:return|pay)|potential (?:payout|return)|payout)\s*\n?\s*\$\s?([\d,]+(?:\.\d\d)?)\s+\$\s?([\d,]+(?:\.\d\d)?)/i);
    const ret = two ? n([0, two[2]]) : n(t.match(/\b(?:to return|to pay|potential (?:payout|return)|total payout)\b\s*:?\s*\$\s?([\d,]+(?:\.\d\d)?)/i));
    const stake = two ? n([0, two[1]]) : n(t.match(/\b(?:total )?(?:wager|stake|risk|bet amount|entry|bet)\b\s*:?\s*\$\s?([\d,]+(?:\.\d\d)?)/i) || t.match(/\$\s?([\d,]+(?:\.\d\d)?)\s*(?:\n\s*)?(?:total )?(?:wager|stake|entry|to win|to pay)/i));
    let odds = o ? Number(o.match(/[+-]\d{3,6}/)[0]) : null;
    // several Same Game Parlay boxes, each with its own price: the whole slip's price is what it returns
    const boxes = lines.filter((l) => /\b(parlay|sgpx?)\b/i.test(l) && /[+-]\d{3,6}/.test(l)).length;
    if ((boxes > 1 || odds == null) && stake > 0 && ret > stake) { const d = ret / stake; odds = d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)); }
    return { stake, odds, book: (BOOKS.find(([re]) => re.test(t)) || [])[1] || "" };
  }

  // ------------------------------------------------------------ the game this team is playing: on now, next, or just finished
  const sched = {};
  function gamesOf(path, id) {
    const key = path + id;
    return (sched[key] ||= (async () => {
      const u = urls.schedule(path, id), ds = await Promise.all([getJSON(u), /^soccer/.test(path) ? getJSON(u + "?fixture=true").catch(() => ({})) : {}]);
      return ds.flatMap((d) => d.events || []).map((e) => { const c = e.competitions?.[0]; return c && { id: String(e.id), date: e.date, state: ((c.status || e.status || {}).type || {}).state, teams: awayHome(c.competitors.map(teamOf)) }; }).filter(Boolean);
    })());
  }
  async function gameFor(path, id, opp) {
    const now = Date.now(), L = (await gamesOf(path, id)).filter((g) => { const d = (new Date(g.date) - now) / 864e5; return d > -2.5 && d < 10 && (!opp || g.teams.some((t) => t.id === opp)); }).sort((a, b) => new Date(a.date) - new Date(b.date));
    return L.find((g) => g.state === "in") || L.find((g) => g.state === "pre") || L[L.length - 1] || null;
  }

  async function readSlip(text) {
    const rows = text.split(/\n/).map(readLine).filter(Boolean);
    // who each name is (several legs often share one)
    const names = [...new Set(rows.map((r) => r.name).filter(Boolean))].slice(0, 40), who = {};
    await Promise.all(names.map(async (n) => { who[n] = (await lookup(n, 10).catch(() => [])).filter((e) => e.match || e.score > 7); }));
    for (const r of rows) if (r.match) { const x = await interpret(r.match.join(" vs ")).catch(() => null); if (x?.type === "teams") r.game = [x.a, x.b]; else r.match = null; }
    const pick = (r, stat) => { const l = who[r.name] || [], f = stat && l.filter((e) => e.kind === "team" || stat[window.sportByKey(e.sk).family]); return (f?.length ? f : l)[0] || null; };
    rows.forEach((r) => { if (r.name && !who[r.name]?.length) { r.lost = r.name; delete r.name; } });

    // put lines together into legs: a new name, or a second line or stat, starts the next one
    const legs = [];
    let cur = null, game = null;
    const flush = () => { if (cur && (cur.name || cur.side || cur.partial || cur.lost || cur.stat)) legs.push(cur); cur = null; };
    const full = (c) => c && (c.mkt === "ml" || c.hcap != null || (c.line != null && (c.stat || c.total)) || (c.stat && Object.values(c.stat).some((k) => /^(ATD|AGS|AHR)$/.test(k)) && c.name));
    rows.forEach((r) => {
      if (r.game) { game = r.game; if (cur && !cur.game) cur.game = game; return; }
      if (r.partial) { if (cur && !full(cur) && !cur.partial) { cur.partial = true; cur.raw += " " + r.raw; } else { flush(); cur = { raw: r.raw, partial: true }; } return; }
      const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
      if (cur && !r.name && !r.lost && r.side == null && r.line == null && r.hcap == null && r.odds == null && ((r.stat && same(r.stat, cur.stat)) || (r.mkt && !r.stat && r.mkt === cur.mkt))) return;
      const bits = ["side", "line", "hcap", "stat", "mkt"], clash = cur && ((r.name && (cur.name || cur.partial) && r.name !== cur.name) || (r.side && cur.side) || (r.line != null && cur.line != null) || (r.stat && cur.stat && full(cur)) || (r.hcap != null && cur.hcap != null) || (r.lost && (cur.lost || cur.name)) || (r.name && cur.lost)
        || (full(cur) && (r.side || r.line != null || r.hcap != null || r.stat || (r.mkt === "ml" && cur.mkt !== "ml"))) || (cur.side && r.hcap != null) || (cur.hcap != null && r.side));
      if (clash) flush();
      if (!cur) { if (!r.name && !r.lost && !bits.some((k) => r[k] != null) && !r.total) return; cur = { raw: "" }; }
      cur.raw = (cur.raw + " " + r.raw).trim();
      ["name", "lost", "total", "odds", ...bits].forEach((k) => { if (r[k] != null && cur[k] == null) cur[k] = r[k]; });
    });
    flush();

    const out = [], miss = [];
    for (const c of legs) {
      const e = c.name ? pick(c, c.stat) : null, no = (why) => { if (c.partial || c.side || c.hcap != null || c.stat || c.mkt || (e?.kind === "player" && e.score > 13)) miss.push({ raw: c.raw, why, who: e?.id, k: e && c.stat?.[window.sportByKey(e.sk).family] }); };
      if (c.partial) { no("Only full-game bets can be tracked here"); continue; }
      const g = c.game || (!e ? game : null);
      let L = e, market, extra = {};
      if (e?.kind === "player") {
        const sp = window.sportByKey(e.sk), fam = FAMILIES[sp.family];
        if (sp.kind !== "team") { no("Add this one from the sport's page"); continue; }
        const k = c.stat?.[sp.family], pr = k && propOf(fam, k);
        if (!pr) { no(c.stat ? "This stat can't be tracked for that sport" : "Couldn't tell which stat"); continue; }
        if (!pr.yes && c.line == null) { no("Couldn't read the line"); continue; }
        if (!pr.yes && !c.side) { no("Couldn't tell over or under"); continue; }
        market = "prop";
        let tid = e.teamId;
        if (!tid || sp.key === "soccer") tid = String((await getJSON(urls.athlete(e.path, e.id)).catch(() => null))?.athlete?.team?.id || tid);
        extra = { playerId: e.id, pick: e.name, headshot: e.img, stat: k, pos: e.pos, teamId: tid, ...(pr.yes ? {} : { line: c.line, side: c.side }) };
      } else if (e) {
        if (window.sportByKey(e.sk).kind !== "team") { no("Add this one from the sport's page"); continue; }
        if (c.side && c.line != null) { market = "teamTotal"; extra = { teamId: e.id, line: c.line, side: c.side }; }
        else if (c.hcap != null && c.mkt !== "ml") { market = "spread"; extra = { teamId: e.id, line: c.hcap }; }
        else if (c.mkt === "ml" || c.odds != null) { market = "ml"; extra = { teamId: e.id }; }
        else { no("Couldn't tell the bet"); continue; }
      } else if (c.side && c.line != null && g && !c.lost) { L = g[0]; market = "total"; extra = { line: c.line, side: c.side }; }
      else { no(c.lost ? `Couldn't find "${c.lost}"` : "Couldn't tell which game"); continue; }
      const tid = extra.teamId || L.id, opp = g && L.path === g[0].path && g.some((t) => t.id === tid) ? g.find((t) => t.id !== tid)?.id : null;
      const ev = await gameFor(L.path, tid, opp).catch(() => null);
      if (!ev) { no("No game found for this in the next week"); continue; }
      const t = ev.teams.find((x) => x.id === extra.teamId), sp = window.sportByKey(L.sk);
      if (market !== "total" && !t) { no("Couldn't match the team"); continue; }
      out.push({ id: uid(), sport: sp.key, sportLabel: sp.leagues ? sp.leagues[L.li].label : sp.label, path: L.path, kind: "team", eventId: ev.id, compId: null, date: ymdLocal(new Date(ev.date)).replaceAll("-", ""), market, matchup: `${ev.teams[0].abbr} at ${ev.teams[1].abbr}`,
        odds: c.odds ?? null, teams: ev.teams.map((x) => ({ id: x.id, abbr: x.abbr, logo: x.logo })), ...(market !== "prop" && t ? { pick: t.name, logo: t.logo } : {}), ...extra, _when: ev.date });
    }
    const seen = new Set();   // text read twice (a name repeated on the slip) shouldn't add a leg twice
    // a heading that repeats a leg already read ("Jayden Daniels - Alt Passing Yds") isn't a missing bet
    const left = miss.filter((m) => !m.who || !out.some((l) => l.playerId === m.who && (!m.k || l.stat === m.k)) || /\d/.test(m.raw));
    return { legs: out.filter((l) => { const k = [l.eventId, l.market, l.playerId, l.teamId, l.stat, l.side, l.line].join("|"); return !seen.has(k) && seen.add(k); }), miss: left, ...receipt(text) };
  }

  // ------------------------------------------------------------ screenshots
  let ocr;
  const script = () => (ocr ||= new Promise((ok, no) => { if (window.Tesseract) return ok(); const s = document.createElement("script"); s.src = OCR; s.onload = ok; s.onerror = () => { ocr = null; no(new Error("load")); }; document.head.append(s); }));
  async function prep(file) {   // bigger, gray, and dark text on white: what the reader handles best
    const im = await createImageBitmap(file), k = Math.min(3, Math.max(1, 1500 / im.width), Math.sqrt(14e6 / (im.width * im.height))), c = document.createElement("canvas");
    c.width = im.width * k; c.height = im.height * k;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high"; x.drawImage(im, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) { p[i] = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]; sum += p[i]; }
    const inv = sum / (p.length / 4) < 120;
    for (let i = 0; i < p.length; i += 4) { let v = inv ? 255 - p[i] : p[i]; v = Math.max(0, Math.min(255, (v - 128) * 1.5 + 128)); p[i] = p[i + 1] = p[i + 2] = v; }
    x.putImageData(d, 0, 0);
    return c;
  }
  async function readImage(file, say) {
    say("Loading the reader");
    await script();
    const img = await prep(file), w = await window.Tesseract.createWorker("eng", 1, { logger: (m) => { if (m.status === "recognizing text") say(`Reading the screenshot ${Math.round(m.progress * 100)}%`); } });
    try { return (await w.recognize(img)).data.text; } finally { w.terminate(); }
  }

  // ------------------------------------------------------------ the form
  function open() {
    let res = null, run = 0;
    S.form("Copy a slip in", `<p class="wide muted small mn-help">Add a screenshot of your bet slip from any sportsbook, or paste its text. It's read on your device and isn't uploaded.</p>
      <label class="btn btn-ghost btn-sm si-file">Choose a screenshot<input type="file" accept="image/*"></label>
      <label class="fld wide"><span>Slip text. Fix anything that was misread, then press Read it.</span><textarea class="input" name="text" rows="6" placeholder="Nikola Jokic Over 25.5 Points -115&#10;Denver Broncos -3.5 -110"></textarea></label>
      <button type="button" class="btn btn-ghost btn-sm" data-si-read>Read it</button><div class="wide" data-si-out aria-live="polite"></div>`, (v, f) => {
      if (!res?.legs.length) return "Read a slip first.";
      const keep = res.legs.filter((l) => f.elements["leg-" + l.id]?.checked).map(({ _when, ...l }) => l);
      if (!keep.length) return "Keep at least one leg.";
      const stake = v.stake ? parseFloat(v.stake.replace(/[$,]/g, "")) : 0, odds = v.odds?.trim() ? S.parseOddsInput(v.odds) : null;
      // with a leg missing, the copy could win when the real slip lost
      if (v.placed && (res.miss.length || keep.length < res.legs.length)) return "Some legs aren't included, so the result could be wrong. Fix the text above, or uncheck this and log the bet in Money.";
      if (v.placed && !(stake > 0)) return "Enter the amount you bet.";
      if (v.odds?.trim() && odds == null) return "Odds should look like +650.";
      if (v.placed && odds == null && keep.some((l) => l.odds == null)) return "Enter the odds for the whole slip.";
      const name = `${res.book || "Copied"} ${keep.length > 1 ? "parlay" : "bet"}`;
      S.addSlip({ name, legs: keep, stake: stake > 0 ? stake : 10, ...(v.placed ? { placed: { book: v.book, at: ymdLocal(), odds, free: false } } : {}) });
      toast(`${name} added, ${keep.length} ${keep.length === 1 ? "leg" : "legs"}`);
      nav("#parlays");
    }, "Add parlay", (f) => {
      const out = f.querySelector("[data-si-out]"), ta = f.elements.text, say = (m) => { out.innerHTML = `<div class="an-wait"><span class="spin" aria-hidden="true"></span>${esc(m)}</div>`; };
      const read = async () => {
        const me = ++run;
        res = null; f.querySelector(".mn-err").textContent = "";
        if (!ta.value.trim()) { out.innerHTML = ""; return; }
        say("Matching players and games");
        const r = await readSlip(ta.value).catch(() => null);
        if (me !== run) return;
        if (!r) { out.innerHTML = `<p>Couldn't reach the player list. Try Read it again.</p>`; return; }
        res = r;
        out.innerHTML = `${r.legs.length ? `<b>Found ${r.legs.length} ${r.legs.length === 1 ? "leg" : "legs"}. Check each one.</b><ul class="si-legs">${r.legs.map((l) => `<li><label><input type="checkbox" name="leg-${l.id}" checked>${S.legPic(l)}<span><b>${esc(S.slipTitle(l))}</b><em>${esc(`${l.matchup}, ${S.fmtWhen(l._when)}`)}</em></span><span class="mono">${fmtOdds(l.odds)}</span></label></li>`).join("")}</ul>` : `<p>No legs found. Check that the text has the player or team and the line.</p>`}
          ${r.miss.length ? `<b>Not added</b><ul class="si-miss">${r.miss.map((m) => `<li>${esc(m.raw)}<em>${esc(m.why)}</em></li>`).join("")}</ul>` : ""}
          ${r.legs.length ? `<label class="mn-check"><input type="checkbox" name="placed" ${r.stake && !r.miss.length ? "checked" : ""}> I placed this bet, so count it in Money</label><div class="mn-fields">${S.fld("Amount bet", `<input class="input" name="stake" value="${r.stake ?? ""}" inputmode="decimal" autocomplete="off">`)}${S.fld("Odds for the whole slip", `<input class="input" name="odds" value="${fmtOdds(r.odds)}" placeholder="+650" autocomplete="off">`)}${S.fld("Sportsbook", S.bookSel(r.book || "DraftKings"))}</div>` : ""}`;
      };
      const image = async (file) => {
        const me = ++run; res = null;
        try { const t = await readImage(file, (m) => me === run && say(m)); if (me !== run) return; ta.value = t.split("\n").map((x) => x.trim()).filter(Boolean).join("\n"); read(); }
        catch (_) { if (me === run) out.innerHTML = `<p>Couldn't read that picture. On a phone you can press and hold the text in the screenshot, copy it, and paste it here.</p>`; }
      };
      f.querySelector("input[type=file]").onchange = (e) => e.target.files[0] && image(e.target.files[0]);
      f.querySelector("[data-si-read]").onclick = read;
      f.onpaste = (e) => { const im = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (im) { e.preventDefault(); image(im); } else if (e.target === ta) setTimeout(read, 0); };
    });
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-slip-in]")) open(); });
  return { readSlip };
};
