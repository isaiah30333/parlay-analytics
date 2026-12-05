/* =====================================================================
   SITE CONFIG — same template as isaiah30333.github.io.
   site.js reads this to build the header, footer, colors and fonts.
   ===================================================================== */
window.SITE = {
  name: "Parlay Analytics",
  tagline: "Every leg, one screen",
  monogram: "PA",

  email: "",
  linkedin: "",

  nav: [],   // the tab bar (tabs.js) is the navigation
  headerCta: null,

  theme: {
    accent: "#8A6A1F",          // bronze
    accentDark: "#E0C27A",      // light gold in dark mode
    radius: "12px",
    defaultMode: "system"
  },
  heroImage: "assets/img/court-sunset.jpg",
  heroCredit: { text: "Photo: Matteo Paganelli", url: "https://commons.wikimedia.org/wiki/File:Outdoor_basketball_with_sunset_(Unsplash).jpg" },

  fonts: { heading: "Inter Tight", body: "Inter", mono: "JetBrains Mono" },

  tickerTape: [],

  footerNote: "For tracking only. Not affiliated with any sportsbook. Gambling problem? Call 1-800-GAMBLER."
};
