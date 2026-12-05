/* =====================================================================
   BETTORSDATA ODDS SERVER — a Cloudflare Worker.
   Keeps The Odds API key private, saves each answer so every visitor shares it,
   and stops spending credits once the day's limit is reached.

   Set these on the Worker in Cloudflare (never in this file, it's public):
     ODDS_KEY       secret        your key from the-odds-api.com
     CACHE          KV namespace  where answers are saved
     DAILY_CREDITS  text          optional, 15 if not set (the free plan is 500 a month)
     LINES_MINUTES  text          optional, 240 if not set: how old game lines can get
     PROPS_MINUTES  text          optional, 240 if not set: how old player props can get

   GET /status                                   is it set up, and credits used today
   GET /lines?league=basketball/nba              spreads, moneylines, totals (3 credits)
   GET /props?league=basketball/nba&game=<id>    player props for one game (up to 5 credits)
       &saved=1                                  only if already saved (0 credits)
   ===================================================================== */
const P = (...m) => m;
const HOOPS = P("player_points", "player_rebounds", "player_assists", "player_threes", "player_points_rebounds_assists");
const GRID = P("player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions", "player_anytime_td");
const SOCCER = P("player_goal_scorer_anytime", "player_shots_on_target", "player_shots");
const LEAGUES = {
  "football/nfl": ["americanfootball_nfl", GRID], "football/college-football": ["americanfootball_ncaaf", GRID],
  "basketball/nba": ["basketball_nba", HOOPS], "basketball/wnba": ["basketball_wnba", HOOPS],
  "basketball/mens-college-basketball": ["basketball_ncaab", HOOPS], "basketball/womens-college-basketball": ["basketball_wncaab", []],
  "hockey/nhl": ["icehockey_nhl", P("player_shots_on_goal", "player_points", "player_assists", "player_goal_scorer_anytime", "player_total_saves")],
  "baseball/mlb": ["baseball_mlb", P("batter_hits", "batter_home_runs", "batter_hits_runs_rbis", "batter_rbis", "pitcher_strikeouts")],
  "soccer/eng.1": ["soccer_epl", SOCCER], "soccer/uefa.champions": ["soccer_uefa_champs_league", SOCCER], "soccer/esp.1": ["soccer_spain_la_liga", SOCCER],
  "soccer/ita.1": ["soccer_italy_serie_a", SOCCER], "soccer/ger.1": ["soccer_germany_bundesliga", SOCCER], "soccer/fra.1": ["soccer_france_ligue_one", SOCCER],
  "soccer/usa.1": ["soccer_usa_mls", SOCCER], "soccer/mex.1": ["soccer_mexico_ligamx", []], "soccer/uefa.europa": ["soccer_uefa_europa_league", []],
};
const SITES = /^https?:\/\/(www\.)?bettorsdata\.com$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const busy = new Map();   // two visitors asking at once share one paid request
const today = () => new Date().toISOString().slice(0, 10);

function slim(g) {
  return { id: g.id, home: g.home_team, away: g.away_team, start: g.commence_time, books: (g.bookmakers || []).map((b) => ({
    key: b.key, name: b.title, link: b.link || null,
    markets: Object.fromEntries((b.markets || []).map((m) => [m.key, (m.outcomes || []).map((o) => ({ n: o.name, p: o.price, ...(o.point != null ? { pt: o.point } : {}), ...(o.description ? { who: o.description } : {}), ...(o.link || m.link ? { l: o.link || m.link } : {}) }))])),
  })) };
}
async function saved(env, key, minutes) {
  const v = await env.CACHE.get(key, "json");
  return v && { ...v, fresh: Date.now() - v.at < minutes * 60000 };
}
async function buy(env, key, path, markets, pick) {
  const cap = Number(env.DAILY_CREDITS) || 15, spendKey = "spend:" + today();
  const spent = Number(await env.CACHE.get(spendKey)) || 0;
  if (spent + markets.length > cap) return { limit: true };
  const q = new URLSearchParams({ apiKey: env.ODDS_KEY.trim(), regions: "us", markets: markets.join(","), oddsFormat: "american", includeLinks: "true" });
  const r = await fetch(`https://api.the-odds-api.com/v4/sports/${path}?${q}`);
  const cost = Number(r.headers.get("x-requests-last")) || 0, left = r.headers.get("x-requests-remaining");
  if (cost) await env.CACHE.put(spendKey, String(spent + cost), { expirationTtl: 172800 });
  if (left != null) await env.CACHE.put("left", left);
  if (!r.ok) return { error: r.status };
  const v = { at: Date.now(), data: pick(await r.json()) };
  await env.CACHE.put(key, JSON.stringify(v), { expirationTtl: 172800 });
  return { v };
}
async function serve(env, key, minutes, only, go) {
  const old = await saved(env, key, minutes);
  if (old?.fresh || only) return { old };
  if (!busy.has(key)) busy.set(key, go().finally(() => busy.delete(key)));
  return { old, ...(await busy.get(key)) };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get("Origin") || "";
    const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
      "Content-Type": "application/json", "Cache-Control": status === 200 ? "public, max-age=60" : "no-store", Vary: "Origin", ...(SITES.test(origin) ? { "Access-Control-Allow-Origin": origin } : {}) } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: SITES.test(origin) ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET" } : {} });
    if (req.method !== "GET") return send({ error: "GET only" }, 405);
    const ready = { key: !!env.ODDS_KEY, cache: !!env.CACHE };
    if (url.pathname === "/status") return send({ ok: ready.key && ready.cache, ...ready, dailyLimit: Number(env.DAILY_CREDITS) || 15, usedToday: ready.cache ? Number(await env.CACHE.get("spend:" + today())) || 0 : null, leftThisMonth: ready.cache ? Number(await env.CACHE.get("left")) || null : null });
    if (!ready.key || !ready.cache) return send({ error: "Not set up yet" }, 503);
    const league = url.searchParams.get("league") || "", L = Object.hasOwn(LEAGUES, league) ? LEAGUES[league] : null;
    if (!L) return send({ error: "Unknown league" }, 404);
    const [sport, props] = L, linesKey = "lines:" + league;
    try {
      let r;
      if (url.pathname === "/lines") r = await serve(env, linesKey, Number(env.LINES_MINUTES) || 240, false, () => buy(env, linesKey, `${sport}/odds/`, ["h2h", "spreads", "totals"], (d) => d.map(slim)));
      else if (url.pathname === "/props") {
        const id = url.searchParams.get("game") || "", only = url.searchParams.get("saved") === "1";
        if (!/^[a-f0-9]{32}$/.test(id) || !props.length) return send({ error: "No props" }, 404);
        // only games we already know about, so made-up ids can't spend credits
        if (!only && !(await env.CACHE.get(linesKey, "json"))?.data.some((g) => g.id === id)) return send({ error: "Unknown game" }, 404);
        r = await serve(env, "props:" + id, Number(env.PROPS_MINUTES) || 240, only, () => buy(env, "props:" + id, `${sport}/events/${id}/odds`, props, slim));
      } else return send({ error: "Not found" }, 404);
      const v = r.v || r.old;
      if (v) return send({ updated: new Date(v.at).toISOString(), data: v.data });
      return r.limit ? send({ error: "limit" }, 429) : r.error ? send({ error: "source", status: r.error }, 502) : send({ error: "Not saved" }, 404);
    } catch (_) { return send({ error: "server" }, 500); }
  },
};
