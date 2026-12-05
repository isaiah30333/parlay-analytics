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
     GOOGLE_CLIENT_ID  text          optional: another Google Client ID to accept (the site's own is SITE_CLIENT_ID below)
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
   Social (reading is open to everyone; posting, liking, commenting and following need an account):
   GET  /feed?mode=all|following&before=<ms>      newest public parlays, 20 at a time
   GET  /profile?name=<username>                 a person's profile and public parlays
   POST /posts  {name, legs, stake, odds, caption, showStake}   post a parlay to Social
   POST /posts/delete  {id}                      take your post down
   POST /like  {id, on}                          like or unlike a post
   GET  /comments?post=<id>                      a post's comments
   POST /comments  {post, body}                  comment on a post
   POST /comments/delete  {id}                   delete your comment, or any comment on your post
   POST /follow  {username, on}                  follow or unfollow someone
   POST /report  {post | comment, reason}        flag something for review
                                                 (SELECT * FROM reports ORDER BY at DESC)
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
  `CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, at INTEGER NOT NULL, name TEXT NOT NULL, legs TEXT NOT NULL,
     stake REAL, odds INTEGER, show_stake INTEGER NOT NULL DEFAULT 0, caption TEXT)`,
  `CREATE INDEX IF NOT EXISTS posts_at ON posts(at)`,
  `CREATE INDEX IF NOT EXISTS posts_user ON posts(user_id, at)`,
  `CREATE TABLE IF NOT EXISTS likes (post_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, post_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, at)`,
  `CREATE INDEX IF NOT EXISTS comments_user ON comments(user_id, at)`,
  `CREATE TABLE IF NOT EXISTS follows (follower_id TEXT NOT NULL, followee_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (follower_id, followee_id))`,
  `CREATE INDEX IF NOT EXISTS follows_followee ON follows(followee_id)`,
  `CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id TEXT NOT NULL, post_id TEXT, comment_id TEXT, reason TEXT)`,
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
  if (!clientId.includes(body.aud)) return { why: "client-id" };
  if (!["accounts.google.com", "https://accounts.google.com"].includes(body.iss)) return { why: "issuer" };
  if (!(body.exp > now) || (body.iat && body.iat > now + 300)) return { why: "expired" };
  if (!body.sub) return { why: "account" };
  if (body.email_verified !== true && body.email_verified !== "true") return { why: "email" };
  return body;
}
// pasting into Cloudflare can bring along spaces, line breaks or quote marks
const cleanId = (v) => String(v || "").trim().replace(/^["']|["']$/g, "").trim();
// The site's Client ID (same as googleClientId in config.js). It's public, so it lives here too:
// sign-in works even if the GOOGLE_CLIENT_ID setting in Cloudflare is missing or pasted wrong.
const SITE_CLIENT_ID = "473768009863-ov0n4cs3u4vmjvjkn3d84dtb08gdj33p.apps.googleusercontent.com";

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
    const g = await verifyGoogle((await body()).credential, [SITE_CLIENT_ID, cleanId(env.GOOGLE_CLIENT_ID)].filter(Boolean));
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

  if (method === "GET" && (path === "/feed" || path === "/profile" || path === "/comments")) return social(req, env, url, send, me);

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
      env.DB.prepare("DELETE FROM likes WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM comments WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM posts WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM follows WHERE follower_id = ? OR followee_id = ?").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM reports WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
    ]);
    return send({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }

  if (SOCIAL_WRITES.has(path) && method === "POST") {
    if (!me.username || !me.adult_at) return send({ error: "Pick a username first." }, 403);
    return social(req, env, url, send, me);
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
// ===================================================================== social
const SOCIAL_WRITES = new Set(["/posts", "/posts/delete", "/like", "/comments", "/comments/delete", "/follow", "/report"]);
const MAX_LEGS = 25, MAX_LEGS_TEXT = 60000;
// only what a post needs to show and grade each leg; anything else a browser sends is dropped
const LEG_FIELDS = ["id", "sport", "sportLabel", "path", "kind", "market", "eventId", "compId", "date", "matchup", "pick", "pickId", "playerId", "teamId", "teamName",
  "stat", "statLabel", "line", "side", "odds", "logo", "headshot", "flag", "teams", "period", "pos", "tiebreak"];   // not "final": viewers grade every leg from ESPN themselves, so results can't be faked
function cleanLegs(legs) {
  if (!Array.isArray(legs) || !legs.length || legs.length > MAX_LEGS) return null;
  const out = legs.map((l) => {
    if (!l || typeof l !== "object" || !l.sport || !l.path || !l.eventId) return null;
    const o = {};
    for (const k of LEG_FIELDS) if (l[k] != null) o[k] = l[k];
    return o;
  });
  if (out.some((x) => !x)) return null;
  const text = JSON.stringify(out);
  return text.length <= MAX_LEGS_TEXT ? text : null;
}
const POST_COLS = `p.id, p.at, p.name, p.legs, p.odds, p.caption, CASE WHEN p.show_stake = 1 THEN p.stake END AS stake, u.username,
  (SELECT count(*) FROM likes l WHERE l.post_id = p.id) AS likes, (SELECT count(*) FROM comments c WHERE c.post_id = p.id) AS comments`;
const postOut = (r) => ({ id: r.id, at: r.at, name: r.name, legs: JSON.parse(r.legs), odds: r.odds, stake: r.stake ?? null, caption: r.caption || "",
  username: r.username, likes: r.likes, comments: r.comments, liked: !!r.liked, mine: !!r.mine });
const uid12 = () => b64url(crypto.getRandomValues(new Uint8Array(9)));
async function tooMany(env, sql, args, n) { return ((await env.DB.prepare(sql).bind(...args).first())?.n || 0) >= n; }

async function social(req, env, url, send, me) {
  const path = url.pathname, now = Date.now(), my = me?.id || "";
  const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const mineCols = `, EXISTS(SELECT 1 FROM likes x WHERE x.post_id = p.id AND x.user_id = ?) AS liked, p.user_id = ? AS mine`;

  if (path === "/feed") {
    const before = Number(url.searchParams.get("before")) || now + 1, following = url.searchParams.get("mode") === "following";
    if (following && !me) return send({ error: "Not signed in" }, 401);
    const { results } = await env.DB.prepare(`SELECT ${POST_COLS}${mineCols} FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.at < ? ${following ? "AND p.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?)" : ""} ORDER BY p.at DESC LIMIT 20`)
      .bind(my, my, before, ...(following ? [my] : [])).all();
    return send({ posts: results.map(postOut) });
  }
  if (path === "/profile") {
    const u = await env.DB.prepare(`SELECT id, username, created_at,
        (SELECT count(*) FROM follows WHERE followee_id = users.id) AS followers, (SELECT count(*) FROM follows WHERE follower_id = users.id) AS following,
        EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = users.id) AS me_follows
      FROM users WHERE username = ? AND adult_at IS NOT NULL`).bind(my, url.searchParams.get("name") || "").first();
    if (!u) return send({ error: "No one has that username." }, 404);
    const before = Number(url.searchParams.get("before")) || now + 1;
    const { results } = await env.DB.prepare(`SELECT ${POST_COLS}${mineCols} FROM posts p JOIN users u ON u.id = p.user_id WHERE p.user_id = ? AND p.at < ? ORDER BY p.at DESC LIMIT 20`)
      .bind(my, my, u.id, before).all();
    return send({ user: { username: u.username, joined: u.created_at, followers: u.followers, following: u.following, iFollow: !!u.me_follows, isMe: u.id === my }, posts: results.map(postOut) });
  }
  if (path === "/comments" && req.method === "GET") {
    const { results } = await env.DB.prepare(`SELECT c.id, c.at, c.body, u.username, c.user_id = ? AS mine, p.user_id = ? AS on_mine
      FROM comments c JOIN users u ON u.id = c.user_id JOIN posts p ON p.id = c.post_id WHERE c.post_id = ? ORDER BY c.at LIMIT 200`).bind(my, my, url.searchParams.get("post") || "").all();
    return send({ comments: results.map((c) => ({ id: c.id, at: c.at, body: c.body, username: c.username, canDelete: !!(c.mine || c.on_mine) })) });
  }

  if (path === "/posts") {
    const legs = cleanLegs(b.legs);
    if (!legs) return send({ error: `A post needs 1 to ${MAX_LEGS} legs.` }, 400);
    const name = String(b.name || "Parlay").trim().slice(0, 40) || "Parlay", caption = String(b.caption || "").trim().slice(0, 500);
    const stake = Number(b.stake) > 0 ? Math.min(Math.round(Number(b.stake) * 100) / 100, 1e6) : null;
    const odds = Number.isInteger(b.odds) && Math.abs(b.odds) >= 100 && Math.abs(b.odds) < 1e7 ? b.odds : null;
    if (await tooMany(env, "SELECT count(*) n FROM posts WHERE user_id = ? AND at > ?", [me.id, now - 864e5], 20)) return send({ error: "That's 20 posts today. Try again tomorrow." }, 429);
    const id = uid12();
    await env.DB.prepare("INSERT INTO posts (id, user_id, at, name, legs, stake, odds, show_stake, caption) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, me.id, now, name, legs, stake, odds, b.showStake ? 1 : 0, caption || null).run();
    return send({ id });
  }
  if (path === "/posts/delete") {
    const p = await env.DB.prepare("SELECT user_id FROM posts WHERE id = ?").bind(String(b.id || "")).first();
    if (!p || p.user_id !== me.id) return send({ error: "That isn't your post." }, 403);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM likes WHERE post_id = ?").bind(b.id), env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(b.id),
      env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(b.id),
    ]);
    return send({ ok: true });
  }
  if (path === "/like") {
    const id = String(b.id || "");
    if (!(await env.DB.prepare("SELECT 1 FROM posts WHERE id = ?").bind(id).first())) return send({ error: "That post is gone." }, 404);
    await env.DB.prepare(b.on ? "INSERT OR IGNORE INTO likes (post_id, user_id, at) VALUES (?, ?, ?)" : "DELETE FROM likes WHERE post_id = ? AND user_id = ? AND ? > 0").bind(id, me.id, now).run();
    const n = await env.DB.prepare("SELECT count(*) n FROM likes WHERE post_id = ?").bind(id).first();
    return send({ likes: n.n, liked: !!b.on });
  }
  if (path === "/comments") {
    const id = String(b.post || ""), body = String(b.body || "").trim();
    if (!body) return send({ error: "Write something first." }, 400);
    if (body.length > 500) return send({ error: "Keep comments under 500 characters." }, 400);
    if (!(await env.DB.prepare("SELECT 1 FROM posts WHERE id = ?").bind(id).first())) return send({ error: "That post is gone." }, 404);
    if (await tooMany(env, "SELECT count(*) n FROM comments WHERE user_id = ? AND at > ?", [me.id, now - 36e5], 30)) return send({ error: "That's a lot of comments for one hour. Try again later." }, 429);
    const cid = uid12();
    await env.DB.prepare("INSERT INTO comments (id, post_id, user_id, at, body) VALUES (?, ?, ?, ?, ?)").bind(cid, id, me.id, now, body).run();
    return send({ comment: { id: cid, at: now, body, username: me.username, canDelete: true } });
  }
  if (path === "/comments/delete") {
    const c = await env.DB.prepare("SELECT c.user_id, p.user_id AS owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?").bind(String(b.id || "")).first();
    if (!c || (c.user_id !== me.id && c.owner !== me.id)) return send({ error: "You can't delete that comment." }, 403);
    await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(b.id).run();
    return send({ ok: true });
  }
  if (path === "/follow") {
    const t = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND adult_at IS NOT NULL").bind(String(b.username || "")).first();
    if (!t) return send({ error: "No one has that username." }, 404);
    if (t.id === me.id) return send({ error: "You can't follow yourself." }, 400);
    await env.DB.prepare(b.on ? "INSERT OR IGNORE INTO follows (follower_id, followee_id, at) VALUES (?, ?, ?)" : "DELETE FROM follows WHERE follower_id = ? AND followee_id = ? AND ? > 0").bind(me.id, t.id, now).run();
    const n = await env.DB.prepare("SELECT count(*) n FROM follows WHERE followee_id = ?").bind(t.id).first();
    return send({ followers: n.n, iFollow: !!b.on });
  }
  if (path === "/report") {
    const post = b.post ? String(b.post) : null, comment = b.comment ? String(b.comment) : null;
    if (!post && !comment) return send({ error: "Nothing to report." }, 400);
    if (await tooMany(env, "SELECT count(*) n FROM reports WHERE user_id = ? AND at > ?", [me.id, now - 864e5], 30)) return send({ error: "That's a lot of reports today." }, 429);
    await env.DB.prepare("INSERT INTO reports (at, user_id, post_id, comment_id, reason) VALUES (?, ?, ?, ?, ?)").bind(now, me.id, post, comment, String(b.reason || "").slice(0, 300) || null).run();
    return send({ ok: true });
  }
  return send({ error: "Not found" }, 404);
}

function usernameProblem(n) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(n)) return "Use 3 to 20 letters, numbers or underscores.";
  if (RESERVED.has(n.toLowerCase())) return "That name is reserved.";
  return "";
}
const ACCOUNT_PATHS = new Set(["/auth/google", "/auth/signout", "/me", "/me/delete", "/username", "/data", "/feedback", "/feed", "/profile", ...SOCIAL_WRITES]);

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
      if (!env.DB) return send({ error: "Accounts aren't set up yet" }, 503);
      // only our own pages may use an account, so another site can't act for a signed-in visitor
      if (!ours) return send({ error: "Not allowed" }, 403);
      try { return await account(req, env, url, send); } catch (_) { return send({ error: "server" }, 500); }
    }
    if (req.method !== "GET") return send({ error: "GET only" }, 405);
    const ready = { key: !!env.ODDS_KEY, cache: !!env.CACHE };
    if (url.pathname === "/status") return send({ ok: ready.key && ready.cache, ...ready, accounts: !!env.DB, dailyLimit: Number(env.DAILY_CREDITS) || 15, usedToday: ready.cache ? Number(await env.CACHE.get("spend:" + today())) || 0 : null, leftThisMonth: ready.cache ? Number(await env.CACHE.get("left")) || null : null });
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
