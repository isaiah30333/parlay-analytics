/* =====================================================================
   FEEDBACK — the #feedback page: ideas, problems, anything else.
   Sent to the server (worker/odds-worker.js, POST /feedback) and kept in the
   D1 database. Shown only when accounts are set up (googleClientId in config.js),
   because it uses the same database.
   ===================================================================== */
window.PAFeedback = function (S) {
  "use strict";
  const { $, esc, toast } = S;
  const SITE = window.SITE || {}, API = SITE.accountApi || SITE.oddsApi || "";
  const on = !!(API && SITE.googleClientId);
  const KINDS = [["idea", "Idea"], ["bug", "A problem"], ["other", "Other"]];
  const ui = { kind: "idea", sent: false, busy: false, msg: "", email: "" };

  const head = () => `<div class="ph-row"><h1 class="h-page">Feedback</h1></div><p class="muted">Tell us what to add, fix or change. We read all of it.</p>`;

  function render() {
    const el = $("#feedbackView");
    if (!el) return;
    if (ui.sent) {
      el.innerHTML = `<div class="card fb-card fb-done"><h2>Thanks, we got it.</h2><p class="muted">${ui.email ? "If we have a question, we'll email you." : "We read every message."}</p>
        <button type="button" class="btn btn-ghost btn-sm" data-fb="again">Send more</button></div>`;
      return;
    }
    const u = window.PAAccount?.user?.();
    el.innerHTML = `<form class="card fb-card" id="fbForm" novalidate>
      <div class="seg fb-kinds" role="radiogroup" aria-label="What's it about?">${KINDS.map(([k, l]) => `<button type="button" role="radio" data-fb-kind="${k}" aria-checked="${ui.kind === k}" aria-selected="${ui.kind === k}">${l}</button>`).join("")}</div>
      <label class="fld"><span>${ui.kind === "bug" ? "What happened, and on which page?" : ui.kind === "idea" ? "What should we add or change?" : "Your message"}</span>
        <textarea class="input" name="message" rows="7" maxlength="4000" required placeholder="${ui.kind === "bug" ? "e.g. On the NBA props page, the Lakers game shows no lines" : "Write as much as you like"}">${esc(ui.msg)}</textarea></label>
      <label class="fld"><span>Email, if you'd like a reply (optional)</span><input class="input" type="email" name="email" value="${esc(ui.email)}" autocomplete="email" placeholder="you@example.com"></label>
      <p class="muted small">${u ? `Sent as ${esc(u.username)}. ` : ""}We also send your browser type and screen size, to help fix problems.</p>
      <p class="mn-err" role="alert"></p>
      <div><button type="submit" class="btn" ${ui.busy ? "disabled" : ""}>${ui.busy ? "Sending…" : "Send feedback"}</button></div></form>`;
  }

  async function submit(f) {
    const err = (m) => { f.querySelector(".mn-err").textContent = m; };
    ui.msg = f.message.value; ui.email = f.email.value.trim();
    if (ui.msg.trim().length < 3) return err("Write a little more first.");
    if (ui.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ui.email)) return err("That email doesn't look right.");
    ui.busy = true; render();
    try {
      const r = await fetch(API + "/feedback", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: ui.kind, message: ui.msg.trim(), email: ui.email, device: `${navigator.userAgent} · ${screen.width}×${screen.height}` }) });
      const d = await r.json().catch(() => ({}));
      ui.busy = false;
      if (!r.ok) { render(); return $("#fbForm .mn-err").textContent = d.error || "That didn't send. Try again in a minute."; }
      ui.sent = true; ui.msg = ""; render(); toast("Feedback sent");
    } catch (_) {
      ui.busy = false; render(); $("#fbForm .mn-err").textContent = "That didn't send. Check your connection and try again.";
    }
  }

  document.addEventListener("click", (e) => {
    const k = e.target.closest("[data-fb-kind]");
    if (k) { const f = $("#fbForm"); if (f) { ui.msg = f.message.value; ui.email = f.email.value; } ui.kind = k.dataset.fbKind; return render(); }
    if (e.target.closest('[data-fb="again"]')) { ui.sent = false; render(); }
  });
  document.addEventListener("submit", (e) => { if (e.target.id === "fbForm") { e.preventDefault(); submit(e.target); } });

  return { on, head, render };
};
