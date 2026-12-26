// The results page (public/results.html, lib/results-view.js): every number it shows must come from a key in a
// results/*.json file or a cell of a results/*.md table, and no number may appear outside those sourced spans.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const R = require("../lib/results-view.js"), I = require("../lib/i18n.js");
const ROOT = path.resolve(__dirname, "..");
const sources = Object.fromEntries(R.FILES.map(f => { const s = fs.readFileSync(path.join(ROOT, "results", f), "utf8"); return [f, f.endsWith(".json") ? JSON.parse(s) : s]; }));
const unesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const SPAN = /<span class="n" data-src="([^"]*)" data-fmt="([^"]*)">([^<]*)<\/span>/g;

// Independent of lib/results-view.js: read a markdown table cell straight from the file's lines.
function mdCell(text, [ti, ri, ci]) {
  const tables = []; let cur = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) { cur = null; continue; }
    if (/^\|[\s:|-]+\|\s*$/.test(line)) continue;
    if (!cur) tables.push(cur = []);
    cur.push(line.trim().slice(1, -1).split("|").map(c => c.trim()));
  }
  return tables[ti] && tables[ti][ri] && tables[ti][ri][ci];
}
function jsonAt(obj, p) { let v = obj; for (const k of p) { assert.ok(v && Object.prototype.hasOwnProperty.call(v, k), "missing key " + JSON.stringify(p)); v = v[k]; } return v; }

test("results page: every number shown has a source key present in the results files, with the same value", () => {
  const html = R.render(sources, (k, v) => I.t("en", k, v));
  const spans = [...html.matchAll(SPAN)];
  assert.ok(spans.length > 200, "page shows the results (" + spans.length + " sourced values)");
  for (const [, rawSrc, fmt, rawShown] of spans) {
    const src = unesc(rawSrc), shown = unesc(rawShown), i = src.indexOf("#"), file = src.slice(0, i), p = JSON.parse(src.slice(i + 1));
    assert.ok(R.FILES.includes(file) && file in sources, "unknown file " + file);
    if (file.endsWith(".md")) {
      const cell = mdCell(sources[file], p);
      assert.equal(typeof cell, "string", "no markdown cell at " + src);
      if (fmt === "cell") assert.equal(shown, cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, ""), src);
      else { assert.equal(fmt, "tok", src); assert.match(cell, new RegExp("(^|[^\\d])" + shown.replace(/[%]/g, "\\%") + "($|[^\\d])"), `${shown} not in ${src}`); }
    } else if (fmt === "k") {
      const parent = jsonAt(sources[file], p.slice(0, -1));
      assert.ok(Object.prototype.hasOwnProperty.call(parent, p[p.length - 1]) && shown === String(p[p.length - 1]), "key " + src);
    } else {
      const v = jsonAt(sources[file], p);
      assert.ok(v !== null && v !== undefined, "empty value " + src);
      assert.equal(shown, R.FMT[fmt](v), src);
    }
  }
});

test("results page: no digit appears outside a sourced value, in any language", () => {
  for (const lang of Object.keys(I.LANGS)) {
    const html = R.render(sources, (k, v) => I.t(lang, k, v));
    const rest = unesc(html.replace(SPAN, "").replace(/<[^>]*>/g, " "));
    assert.doesNotMatch(rest, /\d/, lang + ": " + (rest.match(/.{0,40}\d.{0,40}/) || [""])[0]);
  }
});

test("results page: every section carries the SIMULATED banner and links its source file", () => {
  const html = R.render(sources, (k, v) => I.t("en", k, v));
  const sections = html.split('<div class="card res"').slice(1);
  assert.equal(sections.length, 7);
  for (const s of sections) {
    assert.ok(s.includes(I.t("en", "res.sim")), "banner");
    const m = /href="(https:\/\/github\.com\/mahak867\/Fall-Guard\/blob\/main\/results\/([A-Z-]+\.md))"/.exec(s);
    assert.ok(m && fs.existsSync(path.join(ROOT, "results", m[2])), "source link");
  }
});

test("results page: the static build and the server ship exactly the listed results files", () => {
  const html = fs.readFileSync(path.join(ROOT, "public", "results.html"), "utf8");
  assert.match(html, /lib\/results-view\.js/);
  for (const f of R.FILES) assert.ok(fs.existsSync(path.join(ROOT, "results", f)), f);
  assert.match(fs.readFileSync(path.join(ROOT, "tools", "build-static.js"), "utf8"), /results-view\.js"\)\)\.FILES/);
});

test("results page: the Node server serves the listed results files and nothing else from results/", async () => {
  const os = require("os");
  process.env.GHC_STORE = process.env.GHC_STORE || path.join(os.tmpdir(), `ghc-results-${process.pid}.json`);
  const { createServer } = require("../server/server.js");
  const srv = createServer().listen(0), base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const page = await fetch(base + "/results.html"); assert.equal(page.status, 200);
    const j = await fetch(base + "/results/stress.json"); assert.equal(j.status, 200); assert.deepEqual(await j.json(), sources["stress.json"]);
    const md = await fetch(base + "/results/FAILURES.md"); assert.equal(md.status, 200); assert.equal(await md.text(), sources["FAILURES.md"]);
    assert.equal((await fetch(base + "/results/impact.json")).status, 404, "unlisted file");
    assert.equal((await fetch(base + "/results/..%2Fpackage.json")).status, 404, "no way out of results/");
  } finally { srv.close(); }
});
