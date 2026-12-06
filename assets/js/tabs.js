/* =====================================================================
   TAB BAR — Two-tier navigation across every page:
   Tier 1 (in header): Home, Parlays, Social, Money, Dashboards, Feedback + Search.
   Tier 2 (#tabBar): Sports grouped by Pro, College, Global, Motor.
   app.js calls PATabs.set(key, count) to highlight the open tab.
   ===================================================================== */
(function () {
  "use strict";
  const onDash = /dashboards\.html$/i.test(location.pathname);
  const base = onDash ? "index.html" : "";
  const TICKET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5z"/><path d="M14 5v2.5M14 10.7v2.6M14 16.5V19"/></svg>';
  const WALLET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M16.5 7.5C16 6 14.3 5.2 12 5.2c-2.7 0-4.5 1.2-4.5 3.2 0 4.5 9.3 2.3 9.3 7 0 2.1-2 3.4-4.8 3.4-2.6 0-4.5-1-5-2.8"/></svg>';
  const GRID = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/></svg>';
  const PEOPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14c2.4.2 4 1.7 4.5 4.5"/></svg>';
  const CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 9.5h8M8 12.5h5"/></svg>';
  const HOUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/></svg>';

  const GROUPS = [
    ["Pro", ["nfl", "nba", "mlb", "nhl", "wnba"]],
    ["College", ["ncaaf", "ncaab", "ncaaw"]],
    ["Global", ["soccer", "ufc", "tennis", "golf"]],
    ["Motor", ["f1", "nascar"]],
  ];

  // the search box: in the header of every page, and large on the home page (search.js answers it)
  const ASK = "Ask a question, or find a player, team or game";
  const searchBox = (q, big) => `<form class="ask ${big ? "ask-big" : ""}" data-ask-form role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>
    <input type="search" name="q" value="${String(q || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" placeholder="${big ? ASK : "Search"}" autocomplete="off" aria-label="${ASK}" enterkeyhint="search">${big ? '<button type="submit" class="btn btn-sm">Search</button>' : ""}<div class="ask-drop" hidden></div></form>`;

  const wsTab = (key, href, label, icon, extra) =>
    `<a class="ws-tab tab${extra ? " " + extra : ""}" data-tab="${key}" href="${href}">${icon}<span class="ws-label">${label}</span></a>`;

  const sportTab = (s) =>
    `<a class="tab" data-tab="${s.key}" href="${base}#${s.key}"><span class="tab-img"><img src="${s.logo}" alt=""></span><span class="tab-label">${s.label}</span></a>`;

  function groupedSports() {
    const all = window.SPORTS || [];
    const byKey = new Map(all.map((s) => [s.key, s]));
    const used = new Set();
    const out = [];
    GROUPS.forEach(([name, keys]) => {
      const items = keys.map((k) => byKey.get(k)).filter(Boolean);
      items.forEach((s) => used.add(s.key));
      if (items.length) out.push([name, items]);
    });
    const rest = all.filter((s) => !used.has(s.key));
    if (rest.length) out.push(["More", rest]);
    return out.map(([name, items], idx) =>
      `${idx ? '<span class="tab-sep" aria-hidden="true"></span>' : ""}<span class="tab-grp">${name}</span>${items.map(sportTab).join("")}`
    ).join("");
  }

  function render() {
    const head = document.getElementById("site-header");
    if (!head || document.getElementById("tabBar")) return;
    const hasAcct = !!window.SITE?.googleClientId;
    const inner = head.querySelector(".header-inner");
    const actions = head.querySelector(".header-actions");
    if (inner && actions) {
      const ws = document.createElement("nav");
      ws.className = "ws-nav";
      ws.setAttribute("aria-label", "Primary");
      ws.innerHTML =
        wsTab("home", base + "#home", "Home", HOUSE) +
        wsTab("parlays", base + "#parlays", 'Parlays<b class="tab-n ws-n" hidden></b>', TICKET) +
        (hasAcct ? wsTab("social", base + "#social", "Social", PEOPLE) : "") +
        wsTab("money", base + "#money", "Money", WALLET) +
        wsTab("dash", "dashboards.html", "Dashboards", GRID) +
        (hasAcct ? wsTab("feedback", base + "#feedback", "Feedback", CHAT, "ws-fb") : "");
      const oldNav = inner.querySelector("#site-nav");
      if (oldNav) oldNav.replaceWith(ws);
      else actions.insertAdjacentElement("beforebegin", ws);
      actions.insertAdjacentHTML("beforebegin", `<div class="head-search">${searchBox("")}</div>`);
    }

    const nav = document.createElement("nav");
    nav.id = "tabBar";
    nav.className = "tabbar";
    nav.setAttribute("aria-label", "Sports");
    nav.innerHTML = `<div class="container tabbar-in">${groupedSports()}</div>`;
    head.appendChild(nav);
    set(cur.key, cur.count);
  }

  let last = null;
  const cur = { key: onDash ? "dash" : "", count: undefined };   // site.js draws the header late, so remember what's open
  function set(key, count) {
    cur.key = key;
    if (count !== undefined) cur.count = count;
    const head = document.getElementById("site-header");
    if (!head) return;
    head.querySelectorAll(".tab").forEach((a) => (a.dataset.tab === key ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    if (count !== undefined) {
      const n = head.querySelector(".tab-n");
      if (n) { n.hidden = !count; n.textContent = count || ""; }
    }
    const bar = document.querySelector(".tabbar-in");
    const on = bar?.querySelector('[aria-current="page"]');
    if (on && key !== last) bar.scrollTo({ left: on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2, behavior: last ? "smooth" : "auto" });
    const ws = head.querySelector(".ws-nav");
    const onWs = ws?.querySelector('[aria-current="page"]');
    if (onWs && key !== last) ws.scrollTo({ left: onWs.offsetLeft - (ws.clientWidth - onWs.offsetWidth) / 2, behavior: last ? "smooth" : "auto" });
    last = key;
  }
  // Privacy and Terms in the footer (site.js draws the footer first)
  function footLinks() {
    const f = document.querySelector("#site-footer .footer-links");
    if (f && !f.querySelector(".legal-foot")) f.insertAdjacentHTML("beforeend", '<a class="legal-foot" href="privacy.html">Privacy</a><a class="legal-foot" href="terms.html">Terms</a>');
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", footLinks); else footLinks();
  window.PATabs = { set, searchBox };
  if (onDash) document.addEventListener("submit", (e) => {
    if (!e.target.matches("[data-ask-form]")) return;
    e.preventDefault();
    const q = e.target.elements.q.value.trim();
    if (q) location.href = "index.html#ask/" + encodeURIComponent(q);
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();

  // phones: the page tabs and the sports row slide away while scrolling down, and come back on any scroll up
  const PHONE = matchMedia("(max-width: 760px)"), root = document.documentElement;
  let lastY = scrollY, hold = 0, ticking = false;
  const tuck = (on) => {
    if (root.classList.contains("nav-tucked") === on) return;
    root.classList.toggle("nav-tucked", on);
    hold = Date.now() + 350;   // the header changing height moves the page: ignore that scroll
  };
  addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = Math.max(0, scrollY);
      if (!PHONE.matches || y < 120) { tuck(false); lastY = y; return; }
      if (Date.now() < hold) { lastY = y; return; }
      if (y > lastY + 8) tuck(true); else if (y < lastY - 8) tuck(false); else return;
      lastY = y;
    });
  }, { passive: true });
  PHONE.addEventListener?.("change", () => { if (!PHONE.matches) tuck(false); });
  // opening a new page shows the tabs again
  addEventListener("hashchange", () => tuck(false));
})();
