/* =====================================================================
   SHARE — the Share button on a parlay. Opens a window with a picture
   (a see-through sticker for an Instagram story, like Strava's, or the
   full card) and a message written from the parlay (not editable, so
   every share says the same thing), with a link that opens it on
   BettorsData. Send it in its own message:
   Messages, WhatsApp, X, Facebook, Messenger, Reddit, Telegram, email,
   your phone's own share menu (Instagram, Snapchat, TikTok and the rest),
   a picture of the parlay for stories, or copy it.
   Nothing is sent from here: each button opens that app with the draft.
   ===================================================================== */
window.PAShare = function (S) {
  "use strict";
  const { esc, toast, fmtOdds, money, slipTitle, slipStatus, slipPrice } = S;
  const nm = (sl, max) => (S.slipLabel ? S.slipLabel(sl, max) : sl.name);
  const touch = matchMedia("(pointer: coarse)").matches;
  const img = (n) => `<img src="assets/img/social/${n}.png" alt="">`;
  const svg = (body, bg) => `<span class="sh-ico" style="background:${bg}"><svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg></span>`;
  const ICON = {
    sms: svg('<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-4 3.5V17H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="#fff"/>', "#34c759"),
    whatsapp: svg('<path d="M12 3.5a8.5 8.5 0 0 0-7.3 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5z" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M9 8.2c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.6l-.5.6c-.1.1-.1.3 0 .5.6 1.1 1.5 2 2.6 2.6.2.1.4.1.5 0l.6-.7c.2-.2.4-.2.6-.1l1.6.8c.2.1.3.3.3.5 0 .9-.7 1.7-1.6 1.8-1 .1-2.3-.3-3.9-1.5-1.5-1.1-2.6-2.7-2.9-3.9-.3-1.1 0-2 .4-2.8z" fill="#fff"/>', "#25d366"),
    email: svg('<rect x="3" y="5.5" width="18" height="13" rx="2" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M3.5 7l8.5 6 8.5-6" fill="none" stroke="#fff" stroke-width="1.8"/>', "#5b6b7f"),
    more: svg('<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12v7h14v-7" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>', "#3a82f7"),
    copy: svg('<rect x="8" y="8" width="11" height="12" rx="2" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M5 15V6a2 2 0 0 1 2-2h8" fill="none" stroke="#fff" stroke-width="1.8"/>', "#4b5563"),
    link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>', "#4b5563"),
    image: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="9" cy="10" r="1.8" fill="#fff"/><path d="M4 17l5-4.5 3.5 3 3-2.5L20 17" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>', "linear-gradient(135deg,#f58529,#dd2a7b,#8134af)"),
    social: svg('<circle cx="9" cy="9" r="3" fill="#fff"/><circle cx="16.5" cy="10" r="2.3" fill="#fff"/><path d="M3.5 19c.5-3.2 2.8-5 5.5-5s5 1.8 5.5 5zM14.5 14.6c.6-.3 1.3-.4 2-.4 2.2 0 3.8 1.5 4.2 4.8h-4.6" fill="#fff"/>', "#0fa968"),
  };

  // a parlay that hit: what it paid and what it won (free bets don't return the stake; a cash-out pays what it paid)
  function winOf(sl) {
    if (!S.slipResult || S.slipResult(sl) !== "won") return null;
    const c = slipPrice(sl);
    if (!c) return null;
    const free = !!sl.placed?.free, stake = Number(sl.stake) || 0;
    const paid = sl.placed?.cash != null ? sl.placed.cash : free ? stake * (c.dec - 1) : stake * c.dec;
    return { paid, won: free ? paid : paid - stake, stake, am: c.am, free };
  }
  const linkOf = (sl) => `${location.origin}${location.pathname}#p=${btoa(unescape(encodeURIComponent(JSON.stringify({ name: sl.name, legs: sl.legs, stake: sl.stake }))))}`;
  // the parlay written out as a message
  function draft(sl, stake) {
    const c = slipPrice(sl), st = slipStatus(sl.legs);
    const w = winOf(sl), n = `${sl.legs.length}-leg${sl.legs.length === 1 ? " bet" : " parlay"}`;
    const lines = [w ? (stake ? `💰 Cashed! Won ${money(w.won)} on a ${n} at ${fmtOdds(w.am)}` : `💰 Cashed a ${n} at ${fmtOdds(w.am)}!`)
      : `🎯 ${nm(sl, 60)}${S.slipNamed?.(sl) ? ` · ${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}` : ""}${c ? ` · ${fmtOdds(c.am)}` : ""}${st.title && st.title !== "Not started" && st.title !== "Empty" ? ` · ${st.title}` : ""}`];
    sl.legs.forEach((l, i) => {
      const r = st.results[i], mark = r.cls === "won" ? "✅ " : r.cls === "lost" ? "❌ " : r.cls === "push" || r.cls === "void" ? "➖ " : "";
      lines.push(`${i + 1}. ${mark}${slipTitle(l)}${l.matchup ? ` (${l.matchup})` : ""}${l.odds != null ? ` ${fmtOdds(l.odds)}` : ""}`);
    });
    if (w && stake) lines.push(`${w.free ? `${money(w.stake)} free bet` : `Bet ${money(w.stake)}`}, paid ${money(w.paid)}`);
    else if (stake && c) lines.push(`${money(sl.stake)} pays ${money(sl.stake * c.dec)}`);
    lines.push("", w ? "Built and tracked on BettorsData, where everyone wins against the house:" : "Open it on BettorsData, where everyone wins against the house:");
    return lines.join("\n");
  }

  const dlg = document.createElement("dialog");
  dlg.className = "mn-dlg acct-dlg sh-dlg";
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-sh-close]")) dlg.close(); });
  let cur = null;

  function share(sl) {
    if (!sl?.legs.length) return toast("Add a leg first, then share it.");
    const w = winOf(sl);
    cur = { sl, url: linkOf(sl), stake: true, look: w ? "sticker" : "card" };
    const opts = [
      ["sms", "Messages", ICON.sms], ["whatsapp", "WhatsApp", ICON.whatsapp], ["x", "X", img("x")], ["facebook", "Facebook", img("facebook")],
      ...(touch ? [["messenger", "Messenger", img("messenger")]] : []), ["reddit", "Reddit", img("reddit")], ["telegram", "Telegram", img("telegram")],
      ["email", "Email", ICON.email], ...(navigator.share ? [["more", "More apps", ICON.more]] : []),
      ["copy", "Copy message", ICON.copy], ["link", "Copy link", ICON.link],
      ...(S.post && !sl.posted ? [["social", "Post on Social", ICON.social]] : []),
    ];
    dlg.innerHTML = `<div class="acct-in"><header><h2>${w ? `Share your win: ${esc(money(w.won))}` : `Share ${esc(nm(sl, 40))}`}</h2><button type="button" class="x" data-sh-close aria-label="Close">×</button></header>
      <div class="sh-looks" role="group" aria-label="Picture style">
        <button type="button" data-sh-look="sticker">Sticker</button><button type="button" data-sh-look="card">Full card</button></div>
      <button type="button" class="sh-prev" data-sh="pic" aria-label="Save or share the picture"><img alt="Picture of the parlay"></button>
      <div class="sh-pics"></div>
      <p class="muted small sh-tip"></p>
      <label class="acct-check"><input type="checkbox" class="sh-stake" checked> <span>${w ? "Show the money" : "Include my stake"}</span></label>
      <div class="fld"><span>The message that goes with it</span><div class="sh-msg" aria-live="polite"></div></div>
      <p class="muted small sh-link">The link that opens this parlay goes at the end.</p>
      <div class="sh-grid">${opts.map(([k, l, ic]) => `<button type="button" class="sh-opt" data-sh="${k}">${ic.startsWith("<img") ? `<span class="sh-ico sh-img">${ic}</span>` : ic}<span>${l}</span></button>`).join("")}</div></div>`;
    if (!dlg.isConnected) document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector(".sh-stake").onchange = (e) => { cur.stake = e.target.checked; paint(); };
    paint();
    (document.fonts?.ready || Promise.resolve()).then(paint);
  }
  // everything in the window follows the choices: the message isn't typed, it's written from the parlay
  function paint() {
    const sl = cur.sl, st = cur.look === "sticker";
    dlg.querySelector(".sh-msg").textContent = msg();
    dlg.querySelectorAll("[data-sh-look]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.shLook === cur.look)));
    const pv = dlg.querySelector(".sh-prev");
    pv.classList.toggle("sticker", st);
    pv.querySelector("img").src = (st ? sticker(sl) : draw(sl)).toDataURL("image/png");
    dlg.querySelector(".sh-pics").innerHTML = st
      ? `<button type="button" class="btn btn-sm" data-sh="sticker">Copy sticker</button><button type="button" class="btn btn-ghost btn-sm" data-sh="pic">${touch ? "Save or share" : "Download"}</button>`
      : `<button type="button" class="btn btn-sm" data-sh="pic">${touch ? "Save or share picture" : "Download picture"}</button>`;
    dlg.querySelector(".sh-tip").textContent = st
      ? (touch ? "Copy it, open your Instagram story, add your photo and tap Add sticker (or paste). It sits on your photo with a see-through background, like a Strava post."
        : "A see-through cutout, like a Strava post. Copy it or download it, then put it on a photo in your Instagram story.")
      : "A 4:5 picture of the whole slip, sized for an Instagram post.";
  }
  dlg.addEventListener("click", (e) => { const b = e.target.closest("[data-sh-look]"); if (b) { cur.look = b.dataset.shLook; paint(); } });

  const msg = () => draft(cur.sl, cur.stake).trim();
  const full = () => `${msg()}\n${cur.url}`;
  const open = (u) => window.open(u, "_blank", "noopener");
  async function copy(text, note) {
    try { await navigator.clipboard.writeText(text); toast(note); return true; } catch (_) { prompt("Copy this:", text); return false; }
  }
  const E = encodeURIComponent;
  async function go(k) {
    const sl = cur.sl, title = S.slipNamed?.(sl) ? `${nm(sl, 60)}: ${sl.legs.length}-leg parlay` : nm(sl, 60);
    if (k === "sms") location.href = `sms:?&body=${E(full())}`;
    else if (k === "whatsapp") open(`https://wa.me/?text=${E(full())}`);
    else if (k === "x") open(`https://x.com/intent/post?text=${E(msg())}&url=${E(cur.url)}`);
    else if (k === "telegram") open(`https://t.me/share/url?url=${E(cur.url)}&text=${E(msg())}`);
    else if (k === "reddit") open(`https://www.reddit.com/submit?url=${E(cur.url)}&title=${E(title)}`);
    else if (k === "email") location.href = `mailto:?subject=${E(title)}&body=${E(full())}`;
    // Facebook and Messenger only take a link, so the message goes on your clipboard to paste in
    else if (k === "facebook") { await copy(full(), "Message copied. Paste it into your post."); open(`https://www.facebook.com/sharer/sharer.php?u=${E(cur.url)}`); }
    else if (k === "messenger") { await copy(full(), "Message copied. Paste it into your chat."); location.href = `fb-messenger://share/?link=${E(cur.url)}`; }
    else if (k === "more") { try { await navigator.share({ title, text: msg(), url: cur.url }); } catch (_) {} }
    else if (k === "copy") copy(full(), "Message copied");
    else if (k === "link") copy(cur.url, "Link copied");
    else if (k === "pic") return save(cur.look === "sticker" ? sticker(sl) : draw(sl), sl, cur.look === "sticker" ? "-sticker" : "");
    else if (k === "sticker") return copySticker(sl);
    else if (k === "social") { dlg.close(); return S.post(sl); }
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-sh]"); if (b && dlg.contains(b)) go(b.dataset.sh); });

  // the sticker onto the clipboard, ready to paste into an Instagram story (made in the tap itself, so Safari allows it)
  async function copySticker(sl) {
    const cv = sticker(sl), blob = new Promise((r) => cv.toBlob(r, "image/png"));
    if (navigator.clipboard?.write && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        return toast(touch ? "Sticker copied. Open your Instagram story and paste it on your photo." : "Sticker copied. Paste it onto a photo.");
      } catch (_) {}
    }
    return save(cv, sl, "-sticker");
  }
  // a picture, shared on phones (save it to Photos from there) or downloaded
  async function save(cv, sl, tag) {
    const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
    const file = new File([blob], `${sl.name.replace(/[^\w-]+/g, "-")}${tag}.png`, { type: "image/png" });
    if (touch && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text: msg() }); } catch (_) {} return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast("Picture saved");
  }
  const FONT = (w, px) => `${w} ${px}px Inter, system-ui, -apple-system, sans-serif`;
  const legsLine = (sl, st) => { const n = sl.legs.length, won = st.results.filter((r) => r.cls === "won").length; return winOf(sl) ? `${won} for ${n}` : `${n} leg${n === 1 ? "" : "s"}`; };
  // the full card (4:5, the size Instagram likes for a post). Every line is measured, so nothing runs into anything
  function draw(sl) {
    const c = slipPrice(sl), st = slipStatus(sl.legs), w = winOf(sl), W = 1080, H = 1350, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), F = FONT, L = 80, R = W - 80;
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#0b1220"); bg.addColorStop(1, "#06281d");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = "#19d38f"; g.font = F(800, 44); g.fillText("BettorsData", L, 120);
    g.fillStyle = "#9fb3c8"; g.font = F(500, 30); g.fillText(fit(g, "Everyone wins against the house", w ? 600 : R - L), L, 168);
    if (w) {   // the stamp, up in the corner clear of the heading
      g.save(); g.translate(W - 200, 140); g.rotate(-0.16); g.strokeStyle = "#19d38f"; g.lineWidth = 6; round(g, -130, -48, 260, 96, 16); g.stroke();
      g.fillStyle = "#19d38f"; g.font = F(900, 56); g.textAlign = "center"; g.fillText("WINNER", 0, 20); g.restore(); g.textAlign = "left";
    }
    g.fillStyle = "#fff"; g.font = F(800, 64); g.fillText(fit(g, nm(sl, 90), R - L), L, 300);
    // the odds on the right, the leg count on the left, in whatever room the odds leave
    g.font = F(800, 88); const odds = c ? fmtOdds(c.am) : "", ow = g.measureText(odds).width;
    g.fillStyle = "#19d38f"; g.textAlign = "right"; g.fillText(odds, R, 395); g.textAlign = "left";
    g.fillStyle = "#9fb3c8"; g.font = F(600, 34);
    g.fillText(fit(g, `${legsLine(sl, st)}${st.title && st.title !== "Not started" ? " · " + st.title : ""}`, R - L - ow - 40), L, 385);
    // the legs fill the room between the heading and the bottom box
    const top = 440, bottom = w ? H - 290 : cur.stake && c ? H - 190 : H - 120;
    const max = Math.min(sl.legs.length, 8), more = sl.legs.length > max ? 50 : 0, rowH = Math.min(100, (bottom - top - more) / max);
    sl.legs.slice(0, max).forEach((l, i) => {
      const y = top + i * rowH, r = st.results[i];
      g.fillStyle = "rgba(255,255,255,.06)"; round(g, 70, y, W - 140, rowH - 12, 18); g.fill();
      g.font = F(700, Math.min(36, rowH * 0.38)); const lo = l.odds != null ? fmtOdds(l.odds) : "", lw = g.measureText(lo).width;
      g.fillStyle = "#fff"; g.textAlign = "right"; g.fillText(lo, W - 100, y + rowH * 0.55); g.textAlign = "left";
      const room = W - 100 - (lw ? lw + 30 : 0) - 100;
      g.fillStyle = r.cls === "won" ? "#19d38f" : r.cls === "lost" ? "#f05252" : "#fff"; g.font = F(700, Math.min(36, rowH * 0.38));
      g.fillText(fit(g, (r.cls === "won" ? "✓ " : r.cls === "lost" ? "✗ " : "") + slipTitle(l), room), 100, y + rowH * 0.42);
      g.fillStyle = "#9fb3c8"; g.font = F(500, Math.min(27, rowH * 0.28)); g.fillText(fit(g, `${l.sportLabel || ""}${l.matchup ? " · " + l.matchup : ""}`, room), 100, y + rowH * 0.74);
    });
    if (more) { g.fillStyle = "#9fb3c8"; g.font = F(600, 30); g.fillText(`+ ${sl.legs.length - max} more`, 100, top + max * rowH + 32); }
    if (w) {   // the win, big, in its own box
      const y = H - 250;
      g.fillStyle = "rgba(25,211,143,.14)"; round(g, 70, y, W - 140, 160, 26); g.fill();
      g.strokeStyle = "#19d38f"; g.lineWidth = 3; round(g, 70, y, W - 140, 160, 26); g.stroke();
      g.fillStyle = "#19d38f"; g.font = F(800, 30); g.fillText("CASHED", 110, y + 52); const cw = g.measureText("CASHED").width;
      if (cur.stake) { g.fillStyle = "#9fb3c8"; g.font = F(600, 28); g.textAlign = "right"; g.fillText(fit(g, `${w.free ? "Free bet" : `Bet ${money(w.stake)}`} · paid ${money(w.paid)}`, W - 220 - cw - 40), W - 110, y + 52); g.textAlign = "left"; }
      g.fillStyle = "#fff"; g.font = F(800, 64); g.fillText(fit(g, cur.stake ? `Won ${money(w.won)}` : `Hit at ${fmtOdds(w.am)}`, W - 220), 110, y + 128);
      g.fillStyle = "#9fb3c8"; g.font = F(600, 32); g.fillText("bettorsdata.com", L, H - 44);
      return cv;
    }
    if (cur.stake && c) { g.fillStyle = "#fff"; g.font = F(700, 40); g.fillText(fit(g, `${money(sl.stake)} pays ${money(sl.stake * c.dec)}`, R - L), L, H - 130); }
    g.fillStyle = "#9fb3c8"; g.font = F(600, 32); g.fillText("bettorsdata.com", L, H - 64);
    return cv;
  }

  // the sticker: just the numbers, white on a see-through background, to drop on a photo in an
  // Instagram story (the way Strava does a run). Drawn tall, then cut to what was used
  function sticker(sl) {
    const c = slipPrice(sl), st = slipStatus(sl.legs), w = winOf(sl), W = 1080, cv = document.createElement("canvas");
    cv.width = W; cv.height = 2400;
    const g = cv.getContext("2d"), F = FONT, mid = W / 2, room = W - 120;
    g.textAlign = "center"; g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 14; g.shadowOffsetY = 3;
    let y = 40;
    const stat = (label, value) => {
      g.fillStyle = "rgba(255,255,255,.9)"; g.font = F(700, 34); g.fillText(label.toUpperCase().split("").join(String.fromCharCode(8202)), mid, y + 34);
      g.fillStyle = "#fff"; g.font = F(900, 120); g.fillText(fit(g, value, room), mid, y + 34 + 128);
      y += 34 + 128 + 64;
    };
    if (w && cur.stake) stat("Won", money(w.won));
    if (c) stat("Odds", fmtOdds(c.am));
    stat(w ? "Legs hit" : "Legs", w ? legsLine(sl, st) : String(sl.legs.length));
    if (!w && cur.stake && c) stat("Pays", money(sl.stake * c.dec));
    // the legs, small, under the numbers
    const max = Math.min(sl.legs.length, 6);
    y += 4;
    sl.legs.slice(0, max).forEach((l, i) => {
      const r = st.results[i], mark = r.cls === "won" ? "✓ " : r.cls === "lost" ? "✗ " : "";
      g.fillStyle = "#fff"; g.font = F(700, 36); g.fillText(fit(g, mark + slipTitle(l), room), mid, y + 36); y += 52;
    });
    if (sl.legs.length > max) { g.fillStyle = "rgba(255,255,255,.85)"; g.font = F(600, 30); g.fillText(`+ ${sl.legs.length - max} more`, mid, y + 32); y += 48; }
    y += 30;
    // the name in white so it reads on any photo, with a green bar under it
    g.fillStyle = "#fff"; g.font = F(900, 52); g.fillText("BettorsData", mid, y + 52);
    g.shadowColor = "transparent"; g.fillStyle = "#19d38f"; round(g, mid - 60, y + 74, 120, 8, 4); g.fill(); y += 82 + 40;
    const out = document.createElement("canvas");
    out.width = W; out.height = Math.ceil(y);
    out.getContext("2d").drawImage(cv, 0, 0);
    return out;
  }
  function fit(g, t, w) { t = String(t); if (g.measureText(t).width <= w) return t; while (t.length > 1 && g.measureText(t + "…").width > w) t = t.slice(0, -1); return t + "…"; }
  function round(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

  return { share, draft, linkOf, winOf };
};
