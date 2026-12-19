/* Ramayana Fact Checker - front end. All numbers shown come from the SBERT model on the server. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const APP = window.APP;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (x, d = 3) => Number(x).toFixed(d);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const VERDICT = {
  true:  { cls: "true",  icon: "✓", label: "True",  text: "A verse says nearly the same thing. It is shown as the source." },
  false: { cls: "false", icon: "~", label: "False", text: "Related verses exist, but none matches this statement closely." },
  none:  { cls: "none",  icon: "∅", label: "None",  text: "Nothing in the epic resembles this statement." },
};
const vkey = (r) => (r === true ? "true" : r === false ? "false" : "none");

/* ---------------------------------------------------------------- theme */
const themeBtn = $("#theme-btn");
function applyTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem("theme", t); rerender(); }
(() => {
  const saved = localStorage.getItem("theme");
  document.documentElement.dataset.theme = saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
})();
themeBtn.addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

/* ---------------------------------------------------------------- views */
function showView(name) {
  $$(".nav-btn").forEach((b) => { const on = b.dataset.view === name; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
  $$(".view").forEach((v) => v.classList.toggle("hidden", v.id !== "view-" + name));
  history.replaceState(null, "", "#" + name);
  window.scrollTo({ top: 0 });
}
$$(".nav-btn").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
if (["lab", "batch", "how"].includes(location.hash.slice(1))) showView(location.hash.slice(1));

/* ---------------------------------------------------------------- tooltip */
const tip = $("#tip");
function showTip(html, e) {
  tip.innerHTML = html; tip.hidden = false;
  const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + pad, y = e.clientY + pad;
  if (x + w > innerWidth - 8) x = e.clientX - w - pad;
  if (y + h > innerHeight - 8) y = e.clientY - h - pad;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
const hideTip = () => { tip.hidden = true; };
document.addEventListener("mouseover", (e) => { const t = e.target.closest("[data-tip]"); if (!t) hideTip(); });
document.addEventListener("mousemove", (e) => { const t = e.target.closest("[data-tip]"); if (t) showTip(t.dataset.tip, e); });
document.addEventListener("scroll", hideTip, true);

/* ---------------------------------------------------------------- colour helpers */
const hex2rgb = (h) => { h = h.replace("#", ""); if (h.length === 3) h = [...h].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const mix = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",")})`; };
function divColor(v, maxAbs) {               // diverging: blue (neg) - gray - red (pos)
  const t = Math.max(-1, Math.min(1, v / (maxAbs || 1)));
  return t < 0 ? mix(css("--div-mid"), css("--div-neg"), -t) : mix(css("--div-mid"), css("--div-pos"), t);
}
const luminance = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).map(Number); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };

/* ---------------------------------------------------------------- thresholds */
const tTrue = $("#t-true"), tNone = $("#t-none");
const th = () => ({ tt: +tTrue.value, tn: +tNone.value });
const classify = (s, { tt, tn } = th()) => (s >= tt ? true : s >= tn ? false : null);
function syncThresholds(e) {
  if (+tNone.value > +tTrue.value) { if (e && e.target === tNone) tTrue.value = tNone.value; else tNone.value = tTrue.value; }
  $("#tt-out").textContent = fmt(tTrue.value, 2); $("#tn-out").textContent = fmt(tNone.value, 2);
  rerender();
}
tTrue.addEventListener("input", syncThresholds);
tNone.addEventListener("input", syncThresholds);
$("#reset-t").addEventListener("click", () => { tTrue.value = APP.tTrue; tNone.value = APP.tNone; syncThresholds(); });

/* ---------------------------------------------------------------- shared SVG pieces */
// charts are drawn at the container's real pixel width so text stays 11-12px on every screen
const widthOf = (el, fallback = 720) => Math.max(300, Math.round((el && el.clientWidth) || fallback));
const small = () => innerWidth < 640;
function zoneBands(x, y0, h, { tt, tn }, lo = 0, hi = 1) {
  const z = [[lo, tn, "--none"], [tn, tt, "--false"], [tt, hi, "--true"]];
  return z.map(([a, b, c]) => `<rect x="${x(a)}" y="${y0}" width="${Math.max(0, x(b) - x(a))}" height="${h}" fill="${css(c)}" opacity=".13"/>`).join("");
}

function gaugeSVG(score, t = th(), W = 720) {
  const H = 64, L = 8, R = 8, x = (v) => L + Math.max(0, Math.min(1, v)) * (W - L - R);
  const k = VERDICT[vkey(classify(score, t))];
  const seg = (a, b, c, lab) => `<rect x="${x(a)}" y="22" width="${Math.max(0, x(b) - x(a) - 2)}" height="10" rx="4" fill="${css(c)}" opacity=".85"/>
    ${x(b) - x(a) > 40 ? `<text x="${(x(a) + x(b)) / 2}" y="48" text-anchor="middle">${lab}</text>` : ""}`;
  return `<svg viewBox="0 0 ${W} ${H}" aria-label="Similarity ${fmt(score)} on a 0 to 1 scale">
    ${seg(0, t.tn, "--none", "None")}${seg(t.tn, t.tt, "--false", "False")}${seg(t.tt, 1, "--true", "True")}
    <text x="${x(0)}" y="62">0</text><text x="${x(t.tn)}" y="62" text-anchor="middle">${fmt(t.tn, 2)}</text>
    <text x="${x(t.tt)}" y="62" text-anchor="middle">${fmt(t.tt, 2)}</text><text x="${x(1)}" y="62" text-anchor="end">1</text>
    <g transform="translate(${x(score)},0)">
      <line y1="14" y2="38" stroke="${css("--ink")}" stroke-width="2"/>
      <circle cy="27" r="7" fill="${css("--surface")}" stroke="${css("--ink")}" stroke-width="2.5"/>
      <text y="10" text-anchor="middle" style="fill:${css("--ink")};font-weight:700;font-size:12px">${fmt(score)} · ${k.label}</text>
    </g></svg>`;
}

function fingerprintRow(label, v, maxAbs, cls = "") {
  const n = v.length;
  const cells = v.map((x, i) => `<rect x="${i}" y="0" width="1.02" height="1" fill="${divColor(x, maxAbs)}"/>`).join("");
  return `<div class="fp-row ${cls}"><span>${esc(label)}</span>
    <svg viewBox="0 0 ${n} 1" preserveAspectRatio="none" data-fp='${esc(label)}' role="img" aria-label="${esc(label)}: ${n} embedding values">${cells}</svg></div>`;
}
function renderFingerprint(el, rows) {
  const maxAbs = Math.max(...rows.filter((r) => !r.prod).flatMap((r) => r.v.map(Math.abs)));
  const maxProd = Math.max(...rows.filter((r) => r.prod).flatMap((r) => r.v.map(Math.abs)), 1e-9);
  el.innerHTML = rows.map((r) => fingerprintRow(r.label, r.v, r.prod ? maxProd : maxAbs, r.prod ? "prod" : "")).join("");
  $$("svg", el).forEach((svg, ri) => {
    svg.addEventListener("mousemove", (e) => {
      const b = svg.getBoundingClientRect(), i = Math.min(rows[ri].v.length - 1, Math.max(0, Math.floor(((e.clientX - b.left) / b.width) * rows[ri].v.length)));
      const lines = rows.map((r) => `${esc(r.label)}: <b>${r.v[i] >= 0 ? "+" : ""}${r.v[i].toFixed(4)}</b>`).join("<br>");
      showTip(`Dimension <b>${i + 1}</b> of ${rows[ri].v.length}<br>${lines}`, e);
    });
    svg.addEventListener("mouseleave", hideTip);
  });
}

function tokenChips(tokens, total) {
  const chips = ["[CLS]", ...tokens, "[SEP]"].map((t, i) => {
    const cls = t.startsWith("[") ? "special" : t.startsWith("##") ? "piece" : "";
    return `<span class="tok ${cls}" style="animation-delay:${Math.min(i, 40) * 18}ms">${esc(t)}</span>`;
  }).join("");
  const more = total > tokens.length ? `<span class="tok special">+${total - tokens.length} more</span>` : "";
  return chips + more;
}

function table(head, rows) {
  return `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* ---------------------------------------------------------------- fact check */
let last = null;      // last /api/verify response
let lastLab = null;   // last /api/compare response

function setBusy(btn, busy) { btn.setAttribute("aria-busy", busy); btn.disabled = busy; }

async function check() {
  const statement = $("#statement").value.trim();
  const status = $("#check-status");
  if (!statement) { status.innerHTML = `<div class="error">Please write a statement first.</div>`; $("#statement").focus(); return; }
  const btn = $("#check-btn");
  setBusy(btn, true);
  status.innerHTML = `<div class="loading-steps">${["Tokenizing", "Embedding into " + APP.dims + " numbers", "Comparing with " + APP.total.toLocaleString() + " verses", "Deciding"]
    .map((t, i) => `<div data-i="${i}"><b><span>${i + 1}</span></b>${t}</div>`).join("")}</div>`;
  let stepI = 0; const stepTimer = setInterval(() => {
    $$(".loading-steps div").forEach((el, i) => { el.classList.toggle("done", i < stepI); el.classList.toggle("on", i === stepI); });
    stepI = Math.min(stepI + 1, 3);
  }, 170);
  try {
    const res = await fetch("/api/verify", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ statement, threshold_true: th().tt, threshold_none: th().tn }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || "Request failed.");
    clearInterval(stepTimer);
    last = d; status.innerHTML = "";
    document.body.classList.add("has-result");
    addRecent(d.statement, d.similarity);
    history.replaceState(null, "", "?q=" + encodeURIComponent(statement));
    $("#empty-state").classList.add("hidden");
    $("#results").classList.remove("hidden");
    renderCheck();
    $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    clearInterval(stepTimer);
    status.innerHTML = `<div class="error">${esc(e.message)}</div>`;
  } finally { setBusy(btn, false); }
}

/* recent checks (stored in this browser only) */
function addRecent(statement, score) {
  let list = JSON.parse(localStorage.getItem("recent") || "[]").filter((r) => r.s !== statement);
  list.unshift({ s: statement, score }); list = list.slice(0, 6);
  localStorage.setItem("recent", JSON.stringify(list)); renderRecent();
}
function renderRecent() {
  const list = JSON.parse(localStorage.getItem("recent") || "[]");
  $("#recent").classList.toggle("hidden", !list.length);
  $("#recent-list").innerHTML = list.map((r) => { const k = VERDICT[vkey(classify(r.score))];
    return `<button type="button" class="chip recent-chip" data-s="${esc(r.s)}"><i class="${k.cls}">${k.icon} ${fmt(r.score, 2)}</i>${esc(r.s.length > 60 ? r.s.slice(0, 60) + "…" : r.s)}</button>`; }).join("");
  $$("#recent-list .chip").forEach((c) => c.addEventListener("click", () => { $("#statement").value = c.dataset.s; check(); }));
}
renderRecent();

function toast(msg) { const t = Object.assign(document.createElement("div"), { className: "toast", textContent: msg }); document.body.appendChild(t); setTimeout(() => t.remove(), 1800); }
$("#copy-link").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(location.href); toast("Link copied"); } catch { toast(location.href); }
});
$("#again").addEventListener("click", () => {
  const ta = $("#statement"); ta.value = ""; window.scrollTo({ top: 0, behavior: "smooth" }); setTimeout(() => ta.focus(), 300);
});

const STOP = new Set("a an the of to in on and or is was were be been by for with as at from that this his her its their he she it they them who which into upon not no".split(" "));
function highlightShared(text, statement) {
  const words = new Set((statement.toLowerCase().match(/[a-z]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w)));
  return esc(text).replace(/[A-Za-z]+/g, (w) => (words.has(w.toLowerCase()) ? `<mark>${w}</mark>` : w));
}

function renderCheck() {
  const d = last; if (!d) return;
  const t = th(), r = classify(d.similarity, t), k = VERDICT[vkey(r)];
  const best = d.closest[0];

  // verdict
  const card = $("#verdict-card");
  const isNew = card.dataset.for !== d.statement + "|" + k.cls;
  card.dataset.for = d.statement + "|" + k.cls;
  card.className = `card banner tilt-soft is-${k.cls}`;
  if (r === true && isNew) { petalShower(); jaiShriRam(); }
  $("#hist").classList.toggle("grow-y", isNew);
  $("#kanda-chart").classList.toggle("grow-x", isNew);
  if (isNew) { const ic = $("#v-icon"); ic.classList.remove("pop"); void ic.offsetWidth; ic.classList.add("pop"); }
  $("#v-asked").textContent = `“${d.statement}”`;
  $("#v-icon").textContent = k.icon;
  $("#v-label").textContent = k.label;
  countUp($("#v-score"), d.similarity, isNew);
  $("#v-text").textContent = k.text;
  $("#v-gauge").innerHTML = gaugeSVG(d.similarity, t, widthOf($("#v-gauge")));
  $("#v-meta").textContent = `Compared with ${d.total_verses.toLocaleString()} verses in ${d.elapsed_ms} ms · ${d.dims}-dimensional embeddings`;

  // evidence
  $("#evidence").innerHTML = `
    <div class="verse-ref"><span class="ref-pill">${esc(best.kanda)} Kanda</span><span class="ref-pill">Sarga ${esc(best.sarga)}</span><span class="ref-pill">Shloka ${esc(best.shloka)}</span></div>
    <blockquote class="quote">${highlightShared(best.text, d.statement)}</blockquote>
    <p class="meta">Highlighted: words shared with your statement. SBERT matches on meaning, so a verse can score high with few shared words.</p>
    <div class="ev-stats">
      <div><b>#1</b><span>of ${d.total_verses.toLocaleString()} verses</span></div>
      <div><b>+${fmt(best.similarity - d.closest[1].similarity)}</b><span>ahead of #2</span></div>
      <div><b>${(highlightShared(best.text, d.statement).match(/<mark>/g) || []).length}</b><span>shared words</span></div>
    </div>
    ${best.url ? `<a class="src-link" href="${esc(best.url)}" target="_blank" rel="noopener">Read ${esc(best.kanda)} Kanda, Sarga ${esc(best.sarga)} on valmikiramayan.net ↗</a>` : ""}`;
  $("#near").innerHTML = d.closest.slice(1).map((v) => `
    <li><div><span class="num">${fmt(v.similarity)}</span><div class="bar"><i style="width:${Math.max(0, v.similarity) * 100}%"></i></div></div>
      <div><span class="ref">${esc(v.kanda)} ${esc(v.sarga)}.${esc(v.shloka)}</span><p>${esc(v.text.length > 180 ? v.text.slice(0, 180) + "…" : v.text)}</p></div></li>`).join("");

  // 1 tokens
  $("#tokens").innerHTML = tokenChips(d.tokens, d.token_count);

  // 2 fingerprint
  const prod = d.embedding.map((x, i) => x * d.best_embedding[i]);
  renderFingerprint($("#fp-check"), [
    { label: "Your statement", v: d.embedding },
    { label: `Verse ${best.kanda} ${best.sarga}.${best.shloka}`, v: d.best_embedding },
    { label: `Agreement (Σ = ${fmt(prod.reduce((a, b) => a + b, 0))})`, v: prod, prod: true },
  ]);

  // 3 histogram
  $("#total-v").textContent = d.total_verses.toLocaleString();
  renderHistogram(d, t);

  // 4 decide
  renderDecide(d, t);

  // influence + kandas
  renderInfluence(d);
  renderKandas(d, t);
}

function renderHistogram(d, t) {
  const { edges, counts } = d.histogram;
  const W = widthOf($("#hist")), H = small() ? 220 : 250, m = { l: 44, r: 12, t: 44, b: 34 };
  const lo = edges[0], hi = edges[edges.length - 1];
  const x = (v) => m.l + ((v - lo) / (hi - lo)) * (W - m.l - m.r);
  const maxC = Math.max(...counts), ys = (c) => Math.sqrt(c / maxC);           // sqrt scale keeps the rare high scores visible
  const y = (c) => H - m.b - ys(c) * (H - m.t - m.b);
  const bw = x(edges[1]) - x(edges[0]);
  const ticksY = [0, 10, 100, 500, 1000, 2000, 4000].filter((v) => v <= maxC);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of similarity scores across all verses">`;
  s += zoneBands(x, m.t, H - m.t - m.b, t, lo, hi);
  const zl = small() ? ["∅", "~", "✓"] : ["∅ None zone", "~ False zone", "✓ True zone"];
  [[zl[0], lo, t.tn, "--none-ink"], [zl[1], t.tn, t.tt, "--false-ink"], [zl[2], t.tt, hi, "--true-ink"]].forEach(([lab, a, b, c]) => {
    if (x(b) - x(a) > (small() ? 14 : 40)) s += `<text x="${(x(a) + x(b)) / 2}" y="${m.t - 8}" text-anchor="middle" style="font-weight:650;fill:${css(c)}">${lab}</text>`;
  });
  ticksY.forEach((v) => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="${css("--grid")}"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v.toLocaleString()}</text>`; });
  counts.forEach((c, i) => {
    if (!c) return;
    const bx = x(edges[i]) + 1, top = y(c), h = Math.max(1.5, H - m.b - top);
    s += `<rect x="${bx}" y="${H - m.b - h}" width="${Math.max(1, bw - 2)}" height="${h}" rx="2" class="hbar" style="animation-delay:${(i * 12)}ms" fill="${css("--series-1")}"
      data-tip="Similarity <b>${fmt(edges[i], 3)} – ${fmt(edges[i + 1], 3)}</b><br><b>${c.toLocaleString()}</b> verse${c === 1 ? "" : "s"}"/>`;
    s += `<rect x="${x(edges[i])}" y="${m.t}" width="${bw}" height="${H - m.t - m.b}" fill="transparent"
      data-tip="Similarity <b>${fmt(edges[i], 3)} – ${fmt(edges[i + 1], 3)}</b><br><b>${c.toLocaleString()}</b> verse${c === 1 ? "" : "s"}"/>`;
  });
  for (let v = -0.2; v <= 1.001; v += small() ? 0.4 : 0.2) s += `<text x="${x(v)}" y="${H - m.b + 16}" text-anchor="middle">${fmt(v, 1)}</text>`;
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="${css("--faint")}"/>`;
  s += `<text x="${(W + m.l) / 2}" y="${H - 2}" text-anchor="middle">${small() ? "cosine similarity · √ count scale" : "cosine similarity with your statement · bar height is the square root of the verse count"}</text>`;
  const bx = x(Math.min(hi, d.similarity));
  s += `<line x1="${bx}" x2="${bx}" y1="${m.t + 4}" y2="${H - m.b}" stroke="${css("--ink")}" stroke-width="2" stroke-dasharray="4 3"/>
        <rect x="${bx - 58}" y="${m.t + 6}" width="116" height="20" rx="10" fill="${css("--ink")}"/>
        <text x="${bx}" y="${m.t + 20}" text-anchor="middle" style="fill:${css("--surface")};font-weight:700">best match ${fmt(d.similarity)}</text>`;
  $("#hist").innerHTML = s + "</svg>";

  const sims = d.closest.map((v) => v.similarity);
  // counts per zone come from the server for its thresholds; recompute for the live ones from the histogram edges
  const zc = { none: 0, false: 0, true: 0 };
  counts.forEach((c, i) => { const mid = (edges[i] + edges[i + 1]) / 2; zc[vkey(classify(mid, t))] += c; });
  $("#zone-counts").innerHTML = `<span><span class="pill true">✓ True zone</span> <b>${zc.true.toLocaleString()}</b> verses</span>
    <span><span class="pill false">~ False zone</span> <b>${zc.false.toLocaleString()}</b></span>
    <span><span class="pill none">∅ None zone</span> <b>${zc.none.toLocaleString()}</b></span>
    <span>Top 5: <b>${sims.map((v) => fmt(v)).join(" · ")}</b></span>`;
  $("#hist-table").innerHTML = table(["Similarity range", "Verses"],
    counts.map((c, i) => [`${fmt(edges[i])} – ${fmt(edges[i + 1])}`, c.toLocaleString()]).filter((r, i) => counts[i]));
}

function renderDecide(d, t) {
  const W = widthOf($("#decide")), H = 100, L = 16, R = 16, x = (v) => L + Math.max(0, Math.min(1, v)) * (W - L - R);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Top five similarity scores against the thresholds">`;
  [[0, t.tn, "--none", "∅ None"], [t.tn, t.tt, "--false", "~ False"], [t.tt, 1, "--true", "✓ True"]].forEach(([a, b, c, lab]) => {
    s += `<rect x="${x(a)}" y="40" width="${Math.max(0, x(b) - x(a) - 2)}" height="14" rx="5" fill="${css(c)}" opacity=".85"/>`;
    if (x(b) - x(a) > 50) s += `<text x="${(x(a) + x(b)) / 2}" y="72" text-anchor="middle" style="font-weight:600">${lab}</text>`;
  });
  [t.tn, t.tt].forEach((v) => { s += `<text x="${x(v)}" y="90" text-anchor="middle">${fmt(v, 2)}</text>`; });
  d.closest.slice(1).forEach((v, i) => {           // runners-up: thin ticks, so close scores never pile into a blob
    s += `<g data-tip="#${i + 2}: <b>${fmt(v.similarity)}</b><br>${esc(v.kanda)} ${esc(v.sarga)}.${esc(v.shloka)}">
      <rect x="${x(v.similarity) - 6}" y="32" width="12" height="30" fill="transparent"/>
      <line x1="${x(v.similarity)}" x2="${x(v.similarity)}" y1="36" y2="58" stroke="${css("--ink")}" stroke-width="2" opacity=".45"/></g>`;
  });
  const b = d.closest[0], k = VERDICT[vkey(classify(b.similarity, t))];
  s += `<g transform="translate(${x(b.similarity)},0)" data-tip="#1 (counts): <b>${fmt(b.similarity)}</b><br>${esc(b.kanda)} ${esc(b.sarga)}.${esc(b.shloka)}">
      <circle cy="47" r="10" fill="${css("--ink")}" stroke="${css("--surface")}" stroke-width="2"/>
      <text y="26" text-anchor="middle" style="fill:${css("--ink")};font-weight:700;font-size:12.5px">${fmt(b.similarity)} → ${k.label}</text></g>`;
  $("#decide").innerHTML = s + `</svg><p class="meta">Dot: the best match, which decides the prediction. Thin ticks: the next 4 closest verses. Drag the thresholds above to see the prediction change.</p>`;
}

function renderInfluence(d) {
  const el = $("#influence");
  if (!d.influence.length) { el.innerHTML = `<p class="card-sub">Needs at least two words.</p>`; return; }
  const maxAbs = Math.max(...d.influence.map((w) => Math.abs(w.delta)), 1e-6);
  el.innerHTML = d.influence.map((w) => {
    const bg = divColor(-w.delta, maxAbs);          // helps (positive drop) -> blue side
    const ink = luminance(bg) < 0.55 ? "#fff" : css("--ink");
    const after = d.similarity - w.delta;
    return `<span class="word" style="background:${bg};color:${ink}"
      data-tip="Without “<b>${esc(w.word)}</b>”: ${fmt(d.similarity)} → <b>${fmt(after)}</b><br>${w.delta >= 0 ? "Helps the match by" : "Works against the match by"} <b>${fmt(Math.abs(w.delta))}</b>">${esc(w.word)}</span>`;
  }).join("") + influenceBars(d, maxAbs);
}

function influenceBars(d, maxAbs) {             // ranked: how much each word moves the score (diverging around 0)
  const rows = [...d.influence].sort((a, b) => b.delta - a.delta);
  return `<div class="ibars" role="img" aria-label="Words ranked by effect on the score">${rows.map((w) => {
    const pct = (Math.abs(w.delta) / maxAbs) * 50;
    const side = w.delta >= 0 ? `left:50%;width:${pct}%;background:${css("--div-neg")}` : `right:50%;width:${pct}%;background:${css("--div-pos")}`;
    return `<div class="ibar" data-tip="Without “<b>${esc(w.word)}</b>”: ${fmt(d.similarity)} → <b>${fmt(d.similarity - w.delta)}</b>">
      <span class="iw">${esc(w.word)}</span><span class="itrack"><i style="${side}"></i></span><span class="iv">${w.delta >= 0 ? "+" : "−"}${fmt(Math.abs(w.delta))}</span></div>`;
  }).join("")}<div class="ibar axis"><span></span><span class="itrack-cap"><em>works against</em><em>helps</em></span><span></span></div></div>`;
}

function renderKandas(d, t) {
  const rows = d.kanda_best, W = widthOf($("#kanda-chart"), 460), rh = 36, m = { l: 92, r: 52, t: 14, b: 26 }, H = m.t + rows.length * rh + m.b;
  const x = (v) => m.l + Math.max(0, Math.min(1, v)) * (W - m.l - m.r);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Best similarity per Kanda">`;
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => { s += `<line x1="${x(v)}" x2="${x(v)}" y1="${m.t}" y2="${H - m.b}" stroke="${css("--grid")}"/><text x="${x(v)}" y="${H - 8}" text-anchor="middle">${v}</text>`; });
  [[t.tn, "False"], [t.tt, "True"]].forEach(([v, lab]) => { s += `<line x1="${x(v)}" x2="${x(v)}" y1="${m.t}" y2="${H - m.b}" stroke="${css("--muted")}" stroke-dasharray="3 3"/>`; });
  const bestK = rows.reduce((a, b) => (b.similarity > a.similarity ? b : a), rows[0]);
  rows.forEach((r, i) => {
    const y = m.t + i * rh + 7, w = Math.max(2, x(r.similarity) - x(0));
    const tipHtml = `<b>${esc(r.kanda)} ${esc(r.sarga)}.${esc(r.shloka)}</b> · ${fmt(r.similarity)}<br>${esc(r.text.length > 160 ? r.text.slice(0, 160) + "…" : r.text)}`;
    s += `<g data-tip="${esc(tipHtml)}"><rect x="0" y="${y - 6}" width="${W}" height="${rh}" fill="transparent"/>
      <text x="${m.l - 10}" y="${y + 14}" text-anchor="end" style="fill:${css("--ink")};font-size:12.5px;${r === bestK ? "font-weight:700" : ""}">${esc(r.kanda)}</text>
      <rect x="${x(0)}" y="${y + 2}" width="${w}" height="16" rx="4" class="kbar" style="animation-delay:${i * 90}ms" fill="${css("--series-1")}" opacity="${r === bestK ? 1 : 0.55}"/>
      <text x="${x(0) + w + 6}" y="${y + 14}" style="fill:${css("--ink")};font-size:12px;font-variant-numeric:tabular-nums">${fmt(r.similarity)}</text></g>`;
  });
  s += `<text x="${x(t.tn)}" y="${m.t - 1}" text-anchor="middle" style="font-size:10px">${fmt(t.tn, 2)}</text><text x="${x(t.tt)}" y="${m.t - 1}" text-anchor="middle" style="font-size:10px">${fmt(t.tt, 2)}</text>`;
  $("#kanda-chart").innerHTML = s + "</svg>";
  $("#kanda-table").innerHTML = table(["Kanda", "Best similarity", "Verse"], rows.map((r) => [esc(r.kanda), fmt(r.similarity), `${esc(r.sarga)}.${esc(r.shloka)}`]));
}

$("#check-form").addEventListener("submit", (e) => { e.preventDefault(); check(); });
// shareable links: /?q=<statement> runs the check on load
(() => { const q = new URLSearchParams(location.search).get("q"); if (q) { $("#statement").value = q; check(); } })();
$("#statement").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); check(); } });
$$("#view-check .chip").forEach((c) => c.addEventListener("click", () => { $("#statement").value = c.textContent; check(); }));

/* ---------------------------------------------------------------- similarity lab */
async function compare() {
  const a = $("#lab-a").value.trim(), b = $("#lab-b").value.trim(), out = $("#lab-result"), btn = $("#lab-btn");
  if (!a || !b) { out.innerHTML = `<div class="error">Enter both sentences.</div>`; return; }
  setBusy(btn, true);
  try {
    const res = await fetch("/api/compare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ a, b }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || "Request failed.");
    lastLab = d; renderLab();
  } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  finally { setBusy(btn, false); }
}
function renderLab() {
  const d = lastLab; if (!d) return;
  const t = th(), k = VERDICT[vkey(classify(d.similarity, t))];
  const prod = d.embedding_a.map((x, i) => x * d.embedding_b[i]);
  $("#lab-result").innerHTML = `
    <article class="card" style="margin-top:20px">
      <div class="lab-score"><span class="big">${fmt(d.similarity)}</span>
        <p>cosine similarity. Used as a fact-check score, this pair would count as <span class="pill ${k.cls}">${k.icon} ${k.label}</span></p></div>
      <div class="gauge" id="lab-gauge"></div>
      <h3 class="sub">Embeddings (${d.dims} dimensions each)</h3>
      <div class="fingerprint" id="fp-lab"></div>
      <div class="legend-div"><span>negative</span><i class="div-bar"></i><span>positive</span>
        <span class="legend-note">The more cells where both rows share a colour, the higher the agreement and the score.</span></div>
      <div class="lab-tokens">
        <div><h3 class="sub">Tokens A</h3><div class="tokens">${tokenChips(d.tokens_a, d.tokens_a.length)}</div></div>
        <div><h3 class="sub">Tokens B</h3><div class="tokens">${tokenChips(d.tokens_b, d.tokens_b.length)}</div></div>
      </div>
    </article>`;
  $("#lab-gauge").innerHTML = gaugeSVG(d.similarity, t, widthOf($("#lab-gauge")));
  renderFingerprint($("#fp-lab"), [
    { label: "Sentence A", v: d.embedding_a },
    { label: "Sentence B", v: d.embedding_b },
    { label: `Agreement (Σ = ${fmt(prod.reduce((s, x) => s + x, 0))})`, v: prod, prod: true },
  ]);
}
$("#lab-form").addEventListener("submit", (e) => { e.preventDefault(); compare(); });
$$("#presets .chip").forEach((c) => c.addEventListener("click", () => { $("#lab-a").value = c.dataset.a; $("#lab-b").value = c.dataset.b; compare(); }));

/* ---------------------------------------------------------------- batch */
let lastBatch = null, batchFilter = "all";
const drop = $("#drop"), fileIn = $("#batch-file");
fileIn.addEventListener("change", () => { $("#drop-text").innerHTML = fileIn.files[0] ? `<b>${esc(fileIn.files[0].name)}</b> selected` : `<b>Choose a CSV</b> or drop it here`; });
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) { fileIn.files = e.dataTransfer.files; fileIn.dispatchEvent(new Event("change")); } });

$("#batch-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const out = $("#batch-result"), btn = $("#batch-btn"), f = fileIn.files[0];
  if (!f) { out.innerHTML = `<div class="error">Choose a CSV file first.</div>`; return; }
  const fd = new FormData(); fd.append("file", f); fd.append("threshold_true", th().tt); fd.append("threshold_none", th().tn);
  setBusy(btn, true); out.innerHTML = `<div class="skeleton"></div>`;
  try {
    const res = await fetch("/api/verify-batch", { method: "POST", body: fd });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || "Request failed.");
    lastBatch = d; batchFilter = "all"; renderBatch();
  } catch (err) { out.innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  finally { setBusy(btn, false); }
});

const hasLabels = (res) => res.some((r) => "expected" in r && r.expected !== "unknown");
function renderBatch() {
  const d = lastBatch; if (!d) return;
  const t = th();
  const res = d.results.map((r) => ({ ...r, pred: classify(r.similarity, t) }));     // live thresholds
  const labelled = res.filter((r) => "expected" in r && r.expected !== "unknown");
  const correct = labelled.filter((r) => r.expected === r.pred).length;
  const cnt = (k) => res.filter((r) => vkey(r.pred) === k).length;
  const keys = ["true", "false", "none"];

  let confusion = "";
  if (labelled.length) {
    const M = {}; keys.forEach((a) => keys.forEach((b) => (M[a + b] = 0)));
    labelled.forEach((r) => M[vkey(r.expected) + vkey(r.pred)]++);
    const maxM = Math.max(...Object.values(M), 1);
    const cell = (a, b) => { const v = M[a + b], bg = mix(css("--surface"), css("--series-1"), v / maxM), ink = luminance(bg) < 0.55 ? "#fff" : css("--ink");
      return `<td class="${a === b ? "diag" : ""}" style="background:${bg};color:${ink}" data-tip="Expected <b>${VERDICT[a].label}</b>, predicted <b>${VERDICT[b].label}</b>: ${v}">${v}</td>`; };
    confusion = `<article class="card"><h3 class="card-title">Confusion matrix</h3>
      <p class="card-sub">Rows: expected label. Columns: SBERT's prediction. Outlined cells are correct.</p>
      <table class="confusion"><tr><th></th>${keys.map((k) => `<th>${VERDICT[k].icon} ${VERDICT[k].label}</th>`).join("")}</tr>
      ${keys.map((a) => `<tr><th>${VERDICT[a].icon} ${VERDICT[a].label}</th>${keys.map((b) => cell(a, b)).join("")}</tr>`).join("")}</table>
      <p class="axis-cap">predicted →  ·  ↓ expected</p></article>`;
  }

  // score strip: one lane per expected label, so you can see how well the scores separate True from False
  const lanesK = hasLabels(res) ? ["true", "false", "none"].filter((k) => res.some((r) => "expected" in r && vkey(r.expected) === k && r.expected !== "unknown")) : [];
  const lanes = lanesK.length ? lanesK : ["all"];
  const SW = widthOf($("#batch-result"), 900) > 900 ? 520 : Math.min(520, widthOf($("#batch-result"), 520) - 50);
  const laneH = 34, top = 10, LL = 84, RR = 14, SH = top + lanes.length * laneH + 44;
  const sx = (v) => LL + Math.max(0, Math.min(1, v)) * (SW - LL - RR);
  let strip = `<svg viewBox="0 0 ${SW} ${SH}" role="img" aria-label="Best similarity of each statement, grouped by expected label">${zoneBands(sx, top, lanes.length * laneH, t)}`;
  lanes.forEach((ln, li) => {
    const yMid = top + li * laneH + laneH / 2;
    strip += `<text x="${LL - 10}" y="${yMid + 4}" text-anchor="end" style="fill:${css("--ink")};font-size:12px">${ln === "all" ? "all" : "expected " + VERDICT[ln].label}</text>`;
    if (li) strip += `<line x1="${LL}" x2="${SW - RR}" y1="${top + li * laneH}" y2="${top + li * laneH}" stroke="${css("--surface")}" stroke-width="2"/>`;
    const inLane = res.filter((r) => ln === "all" || ("expected" in r && r.expected !== "unknown" && vkey(r.expected) === ln));
    const placed = [];
    inLane.forEach((r) => {
      const cx = sx(r.similarity); let k = 0;
      while (placed.some((p) => p.k === k && Math.abs(p.cx - cx) < 9)) k++;
      placed.push({ cx, k });
      const cy = yMid + (k ? (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 8 : 0);
      const ok = ln === "all" ? null : r.expected === r.pred;
      strip += `<circle cx="${cx}" cy="${cy}" r="5" fill="${ok === false ? css("--surface") : css("--series-1")}" stroke="${ok === false ? "#dc3c3d" : css("--surface")}" stroke-width="2"
        data-tip="${esc(r.statement)}<br>similarity <b>${fmt(r.similarity)}</b> → ${VERDICT[vkey(r.pred)].label}${ok === null ? "" : ok ? " ✓ correct" : ` ✗ expected ${VERDICT[vkey(r.expected)].label}`}"/>`;
    });
  });
  const yb = top + lanes.length * laneH;
  [0, t.tn, t.tt, 1].forEach((v) => { strip += `<text x="${sx(v)}" y="${yb + 16}" text-anchor="middle">${fmt(v, 2)}</text>`; });
  strip += `<text x="${(SW + LL) / 2}" y="${yb + 36}" text-anchor="middle">best similarity · hollow red = wrong prediction</text></svg>`;

  const shown = res.filter((r) => batchFilter === "all" || (batchFilter === "wrong" ? ("expected" in r && r.expected !== "unknown" && r.expected !== r.pred) : ("expected" in r && r.expected === r.pred)));
  const hasExp = labelled.length > 0;
  const pill = (v) => `<span class="pill ${vkey(v)}">${VERDICT[vkey(v)].icon} ${VERDICT[vkey(v)].label}</span>`;
  const rows = shown.map((r) => {
    const miss = hasExp && r.expected !== "unknown" && r.expected !== r.pred;
    const src = r.pred === true && r.source ? `${esc(r.source.kanda)} ${esc(r.source.sarga)}.${esc(r.source.shloka)}` : "—";
    return `<tr class="${miss ? "miss" : ""}"><td>${esc(r.statement)}</td>${hasExp ? `<td>${r.expected === "unknown" ? "?" : pill(r.expected)}</td>` : ""}
      <td>${pill(r.pred)}</td><td class="num">${fmt(r.similarity)}</td><td class="num">${src}</td></tr>`;
  }).join("");

  $("#batch-result").innerHTML = `
    <div class="stats">
      ${hasExp ? `<div class="stat hero-stat"><b>${((correct / labelled.length) * 100).toFixed(1)}%</b><span>accuracy · ${correct} of ${labelled.length}</span></div>` : ""}
      <div class="stat"><b>${res.length}</b><span>statements</span></div>
      <div class="stat"><b>${cnt("true")}</b><span>✓ predicted True</span></div>
      <div class="stat"><b>${cnt("false")}</b><span>~ predicted False</span></div>
      <div class="stat"><b>${cnt("none")}</b><span>∅ predicted None</span></div>
    </div>
    <div class="grid-2" style="margin-top:0">${confusion}<article class="card"><h3 class="card-title">Where the scores fall</h3>
      <p class="card-sub">Each dot is one statement. Drag the thresholds: the predictions, accuracy and matrix update live.</p><div class="chart">${strip}</div>
      <div class="sliders compact">
        <label><span>True ≥ <output>${fmt(t.tt, 2)}</output></span><input type="range" min="0" max="1" step="0.01" value="${t.tt}" data-link="t-true"></label>
        <label><span>False ≥ <output>${fmt(t.tn, 2)}</output></span><input type="range" min="0" max="1" step="0.01" value="${t.tn}" data-link="t-none"></label>
      </div></article></div>
    <div class="toolbar">${hasExp ? `<div class="seg" id="seg">
        <button data-f="all" class="${batchFilter === "all" ? "on" : ""}">All</button>
        <button data-f="right" class="${batchFilter === "right" ? "on" : ""}">Correct</button>
        <button data-f="wrong" class="${batchFilter === "wrong" ? "on" : ""}">Wrong</button></div>` : ""}
      <button class="link" id="dl-csv" type="button">Download results as CSV</button></div>
    <div class="table-wrap"><table><thead><tr><th>Statement</th>${hasExp ? "<th>Expected</th>" : ""}<th>Predicted</th><th>Similarity</th><th>Source</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">Nothing to show.</td></tr>`}</tbody></table></div>`;

  $$("#batch-result [data-link]").forEach((inp) => inp.addEventListener("change", () => {   // drive the shared sliders
    const main = document.getElementById(inp.dataset.link); main.value = inp.value; main.dispatchEvent(new Event("input"));
  }));
  $$("#batch-result [data-link]").forEach((inp) => inp.addEventListener("input", () => { inp.previousElementSibling.querySelector("output").textContent = fmt(inp.value, 2); }));
  $$("#seg button").forEach((b) => b.addEventListener("click", () => { batchFilter = b.dataset.f; renderBatch(); }));
  $("#dl-csv").addEventListener("click", () => downloadCSV(res, hasExp));
}

function downloadCSV(results, hasExp) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const name = (r) => (r === true ? "True" : r === false ? "False" : r === "unknown" ? "" : "None");
  const head = ["statement", ...(hasExp ? ["expected"] : []), "predicted", "similarity", "kanda", "sarga", "shloka", "verse"];
  const lines = [head.join(",")].concat(results.map((r) => { const s = r.pred === true ? r.source : null; return [
    q(r.statement), ...(hasExp ? [name(r.expected)] : []), name(r.pred), r.similarity, q(s?.kanda), q(s?.sarga), q(s?.shloka), q(s?.text)].join(","); }));
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv" })), download: "fact_check_results.csv" });
  a.click(); URL.revokeObjectURL(a.href);
}

/* ---------------------------------------------------------------- re-render on theme / threshold change */
function rerender() { renderRecent(); if (last) renderCheck(); if (lastLab) renderLab(); if (lastBatch) renderBatch(); }

let resizeT; addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(rerender, 150); });

/* =================================================================== devotional + 3D */
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* Shloka of the day: same verse for everyone today; "Another verse" steps through more */
let sotdN = 0;
async function loadShloka() {
  try {
    const res = await fetch(`/api/verse-of-day?n=${sotdN}`);
    const v = await res.json();
    $("#sotd-ref").innerHTML = `<span class="ref-pill">${esc(v.kanda)} Kanda</span><span class="ref-pill">Sarga ${esc(v.sarga)}</span><span class="ref-pill">Shloka ${esc(v.shloka)}</span>`;
    const t = $("#sotd-text");
    t.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: reduceMotion ? 0 : 400, easing: "ease-out" });
    t.textContent = v.text;
    const src = $("#sotd-src");
    if (v.url) { src.href = v.url; src.classList.remove("hidden"); } else src.classList.add("hidden");
  } catch { $("#sotd-text").textContent = "Could not load today's verse."; }
}
$("#sotd-next").addEventListener("click", () => { sotdN++; loadShloka(); });
loadShloka();

/* character tags: open example statements about that character */
const charPanel = $("#char-panel");
$$(".tag-char").forEach((tag) => tag.addEventListener("click", () => {
  const name = tag.dataset.char, open = tag.classList.contains("on");
  $$(".tag-char").forEach((t) => t.classList.remove("on"));
  if (open) { charPanel.classList.add("hidden"); return; }
  tag.classList.add("on");
  const list = (window.CHARACTERS || {})[name] || [];
  charPanel.innerHTML = `<h3>${esc(name)}<span>pick a statement to check. Some are true, some are not.</span></h3>
    <ul>${list.map((st) => `<li><button type="button" data-s="${esc(st)}">${esc(st)}<span>Check →</span></button></li>`).join("")}</ul>`;
  charPanel.classList.remove("hidden");
  $$("button", charPanel).forEach((b) => b.addEventListener("click", () => { $("#statement").value = b.dataset.s; check(); }));
}));

/* 3D tilt on decorative cards (mouse only; charts never tilt) */
if (!reduceMotion && matchMedia("(pointer: fine)").matches) {
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest(".tilt, .tilt-soft");
    $$(".tilt, .tilt-soft").forEach((c) => { if (c !== el && c.style.getPropertyValue("--rx")) { c.style.removeProperty("--rx"); c.style.removeProperty("--ry"); } });
    if (!el || e.target.closest("svg, input, textarea, details")) return;
    const b = el.getBoundingClientRect(), max = el.classList.contains("tilt") ? 7 : 2;
    const px = (e.clientX - b.left) / b.width - 0.5, py = (e.clientY - b.top) / b.height - 0.5;
    el.style.setProperty("--ry", `${(px * max).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-py * max).toFixed(2)}deg`);
  });
}

/* marigold petals when a statement is found in the Ramayana */
function petalShower() {
  if (reduceMotion) return;
  const box = $("#petals"), colors = ["#f59e0b", "#f97316", "#fbbf24", "#ea580c", "#fde047", "#dc2626"];
  for (let i = 0; i < 42; i++) {
    const p = document.createElement("span");
    p.className = "petal";
    p.style.left = Math.random() * 100 + "vw";
    p.style.background = colors[i % colors.length];
    p.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
    p.style.setProperty("--rot", (Math.random() * 720 + 180) + "deg");
    p.style.setProperty("--dur", (2.4 + Math.random() * 2) + "s");
    p.style.animationDelay = Math.random() * 0.8 + "s";
    p.style.transform = `scale(${0.7 + Math.random() * 0.8})`;
    box.appendChild(p);
    setTimeout(() => p.remove(), 5500);
  }
}

/* score counts up from 0 on a new result */
function countUp(el, target, animate) {
  cancelAnimationFrame(el._raf);
  if (!animate || reduceMotion) { el.textContent = fmt(target); return; }
  const t0 = performance.now(), dur = 900;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(target * e);
    if (p < 1) el._raf = requestAnimationFrame(step); else el.textContent = fmt(target);
  };
  el._raf = requestAnimationFrame(step);
}

/* ॥ जय श्री राम ॥ rises with the petals */
function jaiShriRam() {
  if (reduceMotion) return;
  const j = $("#jai"); j.classList.remove("show"); void j.offsetWidth; j.classList.add("show");
}

/* darshan: curtains part once per session */
(() => {
  const d = $("#darshan"); if (!d) return;
  if (reduceMotion || sessionStorage.getItem("darshan")) { d.classList.add("gone"); return; }
  sessionStorage.setItem("darshan", "1");
  requestAnimationFrame(() => setTimeout(() => d.classList.add("open"), 250));
  setTimeout(() => d.classList.add("gone"), 2400);
})();

/* toran: marigold garland swags drawn to the hero's real width */
function drawToran() {
  const box = $("#toran"); if (!box) return;
  const W = box.clientWidth || 1200, swag = small() ? 120 : 160, n = Math.max(3, Math.round(W / swag)), sw = W / n;
  const cols = ["#f59e0b", "#f97316", "#fbbf24", "#ea580c"];
  let s = `<svg viewBox="0 0 ${W} 56" preserveAspectRatio="none">`;
  for (let k = 0; k < n; k++) {
    const x0 = k * sw, beads = 11;
    for (let b = 0; b <= beads; b++) {
      const u = b / beads, x = x0 + u * sw, y = 4 + Math.sin(u * Math.PI) * 22;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${b % 2 ? 5 : 6}" fill="${cols[(b + k) % cols.length]}"/>`;
      if (b % 3 === 1) s += `<ellipse cx="${x.toFixed(1)}" cy="${(y + 6).toFixed(1)}" rx="3" ry="6" fill="#4d7c0f" opacity=".8"/>`;
    }
    const cx = x0 + sw / 2;
    s += `<g class="drop" style="animation-delay:${(k % 4) * -0.7}s">
      <line x1="${cx}" y1="26" x2="${cx}" y2="40" stroke="#b45309" stroke-width="1.5"/>
      <circle cx="${cx}" cy="42" r="5" fill="#dc2626"/><circle cx="${cx}" cy="50" r="4" fill="#fbbf24"/></g>`;
  }
  box.innerHTML = s + "</svg>";
}
drawToran();
addEventListener("resize", () => { clearTimeout(drawToran._t); drawToran._t = setTimeout(drawToran, 150); });

/* temple bell: synthesised with WebAudio (no audio file), only on click */
let audioCtx;
function ringBell() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime, out = audioCtx.createGain();
    out.gain.value = 0.22; out.connect(audioCtx.destination);
    [[1, 1, 4.5], [2, .6, 3.2], [2.76, .45, 2.6], [5.4, .25, 1.6], [8.93, .12, 1.0]].forEach(([mul, amp, dec]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "sine"; o.frequency.value = 660 * mul;
      g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(amp, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dec);
      o.connect(g).connect(out); o.start(now); o.stop(now + dec + 0.05);
    });
  } catch { /* audio not available */ }
  const b = $("#bell-btn"); b.classList.remove("ring"); void b.offsetWidth; b.classList.add("ring");
}
$("#bell-btn")?.addEventListener("click", ringBell);

/* Ram Naam Japa: 108-bead mala, count kept in this browser */
const japa = { n: +localStorage.getItem("japaN") || 0, malas: +localStorage.getItem("japaMalas") || 0 };
function drawMala() {
  const svg = $("#mala"); if (!svg) return;
  let s = `<defs><radialGradient id="bead" cx="35%" cy="30%"><stop offset="0" stop-color="#fff1b8"/><stop offset=".55" stop-color="#f59e0b"/><stop offset="1" stop-color="#9a3412"/></radialGradient></defs>`;
  for (let i = 0; i < 108; i++) {
    const a = (i / 108) * Math.PI * 2 - Math.PI / 2 + Math.PI / 108;
    s += `<circle data-i="${i}" cx="${(100 + Math.cos(a) * 88).toFixed(2)}" cy="${(100 + Math.sin(a) * 88).toFixed(2)}" r="2.9"${i < japa.n ? ' class="lit"' : ""}/>`;
  }
  s += `<circle class="guru" cx="100" cy="6" r="5"/>`;
  svg.innerHTML = s;
  renderJapa();
}
function renderJapa() {
  $("#japa-count").textContent = `${japa.n} / 108`;
  $("#japa-malas").textContent = japa.malas;
  localStorage.setItem("japaN", japa.n); localStorage.setItem("japaMalas", japa.malas);
}
$("#japa-btn")?.addEventListener("click", () => {
  const bead = $(`#mala circle[data-i="${japa.n}"]`);
  if (bead) { bead.classList.add("lit", "now"); setTimeout(() => bead.classList.remove("now"), 500); }
  japa.n++;
  if (!reduceMotion) {
    const f = Object.assign(document.createElement("span"), { className: "float-ram", textContent: "राम" });
    $("#japa").appendChild(f); setTimeout(() => f.remove(), 1000);
  }
  if (japa.n >= 108) {
    japa.n = 0; japa.malas++; renderJapa(); petalShower(); jaiShriRam(); ringBell();
    setTimeout(drawMala, 900); toast("One mala complete · जय श्री राम"); return;
  }
  renderJapa();
});
$("#japa-reset")?.addEventListener("click", () => { japa.n = 0; japa.malas = 0; drawMala(); });
drawMala();

/* scroll reveal */
if ("IntersectionObserver" in window && !reduceMotion) {
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.12 });
  $$(".reveal").forEach((el) => io.observe(el));
} else $$(".reveal").forEach((el) => el.classList.add("in"));
