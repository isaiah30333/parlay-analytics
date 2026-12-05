/* =====================================================================
   BETTORSDATA SERVER — a Cloudflare Worker at api.bettorsdata.com.
   1. Odds: keeps The Odds API key private, saves each answer so every visitor
      shares it, and stops spending credits once the day's limit is reached.
   2. Accounts: Google sign-in, and each person's parlays, bets and dashboards
      saved in a Cloudflare D1 database so they follow them to any device.

   Set these on the Worker in Cloudflare (never in this file, it's public):
     ODDS_KEY          secret        your key from the-odds-api.com
     CACHE             KV namespace  where odds answers are saved
     DB                D1 database   accounts and saved data (tables are made on first use)
     GOOGLE_CLIENT_ID  text          the Client ID from Google Cloud, same as googleClientId in config.js
     DAILY_CREDITS     text          optional, 15 if not set (the free plan is 500 a month)
     LINES_MINUTES     text          optional, 240 if not set: how old game lines can get
     PROPS_MINUTES     text          optional, 240 if not set: how old player props can get

   GET /status                                   is it set up, and credits used today
   GET /lines?league=basketball/nba              spreads, moneylines, totals (3 credits)
   GET /props?league=basketball/nba&game=<id>    player props for one game (up to 5 credits)
       &saved=1                                  only if already saved (0 credits)

   Accounts (the site sends its cookie; only bettorsdata.com may call these):
   POST /auth/google  {credential}               check Google's sign-in token, start a session
   POST /auth/signout                            end this session
   GET  /me                                      who is signed in
   POST /me  {username, adult}                   pick a username and confirm 21+
   POST /me/delete                               delete the account and everything saved
   GET  /username?name=x                         is a username free
   GET  /data                                    when each saved item last changed
   GET  /data?keys=a,b                           the saved items themselves
   PUT  /data  {key, value}                      save one item (value null removes it)
   POST /feedback  {kind, message, email}        anyone can send; signed-in people are named
                                                 (read it in Cloudflare: D1 › bettorsdata › Console,
                                                  SELECT * FROM feedback ORDER BY at DESC)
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

// ===================================================================== accounts
// Only these browser saves go to the account. They're the same ones "Save a file" backs up.
const DATA_KEYS = new Set(["parlay-analytics:v2", "pa-money:v1", "pa-dashboards:v1"]);
const MAX_ITEM = 1500000;           // characters per saved item (D1 rows top out near 2 MB)
const SESSION_DAYS = 60;
const COOKIE = "bd_session";
const RESERVED = new Set(["admin", "administrator", "bettorsdata", "support", "help", "official", "staff", "mod", "moderator", "root", "system", "null", "undefined", "me", "api", "www", "team"]);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT, name TEXT, picture TEXT,
     username TEXT UNIQUE COLLATE NOCASE, adult_at INTEGER, created_at INTEGER NOT NULL, seen_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS user_data (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key))`,
  `CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
     email TEXT, user_id TEXT, username TEXT, device TEXT, ip_hash TEXT)`,
  `CREATE INDEX IF NOT EXISTS feedback_ip ON feedback(ip_hash, at)`,
];
const FEEDBACK_KINDS = new Set(["idea", "bug", "other"]);
let schemaReady = null;
const ensureSchema = (db) => (schemaReady ||= db.batch(SCHEMA.map((q) => db.prepare(q))).catch((e) => { schemaReady = null; throw e; }));

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const sha256 = async (t) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

// Google's public keys, kept for as long as Google says they're good
let googleKeys = { at: 0, ttl: 0, keys: [] };
async function googleKey(kid) {
  const fresh = () => Date.now() - googleKeys.at < googleKeys.ttl;
  if (!fresh() || !googleKeys.keys.some((k) => k.kid === kid)) {
    const r = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!r.ok) throw new Error("google keys");
    const age = Number((r.headers.get("Cache-Control") || "").match(/max-age=(\d+)/)?.[1]) || 3600;
    googleKeys = { at: Date.now(), ttl: Math.min(age, 86400) * 1000, keys: (await r.json()).keys || [] };
  }
  const jwk = googleKeys.keys.find((k) => k.kid === kid);
  return jwk && crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}
// The sign-in button hands the site a token signed by Google. Check it ourselves, never trust the browser.
// Returns the token's contents, or { why } naming the check that failed (safe to show: no secrets in it).
async function verifyGoogle(token, clientId) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return { why: "format" };
  let head, body;
  try { head = JSON.parse(new TextDecoder().decode(unb64url(parts[0]))); body = JSON.parse(new TextDecoder().decode(unb64url(parts[1]))); } catch (_) { return { why: "format" }; }
  if (head.alg !== "RS256" || !head.kid) return { why: "alg" };
  const key = await googleKey(head.kid);
  if (!key) return { why: "key" };
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  const now = Date.now() / 1000;
  if (!ok) return { why: "signature" };
  if (body.aud !== clientId) return { why: "client-id" };
  if (!["accounts.google.com", "https://accounts.google.com"].includes(body.iss)) return { why: "issuer" };
  if (!(body.exp > now) || (body.iat && body.iat > now + 300)) return { why: "expired" };
  if (!body.sub) return { why: "account" };
  if (body.email_verified !== true && body.email_verified !== "true") return { why: "email" };
  return body;
}
// pasting into Cloudflare can bring along spaces, line breaks or quote marks
const cleanId = (v) => String(v || "").trim().replace(/^["']|["']$/g, "").trim();

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, picture: u.picture, email: u.email, ready: !!(u.username && u.adult_at) });
const cookieOf = (req) => (req.headers.get("Cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1] || "";
const setCookie = (v, days) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.round(days * 86400)}`;

async function currentUser(req, env) {
  const tok = cookieOf(req);
  if (!/^[A-Za-z0-9_-]{43}$/.test(tok)) return null;
  const row = await env.DB.prepare(`SELECT u.*, s.token_hash, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).bind(await sha256(tok)).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

async function account(req, env, url, send) {
  const path = url.pathname, method = req.method, now = Date.now();
  const body = async () => { try { return await req.json(); } catch (_) { return {}; } };
  await ensureSchema(env.DB);

  if (path === "/auth/google" && method === "POST") {
    const g = await verifyGoogle((await body()).credential, cleanId(env.GOOGLE_CLIENT_ID));
    if (g.why) return send({ error: `That sign-in didn't check out (${g.why}). Try again.`, why: g.why }, 401);
    let u = await env.DB.prepare("SELECT * FROM users WHERE google_sub = ?").bind(g.sub).first();
    if (u) await env.DB.prepare("UPDATE users SET email = ?, name = ?, picture = ?, seen_at = ? WHERE id = ?").bind(g.email || null, g.name || null, g.picture || null, now, u.id).run();
    else await env.DB.prepare("INSERT INTO users (id, google_sub, email, name, picture, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), g.sub, g.email || null, g.name || null, g.picture || null, now, now).run();
    u = await env.DB.prepare("SELECT * FROM users WHERE google_sub = ?").bind(g.sub).first();
    const tok = randomToken();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(u.id, now),
      env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256(tok), u.id, now, now + SESSION_DAYS * 864e5),
    ]);
    return send({ user: publicUser(u) }, 200, { "Set-Cookie": setCookie(tok, SESSION_DAYS) });
  }

  if (path === "/username" && method === "GET") {
    const name = url.searchParams.get("name") || "";
    const why = usernameProblem(name);
    if (why) return send({ free: false, why });
    const me = await currentUser(req, env);
    const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(name).first();
    return send({ free: !taken || taken.id === me?.id, why: taken && taken.id !== me?.id ? "Someone already has that name." : "" });
  }

  const me = await currentUser(req, env);
  // "last active", for counting active users. At most one write an hour per person.
  if (me && now - (me.seen_at || 0) > 36e5) await env.DB.prepare("UPDATE users SET seen_at = ? WHERE id = ?").bind(now, me.id).run();

  if (path === "/feedback" && method === "POST") {
    const b = await body(), msg = String(b.message || "").trim(), kind = FEEDBACK_KINDS.has(b.kind) ? b.kind : "other";
    const email = String(b.email || "").trim().slice(0, 200);
    if (msg.length < 3) return send({ error: "Write a little more first." }, 400);
    if (msg.length > 4000) return send({ error: "That's too long. Keep it under 4,000 characters." }, 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send({ error: "That email doesn't look right." }, 400);
    const ip = await sha256((req.headers.get("CF-Connecting-IP") || "") + "|" + (env.GOOGLE_CLIENT_ID || ""));
    const recent = await env.DB.prepare("SELECT count(*) n FROM feedback WHERE ip_hash = ? AND at > ?").bind(ip, now - 36e5).first();
    if (recent.n >= 5) return send({ error: "Thanks! That's a lot of feedback for one hour. Try again later." }, 429);
    await env.DB.prepare("INSERT INTO feedback (at, kind, message, email, user_id, username, device, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(now, kind, msg, email || null, me?.id || null, me?.username || null, String(b.device || "").slice(0, 300) || null, ip).run();
    return send({ ok: true });
  }

  if (path === "/auth/signout" && method === "POST") {
    if (me) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(me.token_hash).run();
    return send({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }
  if (!me) return send({ error: "Not signed in" }, 401);

  if (path === "/me" && method === "GET") return send({ user: publicUser(me) });
  if (path === "/me" && method === "POST") {
    const b = await body(), name = String(b.username || "").trim();
    const why = usernameProblem(name);
    if (why) return send({ error: why }, 400);
    if (b.adult !== true) return send({ error: "You need to be 21 or older to use an account." }, 400);
    const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND id != ?").bind(name, me.id).first();
    if (taken) return send({ error: "Someone already has that name." }, 409);
    try { await env.DB.prepare("UPDATE users SET username = ?, adult_at = COALESCE(adult_at, ?) WHERE id = ?").bind(name, now, me.id).run(); }
    catch (_) { return send({ error: "Someone already has that name." }, 409); }   // two people picked it at the same moment
    return send({ user: publicUser({ ...me, username: name, adult_at: me.adult_at || now }) });
  }
  if (path === "/me/delete" && method === "POST") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM user_data WHERE user_id = ?").bind(me.id),
      env.DB.prepare("UPDATE feedback SET user_id = NULL, username = NULL WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
    ]);
    return send({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }

  if (path === "/data" && method === "GET") {
    const keys = (url.searchParams.get("keys") || "").split(",").filter((k) => DATA_KEYS.has(k));
    if (!keys.length) {
      const { results } = await env.DB.prepare("SELECT key, updated_at FROM user_data WHERE user_id = ?").bind(me.id).all();
      return send({ items: Object.fromEntries(results.map((r) => [r.key, { at: r.updated_at }])) });
    }
    const { results } = await env.DB.prepare(`SELECT key, value, updated_at FROM user_data WHERE user_id = ? AND key IN (${keys.map(() => "?").join(",")})`).bind(me.id, ...keys).all();
    return send({ items: Object.fromEntries(results.map((r) => [r.key, { at: r.updated_at, value: r.value }])) });
  }
  if (path === "/data" && method === "PUT") {
    const b = await body();
    if (!DATA_KEYS.has(b.key)) return send({ error: "Unknown item" }, 400);
    if (b.value === null) {
      await env.DB.prepare("DELETE FROM user_data WHERE user_id = ? AND key = ?").bind(me.id, b.key).run();
      return send({ at: now });
    }
    if (typeof b.value !== "string" || b.value.length > MAX_ITEM) return send({ error: "Too big to save" }, 413);
    try { JSON.parse(b.value); } catch (_) { return send({ error: "Not saved data" }, 400); }
    await env.DB.prepare(`INSERT INTO user_data (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(me.id, b.key, b.value, now).run();
    return send({ at: now });
  }
  return send({ error: "Not found" }, 404);
}
function usernameProblem(n) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(n)) return "Use 3 to 20 letters, numbers or underscores.";
  if (RESERVED.has(n.toLowerCase())) return "That name is reserved.";
  return "";
}
const ACCOUNT_PATHS = new Set(["/auth/google", "/auth/signout", "/me", "/me/delete", "/username", "/data", "/feedback"]);

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get("Origin") || "", ours = SITES.test(origin);
    const acct = ACCOUNT_PATHS.has(url.pathname);
    const send = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: {
      "Content-Type": "application/json", "Cache-Control": status === 200 && !acct ? "public, max-age=60" : "no-store", Vary: "Origin",
      ...(ours ? { "Access-Control-Allow-Origin": origin, ...(acct ? { "Access-Control-Allow-Credentials": "true" } : {}) } : {}), ...extra } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ours ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": acct ? "GET, POST, PUT" : "GET",
      ...(acct ? { "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Credentials": "true", "Access-Control-Max-Age": "86400" } : {}) } : {} });
    if (acct) {
      if (!env.DB || !env.GOOGLE_CLIENT_ID) return send({ error: "Accounts aren't set up yet" }, 503);
      // only our own pages may use an account, so another site can't act for a signed-in visitor
      if (!ours) return send({ error: "Not allowed" }, 403);
      try { return await account(req, env, url, send); } catch (_) { return send({ error: "server" }, 500); }
    }
    if (req.method !== "GET") return send({ error: "GET only" }, 405);
    const ready = { key: !!env.ODDS_KEY, cache: !!env.CACHE };
    if (url.pathname === "/status") return send({ ok: ready.key && ready.cache, ...ready, accounts: !!env.DB && !!env.GOOGLE_CLIENT_ID, dailyLimit: Number(env.DAILY_CREDITS) || 15, usedToday: ready.cache ? Number(await env.CACHE.get("spend:" + today())) || 0 : null, leftThisMonth: ready.cache ? Number(await env.CACHE.get("left")) || null : null });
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
