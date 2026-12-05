/* =====================================================================
   VISIT COUNTS — Cloudflare Web Analytics: how many people visit, which
   pages, and where they came from. No cookies, nothing saved on the
   visitor's device, no tracking across sites, nothing tied to an account.
   Off until analyticsToken is set in config.js.
   ===================================================================== */
(function () {
  "use strict";
  var token = (window.SITE || {}).analyticsToken;
  if (!token || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;   // count real visits only
  var s = document.createElement("script");
  s.defer = true;
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.setAttribute("data-cf-beacon", JSON.stringify({ token: token, spa: true }));   // spa: page changes inside the site count too
  document.head.appendChild(s);
})();
