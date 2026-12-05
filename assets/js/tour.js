/* =====================================================================
   INTRO TOUR — for first-time visitors. Each step opens a page, lights up one
   part of it, dims the rest, and explains it in a box. Skip ends it for good;
   "Take the tour" on the home page starts it again.
   ===================================================================== */
window.PATour = function (S) {
  "use strict";
  const $ = (q) => document.querySelector(q);
  // a sport that's in season, so there are games to point at
  const sport = () => { const m = new Date().getMonth() + 1; return m >= 9 || m === 1 ? "nfl" : m <= 5 ? "nba" : "mlb"; };
  let match = "";
  // Social, Sign in and Feedback exist only when accounts are on (googleClientId in config.js)
  const acct = () => !!window.SITE?.googleClientId;
  const ifAcct = (h) => () => (acct() ? h : "");
  const STEPS = [
    { go: "#home", title: "Welcome to BettorsData", text: "Research and build your parlays here, share them with other bettors, then place them with your own sportsbook. This site never takes a bet. It's built with its community, so tell us what you want to see." },
    { go: "#home", at: ".hm-hero .ask", title: "Ask it anything", text: "Type a player, a team or a question, like “Curry stats against the Lakers”. You get the answer with the games behind it." },
    { go: "#home", at: "#tabBar .tabbar-in", title: "Pick a sport", text: "Every sport has its own tab. Slide sideways on a phone to see them all." },
    { go: () => "#" + sport(), at: "#board .match", title: "Tap a line to add it", text: "Tap any spread, moneyline or total to put it in a parlay. Tap it again to take it off. Tap anywhere else on the game to open it." },
    { go: () => "#" + sport(), at: ".page-head .seg", title: "More for each sport", text: "See who's heating up, the top player props, every team, and the latest news and injuries." },
    { go: () => match, at: ".our-nums, .eg", wait: 14, title: "Is the line fair?", text: "Each match compares our number with the sportsbook's and shows how the teams stack up. New to the plus and minus signs? Tap “What does this mean?”" },
    { go: () => match, at: ".px", wait: 2, title: "Find the best price", text: "The same bet pays differently at each sportsbook. The best one is marked." },
    { go: () => match, at: ".gm-tabs", title: "Everything about this match", text: "Hot players, props and news for just these two teams. In Props, every line shows the case for and against it." },
    { go: "#parlays", at: ".ph-row", title: "Your parlays", text: "Follow every leg live here. Copy a slip in from a screenshot, tap Place it to open a parlay at your sportsbook, or tap Post to share it." },
    { go: ifAcct("#social"), at: ".page-head .seg", title: "Social", text: "See the parlays other bettors post, each one graded live from the real games. Like, comment and follow the people whose picks you trust." },
    { go: ifAcct("#social/leaderboard"), at: ".so-bnav", wait: 6, title: "The weekly leaderboard", text: "Who's winning this week, by % return and by dollars won. We record the market price when a parlay is posted, so no one can make up their odds." },
    { go: "#money", at: '.tab[data-tab="money"]', title: "Track your money", text: "Log the bets you really place to see your profit, which legs busted a parlay, and your deposits kept apart from your winnings. Set a monthly loss limit too." },
    { go: "#money/accounts", at: ".mn-first, .mn-apps", title: "Add your betting apps", text: "Pick the apps you use, like FanDuel or DraftKings. You'll see what works with each one, and their links come first when you place a parlay." },
    { go: "#home", at: '.tab[data-tab="dash"]', title: "Build your own dashboard", text: "Put the scores, odds and player stats you care about on one page." },
    { go: ifAcct("#home"), at: ".acct-signin, .acct-face", title: "Sign in to keep it all", text: "Sign in with Google to save your parlays, bets and dashboards to every device, and to post, comment and follow. It's free, and you can still look around without it." },
    { go: ifAcct("#feedback"), at: '.tab[data-tab="feedback"]', title: "Help build BettorsData", text: "This site grows from what you tell us. Ask for a feature, report something broken, or share an idea in Feedback. We read every message, and what you ask for decides what we build next." },
    { go: "#home", title: "You're ready", text: () => (acct() ? "Got an idea along the way? Tap Feedback anytime. " : "") + "Bet only what you can afford to lose. If it stops being fun, call 1-800-GAMBLER." },
  ];
  let i = -1, dir = 1, el = null, raf = 0, token = 0, back = null;

  function target() {
    const q = STEPS[i]?.at;
    if (!q) return null;
    for (const s of q.split(", ")) { const t = [...document.querySelectorAll(s)].find((x) => x.getClientRects().length); if (t) return t; }
    return null;
  }
  // the page redraws as data arrives, so the light follows its target on every frame
  function place() {
    if (i < 0) return;
    const t = target(), hole = el.querySelector(".tour-hole"), box = el.querySelector(".tour-box"), W = innerWidth, H = innerHeight;
    if (!t) { hole.style.cssText = `left:50%;top:50%;width:0;height:0`; box.style.cssText = `left:${(W - box.offsetWidth) / 2}px;top:${Math.max(12, (H - box.offsetHeight) / 2)}px`; }
    else {
      const r = t.getBoundingClientRect(), p = 8, x = Math.max(4, r.left - p), y = Math.max(4, r.top - p), x2 = Math.min(W - 4, r.right + p), y2 = Math.min(H - 4, r.bottom + p);
      hole.style.cssText = `left:${x}px;top:${y}px;width:${Math.max(0, x2 - x)}px;height:${Math.max(0, y2 - y)}px`;
      const bw = box.offsetWidth, bh = box.offsetHeight, top = y2 + 14 + bh < H - 8 ? y2 + 14 : y - 14 - bh > 8 ? y - 14 - bh : H - bh - 12;
      box.style.cssText = `left:${Math.max(12, Math.min(W - bw - 12, (x + x2) / 2 - bw / 2))}px;top:${top}px`;
    }
    raf = requestAnimationFrame(place);
  }
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  async function step(n, d = 1) {
    if (n >= STEPS.length) return end();
    const me = ++token, s = STEPS[n];
    dir = d; i = n;
    el.classList.add("is-busy");
    const go = typeof s.go === "function" ? s.go() : s.go;
    if (!go) return step(n + dir, dir);                          // no match to open: skip those steps
    if (location.hash !== go) S.replace(go);
    if (s.at) {
      for (let k = 0; k < (s.wait || 8) * 10 && !target(); k++) { await sleep(100); if (me !== token) return; }
      const t = target();
      if (!t) return step(n + dir, dir);                         // nothing to show today
      if (s.at === "#board .match") match = document.querySelector("#board .match[data-open]")?.dataset.open || "";
      t.scrollIntoView({ block: t.offsetHeight > innerHeight * 0.55 ? "start" : "center", inline: "center" });
      if (t.offsetHeight > innerHeight * 0.55) scrollBy(0, -150);   // clear the fixed header
    }
    draw();
  }
  function draw() {
    const s = STEPS[i], last = i === STEPS.length - 1, b = el.querySelector(".tour-box");
    el.classList.remove("is-busy");
    b.innerHTML = `<h2 id="tourTitle"></h2><p id="tourText"></p><div class="tour-bar" aria-hidden="true"><i style="width:${((i + 1) / STEPS.length) * 100}%"></i></div>
      <div class="tour-btns">${last ? "" : `<button type="button" class="link-btn" data-tour="skip">Skip the intro</button>`}<span>${i + 1} of ${STEPS.length}</span>${i ? `<button type="button" class="btn btn-ghost btn-sm" data-tour="back">Back</button>` : ""}<button type="button" class="btn btn-sm" data-tour="next">${last ? "Start exploring" : i ? "Next" : "Show me"}</button></div>`;
    b.querySelector("#tourTitle").textContent = s.title; b.querySelector("#tourText").textContent = typeof s.text === "function" ? s.text() : s.text;
    b.querySelector('[data-tour="next"]').focus({ preventScroll: true });
  }
  function key(e) {
    if (e.key === "Escape") { e.preventDefault(); return end(); }
    if (e.key === "ArrowRight") return step(i + 1);
    if (e.key === "ArrowLeft" && i > 0) return step(i - 1, -1);
    if (e.key === "Tab") {   // keep the keyboard inside the box
      const f = [...el.querySelectorAll("button")], at = f.indexOf(document.activeElement);
      e.preventDefault(); f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    }
  }
  function start() {
    if (el) return;
    back = document.activeElement; match = "";
    el = document.createElement("div");
    el.className = "tour";
    el.innerHTML = `<div class="tour-hole"></div><div class="tour-box" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText"></div>`;
    document.body.append(el);
    el.addEventListener("click", (e) => { const a = e.target.closest("[data-tour]")?.dataset.tour; if (a === "skip") end(); else if (a === "back") step(i - 1, -1); else if (a === "next" || e.target.closest(".tour-box")) { if (!el.classList.contains("is-busy")) step(i + 1); } });
    document.addEventListener("keydown", key, true);
    step(0); place();
  }
  function end() {
    token++; i = -1; cancelAnimationFrame(raf);
    document.removeEventListener("keydown", key, true);
    el?.remove(); el = null;
    S.store.set("pa-intro", "done");
    if (location.hash !== "#home") S.replace("#home"); else scrollTo({ top: 0 });
    back?.focus?.({ preventScroll: true });
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-tour-start]")) start(); });
  return { start, first: () => { if (!S.store.get("pa-intro")) start(); } };
};
