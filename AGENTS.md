---
description: Editing guardrails, template file boundaries, and deployment rules for BettorsData.
---

# BettorsData Repository Rules

**Read `VISION.md` first.** It says who the site is for and what matters most; use it to decide what to add, move or remove.

## Template Files vs. Site Styles
- **Do not edit shared template files:** Leave `assets/js/site.js`, `assets/css/base.css`, and `assets/css/drawer.css` untouched (they stay in sync with `isaiah30333.github.io`).
- **Put site styling in site CSS:** Make layout and theme overrides in `assets/css/pages.css` (or `assets/css/dashboards.css` for dashboard-only styles).
- **Cache-busting in HTML:** When updating CSS or JS assets, update only the `?v=…` query strings in `index.html`, `dashboards.html`, `admin.html`, `privacy.html`, and `terms.html` — keep all five files on the same version number.

## Fonts & Two-Tier Sticky Header
- **Self-hosted fonts only:** Fonts (`Instrument Sans`, `Inter`, `JetBrains Mono`) are served locally via `assets/css/fonts.css` and `assets/fonts/*.woff2`. Keep `fonts: {}` empty in `assets/js/config.js` so no requests go to `fonts.googleapis.com`.
- **Two-tier header offsets:** `#site-header` contains both `.header-inner` (`var(--header-h)`) and `#tabBar` (`var(--tape-h, 0px)`). Any sticky sidebar or viewport-height calculation below the header (such as `.hm-live` and `.lv-chat`) must include `calc(var(--header-h) + var(--tape-h, 0px) + ...)` so content does not slide underneath `#tabBar`.

## Deployment & Secrets
- **Frontend vs. Cloudflare Worker:** Frontend edits (`*.html`, `assets/*`) deploy directly from GitHub Pages on push to `main`. Changes to `worker/odds-worker.js` do not auto-deploy and must be pasted into the Cloudflare Worker manually.
- **Public repo:** Never commit secrets (such as `ODDS_KEY` or admin email lists) into `config.js` or `worker/odds-worker.js`.
