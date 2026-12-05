// Draws the end-to-end figure from ../plots/latency/summary.json (written by
// latency-report.js):
//
//   node latency-figure.js      -> ../plots/latency/end-to-end.svg
//
// One row per network and length of the commit and reveal periods: a marker at
// the median end-to-end time of the auctions awarded with every bid counted,
// a line from the fastest to the slowest, on a logarithmic time axis. The band
// is the auction time the interviewed practitioners called reasonable; the
// rows without a marker are the periods too short for the network.
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "plots", "latency");
const summary = JSON.parse(fs.readFileSync(path.join(DIR, "summary.json"), "utf8"));

// categorical slots 1 to 3 of the palette (they hold up for colour-blind
// readers in any pairing); the marker shape repeats the network for print
const NETWORKS = [
  { key: "sepolia", name: "Ethereum (Sepolia)", color: "#2a78d6", shape: "circle" },
  { key: "amoy", name: "Polygon (Amoy)", color: "#eb6834", shape: "square" },
  { key: "fuji", name: "Avalanche (Fuji)", color: "#1baf7a", shape: "diamond" },
].filter((n) => summary.networks[n.key]);
const INK = "#0b0b0b";
const INK_2 = "#52514e";
const GRID = "#e4e3df";
const BAND = "#f0efec";
const SURFACE = "#ffffff";
const FONT = "Arial, Helvetica, sans-serif";

const WIDTH = 920;
const LEFT = 250; // row labels
const RIGHT = 150; // "awarded" column
const TOP = 74;
const ROW = 26;
const GROUP_GAP = 30;
const X_MIN = 5;
const X_MAX = 700;
const plotWidth = WIDTH - LEFT - RIGHT;
const x = (seconds) => LEFT + (Math.log(seconds / X_MIN) / Math.log(X_MAX / X_MIN)) * plotWidth;

const rows = [];
let y = TOP;
for (const net of NETWORKS) {
  y += GROUP_GAP;
  rows.push({ heading: net, y });
  y -= 3;
  for (const item of summary.networks[net.key].sweep) {
    y += ROW;
    const periods = item.lead
      ? `${item.window.replace("+", " s + ")} s, sent ${item.lead} s ahead`
      : `${item.window} s + ${item.window} s`;
    rows.push({ net, item, periods, y });
  }
}
const bottom = y + 26;
const HEIGHT = bottom + 62;

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const text = (tx, ty, content, { size = 13, fill = INK, anchor = "start", weight = "normal", style = "normal" } = {}) =>
  `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" font-family="${FONT}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" font-style="${style}">${esc(content)}</text>`;
const marker = (shape, cx, cy, color, r = 5.5) => {
  // a ring in the surface colour keeps the marker clear of its range line
  const ring = `stroke="${SURFACE}" stroke-width="2"`;
  if (shape === "square") return `<rect x="${(cx - r).toFixed(1)}" y="${(cy - r).toFixed(1)}" width="${2 * r}" height="${2 * r}" fill="${color}" ${ring}/>`;
  if (shape === "diamond") {
    const d = r * 1.25;
    return `<path d="M${cx.toFixed(1)} ${(cy - d).toFixed(1)} L${(cx + d).toFixed(1)} ${cy.toFixed(1)} L${cx.toFixed(1)} ${(cy + d).toFixed(1)} L${(cx - d).toFixed(1)} ${cy.toFixed(1)} Z" fill="${color}" ${ring}/>`;
  }
  return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${color}" ${ring}/>`;
};

const svg = [];
svg.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="End-to-end time of an auction by network and by length of the bidding and reveal windows">`);
svg.push(`<rect width="${WIDTH}" height="${HEIGHT}" fill="${SURFACE}"/>`);

// the auction time practitioners called reasonable, as a band behind the data
const bands = [{ from: 300, to: 600, lines: ["Acceptable to", "practitioners:", "5 to 10 min"] }];
for (const band of bands) {
  svg.push(`<rect x="${x(band.from).toFixed(1)}" y="${TOP}" width="${(x(band.to) - x(band.from)).toFixed(1)}" height="${bottom - TOP}" fill="${BAND}"/>`);
  band.lines.forEach((line, i) =>
    svg.push(text((x(band.from) + x(band.to)) / 2, TOP - 7 - (band.lines.length - 1 - i) * 15, line, { size: 12, fill: INK_2, anchor: "middle" }))
  );
}
// time axis
for (const tick of [5, 10, 30, 60, 120, 300, 600]) {
  svg.push(`<line x1="${x(tick).toFixed(1)}" y1="${TOP}" x2="${x(tick).toFixed(1)}" y2="${bottom}" stroke="${GRID}" stroke-width="1"/>`);
  svg.push(text(x(tick), bottom + 18, tick >= 120 ? `${tick / 60} min` : `${tick} s`, { size: 12, fill: INK_2, anchor: "middle" }));
}
svg.push(`<line x1="${LEFT}" y1="${bottom}" x2="${LEFT + plotWidth}" y2="${bottom}" stroke="${INK_2}" stroke-width="1"/>`);
svg.push(text(LEFT + plotWidth / 2, bottom + 42, "End-to-end time: hirer's request to the winner knowing the award (logarithmic scale)", { size: 13, fill: INK, anchor: "middle" }));
// the paper calls the commit and reveal periods the bidding and reveal windows
svg.push(text(LEFT - 14, TOP - 8, "Bidding + reveal window", { size: 12, fill: INK_2, anchor: "end" }));
svg.push(text(WIDTH - RIGHT + 16, TOP - 22, "Auctions awarded", { size: 12, fill: INK_2 }));
svg.push(text(WIDTH - RIGHT + 16, TOP - 7, "with every bid counted", { size: 12, fill: INK_2 }));

for (const row of rows) {
  if (row.heading) {
    svg.push(marker(row.heading.shape, 22, row.y - 4.5, row.heading.color));
    svg.push(text(36, row.y, row.heading.name, { size: 13, weight: "bold" }));
    continue;
  }
  const { net, item, periods } = row;
  svg.push(text(LEFT - 14, row.y + 4, periods, { size: 12.5, anchor: "end" }));
  svg.push(text(WIDTH - RIGHT + 16, row.y + 4, `${item.awardedWithAllBids} of ${item.auctions}`, { size: 12.5 }));
  const s = item.endToEnd;
  if (!s.n) {
    svg.push(text(LEFT + 8, row.y + 4, "too short: no auction with every bid in time", { size: 12, fill: INK_2, style: "italic" }));
    continue;
  }
  svg.push(`<line x1="${x(s.min).toFixed(1)}" y1="${row.y}" x2="${x(s.max).toFixed(1)}" y2="${row.y}" stroke="${net.color}" stroke-width="2" stroke-linecap="round"/>`);
  svg.push(marker(net.shape, x(s.median), row.y, net.color));
  svg.push(text(x(s.max) + 15, row.y + 4, `${s.median.toFixed(1)} s`, { size: 12.5 }));
}
svg.push("</svg>");
fs.writeFileSync(path.join(DIR, "end-to-end.svg"), svg.join("\n") + "\n");
console.log(`end-to-end.svg: ${rows.filter((r) => r.item).length} rows`);
