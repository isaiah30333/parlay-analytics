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
     ADMIN_EMAILS      text          optional: Google emails allowed to open admin.html, comma separated
     DAILY_CREDITS     text          optional, 15 if not set (the free plan is 500 a month)
     FAST_MINUTES      text          optional, 60 if not set: how often game lines are bought when a game is about to start
                                     (quieter times are spaced out from this: see linesPlan below)
     PROPS_MINUTES     text          optional, 240 if not set: how old player props can get

   GET /status                                   is it set up, and credits used today
   GET /lines?league=basketball/nba              spreads, moneylines, totals (3 credits)
   GET /props?league=basketball/nba&game=<id>    player props for one game (up to 5 credits)
       &saved=1                                  only if already saved (0 credits)

   Accounts (the site sends its cookie; only bettorsdata.com may call these):
   POST /auth/google  {credential}               check Google's sign-in token, start a session
   POST /auth/signout                            end this session
   GET  /me                                      who is signed in
   POST /me  {username, adult, terms}            pick a username, confirm 21+ and agree to the Terms and Privacy policy
   POST /me/terms                                agree to the Terms and Privacy policy (accounts made before they were asked)
   POST /me/delete                               delete the account and everything saved
   GET  /username?name=x                         is a username free
   GET  /data                                    when each saved item last changed
   GET  /data?keys=a,b                           the saved items themselves
   PUT  /data  {key, value}                      save one item (value null removes it)
   Social (everything here needs an account with a username, reading included):
   GET  /feed?mode=all|following&topic=<t>&before=<ms>   newest posts, 20 at a time: everyone's, or people you follow plus your own (topic: just that topic)
   GET  /topics                                  topics people posted about most this week
   GET  /profile?name=<username>                 a person's profile and posts
   GET  /users?q=<text>                          find people by username (names starting with it first)
   POST /posts  {caption, topic, name, legs, stake, odds, showStake}   post anything: words, a parlay, or both
                (a leg may carry proof: up to 3 {t, v} stat lines the poster chose to show under it)
   POST /tail  {id, on}                          tail a posted parlay (it's copied in the browser; this counts it)
   POST /posts/delete  {id}                      take your post down
   POST /like  {id, on}                          like or unlike a post
   GET  /comments?post=<id>                      a post's comments and replies, with likes
   POST /comments  {post, body, parent}          comment on a post, or reply to a comment (parent)
   POST /comments/like  {id, on}                 like or unlike a comment
   POST /comments/delete  {id}                   delete your comment, or any comment on your post (its replies go too)
   POST /follow  {username, on}                  follow or unfollow someone
   GET  /chat?room=<room>&after=<ms>             a game's live chat: the last 80 messages, or only those newer than after
   POST /chat  {room, body}                      say something in a game's chat (rooms: game:<sport>:<event>, bout:<sport>:<a>-<b>)
   POST /chat/delete  {id}                       delete your own chat message
   POST /report  {post | comment | chat, reason} flag something for review
                                                 (SELECT * FROM reports ORDER BY at DESC)
   GET  /leaderboard?week=YYYY-MM-DD             a week's % board and $ board (weeks start Monday, US Eastern)
   Leaderboard: when a parlay is posted, the server looks up each leg's market price itself
   (DraftKings, from ESPN) and keeps that, not what the poster typed. Ranked parlays are game
   lines only (moneyline, spread, total, draw), one leg per game, every game not yet started.
   The server settles them from ESPN final scores: on a schedule if a Cron Trigger is set on
   this Worker (every 15 minutes is plenty), and also whenever someone opens the leaderboard.
   GET  /admin                                   sign-ups, active people, sign-ins and outs, feedback, reports
                                                 (only for accounts whose email is in ADMIN_EMAILS)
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
// the credit day runs on US Eastern time, so one night's games aren't split across two days
const today = () => dayOf(Date.now());

function slim(g) {
  return { id: g.id, home: g.home_team, away: g.away_team, start: g.commence_time, books: (g.bookmakers || []).map((b) => ({
    key: b.key, name: b.title, link: b.link || null,
    markets: Object.fromEntries((b.markets || []).map((m) => [m.key, (m.outcomes || []).map((o) => ({ n: o.name, p: o.price, ...(o.point != null ? { pt: o.point } : {}), ...(o.description ? { who: o.description } : {}), ...(o.link || m.link ? { l: o.link || m.link } : {}) }))])),
  })) };
}
async function saved(env, key, minutes) {
  const v = await env.CACHE.get(key, "json");
  return v && { ...v, fresh: Date.now() - v.at < (typeof minutes === "function" ? minutes(v) : minutes) * 60000 };
}
// share: how much of the day's credits this purchase may use (1 = all of them)
async function buy(env, key, path, markets, pick, share = 1) {
  const cap = Number(env.DAILY_CREDITS) || 15, spendKey = "spend:" + today();
  const spent = Number(await env.CACHE.get(spendKey)) || 0;
  if (spent + markets.length > cap * share) return { limit: true };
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
// ---- when to buy new game lines. Credits are few, so they go where people are about to bet.
// Each league's own schedule decides (from the games in its last saved lines), so it follows the
// seasons by itself: college football Saturdays, NFL Sundays, March Madness, a full NBA night.
//   a game starts within 3 hours   every hour (45 minutes on a big slate: 8+ games in the next 12 hours)
//   games later today              every 3 hours (2 on a big slate)
//   next game in the next 2 days   every 8 hours
//   nothing soon, or off season    once a day (so new games still show up)
// It never goes faster than the credits left today allow: they're spread evenly over the hours
// left, so a busy afternoon doesn't leave the night games with old lines. (On a bigger plan
// there are enough credits that this never slows anything down.) The day's credits are also paced: before noon US Eastern a league can use 40% of them, before 5pm 70%,
// so there's some left for the evening, when most games are. A league with a game about to start
// isn't held back. The big four (NFL, college football, NBA, men's college basketball) come first:
// other leagues stop at 70% of the day's credits (85% with a game about to start). Props stop at 60%.
const TOP = new Set(["football/nfl", "football/college-football", "basketball/nba", "basketball/mens-college-basketball"]);
const ETH = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
function linesPlan(env, league, data, now, spent = 0) {
  const fast = Number(env.FAST_MINUTES) || 60, H = 36e5, cap = Number(env.DAILY_CREDITS) || 15;
  const starts = (data || []).map((g) => Date.parse(g.start)).filter((t) => t > now);
  const within = (h) => starts.filter((t) => t - now < h * H).length;
  const soon = within(3) > 0, later = within(12), big = later >= 8, top = TOP.has(league), hour = Number(ETH.format(new Date(now))) % 24;
  const want = soon ? fast * (big ? 0.75 : 1) : later ? fast * (big ? 2 : 3) : within(48) ? fast * 8 : fast * 24;
  const even = ((24 - hour) * 60) / Math.max((cap - spent) / 3, 0.5);   // minutes between purchases if the rest of today's credits were spread out
  const minutes = !data ? 0 : Math.round(Math.max(want, Math.min(even * (top ? 1 : 2), fast * 24)));   // other leagues wait twice as long
  const share = soon ? (top ? 1 : 0.85) : Math.min(top ? 1 : 0.7, hour < 12 ? 0.4 : hour < 17 ? 0.7 : 1);
  return { minutes, share, soon: within(3), today: later, big };
}
async function serve(env, key, minutes, only, go) {
  const old = await saved(env, key, minutes);
  if (old?.fresh || only) return { old };
  if (!busy.has(key)) busy.set(key, go(old).finally(() => busy.delete(key)));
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
  // one row per post: price is the server's own market price (null and why when it can't be ranked).
  // Kept when a post is taken down after its first game starts, so losers can't be erased.
  `CREATE TABLE IF NOT EXISTS ranks (post_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, at INTEGER NOT NULL, price INTEGER, why TEXT, legs TEXT,
     first_start INTEGER, last_start INTEGER, stake REAL, result TEXT, mult REAL, week TEXT, settled_at INTEGER, checked_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS ranks_week ON ranks(week, user_id)`,
  `CREATE INDEX IF NOT EXISTS ranks_open ON ranks(result, last_start)`,
  `CREATE TABLE IF NOT EXISTS comment_likes (comment_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (comment_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS tails (post_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id))`,
  // account activity for the admin page: signup, signin, signout, delete (a deleted account's own rows go with it)
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, user_id TEXT)`,
  `CREATE INDEX IF NOT EXISTS events_at ON events(at)`,
  `CREATE TABLE IF NOT EXISTS active_days (day TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (day, user_id))`,
  // live chat on each game and fight page (kept two weeks)
  `CREATE TABLE IF NOT EXISTS chat (id TEXT PRIMARY KEY, room TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS chat_room ON chat(room, at)`,
  `CREATE INDEX IF NOT EXISTS chat_user ON chat(user_id, at)`,
];
// columns added after a table was first made: each runs once, and "duplicate column" means it already ran
const COLUMNS = [
  ["ALTER TABLE posts ADD COLUMN topic TEXT", "CREATE INDEX IF NOT EXISTS posts_topic ON posts(topic COLLATE NOCASE, at)"],
  ["ALTER TABLE comments ADD COLUMN parent_id TEXT"],   // a reply: the comment it answers
  ["ALTER TABLE reports ADD COLUMN chat_id TEXT"],      // a reported chat message
  ["ALTER TABLE users ADD COLUMN terms_at INTEGER"],    // when they agreed to the Terms and Privacy policy
];
const FEEDBACK_KINDS = new Set(["idea", "bug", "other"]);
let schemaReady = null;
const ensureSchema = (db) => (schemaReady ||= db.batch(SCHEMA.map((q) => db.prepare(q))).then(() => Promise.all(COLUMNS.map(async ([add, ...after]) => {
  try { await db.prepare(add).run(); } catch (e) { if (!/duplicate column/i.test(String(e?.message || e))) throw e; }
  for (const q of after) await db.prepare(q).run();
}))).catch((e) => { schemaReady = null; throw e; }));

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

const isAdmin = (env, u) => !!u?.email && String(env.ADMIN_EMAILS || "").toLowerCase().split(/[\s,]+/).filter(Boolean).includes(u.email.toLowerCase());
const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, picture: u.picture, email: u.email, ready: !!(u.username && u.adult_at), terms: !!u.terms_at });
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
    const isNew = !u;
    if (u) await env.DB.prepare("UPDATE users SET email = ?, name = ?, picture = ?, seen_at = ? WHERE id = ?").bind(g.email || null, g.name || null, g.picture || null, now, u.id).run();
    else await env.DB.prepare("INSERT INTO users (id, google_sub, email, name, picture, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), g.sub, g.email || null, g.name || null, g.picture || null, now, now).run();
    u = await env.DB.prepare("SELECT * FROM users WHERE google_sub = ?").bind(g.sub).first();
    const tok = randomToken();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(u.id, now),
      env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256(tok), u.id, now, now + SESSION_DAYS * 864e5),
      env.DB.prepare("INSERT INTO events (at, kind, user_id) VALUES (?, ?, ?)").bind(now, isNew ? "signup" : "signin", u.id),
      env.DB.prepare("INSERT OR IGNORE INTO active_days (day, user_id) VALUES (?, ?)").bind(dayOf(now), u.id),
    ]);
    return send({ user: { ...publicUser(u), admin: isAdmin(env, u) } }, 200, { "Set-Cookie": setCookie(tok, SESSION_DAYS) });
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
  // and one row per person per day they use the site, for daily active counts
  if (me && (now - (me.seen_at || 0) > 36e5 || dayOf(me.seen_at || 0) !== dayOf(now))) await env.DB.batch([
    env.DB.prepare("UPDATE users SET seen_at = ? WHERE id = ?").bind(now, me.id),
    env.DB.prepare("INSERT OR IGNORE INTO active_days (day, user_id) VALUES (?, ?)").bind(dayOf(now), me.id),
  ]);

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

  // reading Social, the leaderboard and game chat needs an account too (a username, 21+, and the Terms agreed)
  if (method === "GET" && (path === "/feed" || path === "/topics" || path === "/profile" || path === "/comments" || path === "/leaderboard" || path === "/chat" || path === "/users")) {
    if (!me) return send({ error: "Create a free account to see this.", locked: true }, 401);
    if (!me.username || !me.adult_at) return send({ error: "Pick a username first.", locked: true }, 403);
    if (!me.terms_at) return send({ error: "Agree to the Terms of service and Privacy policy first.", terms: true, locked: true }, 403);
    return social(req, env, url, send, me);
  }

  if (path === "/auth/signout" && method === "POST") {
    if (me) await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(me.token_hash),
      env.DB.prepare("INSERT INTO events (at, kind, user_id) VALUES (?, 'signout', ?)").bind(now, me.id),
    ]);
    return send({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }
  if (!me) return send({ error: "Not signed in" }, 401);

  if (path === "/me" && method === "GET") return send({ user: { ...publicUser(me), admin: isAdmin(env, me) } });
  if (path === "/admin" && method === "GET") {
    if (!isAdmin(env, me)) return send({ error: "Not an admin account", admin: false }, 403);
    return send(await adminStats(env, now));
  }
  if (path === "/me" && method === "POST") {
    const b = await body(), name = String(b.username || "").trim();
    const why = usernameProblem(name);
    if (why) return send({ error: why }, 400);
    if (b.adult !== true) return send({ error: "You need to be 21 or older to use an account." }, 400);
    if (!me.terms_at && b.terms !== true) return send({ error: "Agree to the Terms of service and Privacy policy to make an account." }, 400);
    const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND id != ?").bind(name, me.id).first();
    if (taken) return send({ error: "Someone already has that name." }, 409);
    try { await env.DB.prepare("UPDATE users SET username = ?, adult_at = COALESCE(adult_at, ?), terms_at = COALESCE(terms_at, ?) WHERE id = ?").bind(name, now, now, me.id).run(); }
    catch (_) { return send({ error: "Someone already has that name." }, 409); }   // two people picked it at the same moment
    return send({ user: { ...publicUser({ ...me, username: name, adult_at: me.adult_at || now, terms_at: me.terms_at || now }), admin: isAdmin(env, me) } });
  }
  if (path === "/me/terms" && method === "POST") {
    if ((await body()).agree !== true) return send({ error: "Tick the box to agree." }, 400);
    await env.DB.prepare("UPDATE users SET terms_at = COALESCE(terms_at, ?) WHERE id = ?").bind(now, me.id).run();
    return send({ user: { ...publicUser({ ...me, terms_at: me.terms_at || now }), admin: isAdmin(env, me) } });
  }
  if (path === "/me/delete" && method === "POST") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM user_data WHERE user_id = ?").bind(me.id),
      env.DB.prepare("UPDATE feedback SET user_id = NULL, username = NULL WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM likes WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM tails WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").bind(me.id, me.id),
      env.DB.prepare(`DELETE FROM comment_likes WHERE user_id = ? OR comment_id IN (SELECT id FROM comments WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)
        OR parent_id IN (SELECT id FROM comments WHERE user_id = ?))`).bind(me.id, me.id, me.id, me.id),
      env.DB.prepare("DELETE FROM comments WHERE parent_id IN (SELECT id FROM comments WHERE user_id = ?)").bind(me.id),
      env.DB.prepare("DELETE FROM comments WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM posts WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM follows WHERE follower_id = ? OR followee_id = ?").bind(me.id, me.id),
      env.DB.prepare("DELETE FROM reports WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM chat WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM ranks WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM events WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM active_days WHERE user_id = ?").bind(me.id),
      env.DB.prepare("INSERT INTO events (at, kind, user_id) VALUES (?, 'delete', NULL)").bind(now),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
    ]);
    return send({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }

  if (SOCIAL_WRITES.has(path) && method === "POST") {
    if (!me.username || !me.adult_at) return send({ error: "Pick a username first." }, 403);
    if (!me.terms_at) return send({ error: "Agree to the Terms of service and Privacy policy first.", terms: true }, 403);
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
const SOCIAL_WRITES = new Set(["/posts", "/posts/delete", "/like", "/tail", "/comments", "/comments/like", "/comments/delete", "/follow", "/report", "/chat", "/chat/delete"]);
const CHAT_ROOM = /^(game|bout):[a-z0-9]{2,12}:[0-9]{1,14}(-[0-9]{1,14})?$/, MAX_CHAT = 280, CHAT_DAYS = 14;
const MAX_POST = 2000;
// a topic is a short label like "Broncos vs Chiefs" or "Follow my parlay"
const cleanTopic = (t) => String(t || "").replace(/[\u0000-\u001f#]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
const MAX_LEGS = 25, MAX_LEGS_TEXT = 60000;
// only what a post needs to show and grade each leg; anything else a browser sends is dropped
const LEG_FIELDS = ["id", "sport", "sportLabel", "path", "kind", "market", "eventId", "compId", "date", "matchup", "pick", "pickId", "playerId", "teamId", "teamName",
  "stat", "statLabel", "line", "side", "odds", "logo", "headshot", "flag", "teams", "period", "pos", "tiebreak"];   // not "final": viewers grade every leg from ESPN themselves, so results can't be faked
// pick proof: up to 3 stat lines the poster chose for a leg, { t: text, v: 1 for the pick, -1 against, 0 neutral }
const MAX_PROOF = 3, MAX_PROOF_TEXT = 160;
function cleanProof(p) {
  if (!Array.isArray(p)) return null;
  const out = p.slice(0, MAX_PROOF).map((x) => ({ t: String(x?.t || "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_PROOF_TEXT), v: [1, -1].includes(x?.v) ? x.v : 0 })).filter((x) => x.t);
  return out.length ? out : null;
}
function cleanLegs(legs) {
  if (!Array.isArray(legs) || !legs.length || legs.length > MAX_LEGS) return null;
  const out = legs.map((l) => {
    if (!l || typeof l !== "object" || !l.sport || !l.path || !l.eventId) return null;
    const o = {};
    for (const k of LEG_FIELDS) if (l[k] != null) o[k] = l[k];
    const proof = cleanProof(l.proof);
    if (proof) o.proof = proof;
    return o;
  });
  if (out.some((x) => !x)) return null;
  const text = JSON.stringify(out);
  return text.length <= MAX_LEGS_TEXT ? text : null;
}
const POST_COLS = `p.id, p.at, p.name, p.legs, p.odds, p.caption, p.topic, CASE WHEN p.show_stake = 1 THEN p.stake END AS stake, u.username,
  (SELECT count(*) FROM likes l WHERE l.post_id = p.id) AS likes, (SELECT count(*) FROM comments c WHERE c.post_id = p.id) AS comments,
  (SELECT count(*) FROM tails t WHERE t.post_id = p.id) AS tails,
  r.price AS r_price, r.why AS r_why, r.result AS r_result, r.mult AS r_mult`;
const POST_FROM = "FROM posts p JOIN users u ON u.id = p.user_id LEFT JOIN ranks r ON r.post_id = p.id";
const postOut = (r) => ({ id: r.id, at: r.at, name: r.name, legs: JSON.parse(r.legs), odds: r.odds, stake: r.stake ?? null, caption: r.caption || "", topic: r.topic || "",
  username: r.username, likes: r.likes, comments: r.comments, tails: r.tails, liked: !!r.liked, tailed: !!r.tailed, followed: !!r.followed, mine: !!r.mine,
  rank: r.r_price != null ? { price: r.r_price, result: r.r_result || null, mult: r.r_mult ?? null } : r.r_why && r.mine ? { why: r.r_why } : null });
const uid12 = () => b64url(crypto.getRandomValues(new Uint8Array(9)));
async function tooMany(env, sql, args, n) { return ((await env.DB.prepare(sql).bind(...args).first())?.n || 0) >= n; }

async function social(req, env, url, send, me) {
  const path = url.pathname, now = Date.now(), my = me?.id || "";
  const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const mineCols = `, EXISTS(SELECT 1 FROM likes x WHERE x.post_id = p.id AND x.user_id = ?) AS liked, EXISTS(SELECT 1 FROM tails y WHERE y.post_id = p.id AND y.user_id = ?) AS tailed, EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = p.user_id) AS followed, p.user_id = ? AS mine`;

  if (path === "/feed") {
    const before = Number(url.searchParams.get("before")) || now + 1, following = url.searchParams.get("mode") === "following", topic = cleanTopic(url.searchParams.get("topic"));
    if (following && !me) return send({ error: "Not signed in" }, 401);
    const { results } = await env.DB.prepare(`SELECT ${POST_COLS}${mineCols} ${POST_FROM}
      WHERE p.at < ? ${following ? "AND (p.user_id = ? OR p.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?))" : ""} ${topic ? "AND p.topic = ? COLLATE NOCASE" : ""} ORDER BY p.at DESC LIMIT 20`)
      .bind(my, my, my, my, before, ...(following ? [my, my] : []), ...(topic ? [topic] : [])).all();
    return send({ posts: results.map(postOut) });
  }
  if (path === "/profile") {
    const u = await env.DB.prepare(`SELECT id, username, created_at,
        (SELECT count(*) FROM follows WHERE followee_id = users.id) AS followers, (SELECT count(*) FROM follows WHERE follower_id = users.id) AS following,
        EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = users.id) AS me_follows
      FROM users WHERE username = ? AND adult_at IS NOT NULL`).bind(my, url.searchParams.get("name") || "").first();
    if (!u) return send({ error: "No one has that username." }, 404);
    const before = Number(url.searchParams.get("before")) || now + 1;
    const { results } = await env.DB.prepare(`SELECT ${POST_COLS}${mineCols} ${POST_FROM} WHERE p.user_id = ? AND p.at < ? ORDER BY p.at DESC LIMIT 20`)
      .bind(my, my, my, my, u.id, before).all();
    return send({ user: { username: u.username, joined: u.created_at, followers: u.followers, following: u.following, iFollow: !!u.me_follows, isMe: u.id === my }, posts: results.map(postOut) });
  }
  if (path === "/users") {
    const q = String(url.searchParams.get("q") || "").trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9_]{1,20}$/.test(q)) return send({ users: [] });
    const like = "%" + q.replace(/_/g, "\\_") + "%", start = q.replace(/_/g, "\\_") + "%";
    const { results } = await env.DB.prepare(`SELECT u.username, (SELECT count(*) FROM follows WHERE followee_id = u.id) AS followers,
        EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = u.id) AS me_follows, u.id = ? AS is_me
      FROM users u WHERE u.adult_at IS NOT NULL AND u.username LIKE ? ESCAPE '\\'
      ORDER BY lower(u.username) = lower(?) DESC, u.username LIKE ? ESCAPE '\\' DESC, followers DESC, u.username COLLATE NOCASE LIMIT 12`).bind(my, my, like, q, start).all();
    return send({ users: results.map((r) => ({ username: r.username, followers: r.followers, iFollow: !!r.me_follows, isMe: !!r.is_me })) });
  }
  if (path === "/topics") {
    const { results } = await env.DB.prepare(`SELECT topic, count(*) n, max(at) last FROM posts WHERE topic IS NOT NULL AND at > ? GROUP BY topic COLLATE NOCASE ORDER BY n DESC, last DESC LIMIT 15`).bind(now - 7 * 864e5).all();
    return send({ topics: results.map((r) => ({ topic: r.topic, n: r.n })) });
  }
  if (path === "/leaderboard") {
    const week = /^\d{4}-\d\d-\d\d$/.test(url.searchParams.get("week") || "") ? url.searchParams.get("week") : weekOf(now);
    const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then((x) => x.results);
    const [pct, cash, mine] = await Promise.all([
      q(`SELECT u.username, count(*) n, sum(r.result = 'won') wins, sum(r.result = 'lost') losses, sum(r.mult) - count(*) net FROM ranks r JOIN users u ON u.id = r.user_id
        WHERE r.week = ? GROUP BY r.user_id HAVING count(*) >= ? ORDER BY (sum(r.mult) - count(*)) * 1.0 / count(*) DESC, n DESC LIMIT 50`, week, MIN_RANKED),
      q(`SELECT u.username, count(*) n, sum(r.result = 'won') wins, sum(r.result = 'lost') losses, sum(r.stake * (r.mult - 1)) net, sum(r.stake) staked FROM ranks r JOIN users u ON u.id = r.user_id
        WHERE r.week = ? AND r.stake IS NOT NULL GROUP BY r.user_id ORDER BY net DESC, staked DESC LIMIT 50`, week),
      my ? q(`SELECT count(*) n, sum(result = 'won') wins, sum(result = 'lost') losses, sum(mult) - count(*) net, sum(stake * (mult - 1)) cash, sum(stake) staked,
        (SELECT count(*) FROM ranks WHERE user_id = ? AND price IS NOT NULL AND result IS NULL) pending FROM ranks WHERE user_id = ? AND week = ?`, my, my, week) : [],
    ]);
    const roi = (r) => Math.round((r.net / r.n) * 1000) / 10;
    return send({ week, thisWeek: weekOf(now), minRanked: MIN_RANKED, stakeCap: STAKE_CAP,
      pct: pct.map((r) => ({ username: r.username, n: r.n, wins: r.wins, losses: r.losses, roi: roi(r) })),
      cash: cash.map((r) => ({ username: r.username, n: r.n, wins: r.wins, losses: r.losses, net: Math.round(r.net * 100) / 100, staked: r.staked })),
      mine: mine[0] ? { n: mine[0].n, wins: mine[0].wins || 0, losses: mine[0].losses || 0, roi: mine[0].n ? roi(mine[0]) : null, cash: mine[0].staked ? Math.round(mine[0].cash * 100) / 100 : null, pending: mine[0].pending } : null });
  }
  if (path === "/chat" && req.method === "GET") {
    const room = url.searchParams.get("room") || "", after = Number(url.searchParams.get("after")) || 0, my = me?.id || "";
    if (!CHAT_ROOM.test(room)) return send({ error: "Unknown chat." }, 400);
    const { results } = after
      ? await env.DB.prepare(`SELECT c.id, c.at, c.body, u.username, c.user_id = ? AS mine FROM chat c JOIN users u ON u.id = c.user_id WHERE c.room = ? AND c.at > ? ORDER BY c.at LIMIT 100`).bind(my, room, after).all()
      : await env.DB.prepare(`SELECT * FROM (SELECT c.id, c.at, c.body, u.username, c.user_id = ? AS mine FROM chat c JOIN users u ON u.id = c.user_id WHERE c.room = ? ORDER BY c.at DESC LIMIT 80) ORDER BY at`).bind(my, room).all();
    return send({ messages: results.map((m) => ({ id: m.id, at: m.at, body: m.body, username: m.username, mine: !!m.mine })), now: Date.now() });
  }
  if (path === "/comments" && req.method === "GET") {
    const { results } = await env.DB.prepare(`SELECT c.id, c.at, c.body, c.parent_id, u.username, c.user_id = ? AS mine, p.user_id = ? AS on_mine,
        (SELECT count(*) FROM comment_likes k WHERE k.comment_id = c.id) AS likes, EXISTS(SELECT 1 FROM comment_likes k WHERE k.comment_id = c.id AND k.user_id = ?) AS liked
      FROM comments c JOIN users u ON u.id = c.user_id JOIN posts p ON p.id = c.post_id WHERE c.post_id = ? ORDER BY c.at LIMIT 300`).bind(my, my, my, url.searchParams.get("post") || "").all();
    return send({ comments: results.map((c) => ({ id: c.id, at: c.at, body: c.body, parent: c.parent_id || null, username: c.username, likes: c.likes, liked: !!c.liked, canDelete: !!(c.mine || c.on_mine) })) });
  }

  if (path === "/posts") {
    // anything goes: words, a parlay, or both
    const hasLegs = Array.isArray(b.legs) && b.legs.length > 0, legs = hasLegs ? cleanLegs(b.legs) : "[]";
    if (!legs) return send({ error: `A parlay can have 1 to ${MAX_LEGS} legs.` }, 400);
    const caption = String(b.caption || "").trim(), topic = cleanTopic(b.topic);
    if (!hasLegs && caption.length < 2) return send({ error: "Write something first." }, 400);
    if (caption.length > MAX_POST) return send({ error: `Keep posts under ${MAX_POST.toLocaleString()} characters.` }, 400);
    const name = String(b.name || (hasLegs ? "Parlay" : "")).trim().slice(0, 40);
    const stake = Number(b.stake) > 0 ? Math.min(Math.round(Number(b.stake) * 100) / 100, 1e6) : null;
    const odds = Number.isInteger(b.odds) && Math.abs(b.odds) >= 100 && Math.abs(b.odds) < 1e7 ? b.odds : null;
    if (await tooMany(env, "SELECT count(*) n FROM posts WHERE user_id = ? AND at > ?", [me.id, now - 864e5], 20)) return send({ error: "That's 20 posts today. Try again tomorrow." }, 429);
    const id = uid12(), lock = hasLegs ? await lockPrices(JSON.parse(legs), now).catch(() => ({ why: "We couldn't reach the scores feed to check prices." })) : null;
    const counted = lock?.price != null && b.showStake && stake ? Math.min(stake, STAKE_CAP) : null;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO posts (id, user_id, at, name, legs, stake, odds, show_stake, caption, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, me.id, now, name, legs, hasLegs ? stake : null, hasLegs ? odds : null, hasLegs && b.showStake ? 1 : 0, caption || null, topic || null),
      ...(lock ? [env.DB.prepare("INSERT INTO ranks (post_id, user_id, at, price, why, legs, first_start, last_start, stake) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, me.id, now, lock.price ?? null, lock.why || null, lock.legs ? JSON.stringify(lock.legs) : null, lock.first ?? null, lock.last ?? null, counted)] : []),
    ]);
    return send({ id, rank: !lock ? null : lock.price != null ? { price: lock.price, stake: counted } : { why: lock.why } });
  }
  if (path === "/posts/delete") {
    const p = await env.DB.prepare("SELECT user_id FROM posts WHERE id = ?").bind(String(b.id || "")).first();
    if (!p || p.user_id !== me.id) return send({ error: "That isn't your post." }, 403);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM likes WHERE post_id = ?").bind(b.id),
      env.DB.prepare("DELETE FROM comment_likes WHERE comment_id IN (SELECT id FROM comments WHERE post_id = ?)").bind(b.id), env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(b.id),
      env.DB.prepare("DELETE FROM tails WHERE post_id = ?").bind(b.id), env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(b.id),
      // a ranked parlay's result still counts once its first game has started
      env.DB.prepare("DELETE FROM ranks WHERE post_id = ? AND (price IS NULL OR first_start > ?)").bind(b.id, now),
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
  if (path === "/tail") {
    const p = await env.DB.prepare("SELECT user_id, legs FROM posts WHERE id = ?").bind(String(b.id || "")).first();
    if (!p || p.legs === "[]") return send({ error: "That post is gone." }, 404);
    if (p.user_id !== me.id) await env.DB.prepare(b.on === false ? "DELETE FROM tails WHERE post_id = ? AND user_id = ? AND ? > 0" : "INSERT OR IGNORE INTO tails (post_id, user_id, at) VALUES (?, ?, ?)").bind(b.id, me.id, now).run();
    const n = await env.DB.prepare("SELECT count(*) n FROM tails WHERE post_id = ?").bind(b.id).first();
    return send({ tails: n.n, tailed: b.on !== false && p.user_id !== me.id });
  }
  if (path === "/chat") {
    const room = String(b.room || ""), body = String(b.body || "").replace(/\s+/g, " ").trim();
    if (!CHAT_ROOM.test(room)) return send({ error: "Unknown chat." }, 400);
    if (!body) return send({ error: "Write something first." }, 400);
    if (body.length > MAX_CHAT) return send({ error: `Keep chat messages under ${MAX_CHAT} characters.` }, 400);
    if (await tooMany(env, "SELECT count(*) n FROM chat WHERE user_id = ? AND at > ?", [me.id, now - 6e4], 8)) return send({ error: "Slow down a little: a few seconds between messages." }, 429);
    if (await tooMany(env, "SELECT count(*) n FROM chat WHERE user_id = ? AND at > ?", [me.id, now - 36e5], 150)) return send({ error: "That's a lot of messages for one hour. Try again later." }, 429);
    const last = await env.DB.prepare("SELECT body FROM chat WHERE user_id = ? AND room = ? ORDER BY at DESC LIMIT 1").bind(me.id, room).first();
    if (last && last.body === body) return send({ error: "You just said that." }, 400);
    const cid = uid12();
    await env.DB.prepare("INSERT INTO chat (id, room, user_id, at, body) VALUES (?, ?, ?, ?, ?)").bind(cid, room, me.id, now, body).run();
    if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM chat WHERE at < ?").bind(now - CHAT_DAYS * 864e5).run();   // old games' chat
    return send({ message: { id: cid, at: now, body, username: me.username, mine: true } });
  }
  if (path === "/chat/delete") {
    const c = await env.DB.prepare("SELECT user_id FROM chat WHERE id = ?").bind(String(b.id || "")).first();
    if (!c) return send({ ok: true });
    if (c.user_id !== me.id && !isAdmin(env, me)) return send({ error: "You can only delete your own messages." }, 403);
    await env.DB.prepare("DELETE FROM chat WHERE id = ?").bind(String(b.id)).run();
    return send({ ok: true });
  }
  if (path === "/comments") {
    const id = String(b.post || ""), body = String(b.body || "").trim();
    if (!body) return send({ error: "Write something first." }, 400);
    if (body.length > 500) return send({ error: "Keep comments under 500 characters." }, 400);
    if (!(await env.DB.prepare("SELECT 1 FROM posts WHERE id = ?").bind(id).first())) return send({ error: "That post is gone." }, 404);
    // replies are one level deep, like Facebook: a reply to a reply joins the same thread
    let parent = null;
    if (b.parent) {
      const pc = await env.DB.prepare("SELECT id, parent_id FROM comments WHERE id = ? AND post_id = ?").bind(String(b.parent), id).first();
      if (!pc) return send({ error: "That comment is gone." }, 404);
      parent = pc.parent_id || pc.id;
    }
    if (await tooMany(env, "SELECT count(*) n FROM comments WHERE user_id = ? AND at > ?", [me.id, now - 36e5], 30)) return send({ error: "That's a lot of comments for one hour. Try again later." }, 429);
    const cid = uid12();
    await env.DB.prepare("INSERT INTO comments (id, post_id, user_id, at, body, parent_id) VALUES (?, ?, ?, ?, ?, ?)").bind(cid, id, me.id, now, body, parent).run();
    return send({ comment: { id: cid, at: now, body, parent, username: me.username, likes: 0, liked: false, canDelete: true } });
  }
  if (path === "/comments/like") {
    const id = String(b.id || "");
    if (!(await env.DB.prepare("SELECT 1 FROM comments WHERE id = ?").bind(id).first())) return send({ error: "That comment is gone." }, 404);
    await env.DB.prepare(b.on ? "INSERT OR IGNORE INTO comment_likes (comment_id, user_id, at) VALUES (?, ?, ?)" : "DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ? AND ? > 0").bind(id, me.id, now).run();
    const n = await env.DB.prepare("SELECT count(*) n FROM comment_likes WHERE comment_id = ?").bind(id).first();
    return send({ likes: n.n, liked: !!b.on });
  }
  if (path === "/comments/delete") {
    const c = await env.DB.prepare("SELECT c.user_id, p.user_id AS owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?").bind(String(b.id || "")).first();
    if (!c || (c.user_id !== me.id && c.owner !== me.id)) return send({ error: "You can't delete that comment." }, 403);
    const gone = await env.DB.prepare("SELECT count(*) n FROM comments WHERE id = ? OR parent_id = ?").bind(b.id, b.id).first();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM comment_likes WHERE comment_id IN (SELECT id FROM comments WHERE id = ? OR parent_id = ?)").bind(b.id, b.id),
      env.DB.prepare("DELETE FROM comments WHERE id = ? OR parent_id = ?").bind(b.id, b.id),
    ]);
    return send({ ok: true, removed: gone.n });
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
    const post = b.post ? String(b.post) : null, comment = b.comment ? String(b.comment) : null, chat = b.chat ? String(b.chat) : null;
    if (!post && !comment && !chat) return send({ error: "Nothing to report." }, 400);
    if (await tooMany(env, "SELECT count(*) n FROM reports WHERE user_id = ? AND at > ?", [me.id, now - 864e5], 30)) return send({ error: "That's a lot of reports today." }, 429);
    await env.DB.prepare("INSERT INTO reports (at, user_id, post_id, comment_id, chat_id, reason) VALUES (?, ?, ?, ?, ?, ?)").bind(now, me.id, post, comment, chat, String(b.reason || "").slice(0, 300) || null).run();
    return send({ ok: true });
  }
  return send({ error: "Not found" }, 404);
}

// ===================================================================== leaderboard
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/";
const STAKE_CAP = 1000, MIN_RANKED = 3;
const RANKED_MARKETS = new Set(["ml", "spread", "total", "draw"]);
const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
// the Monday (US Eastern) that starts the week a moment falls in, as YYYY-MM-DD
function weekOf(ms) {
  const p = Object.fromEntries(ET.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const back = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day - back)).toISOString().slice(0, 10);
}
const num = (v) => { if (v == null || v === "") return null; if (/even/i.test(String(v))) return 100; const x = Number(String(v).replace(/^[ou]/i, "")); return isFinite(x) ? x : null; };
const toDec = (am) => (am > 0 ? 1 + am / 100 : 1 + 100 / -am);
const toAm = (d) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
async function espnGame(path, id) {
  if (!/^[a-z-]+\/[a-z0-9.-]+$/.test(path) || !/^\d+$/.test(String(id))) throw new Error("bad game");
  const r = await fetch(`${ESPN}${path}/summary?event=${id}`, { cf: { cacheTtl: 30 } });
  if (!r.ok) throw new Error("espn " + r.status);
  const d = await r.json(), c = d.header?.competitions?.[0];
  if (!c) throw new Error("no game");
  const st = c.status?.type || {};
  return { state: st.state, status: st.name || "", date: Date.parse(c.date), odds: d.pickcenter?.[0] || d.odds?.[0] || null,
    teams: (c.competitors || []).map((x) => ({ id: String(x.team?.id ?? x.id), home: x.homeAway === "home", score: Number(x.score?.value ?? x.score) || 0 })) };
}
// the market's price (and number) for one leg right now: DraftKings, as ESPN shows it
function marketPrice(leg, g) {
  const o = g.odds, t = g.teams.find((x) => x.id === String(leg.teamId)), k = t ? (t.home ? "home" : "away") : "";
  if (!o) return null;
  if (leg.market === "ml") return k ? { odds: num(o.moneyline?.[k]?.close?.odds ?? o[k + "TeamOdds"]?.moneyLine) } : null;
  if (leg.market === "draw") return { odds: num(o.drawOdds?.moneyLine ?? o.moneyline?.draw?.close?.odds) };
  if (leg.market === "spread") return k ? { line: num(o.pointSpread?.[k]?.close?.line), odds: num(o.pointSpread?.[k]?.close?.odds) } : null;
  if (leg.market === "total") { const s = leg.side === "under" ? "under" : "over"; return { line: num(o.total?.[s]?.close?.line) ?? num(o.overUnder), odds: num(o.total?.[s]?.close?.odds) }; }
  return null;
}
const legName = (l) => String(l.pick || l.teamName || l.matchup || "A leg").slice(0, 40);
// at post time: can this parlay be ranked, and at what price? { price, legs, first, last } or { why }
async function lockPrices(legs, now) {
  const odd = legs.find((l) => l.kind !== "team" || !RANKED_MARKETS.has(l.market));
  if (odd) return { why: odd.market === "prop" ? "Player props aren't ranked yet. Only game lines are." : "Only moneylines, spreads and totals are ranked so far." };
  if (new Set(legs.map((l) => l.path + "/" + l.eventId)).size < legs.length) return { why: "Same-game parlays aren't ranked: sportsbooks price them differently." };
  const games = await Promise.all(legs.map((l) => espnGame(l.path, l.eventId)));
  const out = [];
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i], g = games[i];
    if (g.state !== "pre" || g.date <= now) return { why: `${legName(l)}: that game has already started.` };
    const m = marketPrice(l, g);
    if (!m || m.odds == null || Math.abs(m.odds) < 100) return { why: `${legName(l)}: there's no market price for that bet right now.` };
    if (l.market === "spread" || l.market === "total") {
      if (m.line == null) return { why: `${legName(l)}: there's no market line for that bet right now.` };
      if (Number(l.line) !== m.line) return { why: `${legName(l)}: your line (${l.line}) isn't the market's (${m.line}). Ranked parlays use the market line.` };
    }
    out.push({ path: l.path, eventId: String(l.eventId), market: l.market, teamId: l.teamId != null ? String(l.teamId) : null, side: l.side || null, line: m.line ?? null, odds: m.odds, start: g.date });
  }
  return { price: toAm(out.reduce((d, x) => d * toDec(x.odds), 1)), legs: out, first: Math.min(...out.map((x) => x.start)), last: Math.max(...out.map((x) => x.start)) };
}
// one leg's payout multiplier once its game is over (1 for a push or a game that wasn't played), or null if not over yet
function settleLeg(l, g, now) {
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(g.status)) return g.state === "pre" && now < l.start + 3 * 864e5 ? null : 1;
  if (g.state === "pre" && now > l.start + 3 * 864e5) return 1;   // never played
  if (g.state !== "post") return null;
  const dec = toDec(l.odds), pick = (m) => (m > 0 ? dec : m < 0 ? 0 : 1);
  const mine = g.teams.find((t) => t.id === l.teamId), opp = g.teams.find((t) => t.id !== l.teamId);
  if (l.market === "total") { const sum = g.teams.reduce((s, t) => s + t.score, 0); return pick(l.side === "under" ? l.line - sum : sum - l.line); }
  if (l.market === "draw") { const [a, b] = g.teams; return a && b && a.score === b.score ? dec : 0; }
  if (!mine || !opp) return 1;
  const d = mine.score - opp.score;
  if (l.market === "ml") return d === 0 && l.path.startsWith("soccer/") ? 0 : pick(d);
  if (l.market === "spread") return pick(d + l.line);
  return 1;
}
// settle ranked parlays whose games should be over. ESPN calls are capped per run (Workers allow 50).
async function settleSome(env, now = Date.now()) {
  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare(`SELECT post_id, legs FROM ranks WHERE price IS NOT NULL AND result IS NULL AND last_start < ? AND (checked_at IS NULL OR checked_at < ?)
    ORDER BY checked_at IS NOT NULL, checked_at LIMIT 25`).bind(now - 2 * 36e5, now - 10 * 6e4).all();
  const cache = new Map(), done = [];
  for (const r of results) {
    const legs = JSON.parse(r.legs), need = legs.map((l) => l.path + "/" + l.eventId).filter((k) => !cache.has(k));
    if (cache.size + need.length > 30) break;
    for (const l of legs) { const k = l.path + "/" + l.eventId; if (!cache.has(k)) cache.set(k, espnGame(l.path, l.eventId).catch(() => null)); }
    const games = await Promise.all(legs.map((l) => cache.get(l.path + "/" + l.eventId)));
    const mults = legs.map((l, i) => (games[i] ? settleLeg(l, games[i], now) : null));
    if (mults.includes(0)) done.push([r.post_id, 0]);   // one loss settles it
    else if (mults.every((m) => m != null)) done.push([r.post_id, mults.reduce((a, b) => a * b, 1)]);
    else done.push([r.post_id, null]);
  }
  if (!done.length) return 0;
  await env.DB.batch(done.map(([id, mult]) => mult == null
    ? env.DB.prepare("UPDATE ranks SET checked_at = ? WHERE post_id = ?").bind(now, id)
    : env.DB.prepare("UPDATE ranks SET result = ?, mult = ?, week = ?, settled_at = ?, checked_at = ? WHERE post_id = ? AND result IS NULL")
      .bind(mult === 0 ? "lost" : mult > 1.0001 ? "won" : "push", Math.round(mult * 1e6) / 1e6, weekOf(now), now, now, id)));
  return done.filter(([, m]) => m != null).length;
}

// ===================================================================== admin
const dayOf = (ms) => { const p = Object.fromEntries(ET.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
async function adminStats(env, now) {
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then((x) => x.results);
  const D = 864e5, since = now - 30 * D, first = dayOf(since + D);
  const [[t], [c], joins, active, signins, events, people, feedback, reports] = await Promise.all([
    q(`SELECT count(*) users, sum(username IS NOT NULL AND adult_at IS NOT NULL) ready, sum(created_at > ?) new1, sum(created_at > ?) new7, sum(created_at > ?) new30,
        sum(seen_at > ?) act1, sum(seen_at > ?) act7, sum(seen_at > ?) act30, (SELECT count(DISTINCT user_id) FROM user_data) saving FROM users`, now - D, now - 7 * D, since, now - D, now - 7 * D, since),
    q(`SELECT (SELECT count(*) FROM posts) posts, (SELECT count(*) FROM posts WHERE at > ?) posts7, (SELECT count(*) FROM comments) comments, (SELECT count(*) FROM likes) likes,
        (SELECT count(*) FROM follows) follows, (SELECT count(*) FROM feedback) feedback, (SELECT count(*) FROM reports) reports, (SELECT count(*) FROM ranks WHERE price IS NOT NULL) ranked, (SELECT count(*) FROM tails) tails, (SELECT count(*) FROM chat) chat`, now - 7 * D),
    q("SELECT created_at at FROM users WHERE created_at > ?", since),
    q("SELECT day, count(*) n FROM active_days WHERE day >= ? GROUP BY day", first),
    q("SELECT at FROM events WHERE kind IN ('signin', 'signup') AND at > ? LIMIT 50000", since),
    q("SELECT e.at, e.kind, u.username, u.name FROM events e LEFT JOIN users u ON u.id = e.user_id ORDER BY e.at DESC LIMIT 150"),
    q(`SELECT u.username, u.name, u.created_at, u.seen_at, (SELECT count(*) FROM posts WHERE user_id = u.id) posts,
        (SELECT count(*) FROM active_days WHERE user_id = u.id) days FROM users u ORDER BY u.created_at DESC LIMIT 300`),
    q("SELECT at, kind, message, email, username FROM feedback ORDER BY at DESC LIMIT 100"),
    q(`SELECT r.at, r.reason, u.username reporter, r.post_id, r.comment_id, p.name post_name, pu.username post_by, COALESCE(cm.body, ch.body) comment, COALESCE(cu.username, chu.username) comment_by, r.chat_id, ch.room chat_room
        FROM reports r JOIN users u ON u.id = r.user_id LEFT JOIN posts p ON p.id = r.post_id LEFT JOIN users pu ON pu.id = p.user_id
        LEFT JOIN comments cm ON cm.id = r.comment_id LEFT JOIN users cu ON cu.id = cm.user_id
        LEFT JOIN chat ch ON ch.id = r.chat_id LEFT JOIN users chu ON chu.id = ch.user_id ORDER BY r.at DESC LIMIT 100`),
  ]);
  // the last 30 days, oldest first, in US Eastern days
  const days = Array.from({ length: 30 }, (_, i) => dayOf(now - (29 - i) * D));
  const count = (rows) => { const m = {}; rows.forEach((r) => { const d = dayOf(r.at); m[d] = (m[d] || 0) + 1; }); return days.map((d) => m[d] || 0); };
  const act = Object.fromEntries(active.map((r) => [r.day, r.n]));
  // usernames made before the name rules, or that slipped through: flagged for a look
  people.forEach((p) => { if (p.username && nameProblem(p.username)) p.flag = true; });
  return { at: now, totals: t, content: c, days, joins: count(joins), active: days.map((d) => act[d] || 0), signins: count(signins), events, people, feedback, reports };
}

// ---- usernames: like the big sportsbooks, nothing hateful, sexual, threatening or self-harm related,
// nothing that pretends to be official, and no phone numbers. Names are checked "squashed": lowercase,
// letters only, look-alike numbers read as letters (d1ck, sh1t) and repeated letters collapsed (fuuuck),
// so the usual disguises don't get through. Words that could be part of an ordinary name (dick in
// Dickerson, anal in analytics) only count as a whole word: split at underscores and capital letters.
const LEET = { 0: "o", 1: "i", 2: "z", 3: "e", 4: "a", 5: "s", 6: "g", 7: "t", 8: "b", 9: "g" };
const squash = (t) => String(t).toLowerCase().replace(/[0-9]/g, (d) => LEET[d]).replace(/[^a-z]/g, "").replace(/(.)\1+/g, "$1");
const words = (list) => list.map(squash);
// anywhere in the name
const BAD_ANY = words(["nigger", "nigga", "niggah", "faggot", "fagget", "wetback", "raghead", "towelhead", "sandnigger", "retard", "hitler", "heilhitler", "siegheil",
  "whitepower", "whitepride", "fuck", "fuk", "phuck", "fck", "shit", "bitch", "cunt", "whore", "slut", "asshole", "motherfucker", "porn", "blowjob", "handjob",
  "cumshot", "jizz", "dildo", "penis", "vagina", "rapist", "pedophile", "pedofile", "paedo", "molest", "incest", "killyourself", "suicide", "selfharm",
  "terrorist", "lynch", "genocide", "holocaust", "gasthejews",
  // pretending to be us, staff, or a sportsbook
  "bettorsdata", "official", "verified", "administrator", "moderator", "customerservice", "helpdesk",
  "draftkings", "fanduel", "betmgm", "caesarssportsbook", "fanaticsbet", "fanaticssportsbook", "bet365", "prizepicks", "espn"]);
// a whole word only
const BAD_WORD = new Set(words(["fag", "dick", "cock", "pussy", "cum", "anal", "tits", "rape", "pedo", "nazi", "kys", "chink", "gook", "spic", "kike", "coon",
  "dyke", "tranny", "jap", "ass", "admin", "mod", "staff", "support", "caesars"]));
// ordinary words that contain one of the above
const FINE = words(["nigeria", "scunthorpe", "shitake", "shiitake", "penistone", "cockburn", "therapist"]);
function nameProblem(n) {
  if (/\d{7,}/.test(n)) return "Don't put a phone number in your username.";
  if (/kkk|1488/i.test(n)) return "That username isn't allowed.";
  let all = squash(n);
  for (const f of FINE) all = all.split(f).join("");
  const parts = n.replace(/([a-z])([A-Z])/g, "$1_$2").split("_").map(squash).filter(Boolean);
  if (BAD_ANY.some((w) => all.includes(w)) || parts.some((p) => BAD_WORD.has(p)) || BAD_WORD.has(squash(n)))
    return "That username isn't allowed. Pick one that isn't offensive, sexual or threatening, and doesn't look official.";
  return "";
}
function usernameProblem(n) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(n)) return "Use 3 to 20 letters, numbers or underscores.";
  if (RESERVED.has(n.toLowerCase())) return "That name is reserved.";
  return nameProblem(n);
}
const ACCOUNT_PATHS = new Set(["/auth/google", "/auth/signout", "/me", "/me/delete", "/me/terms", "/username", "/data", "/feedback", "/feed", "/topics", "/profile", "/users", "/leaderboard", "/admin", ...SOCIAL_WRITES]);

export default {
  // Cron Trigger (Worker › Settings › Trigger events): settles ranked parlays
  async scheduled(_event, env, ctx) { if (env.DB) ctx.waitUntil(settleSome(env).catch(() => {})); },
  async fetch(req, env, ctx) {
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
      if (url.pathname === "/leaderboard" && ctx?.waitUntil) ctx.waitUntil(settleSome(env).catch(() => {}));
      try { return await account(req, env, url, send); } catch (_) { return send({ error: "server" }, 500); }
    }
    if (req.method !== "GET") return send({ error: "GET only" }, 405);
    const ready = { key: !!env.ODDS_KEY, cache: !!env.CACHE };
    if (url.pathname === "/status") {
      // ?leagues=1 also shows each league's saved lines: how old, and how old they're allowed to get right now
      const spent = ready.cache ? Number(await env.CACHE.get("spend:" + today())) || 0 : 0;
      const plans = ready.cache && url.searchParams.get("leagues") === "1" ? Object.fromEntries(await Promise.all(Object.keys(LEAGUES).map(async (k) => {
        const v = await env.CACHE.get("lines:" + k, "json"), p = linesPlan(env, k, v?.data, Date.now(), spent);
        return [k, v ? { ageMinutes: Math.round((Date.now() - v.at) / 6e4), refreshAfter: p.minutes, gamesIn3h: p.soon, gamesIn12h: p.today, bigSlate: p.big } : null];
      }))) : undefined;
      return send({ ok: ready.key && ready.cache, ...ready, accounts: !!env.DB, dailyLimit: Number(env.DAILY_CREDITS) || 15, usedToday: ready.cache ? spent : null, leftThisMonth: ready.cache ? Number(await env.CACHE.get("left")) || null : null, plans });
    }
    if (!ready.key || !ready.cache) return send({ error: "Not set up yet" }, 503);
    const league = url.searchParams.get("league") || "", L = Object.hasOwn(LEAGUES, league) ? LEAGUES[league] : null;
    if (!L) return send({ error: "Unknown league" }, 404);
    const [sport, props] = L, linesKey = "lines:" + league;
    try {
      let r;
      if (url.pathname === "/lines") {
        const spent = Number(await env.CACHE.get("spend:" + today())) || 0;
        r = await serve(env, linesKey, (v) => linesPlan(env, league, v.data, Date.now(), spent).minutes, false,
          (old) => buy(env, linesKey, `${sport}/odds/`, ["h2h", "spreads", "totals"], (d) => d.map(slim), linesPlan(env, league, old?.data, Date.now(), spent).share));
      }
      else if (url.pathname === "/props") {
        const id = url.searchParams.get("game") || "", only = url.searchParams.get("saved") === "1";
        if (!/^[a-f0-9]{32}$/.test(id) || !props.length) return send({ error: "No props" }, 404);
        // only games we already know about, so made-up ids can't spend credits
        if (!only && !(await env.CACHE.get(linesKey, "json"))?.data.some((g) => g.id === id)) return send({ error: "Unknown game" }, 404);
        r = await serve(env, "props:" + id, Number(env.PROPS_MINUTES) || 240, only, () => buy(env, "props:" + id, `${sport}/events/${id}/odds`, props, slim, 0.6));
      } else return send({ error: "Not found" }, 404);
      const v = r.v || r.old;
      if (v) return send({ updated: new Date(v.at).toISOString(), data: v.data });
      return r.limit ? send({ error: "limit" }, 429) : r.error ? send({ error: "source", status: r.error }, 502) : send({ error: "Not saved" }, 404);
    } catch (_) { return send({ error: "server" }, 500); }
  },
};
