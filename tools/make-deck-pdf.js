#!/usr/bin/env node
// Renders pitch/deck.html to pitch/RakshaRide-deck.pdf (one 1920x1080 page per slide). Needs Playwright + Chromium.
const path = require("path"), { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto("file://" + path.resolve(__dirname, "../pitch/deck.html"));
  await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500);
  const out = path.resolve(__dirname, "../pitch/RakshaRide-deck.pdf");
  await p.pdf({ path: out, width: "1920px", height: "1080px", printBackground: true, preferCSSPageSize: true });
  await b.close(); console.log("wrote", out);
})();
