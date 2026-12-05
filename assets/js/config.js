/* =====================================================================
   SITE CONFIG — same template as isaiah30333.github.io.
   site.js reads this to build the header, footer, colors and fonts.
   ===================================================================== */
window.SITE = {
  name: "BettorsData",
  tagline: "Every leg, one screen",
  monogram: "BD",                              // only used if the image below is removed
  monogramImage: "assets/img/logo-mark.png",
  monogramZoom: 1,

  email: "",
  linkedin: "",

  nav: [],   // the tab bar (tabs.js) is the navigation
  headerCta: null,

  oddsApi: "https://api.bettorsdata.com",   // our odds server (worker/odds-worker.js). "" turns it off
  // Google sign-in (account.js). The Client ID from Google Cloud: it's public, so it's fine here.
  // "" hides Sign in. Accounts use the same server as the odds.
  googleClientId: "473768009863-ov0n4cs3u4vmjvjkn3d84dtb08gdj33p.apps.googleusercontent.com",

  theme: {
    accent: "#047857",          // logo green, dark enough to read on white
    accentDark: "#1FE39A",      // logo green in dark mode
    radius: "12px",
    defaultMode: "system"
  },
  heroImage: "assets/img/stadium-plain.jpg",
  heroCredit: null,   // the site's own artwork

  // fonts are served from the site itself (assets/css/fonts.css), so nothing loads from Google Fonts.
  // Left empty on purpose: anything named here would be fetched from fonts.googleapis.com.
  fonts: {},

  // Cloudflare Web Analytics (visit counts, no cookies). Cloudflare › Analytics & Logs › Web Analytics ›
  // Add a site › bettorsdata.com, then paste the token from the snippet it shows (token: "…") here.
  // It's public (it ends up in every page), so it's fine in this file.
  analyticsToken: "deac981b2be7420488af2cc7918b558c",

  tickerTape: [],

  footerNote: "For tracking only. Not affiliated with any sportsbook. Gambling problem? Call 1-800-GAMBLER."
};
