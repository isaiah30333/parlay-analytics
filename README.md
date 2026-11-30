# Parlay Analytics

Build a parlay the way you would on a sportsbook, then track every leg on one screen: live score and clock, plus the player's box score, minutes, and whether they're on the floor. It doesn't place bets.

Live site: https://isaiah30333.github.io/parlay-analytics/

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

- **Build:** pick a sport and date, then tap a line. Moneyline, spread, and total lines and odds are pre-filled from the DraftKings numbers ESPN publishes, when available. Adjust them to match your sportsbook. Player prop lines are typed in.
- **Slip:** shows each leg's live status, the combined parlay odds, and the payout for your stake (once every leg has odds).
- **My slips:** every slip on one page as a ticket. Legs are grouped rows with live status, the live score or player line, odds, and injury flags; tap a leg for the full box score. **Edit slip** changes a leg's line, side, stat or odds in place, **Switch player / Change bet** reopens it in the builder, and **+ Add legs** adds to that slip. Market odds (ESPN's DraftKings numbers) follow the line until the game starts and fill in legs left blank; once a game is live the closing number stays, since ESPN drops odds during games.
- **Track (per leg detail):** one card per leg, with the score, clock, line score, and down and distance (football) or count and runners (baseball). Prop cards add the full stat line with the bet's stats highlighted, plus on-floor / on-ice status. Fights, tennis, golf, and races get their own cards.
- **News:** headlines and the injury report for any league, with impact ratings (High / Medium / Low, from the player's season role on his team × how likely he is to miss), a key-injuries-only filter, and an "Affects your slips" box for injured prop players and injured players on teams you bet. Team pages have a News & injuries tab.
- **Teams:** league-logo buttons lead to standings for every league, including all FBS and Division I college teams. Tap a team logo for its full season schedule (results, live game, upcoming games with a **Bet** button), last-10 form and roster. Team logos are clickable everywhere on the site.
- **Players:** tap a player on a roster, or **Last 10 games** on a prop card, for their game log: hit rate against any line over the last 10 and last 5 games, averages, a bar chart of the last 10 games against the line, and the full stat table. In the bet editor, picking a player shows their last 10 results for the chosen stat right away.
- **Dashboards** (`dashboards.html`): build your own boards from panels. Each panel is a data source (live scores, odds board, standings, team results, player game log, compare up to five players, team leaders, your parlay, or a note) shown as a table, bar chart, line chart, ranked bars, big numbers, cards or a list. Panels can be resized (S/M/L/Full), dragged to reorder, duplicated and edited. Several dashboards at once, auto-refresh (30 sec to 5 min), templates, export/import as a file, and a share link that adds the dashboard for whoever opens it. Saved in the browser.
- Refreshes every 20 seconds while anything is live. The slip is saved in the browser, and **Share** copies a link to it.

## Files

- `index.html`: page
- `assets/js/config.js`: name, colors, fonts, header photo (same template as isaiah30333.github.io)
- `assets/js/site.js`, `assets/css/base.css`, `assets/css/drawer.css`: copied from the personal site template. Keep them in sync by copying, not editing.
- `assets/js/sports.js`: each sport's ESPN path and its prop list. Add a sport or prop here.
- `assets/js/app.js`: board, bet editor, slip, grading, live tracking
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
- Prop player picker: starters come from the game's box score when it has one, else from depth charts (`site.web.api.espn.com/.../depthcharts`, NFL, NBA, NHL, MLB), else players are sorted by season production. Stat buttons are chosen by position (`propsFor` in `app.js`).
- Game logs reuse stat names across roles, so `CAT_NEEDS` in `app.js` limits pitching and defensive props to players whose log has that role's columns.

For tracking only. Not affiliated with any sportsbook.
