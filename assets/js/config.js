/* =====================================================================
   SITE CONFIG — same template as isaiah30333.github.io.
   site.js reads this to build the header, footer, colors and fonts.
   ===================================================================== */
window.SITE = {
  name: "BettorsData",
  tagline: "Every leg, one screen",
  monogram: "BD",

  email: "",
  linkedin: "",

  nav: [],   // the tab bar (tabs.js) is the navigation
  headerCta: null,

  oddsApi: "https://api.bettorsdata.com",   // our odds server (worker/odds-worker.js). "" turns it off

  theme: {
    accent: "#8A6A1F",          // bronze
    accentDark: "#E0C27A",      // light gold in dark mode
    radius: "12px",
    defaultMode: "system"
  },
  heroImage: "assets/img/casino-deco.svg",
  heroCredit: null,   // original artwork, no credit needed

  fonts: { heading: "Inter Tight", body: "Inter", mono: "JetBrains Mono" },

  tickerTape: [],

  footerNote: "For tracking only. Not affiliated with any sportsbook. Gambling problem? Call 1-800-GAMBLER."
};
