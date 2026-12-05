/* =====================================================================
   SHARE — the Share button on a parlay. Opens a window with a draft
   message (the parlay written out, with a link that opens it on
   BettorsData) that you can edit, then send it in its own message:
   Messages, WhatsApp, X, Facebook, Messenger, Reddit, Telegram, email,
   your phone's own share menu (Instagram, Snapchat, TikTok and the rest),
   a picture of the parlay for stories, or copy it.
   Nothing is sent from here: each button opens that app with the draft.
   ===================================================================== */
window.PAShare = function (S) {
  "use strict";
  const { esc, toast, fmtOdds, money, slipTitle, slipStatus, slipPrice } = S;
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
      : `🎯 ${sl.name} · ${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}${c ? ` · ${fmtOdds(c.am)}` : ""}${st.title && st.title !== "Not started" && st.title !== "Empty" ? ` · ${st.title}` : ""}`];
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
    cur = { sl, url: linkOf(sl), stake: true };
    const opts = [
      ["sms", "Messages", ICON.sms], ["whatsapp", "WhatsApp", ICON.whatsapp], ["x", "X", img("x")], ["facebook", "Facebook", img("facebook")],
      ...(touch ? [["messenger", "Messenger", img("messenger")]] : []), ["reddit", "Reddit", img("reddit")], ["telegram", "Telegram", img("telegram")],
      ["email", "Email", ICON.email], ...(navigator.share ? [["more", "More apps", ICON.more]] : []),
      ["image", "Picture", ICON.image], ["copy", "Copy message", ICON.copy], ["link", "Copy link", ICON.link],
      ...(S.post && !sl.posted ? [["social", "Post on Social", ICON.social]] : []),
    ];
    const w = winOf(sl);
    dlg.innerHTML = `<div class="acct-in"><header><h2>${w ? `Share your win: ${esc(money(w.won))}` : `Share ${esc(sl.name)}`}</h2><button type="button" class="x" data-sh-close aria-label="Close">×</button></header>
      ${w ? `<button type="button" class="sh-prev" data-sh="image" aria-label="Save or share the picture"><img alt="Picture of the winning slip"></button>` : ""}
      <label class="fld"><span>Your message <span class="muted small">(change anything)</span></span><textarea class="input sh-msg" rows="${Math.min(10, sl.legs.length + 4)}">${esc(draft(sl, true))}</textarea></label>
      <p class="muted small sh-link">The link that opens this parlay goes at the end.</p>
      <label class="acct-check"><input type="checkbox" class="sh-stake" checked> <span>${w ? "Show the money" : "Include my stake"}</span></label>
      <div class="sh-grid">${opts.map(([k, l, ic]) => `<button type="button" class="sh-opt" data-sh="${k}">${ic.startsWith("<img") ? `<span class="sh-ico sh-img">${ic}</span>` : ic}<span>${l}</span></button>`).join("")}</div>
      <p class="muted small">${touch ? "Instagram, Snapchat and TikTok: use More apps, or save the Picture for your story." : "Instagram, Snapchat and TikTok: save the Picture and post it from your phone."}</p></div>`;
    if (!dlg.isConnected) document.body.append(dlg);
    dlg.showModal();
    const prev = () => { const im = dlg.querySelector(".sh-prev img"); if (im) im.src = draw(sl).toDataURL("image/png"); };
    dlg.querySelector(".sh-stake").onchange = (e) => { const t = dlg.querySelector(".sh-msg"); if (t.value === draft(sl, !e.target.checked)) t.value = draft(sl, e.target.checked); cur.stake = e.target.checked; prev(); };
    if (w) (document.fonts?.ready || Promise.resolve()).then(prev);
  }

  const msg = () => dlg.querySelector(".sh-msg").value.trim();
  const full = () => `${msg()}\n${cur.url}`;
  const open = (u) => window.open(u, "_blank", "noopener");
  async function copy(text, note) {
    try { await navigator.clipboard.writeText(text); toast(note); return true; } catch (_) { prompt("Copy this:", text); return false; }
  }
  const E = encodeURIComponent;
  async function go(k) {
    const sl = cur.sl, title = `${sl.name}: ${sl.legs.length}-leg parlay`;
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
    else if (k === "image") return picture(sl);
    else if (k === "social") { dlg.close(); return S.post(sl); }
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-sh]"); if (b && dlg.contains(b)) go(b.dataset.sh); });

  // a picture of the parlay (4:5, the size Instagram likes), shared on phones or saved
  async function picture(sl) {
    const cv = draw(sl);
    const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
    const file = new File([blob], `${sl.name.replace(/[^\w-]+/g, "-")}.png`, { type: "image/png" });
    if (touch && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text: msg() }); } catch (_) {} return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast("Picture saved");
  }
  function draw(sl) {
    const c = slipPrice(sl), st = slipStatus(sl.legs), w = winOf(sl), W = 1080, H = 1350, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), F = (w, px) => `${w} ${px}px Inter, system-ui, -apple-system, sans-serif`;
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#0b1220"); bg.addColorStop(1, "#06281d");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = "#19d38f"; g.font = F(800, 44); g.fillText("BettorsData", 80, 120);
    g.fillStyle = "#9fb3c8"; g.font = F(500, 30); g.fillText("Everyone wins against the house", 80, 168);
    g.fillStyle = "#fff"; g.font = F(800, 64); g.fillText(fit(g, sl.name, W - 160), 80, 290);
    g.fillStyle = "#9fb3c8"; g.font = F(600, 34);
    g.fillText(`${sl.legs.length} leg${sl.legs.length === 1 ? "" : "s"}${st.title && st.title !== "Not started" ? " · " + st.title : ""}`, 80, 345);
    g.fillStyle = "#19d38f"; g.font = F(800, 96); g.textAlign = "right"; g.fillText(c ? fmtOdds(c.am) : "", W - 80, w ? 355 : 345); g.textAlign = "left";
    const max = Math.min(sl.legs.length, 8), rowH = Math.min(100, 700 / max);
    sl.legs.slice(0, max).forEach((l, i) => {
      const y = 420 + i * rowH, r = st.results[i];
      g.fillStyle = "rgba(255,255,255,.06)"; round(g, 70, y, W - 140, rowH - 14, 18); g.fill();
      g.fillStyle = r.cls === "won" ? "#19d38f" : r.cls === "lost" ? "#f05252" : "#fff"; g.font = F(700, Math.min(38, rowH * 0.4));
      g.fillText(fit(g, (r.cls === "won" ? "✓ " : r.cls === "lost" ? "✗ " : "") + slipTitle(l), W - 380), 100, y + rowH * 0.42);
      g.fillStyle = "#9fb3c8"; g.font = F(500, Math.min(28, rowH * 0.3)); g.fillText(fit(g, `${l.sportLabel || ""}${l.matchup ? " · " + l.matchup : ""}`, W - 380), 100, y + rowH * 0.74);
      g.fillStyle = "#fff"; g.font = F(700, Math.min(36, rowH * 0.38)); g.textAlign = "right"; g.fillText(l.odds != null ? fmtOdds(l.odds) : "", W - 100, y + rowH * 0.55); g.textAlign = "left";
    });
    if (sl.legs.length > max) { g.fillStyle = "#9fb3c8"; g.font = F(600, 30); g.fillText(`+ ${sl.legs.length - max} more`, 100, 420 + max * rowH + 30); }
    g.fillStyle = "#fff"; g.font = F(700, 40);
    if (w) {   // the win, big, with a stamp
      g.fillStyle = "rgba(25,211,143,.14)"; round(g, 70, H - 250, W - 140, 150, 26); g.fill();
      g.strokeStyle = "#19d38f"; g.lineWidth = 3; round(g, 70, H - 250, W - 140, 150, 26); g.stroke();
      g.fillStyle = "#19d38f"; g.font = F(800, 30); g.fillText("CASHED", 110, H - 200);
      g.fillStyle = "#fff"; g.font = F(800, 64); g.fillText(cur.stake ? `Won ${money(w.won)}` : `Hit at ${fmtOdds(w.am)}`, 110, H - 130);
      if (cur.stake) { g.fillStyle = "#9fb3c8"; g.font = F(600, 30); g.textAlign = "right"; g.fillText(`${w.free ? "Free bet" : `Bet ${money(w.stake)}`} · paid ${money(w.paid)}`, W - 110, H - 140); g.textAlign = "left"; }
      g.fillStyle = "#9fb3c8"; g.font = F(600, 32); g.fillText("bettorsdata.com", 80, H - 50);
      g.save(); g.translate(W - 200, 150); g.rotate(-0.16); g.strokeStyle = "#19d38f"; g.lineWidth = 6; round(g, -130, -48, 260, 96, 16); g.stroke();
      g.fillStyle = "#19d38f"; g.font = F(900, 56); g.textAlign = "center"; g.fillText("WINNER", 0, 20); g.restore(); g.textAlign = "left";
      return cv;
    }
    if (cur.stake && c) g.fillText(`${money(sl.stake)} pays ${money(sl.stake * c.dec)}`, 80, H - 120);
    g.fillStyle = "#9fb3c8"; g.font = F(600, 32); g.fillText("bettorsdata.com", 80, H - 64);
    return cv;
  }
  function fit(g, t, w) { t = String(t); if (g.measureText(t).width <= w) return t; while (t.length > 1 && g.measureText(t + "…").width > w) t = t.slice(0, -1); return t + "…"; }
  function round(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

  return { share, draft, linkOf, winOf };
};
