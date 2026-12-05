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

  fonts: { heading: "Instrument Sans", body: "Inter", mono: "JetBrains Mono" },

  tickerTape: [],

  footerNote: "For tracking only. Not affiliated with any sportsbook. Gambling problem? Call 1-800-GAMBLER."
};
