# BettorsData

Build a parlay the way you would on a sportsbook, then track every leg on one screen: live score and clock, plus the player's box score, minutes, and whether they're on the floor. It doesn't place bets.

Live site: https://bettorsdata.com

## Sports

| Sport | Bets |
| --- | --- |
| NFL, NCAAF | Moneyline, spread, total, team total, player props (anytime TD, passing/rushing/receiving yards, receptions, completions, tackles, sacks, kicking) |
| NBA, NCAAB, WNBA, NCAAW | Moneyline, spread, total, team total, player props (points, rebounds, assists, threes, PRA and other combos, steals, blocks, turnovers) |
| MLB | Moneyline, run line, total, team total, player props (hits, HR, RBIs, runs, H+R+RBI, walks, strikeouts, pitcher strikeouts, outs, hits allowed, earned runs) |
| NHL | Moneyline, puck line, total, team total, player props (anytime goal, goals, assists, points, shots on goal, blocks, hits, saves) |
| Soccer (Premier League, Champions League, Europa League, La Liga, Serie A, Bundesliga, Ligue 1, MLS, Liga MX) | 3-way moneyline with draw, handicap, total, team total, player props (anytime goal, shots, shots on target, assists, saves, cards) |
| UFC | Fighter to win, total rounds, goes the distance |
| Tennis (ATP, WTA) | Match winner, total games |
| Golf (PGA Tour, LPGA, LIV) | To win, top 3/5/10/20 |
| F1, NASCAR | To win, top 3/5/10/20 |

Boxing isn't included because ESPN has no feed for it.

## How it works

One tab bar runs across every page: **Home**, **Parlays**, **Social**, **Money**, **Dashboards**, one tab per sport, and **Feedback** (Social and Feedback show once accounts are set up). A search box is in the header of every page. Every tab has its own address (`#parlays`, `#nba`, `#nba/hot`, `#soccer/3/teams`), so links and the back button work.

- **Home:** the search box, example questions, today's games and top stories.
- **Search and questions** (`#ask/...`): type a player, team, game or a question. Questions are matched by rules, not AI. It understands:
  - player vs team ("Curry stats against the Lakers"), player vs player ("Curry vs Kyrie"), team vs team ("Chiefs vs Bills")
  - a stat, a line and a span ("Jokic over 9.5 assists last 20 games", "Judge career home runs")
  - league leaders ("most rushing yards in the NFL") and injuries ("is Curry playing tonight", "Heat injuries")
  - Answers add up every game ESPN logs for the player, playoffs included and All-Star games left out. Soccer covers this season only. Retired players aren't in ESPN's search.
- **Match pages** (`#game/...`, `#bout/...` for UFC and tennis): click anywhere on a match. Everything on the page is about that match:
  - **Matchup** (before and during): one-tap lines, our number against the DraftKings line, a side-by-side of efficiency, schedule strength, form, rest and injuries, and schedule spots. **Recap** after.
  - **Hot players:** both teams' main players, heating up and cooling off.
  - **Props:** every player line, with the case for and against each one.
  - **Box score** and **News** for the two teams.
- **Player pages** (`#player/<sport>/<league>/<id>`): stat tabs across the top (Points, Rebounds, combos...) and a − / + line box set to the sportsbook's line. Below: the next game with one-tap **Over** and **Under**, range tabs (Last 5, 10, 20, this season, vs the next opponent), hit rate, average and streak, a bar chart with each game's number, home/away and win/loss splits, every stat at a glance (sparkline and hot or cold against the season) and the game log. Choices are tap buttons, not drop-downs, here and in the bet builder; only the golfer/driver list is still a drop-down (it's long).
- **Story pages** (`#story/...`): headline, photo, summary, and the players and teams in the story. The full text stays on ESPN, linked. Game recaps open the game page.
- **My Parlays:** each parlay is its own ticket with live status, scores, player lines, odds, injury flags and payout. Tap a leg for the box score. **Edit** changes lines, stats, odds and stake; **Switch player** reopens a leg in its game; **Share** copies a link that adds the parlay for whoever opens it. **Delete** (with undo) or **Move to history** when you're done (these and **Bookmark** sit behind the ⋯ button). An unnamed parlay is titled by its size ("3-leg parlay"); the legs are listed under it. History keeps each result and shows your record, net, and how often you beat the closing line.
- **Money** (`#money`): real bets only. Running profit, a daily profit calendar, totals by sportsbook, sport and bet type, open risk, balances, and a monthly loss limit. Bets come from parlays marked **Place it**, bets typed in, or an imported CSV (columns are matched automatically and can be changed; importing the same file twice adds nothing). Saved in the browser, and in the person's account when signed in. **Move or back up my data** under My apps also works without an account. It saves parlays, bets and dashboards to one file that can be loaded at another web address.
  - **Each bet (ticket):** sportsbook, stake, odds, payout (what an open bet pays if it wins, or what a settled one paid), profit or loss, result (open, won, lost, push, void, cashed out), date and an optional time. A placed parlay is graded from its games unless the person marks it **cashed out** (with the amount) or **voided by the sportsbook** in its Edit form.
  - **Each leg of a placed parlay:** event ID, market (moneyline, spread, total, player prop...), pick and odds are saved with the leg. Bets lists the legs under the parlay, each with its own result, and says which legs busted it. The CSV download includes time, potential payout and the legs.
  - **Bankroll** (Overview): deposits, withdrawals and net put in, kept apart from profit on settled bets, plus open risk and the balance that should be in the sportsbook accounts (counted only for sportsbooks with money logged).
  - **My apps:** people add the betting apps they use and see what works with each (send a parlay, copy a slip, track bets). It stores names only. `SEND` in `money.js` says how a parlay reaches each app. App icons are in `assets/img/books/` (`LOGOS` in `money.js`); other apps show initials.
  - **Terms and privacy**: making an account asks you to confirm 21+ and agree to the Terms of service and Privacy policy (stored as `users.terms_at`). Accounts made before that are asked once with a window; until they agree, posting, liking, following, comments and chat return 403 and open that window (`POST /me/terms`).
  - **Username rules** (`nameProblem` in the worker): nothing hateful, sexual, threatening or about self-harm, nothing that looks official (admin, BettorsData, sportsbook brands, "official", "verified"), and no phone numbers. Names are checked with look-alike numbers read as letters and repeated letters collapsed; words that can be part of an ordinary name only count as a whole word. Existing names that break the rules show "Name not allowed" on the admin page.
  - **Live chat** checks for new messages every 5 seconds while people are talking, slowing to every 30 seconds when it's quiet and every minute when the chat is off screen (none while the tab is hidden), to stay well inside Cloudflare's request limits.
  - **Visit counts**: Cloudflare Web Analytics (no cookies), loaded by `assets/js/analytics.js` once `analyticsToken` is set in config.js.
  - **Fonts are served from the site** (`assets/fonts/`, `assets/css/fonts.css`), so pages never contact Google Fonts. `fonts` in config.js stays empty on purpose: site.js loads anything named there from Google.
  - **No sportsbook account linking, by choice.** BettorsData is a parlay builder for finalizing a parlay before it's bet. Bets get here by Place it, typing or a file. Never add a sportsbook password field.
  - **Parlay names**: parlays aren't numbered. One you haven't named shows its legs instead ("Lions · Bears -3.5 · O40.5 CIN/CLE"); rename it from its menu, or clear the name to go back to showing the legs. **+ New parlay** bookmarks the one you're on and opens the games list to start the next.
  - **Place it** first shows how each leg looks right now (the data is refreshed as it opens): each leg's chance (the market's, with the book's cut taken out, or what the odds imply when there's no market), its most important numbers first, and the chance every leg hits. Then the sportsbook links, then one tap on I placed it, which logs the stake, odds, today and the last sportsbook used. Those details are tucked under Change details.
  - The sportsbook links open spreads, moneylines and totals at DraftKings using the links in ESPN's odds. Props open the game. Other sportsbooks open their home page, with the legs copied.
- **Copy a slip in** (Parlays): reads a bet slip from a screenshot (Tesseract, in the browser) or pasted text and matches each leg to a real player, team and game. The person checks the legs before adding. Partial-game bets, firsts and double-doubles are listed as not added. A slip with a leg missing can't be counted in Money.
  - **Going the other way**, Place it offers one DraftKings link with every game line (`outcomes=a+b+c`). That multi-pick format comes from other developers' notes, not DraftKings, and hasn't been confirmed with a logged-in account.
- **Each sport has its own sections:**
  - **Games** (Fights, Matches, Event): tap a line to add it to the parlay you're building, tap again to remove it. You work on one parlay at a time: while it has picks, a tray at the bottom of every sport and game page shows the count and price, and opens to list every pick (take one off, Bookmark, or open the parlay). Right after a pick it says what was added, with Undo. **Bookmark** saves the parlay and starts a new one; on the Parlays page, open parlays are grouped as Building now, Placed and Bookmarked, and "Work on this" switches back to a bookmarked one. Placing the working parlay starts a fresh one. New parlays take the lowest free number ("Parlay 2"), and the Parlays tab badge counts the picks in the parlay you're building. Player props list starters first and fill in the DraftKings line and price. Finished games are hidden, and days without games are skipped.
  - **Hot players:** the league's leaders in a stat whose last 5 games beat their last 10. Players who are out are left off. Golf and racing use average finish, tennis and UFC use win-loss.
  - **Top props:** players in the next games, ranked by how many bets DraftKings offers on them, with lines, prices, and how often they cleared each line in their last 10. No public source counts bets per player, so this is the stand-in for "most bet". College sports have no prop feed and show season leaders.
  - **Teams:** logos in standings order, then each team's schedule, roster and news, then each player's game log and hit rate. UFC, tennis, golf and racing show fighters, rankings or standings with photos.
  - **News:** headlines, and the injury report with impact ratings (player's role on his team x how likely he is to miss).
- **Dashboards** (`dashboards.html`): build your own boards from panels: scores, odds, standings, team results, player game logs, comparisons, leaders, your parlay, notes. Resize, drag, duplicate, share, export.
- Refreshes every 20 seconds while anything is live. Parlays are saved in the browser, and in the account when signed in.

## Server (`worker/odds-worker.js`): odds and accounts

A Cloudflare Worker at `https://api.bettorsdata.com` (address set in `config.js` as `oddsApi`) calls [The Odds API](https://the-odds-api.com) for every sportsbook's prices. `assets/js/prices.js` shows them on match pages, under props, and as bet slip links in Place it. If the server is missing or out of credits, the site falls back to ESPN's DraftKings numbers.

- The API key is a secret on the Worker. **Never put it in this repo**, which is public.
- Settings on the Worker: `ODDS_KEY` (secret), `CACHE` (KV namespace), `DB` (D1 database, for accounts; tables are made on first use), optional `GOOGLE_CLIENT_ID` (another Client ID to accept; the site's own is built in), a Cron Trigger every 15 minutes (`*/15 * * * *`, settles leaderboard parlays), and optional `DAILY_CREDITS` (15), `FAST_MINUTES` (60), `PROPS_MINUTES` (240). On the $30 plan try 600 and 30 for FAST_MINUTES.
- Game lines refresh on each league's own schedule (see `linesPlan` in the worker): every hour when a game starts within 3 hours (45 minutes on a big slate of 8+ games), every 3 hours on game days, every 8 hours when the next game is within 2 days, otherwise once a day. Credits left are spread over the rest of the US Eastern day, the morning is held back for evening games, NFL / college football / NBA / men's college basketball come first, and props can use at most 60% of a day. `/status?leagues=1` shows each league's plan. `LINES_MINUTES` is no longer used.
- Offshore sportsbooks in the feed (Bovada, BetOnline, MyBookie, BetUS, LowVig) are left out, see `OFFSHORE` in `prices.js`. BetMGM and BetRivers links need the bettor's state, which they pick under the price table.
- Game lines cost 3 credits per league. Props cost up to 5 per game and only load when someone presses Compare sportsbooks.
- `https://api.bettorsdata.com/status` shows whether it's set up and credits used today.
- Changing the file here doesn't change the live Worker. Paste it into Cloudflare again.

## Accounts (`assets/js/account.js` + the same Worker)

Google sign-in, so parlays, bets and dashboards follow a person to any device. Signing in is optional; guests use the site as before.

- **Turned on by** `googleClientId` in `config.js`. Empty hides Sign in and changes nothing. The Client ID is public, so it belongs there; nothing secret is in this repo.
- **Sign-in:** Google's button gives the page a signed token. The Worker checks Google's signature, the Client ID, the issuer, expiry and a verified email, then sets an `HttpOnly`, `Secure`, `SameSite=Lax` session cookie (60 days). No passwords exist anywhere. Sessions are stored as hashes.
- **First sign-in:** pick a username (3 to 20 letters, numbers or underscores, unique ignoring capitals) and confirm 21+. Leaving before that signs them out.
- **Saving:** pages still save to the browser. `account.js` notices saves to `parlay-analytics:v2`, `pa-money:v1` and `pa-dashboards:v1` (the same items "Save a file" backs up) and copies them to the account 1.5 seconds later. When a page opens, or comes back into view, anything newer from another device is loaded and the page reloads once. The last change wins.
- **This browser and the account both have data** at sign-in: the person picks which to keep. Closing that question signs them out with nothing changed.
- **Sign out** asks whether to also remove the data from this browser (checked by default, for shared computers). **Delete account** removes the account and everything saved in it.
- **Only bettorsdata.com may call the account routes** (checked by `Origin`), so another site can't act for a signed-in visitor.
- **Feedback** (`#feedback`, `assets/js/feedback.js`): an idea, a problem or anything else, with an optional reply email. Anyone can send; signed-in people's usernames are attached. At most 5 an hour from one connection. Read it in Cloudflare under D1 › bettorsdata › Console: `SELECT * FROM feedback ORDER BY at DESC`.
- **Last active:** each account's `seen_at` updates at most once an hour while they use the site, and `created_at` is when they signed up, so active and new users can be counted. `active_days` keeps one row per person per day they use the site, and `events` logs sign-ups, sign-ins, sign-outs and account deletions (a deleted account's own rows go with it).
- **Admin page** (`admin.html`, `assets/js/admin.js`, not linked anywhere and not indexed): accounts, new and active today, this week and in 30 days, daily charts of new accounts, active people and sign-ins, the activity log, every account with when it joined and was last seen, feedback (with reply emails) and reports. The server (`GET /admin`) answers only signed-in accounts whose Google email is in the Worker's `ADMIN_EMAILS` text setting (comma separated), so no email is in this repo. Visitors who never sign in are counted by Cloudflare Web Analytics, not here.
- **Social** (`#social`, `#social/t/<topic>`, `#social/following`, `#u/<username>`, `assets/js/social.js`): built around "everyone wins against the house": bettors sharing what works, in the open. Anyone signed in can post anything (up to 2,000 characters) from the box at the top of the Feed, with an optional topic ("Broncos vs Chiefs", "Follow my parlay") and an optional parlay attached. Topics are tappable and have their own feed; the most-used topics of the last 7 days show as Trending (`GET /topics`). Parlays stay private until someone attaches one or presses **Post** on it in My Parlays (only before its first game starts). **Account needed to see any of it**: the feeds, profiles, comments, people search, the leaderboard, game chat and the home page's live panel all need an account with a username, 21+, and the Terms agreed. The server refuses them otherwise (`401`/`403` with `locked: true`); the page shows blurred placeholder shapes (never real posts) with a sign-up button (`PAAccount.lockHTML`), and unlocks without a reload when someone signs in (account.js sends a `pa-account` event). Two feeds: **Worldwide** (everyone's posts) and **Following** (people you follow, plus your own posts, with "People to follow" suggestions drawn from who's posting worldwide, most tailed and liked first). Every post by someone you don't follow has a Follow button. **Find people**: the search box at the top of Worldwide and Following finds anyone by username (`GET /users?q=`: names starting with it first, then by followers), with Follow right in the results. Likes, comments and profiles too. Comments work like Facebook's: anyone signed in can like a comment and reply to it; replies sit one level under the comment (a reply to a reply joins the same thread, tagged @name), and deleting a comment takes its replies with it; the leaderboard is a button at the top of Social. **Tail** copies a posted parlay to My Parlays and adds to its public tail count, like a fork on GitHub (`POST /tail`; your own tails of your own posts don't count). **Pick proof**: when posting a parlay (the post box or **Post** in My Parlays), the poster can tap up to 3 stats per leg to show under it in the post, drawn from that leg's case (`legProof` in app.js: hit rate, averages, matchup, form, rest, line moves), each marked for (▲), against (▼) or neutral. They're saved as they were at posting (`proof` on the leg; the worker keeps at most 3 lines of 160 characters, `cleanProof`), and a tailed copy drops them. Each post's legs are graded live in the viewer's browser from ESPN, and the server strips saved results from posted legs, so wins can't be faked. Stakes are hidden unless the poster shows them. Owners can take down their posts and any comment on them; anyone signed in can report. Read reports in D1: `SELECT * FROM reports ORDER BY at DESC`. Limits: 20 posts a day, 30 comments an hour.
- **Live from bettors** (home page, `social.js` → `rail()`): the newest Worldwide posts beside the page like a stream's chat: a sticky panel on the right on wide screens, a row of cards to swipe above the games on phones. It checks `/feed` every 15 seconds while people are posting, slows to once a minute when it's quiet, and stops when the home page isn't on screen or the tab is in the background. New posts slide in at the top; tapping one opens it in Social's Worldwide feed, scrolled to and highlighted. Shown only when accounts are set up.
- **Live** (the Live tab on every game page, and under the head to head on fight and tennis pages, `assets/js/live.js`): ESPN's play-by-play, newest first (plays for basketball, hockey and baseball, drive plays for football, commentary for soccer), updating every 20 seconds while the game is on; a game in progress opens on this tab. A button opens X's live search for the two teams (X no longer offers free embedded feeds). And a live chat per game (`GET /chat`, `POST /chat`, `POST /chat/delete`, rooms `game:<sport>:<event>` and `bout:<sport>:<a>-<b>`): reading and writing both need an account with a username (without one, a blurred preview and a sign-up button), up to 280 characters, 8 a minute and 150 an hour, no repeats. The page checks every 5 seconds while people are talking, slowing to every 30 when it's quiet, every minute when the chat is off screen, and not at all in a background tab or without an account. Messages can be reported (they show on the admin page) and are kept two weeks.
- **Leaderboard** (`#social/leaderboard`): when a parlay is posted, the Worker looks up each leg's market price itself (DraftKings, from ESPN) and records that, not the odds the poster typed. A parlay is ranked only if every leg is a game line (moneyline, spread, total or draw) from a team sport, there's one leg per game, every game is still to start, and spreads and totals use the market's number. Everything else still posts, marked "Not ranked" with the reason (shown only to the poster). The Worker settles ranked parlays from ESPN final scores; postponed or canceled games count as a push. Settling runs on a Cron Trigger on the Worker (every 15 minutes) and also whenever someone opens the leaderboard. Weeks start Monday, US Eastern, and a parlay counts in the week it settles.
  - **% return:** average profit per parlay, each counted as 1 unit, at the recorded price. At least 3 settled ranked parlays that week to appear.
  - **$ won:** only parlays posted with the stake shown, and at most $1,000 of each stake (`STAKE_CAP`). Stakes are what people type and can't be checked, which is why they're capped. (No sportsbook account linking is planned.)
  - Taking a post down before its first game removes it from the board. After that, its result still counts, so losers can't be erased.
  - Results: `SELECT * FROM ranks ORDER BY at DESC` in D1.

## How the numbers work (`assets/js/edge.js`)

- **Our number** (NBA, WNBA, NFL): each team's rating, adjusted for opponents faced and pulled toward average early in the season, plus home edge, back-to-backs and injuries. NBA ratings use points per game margin; NFL ratings are half point margin and half the margin their net yards per play would normally produce. The constants are in `MODEL`. It's a simple model, so a gap under 2.5 points (2 in the NFL) is called too close.
- **Injury points** are estimates from scoring and minutes (NBA) or role (NFL), times the chance he sits, times how much of the season he has played.
- **Prop checks:** volume (minutes, targets, carries, ice time), what the opponent allows, pace, blowout risk or game script, results with a key teammate out, recent form, what the price implies after removing the book's cut, and line movement.
- **Not free anywhere, so not shown:** public betting percentages, other sportsbooks' prices, EPA, expected goals and positional matchups.

The site was first called Parlay Analytics. The repo name, saved-data keys (`parlay-analytics:v2`, `pa-*`) and the backup file marker still use it. Don't rename those: it would lose people's saved data.

## Files

- `robots.txt`, `sitemap.xml`: for search engines (admin.html is kept out). Update `lastmod` in the sitemap when pages change a lot.
- `site.webmanifest`, `assets/img/favicon-32.png`, `assets/img/apple-touch-icon.png`: the tab icon and the icon for "Add to Home Screen" (made from `logo-mark.png`).
- `assets/img/og-card.jpg`: the 1200×630 picture shown when someone shares a link to the site.

- `index.html`: page
- `assets/js/config.js`: name, colors, fonts, header photo (same template as isaiah30333.github.io)
- `assets/js/site.js`, `assets/css/base.css`, `assets/css/drawer.css`: copied from the personal site template. Keep them in sync by copying, not editing.
- `assets/js/sports.js`: each sport's ESPN path and its prop list. Add a sport or prop here.
- `assets/js/tabs.js`: the tab bar shared by both pages; on phones the page tabs and sports row tuck away while scrolling down and return on scroll up
- `assets/js/slipin.js`: reads sportsbook slips into parlays
- `assets/js/tour.js`: the first-visit intro, 3 short steps (what the site is, tap a line, follow it live). Edit them in `STEPS`; keep it short
- `assets/js/feedback.js`: the Feedback page
- `assets/js/share.js`: the Share window on a parlay: a fixed message written from the parlay (legs, odds, payout, and a link that opens the parlay on BettorsData; not editable, so every share says the same thing) sent through Messages, WhatsApp, X, Facebook, Messenger (phones), Reddit, Telegram, email or the phone's share menu, plus two pictures: a see-through sticker (the numbers in white, Strava-style) that Copy sticker puts on the clipboard to paste onto a photo in an Instagram story, and a 4:5 card of the whole slip. Every line in both is measured to fit, so nothing overlaps. Facebook and Messenger only take a link, so the message is copied to paste in. Logos in `assets/img/social/`.
- `assets/js/live.js`: the live chat and the X button on game and fight pages (the play-by-play itself is drawn in `search.js`)
- `assets/js/social.js`: the Social tab, the post box, topics, Tail, profiles, posting a parlay, and the home page's live panel
- `assets/js/account.js`: Sign in, the account menu, and copying saves to the account
- `assets/js/money.js`: the Money tab, the Place it form and CSV import
- `assets/js/edge.js`: power ratings, rest spots, injury pricing, prop checks and the flags on game cards
- `assets/js/search.js`: home, the question engine, and the answer, game, story and athlete pages. Add stat words in `STATS`, nicknames in `ALIAS`, example questions in `EX`.
- `assets/js/app.js`: everything else on the main page: routes, games, bet editor, parlays, grading, hot players, top props, teams, news
- `assets/css/pages.css`: page styles
- `dashboards.html`, `assets/js/dashboards.js`, `assets/css/dashboards.css`: the Dashboards page. Chart colors are the validated reference palette (light and dark steps) defined at the top of `dashboards.css`.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Data notes

All data comes from ESPN's public site API (`site.api.espn.com`), called from the browser. It isn't an official API, so it can change without notice.
- Don't add headers or a `cache` option to `fetch`. That triggers a CORS check, which ESPN rejects. `getJSON` adds a throwaway `pa=` query parameter instead. Don't name it `_` with a numeric timestamp: ESPN answers some feeds (depth charts) from a cache without the CORS header for that pattern.
- ESPN blocks headless Chrome's default user agent. When testing with headless Chrome, pass a normal `--user-agent`.
- College scoreboards need `groups=80` (FBS) or `groups=50` (Division I) to list every game, not only featured ones.
- Golf grading uses the tournament's status, because ESPN marks the competition final at the end of each round.
- Team lists come from the standings feed (`/apis/v2/.../standings`), because `/teams` has no CORS header. Game logs and player bios come from `site.web.api.espn.com/apis/common/v3`.
- Player prop lines: `sports.core.api.espn.com/v2/sports/{sport}/leagues/{league}/events/{id}/competitions/{id}/odds/100/propBets` (100 = DraftKings). Over/under markets come as two entries, over first. "Milestones" are 15+, 20+ and so on. NBA, WNBA, NHL, MLB and soccer have prices; NFL has lines only; college has none.
- Past results with `scoreboard?dates=from-to` work for at most a year per request, and not for future dates.
- ESPN's UFC rankings feed is years out of date, so fighters are ranked from actual results. The NASCAR news feed is empty.
- Headshots go through ESPN's image resizer (`/combiner/i?img=`), about 20 KB instead of 240 KB. Soccer has no headshots, so the club crest is shown.
- Prop player picker: starters come from the game's box score when it has one, else from depth charts (`site.web.api.espn.com/.../depthcharts`, NFL, NBA, NHL, MLB), else players are sorted by season production. Stat buttons are chosen by position (`propsFor` in `app.js`).
- Game logs reuse stat names across roles, so `CAT_NEEDS` in `app.js` limits pitching and defensive props to players whose log has that role's columns.

For tracking only. Not affiliated with any sportsbook.
