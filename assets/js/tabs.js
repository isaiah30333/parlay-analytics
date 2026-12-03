/* =====================================================================
   TAB BAR — one row of tabs under the header on every page:
   My Parlays, one tab per sport (its logo), Dashboards.
   app.js calls PATabs.set(key, count) to highlight the open tab.
   ===================================================================== */
(function () {
  "use strict";
  const onDash = /dashboards\.html$/i.test(location.pathname);
  const base = onDash ? "index.html" : "";
  const TICKET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5z"/><path d="M14 5v2.5M14 10.7v2.6M14 16.5V19"/></svg>';
  const GRID = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/></svg>';
  const tab = (key, href, label, inner, cls) =>
    `<a class="tab ${cls || ""}" data-tab="${key}" href="${href}"><span class="tab-img">${inner}</span><span class="tab-label">${label}</span></a>`;

  function render() {
    const head = document.getElementById("site-header");
    if (!head || document.getElementById("tabBar")) return;
    const nav = document.createElement("nav");
    nav.id = "tabBar";
    nav.className = "tabbar";
    nav.setAttribute("aria-label", "Parlays and sports");
    nav.innerHTML = `<div class="container tabbar-in">
      ${tab("parlays", base + "#parlays", "My Parlays", TICKET + '<b class="tab-n" hidden></b>', "tab-ico")}
      ${window.SPORTS.map((s) => tab(s.key, `${base}#${s.key}`, s.label, `<img src="${s.logo}" alt="">`)).join("")}
      ${tab("dash", "dashboards.html", "Dashboards", GRID, "tab-ico")}</div>`;
    head.appendChild(nav);
    set(cur.key, cur.count);
  }
  let last = null;
  const cur = { key: onDash ? "dash" : "", count: undefined };   // site.js draws the header late, so remember what's open
  function set(key, count) {
    cur.key = key;
    if (count !== undefined) cur.count = count;
    const bar = document.querySelector(".tabbar-in");
    if (!bar) return;
    bar.querySelectorAll(".tab").forEach((a) => (a.dataset.tab === key ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    if (count !== undefined) { const n = bar.querySelector(".tab-n"); n.hidden = !count; n.textContent = count || ""; }
    const on = bar.querySelector('[aria-current="page"]');
    if (on && key !== last) bar.scrollTo({ left: on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2, behavior: last ? "smooth" : "auto" });
    last = key;
  }
  window.PATabs = { set };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();
})();
