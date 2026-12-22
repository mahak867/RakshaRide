/* "How well it works" page (public/results.html): reads the files in results/ and draws simple tables and bars.
 * No number is typed in here. Every number shown is a <span class="n" data-src="FILE#PATH" data-fmt="..."> read from
 * a results/*.json value or copied out of a results/*.md table cell; tests/results-page.test.js checks each one
 * against the files. Pure functions (window.RRResults in a page, require() in Node). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRResults = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const FILES = ["STRESS-HELDOUT.md", "stress.json", "approach.json", "redirects.json", "impact-road.json", "latency.json", "FAILURES.md"];
  const REPO = "https://github.com/mahak867/RakshaRide/blob/main/results/";

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  /** Markdown tables of a file: [table][row][cell], header row kept, the |---| line dropped. */
  function mdTables(md) {
    const out = []; let cur = null;
    for (const line of String(md).split(/\r?\n/)) {
      if (!line.startsWith("|")) { cur = null; continue; }
      if (/^\|[\s:|-]+\|\s*$/.test(line)) continue;
      if (!cur) out.push(cur = []);
      cur.push(line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
    }
    return out;
  }
  /** A markdown cell as plain text: links keep their words, bold and code marks go. */
  const plain = s => String(s).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "");

  /** The value a source key points to. src = "FILE#" + JSON path array; for .md the path is [table, row, cell]. */
  function lookup(sources, src) {
    const i = src.indexOf("#"), file = src.slice(0, i), p = JSON.parse(src.slice(i + 1)), doc = sources[file];
    if (doc == null) return undefined;
    let v = file.endsWith(".md") ? mdTables(doc) : doc;
    for (const k of p) { if (v == null || typeof v !== "object" || !Object.prototype.hasOwnProperty.call(v, k)) return undefined; v = v[k]; }
    return v;
  }
  const FMT = {
    i: v => String(v), s: v => String(v), p1: v => (v * 100).toFixed(1) + "%", f1: v => Number(v).toFixed(1), f2: v => Number(v).toFixed(2),
    cell: v => plain(v),
  };
  /** One number (or JSON text) with its source key. fmt "tok" is a token copied out of a markdown cell; "k" is a JSON key. */
  function num(file, p, fmt, shown) {
    const src = file + "#" + JSON.stringify(p);
    return `<span class="n" data-src="${esc(src)}" data-fmt="${fmt}">${esc(shown)}</span>`;
  }
  const bar = (frac, tone) => `<span class="bar ${tone || ""}"><i style="width:${Math.max(0, Math.min(100, frac * 100)).toFixed(1)}%"></i></span>`;

  function section(t, n, id, file, cmd, body, note) {
    const how = cmd ? `${esc(t("res.regen"))} <code>${esc(cmd)}</code>` : esc(t("res.byHand"));
    return `<div class="card res" id="${id}"><h2 data-n="${n}">${esc(t("res.s." + id))}</h2>
<p class="simban">${esc(t("res.sim"))}</p>${note ? `<p class="mute">${esc(t("res.n." + id))}</p>` : ""}${body}
<p class="src">${esc(t("res.source"))}: <a href="${REPO + file}" target="_blank" rel="noopener">results/${esc(file)}</a> · ${how}</p></div>`;
  }
  const table = (head, rows, cls) => `<div class="scroll"><table class="rt ${cls || ""}"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;

  // ---- sections ----
  function heldout(S, t) {
    const F = "STRESS-HELDOUT.md", T = mdTables(S[F]), cases = (S["stress.json"] || {}).cases || [];
    const RX = /→\s*(\d+)\s*\((\d+%)\)(?:\s*\+\s*(\d+) check-in)?/;
    const rows = T[0].slice(1).map((r, i) => {
      const ri = i + 1, m = RX.exec(r[3]) || [], yes = /^yes/i.test(r[1]), c = cases.find(x => x.title === r[0]), runs = c ? c.runs : 0;
      const alert = m[1] ? `${bar(runs ? +m[1] / runs : 0, yes ? "good" : "bad")}${num(F, [0, ri, 3], "tok", m[1])} (${num(F, [0, ri, 3], "tok", m[2])})` : "";
      const chk = m[3] ? `${bar(runs ? +m[3] / runs : 0, "warn")}${num(F, [0, ri, 3], "tok", m[3])}` : "–";
      const fail = m[1] != null && (yes ? +m[1] < runs : +m[1] > 0);
      return `<tr class="${fail ? "fail" : yes ? "" : "neg"}"><td>${num(F, [0, ri, 0], "cell", plain(r[0]))}</td><td>${esc(t(yes ? "res.yes" : "res.no"))}</td><td>${alert}</td><td>${chk}</td></tr>`;
    });
    const TX = /→\s*(\d+)\s*\((\d+%)\),?\s*\+\s*(\d+)\s*\((\d+%)\)\s*check-in/;
    const cell = (ri, g, k) => { const m = TX.exec(T[1][ri][2]) || []; return m[g] ? `${num(F, [1, ri, 2], "tok", m[g])} (${num(F, [1, ri, 2], "tok", m[k])})` : "–"; };
    const matrix = `<div class="matrix"><div></div><div class="mh">${esc(t("res.m.alert"))}</div><div class="mh">${esc(t("res.m.checkin"))}</div>
<div class="mh">${esc(t("res.m.crash"))}</div><div class="mc good">${cell(1, 1, 2)}</div><div class="mc warn">${cell(1, 3, 4)}</div>
<div class="mh">${esc(t("res.m.notCrash"))}</div><div class="mc bad">${cell(2, 1, 2)}</div><div class="mc warn">${cell(2, 3, 4)}</div></div>`;
    return section(t, "01", "heldout", F, "node tools/stress-heldout.js",
      matrix + table([t("res.col.case"), t("res.col.should"), t("res.col.alerts"), t("res.col.checkins")].map(esc), rows), true);
  }
  function stress(S, t) {
    const F = "stress.json", J = S[F];
    const rows = J.cases.map((c, i) => {
      const yes = c.expect === "all", a = c.after || {}, P = k => [ "cases", i, "after", k ];
      const fail = yes ? a.alert < c.runs : a.alert > 0;
      const verdict = !fail ? t("res.v.ok") : yes ? (a.checkin > 0 ? t("res.v.checkinOnly") : t("res.v.missed")) : t("res.v.falseAlarm");
      return `<tr class="${fail ? "fail" : ""}"><td>${num(F, ["cases", i, "title"], "s", c.title)}</td><td>${esc(t(yes ? "res.yes" : "res.no"))}</td>
<td>${num(F, ["cases", i, "flagged"], "i", c.flagged)} / ${num(F, ["cases", i, "runs"], "i", c.runs)}</td>
<td>${bar(a.alert / c.runs, yes ? "good" : "bad")}${num(F, P("alert"), "i", a.alert)}</td><td>${num(F, P("checkin"), "i", a.checkin)}</td><td>${esc(verdict)}</td></tr>`;
    });
    return section(t, "02", "stress", "STRESS.md", "node tools/stress-test.js",
      table([t("res.col.case"), t("res.col.should"), t("res.col.before"), t("res.col.alerts"), t("res.col.checkins"), t("res.col.verdict")].map(esc), rows), true);
  }
  function approach(S, t) {
    const F = "approach.json", J = S[F];
    const rows = Object.keys(J.after).filter(k => k !== "summary").map(k => {
      const a = J.after[k], b = J.before[k] || {};
      const hit = a.hazard ? `${bar(a.warned / a.n, "good")}${num(F, ["after", k, "warned"], "i", a.warned)} / ${num(F, ["after", k, "n"], "i", a.n)}` : "–";
      const fw = a.hazard ? "–" : `${bar(a.falseWarn / a.n, "bad")}${num(F, ["after", k, "falseWarn"], "i", a.falseWarn)} / ${num(F, ["after", k, "n"], "i", a.n)}`;
      return `<tr class="${a.hazard ? "" : "neg"}"><td>${num(F, ["after", k], "k", k)}</td><td>${esc(t(a.hazard ? "res.yes" : "res.no"))}</td>
<td>${a.hazard ? num(F, ["before", k, "warned"], "i", b.warned) : "–"}</td><td>${hit}</td><td>${fw}</td><td>${a.medianLeadS == null ? "–" : num(F, ["after", k, "medianLeadS"], "f1", Number(a.medianLeadS).toFixed(1))}</td></tr>`;
    });
    const s = k => ["before", "after"].map(w => num(F, [w, "summary", k], "p1", FMT.p1(J[w].summary[k]))).join(" → ");
    const sum = `<div class="kv"><div><b>${s("recall")}</b><span>${esc(t("res.a.recall"))}</span></div><div><b>${s("falseWarnPassRate")}</b><span>${esc(t("res.a.fwr"))}</span></div></div>`;
    return section(t, "03", "approach", "APPROACH.md", "node tools/eval-approach.js",
      sum + table([t("res.col.scenario"), t("res.col.hazard"), t("res.col.warnedBefore"), t("res.col.warned"), t("res.col.falseWarn"), t("res.col.lead")].map(esc), rows), true);
  }
  function redirects(S, t) {
    const F = "redirects.json", J = S[F];
    let body = "";
    for (const set of Object.keys(J.sets)) {
      const R = J.sets[set].results;
      body += `<h3>${num(F, ["sets", set, "label"], "s", J.sets[set].label)}</h3>` + table([t("res.col.severity"), t("res.col.crashes"), t("res.r.skipped"), t("res.r.notCap")].map(esc), R.map((r, i) =>
        `<tr><td>${num(F, ["sets", set, "results", i, "severity"], "s", r.severity)}</td><td>${num(F, ["sets", set, "results", i, "n"], "i", r.n)}</td>
<td>${bar(r.nearestSkipped / r.n, "warn")}${num(F, ["sets", set, "results", i, "nearestSkipped"], "i", r.nearestSkipped)}</td><td>${num(F, ["sets", set, "results", i, "nearestNotCapable"], "i", r.nearestNotCapable)}</td></tr>`));
    }
    const ci = J.sets.corridor.results.findIndex(r => r.severity === "critical"), C = J.sets.corridor.results[ci], base = ["sets", "corridor", "results", ci];
    body += `<h3>${esc(t("res.r.why"))}: ${num(F, base.concat("severity"), "s", C.severity)}</h3>` + table([t("res.r.reason"), t("res.col.count")].map(esc), Object.keys(C.byCode).map(code =>
      `<tr><td>${num(F, ["codes", code], "s", J.codes[code])}</td><td>${bar(C.byCode[code] / C.n, "warn")}${num(F, base.concat("byCode", code), "i", C.byCode[code])}</td></tr>`));
    body += `<h3>${esc(t("res.r.pairs"))}</h3>` + table([t("res.r.pair"), t("res.col.count")].map(esc), Object.keys(C.pairs).map(p =>
      `<tr><td>${num(F, base.concat("pairs", p), "k", p)}</td><td>${num(F, base.concat("pairs", p), "i", C.pairs[p])}</td></tr>`));
    return section(t, "04", "redirects", "REDIRECTS.md", "node tools/redirect-audit.js", body, true);
  }
  function impact(S, t) {
    const F = "impact-road.json", J = S[F];
    const rows = Object.keys(J.arms).map(k => { const a = J.arms[k], P = x => ["arms", k, x];
      return `<tr><td><b>${num(F, ["arms", k], "k", k)}</b> ${esc(t("res.arm." + k))}</td><td>${bar(a.within60, "good")}${num(F, P("within60"), "p1", FMT.p1(a.within60))}</td>
<td>${num(F, ["straightArms", k, "within60"], "p1", FMT.p1(J.straightArms[k].within60))}</td><td>${num(F, P("median"), "f1", a.median.toFixed(1))}</td><td>${num(F, P("p90"), "f1", a.p90.toFixed(1))}</td></tr>`; });
    const cov = `<p class="mute">${esc(t("res.i.cov"))}: ${num(F, ["coverage", "road"], "i", J.coverage.road)} · ${esc(t("res.i.est"))}: ${num(F, ["coverage", "estimate"], "i", J.coverage.estimate)} · n = ${num(F, ["n"], "i", J.n)}</p>`;
    return section(t, "05", "impact", "IMPACT-ROAD.md", "node tools/sim-impact-road.js",
      cov + table([t("res.col.arm"), t("res.col.within"), t("res.col.withinStraight"), t("res.col.median"), t("res.col.p90")].map(esc), rows), true);
  }
  function latency(S, t) {
    const F = "latency.json", J = S[F], top = Math.max(...Object.values(J.flow).map(x => x.max));
    const rows = Object.keys(J.flow).map(k => { const f = J.flow[k], P = x => ["flow", k, x];
      return `<tr class="${k === "total" ? "tot" : ""}"><td>${esc(t("res.l." + k))}</td><td>${bar(f.p50 / top, "good")}${num(F, P("p50"), "f2", f.p50.toFixed(2))}</td><td>${num(F, P("p90"), "f2", f.p90.toFixed(2))}</td><td>${num(F, P("max"), "f2", f.max.toFixed(2))}</td></tr>`; });
    const burst = J.bursts.map((b, i) => `<tr><td>${num(F, ["bursts", i, "n"], "i", b.n)}</td><td>${num(F, ["bursts", i, "delivered"], "i", b.delivered)}</td><td>${num(F, ["bursts", i, "perSec"], "i", b.perSec)}</td><td>${num(F, ["bursts", i, "p50"], "i", b.p50)}</td><td>${num(F, ["bursts", i, "max"], "i", b.max)}</td></tr>`);
    return section(t, "06", "latency", "LATENCY.md", "node tools/latency.js",
      table([t("res.l.stage"), t("res.l.p50"), t("res.l.p90"), t("res.l.max")].map(esc), rows) +
      `<h3>${esc(t("res.l.bursts"))}</h3>` + table([t("res.l.atOnce"), t("res.l.delivered"), t("res.l.perSec"), t("res.l.p50"), t("res.l.max")].map(esc), burst), true);
  }
  function failures(S, t) {
    const F = "FAILURES.md", T = mdTables(S[F])[0];
    const rows = T.slice(1).map((r, i) => `<tr><td><b>${num(F, [0, i + 1, 0], "cell", plain(r[0]))}</b></td><td class="small">${num(F, [0, i + 1, 2], "cell", plain(r[2]))}</td><td><span class="nt">${num(F, [0, i + 1, 3], "cell", plain(r[3]))}</span></td></tr>`);
    return section(t, "07", "failures", F, null, table([t("res.col.cond"), t("res.col.number"), t("res.col.real")].map(esc), rows, "wide"), true);
  }

  /** The whole page body for the given file contents ({ "stress.json": object, "STRESS.md": text, ... }). */
  function render(sources, t) {
    return [heldout, stress, approach, redirects, impact, latency, failures].map(f => f(sources, t)).join("\n");
  }
  return { FILES, REPO, mdTables, plain, lookup, FMT, render, esc };
});
