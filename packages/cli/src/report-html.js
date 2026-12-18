"use strict";

/**
 * HTML report: one self-contained file (inline CSS and SVG, no network) that
 * opens offline. Shared by the CLI (--html) and the plugin's
 * scripts/render-report.js, so both produce the same report from the same
 * findings schema.
 */

const fs = require("fs");
const path = require("path");

const POLICIES_AS_OF = "December 2026";

const SEVERITY = {
  BLOCKER: { label: "Blockers", one: "Blocker", note: "Fix these before you submit. Review or upload will fail." },
  HIGH: { label: "High risk", one: "High", note: "Likely to be rejected or flagged by a reviewer." },
  MEDIUM: { label: "Medium risk", one: "Medium", note: "Often raised in review. Worth fixing now." },
  LOW: { label: "Low risk", one: "Low", note: "Unlikely to block you on its own." },
  INFO: { label: "Info", one: "Info", note: "Reminders and dated rules that aren't in force yet." },
};
const ORDER = ["BLOCKER", "HIGH", "MEDIUM", "LOW", "INFO"];
const STORE_LABEL = { apple: "App Store", google: "Google Play", both: "Both stores" };

const MANUAL = {
  "App Store Connect": [
    "App Privacy details match what the app collects",
    "Demo account and notes added to App Review Information",
    "Age rating questionnaire answered, including Shared Location and Dating",
    "Export compliance (encryption) answered",
  ],
  "Play Console": [
    "Data safety form matches the app",
    "Account deletion URL and privacy policy URL set",
    "Permission and foreground service declarations submitted",
    "Content rating questionnaire completed",
  ],
};

const ICON = {
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12.2 2.3 2.3 4.4-4.6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.01"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5a4 4 0 0 1-2-2z"/>',
};
const icon = (name, cls = "i") =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normSeverity(s) {
  const up = String(s || "").toUpperCase();
  return SEVERITY[up] ? up : "INFO";
}

function scoreTone(score) {
  if (score >= 90) return "pass";
  if (score >= 70) return "high";
  return "blocker";
}

/** Hex colour for a 0–100 score. Public since cli-0.1.0; the report itself uses scoreTone. */
function scoreColor(score) {
  return { pass: "#22c55e", high: "#f59e0b", blocker: "#ef4444" }[scoreTone(score)];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * @param {object} data findings: { project, stack, scannedAt, issues[], passed[], score? }
 * @param {{ source?: "cli" | "plugin", version?: string }} [opts]
 */
function buildReport(data, opts = {}) {
  const source = opts.source === "plugin" ? "plugin" : "cli";
  const project = escapeHtml(data.project || "Your app");
  const stack = escapeHtml(data.stack || "Unknown stack");
  const scanned = data.scannedAt ? new Date(data.scannedAt) : new Date();
  const scannedStr = isNaN(scanned.getTime())
    ? ""
    : scanned.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

  const issues = Array.isArray(data.issues) ? data.issues : [];
  const passed = Array.isArray(data.passed) ? data.passed : [];
  const counts = { BLOCKER: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
  for (const i of issues) counts[normSeverity(i.severity)]++;
  const score = typeof data.score === "number" && Number.isFinite(data.score)
    ? Math.max(0, Math.min(100, Math.round(data.score)))
    : null;

  const verdict = counts.BLOCKER > 0
    ? { tone: "blocker", icon: "x", text: "Not ready", sub: `${plural(counts.BLOCKER, "blocker")} to fix before you submit.` }
    : counts.HIGH > 0
    ? { tone: "high", icon: "alert", text: "Ready, with warnings", sub: `No blockers. ${plural(counts.HIGH, "high-risk item")} a reviewer is likely to flag.` }
    : { tone: "pass", icon: "check", text: "Ready to submit", sub: "No blockers or high-risk items found. Finish the manual steps below." };

  const scoreBlock = score == null
    ? ""
    : `<div class="score">
        <p class="score__n"><b>${score}</b><span>/100</span></p>
        <div class="meter" role="img" aria-label="Readiness score ${score} out of 100"><span class="meter__fill t-${scoreTone(score)}" style="width:${score}%"></span></div>
      </div>`;

  const summary = [
    ["BLOCKER", counts.BLOCKER],
    ["HIGH", counts.HIGH],
    ["MEDIUM", counts.MEDIUM],
    ["LOW", counts.LOW + counts.INFO, "Low &amp; info"],
  ]
    .map(([sev, n, label]) => {
      const target = n ? (sev === "LOW" && !counts.LOW ? "sev-info" : `sev-${sev.toLowerCase()}`) : null;
      const inner = `<span class="sum__n t-${sev.toLowerCase()}${n ? "" : " is-zero"}">${n}</span><span class="sum__l">${label || SEVERITY[sev].label}</span>`;
      return target ? `<a class="sum" href="#${target}">${inner}</a>` : `<div class="sum">${inner}</div>`;
    })
    .join("") +
    `<${passed.length ? 'a class="sum" href="#passed"' : 'div class="sum"'}><span class="sum__n t-pass${passed.length ? "" : " is-zero"}">${passed.length}</span><span class="sum__l">Passed</span></${passed.length ? "a" : "div"}>`;

  const grouped = {};
  for (const i of issues) (grouped[normSeverity(i.severity)] = grouped[normSeverity(i.severity)] || []).push(i);

  const sections = ORDER.filter((sev) => grouped[sev] && grouped[sev].length)
    .map((sev) => {
      const meta = SEVERITY[sev];
      const tone = sev.toLowerCase();
      const items = grouped[sev]
        .map((i, idx) => {
          const loc = i.file ? `${i.file}${i.line ? ":" + i.line : ""}` : "";
          const store = STORE_LABEL[String(i.store || "").toLowerCase()];
          const meta2 = [
            i.guideline ? `<span class="issue__gl">${escapeHtml(i.guideline)}</span>` : "",
            store ? `<span class="tag">${store}</span>` : "",
            i.auto_fixable ? `<span class="tag tag--fix">${icon("wrench")}Auto-fixable</span>` : "",
          ].join("");
          return `<article class="issue">
            <div class="issue__meta"><span class="chip t-${tone}">${meta.one}</span>${meta2}</div>
            <h3 class="issue__t"><span class="issue__no">${idx + 1}.</span> ${escapeHtml(i.title || "Issue")}</h3>
            ${loc ? `<p class="issue__loc"><code>${escapeHtml(loc)}</code></p>` : ""}
            ${i.description ? `<p class="issue__d">${escapeHtml(i.description)}</p>` : ""}
            ${i.fix ? `<div class="fix"><p class="fix__l">Fix</p><p class="fix__t">${escapeHtml(i.fix)}</p></div>` : ""}
          </article>`;
        })
        .join("");
      return `<section class="group" id="sev-${tone}">
        <div class="group__head">
          <h2>${meta.label} <span class="count">${grouped[sev].length}</span></h2>
          <p>${meta.note}</p>
        </div>
        ${items}
      </section>`;
    })
    .join("");

  const fixable = issues.filter((i) => i.auto_fixable).length;
  const fixHint = fixable
    ? `<p class="hint">${icon("wrench")}<span>${plural(fixable, "issue")} can be fixed automatically. ${
        source === "plugin" ? "Run <code>/review-ready:fix</code>." : "Run <code>/review-ready:fix</code> in the Review Ready plugin."
      }</span></p>`
    : "";

  const passedBlock = passed.length
    ? `<section class="group" id="passed">
        <div class="group__head"><h2>Passed checks <span class="count">${passed.length}</span></h2></div>
        <ul class="passed">${passed.map((p) => `<li>${icon("check")}${escapeHtml(p)}</li>`).join("")}</ul>
      </section>`
    : "";

  const manualBlock = `<section class="group" id="manual">
    <div class="group__head">
      <h2>Before you press submit</h2>
      <p>These live in the store consoles, so no scan can check them. Tick them off here.</p>
    </div>
    <div class="manual">
      ${Object.entries(MANUAL)
        .map(([console_, steps]) => `<div class="manual__col">
          <p class="manual__h">${console_}</p>
          ${steps.map((s) => `<label class="todo"><input type="checkbox"><span>${s}</span></label>`).join("")}
        </div>`)
        .join("")}
    </div>
  </section>`;

  const empty = issues.length === 0
    ? `<p class="empty">${icon("check")}No issues found${source === "cli" ? " by the static checks" : ""}.</p>`
    : "";

  const scope = source === "cli"
    ? "CLI scan: permission and metadata checks only. Run the Review Ready plugin for the full audit."
    : "Full audit: privacy, payments, permissions, metadata and crash risk.";
  const version = opts.version ? ` v${escapeHtml(opts.version)}` : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${project}: Review Ready report</title>
<style>
  :root {
    color-scheme: light;
    --paper: oklch(100% 0 0);
    --paper-2: oklch(98.4% 0.004 250);
    --paper-3: oklch(96.2% 0.006 250);
    --ink: oklch(23.5% 0.006 260);
    --ink-2: oklch(46% 0.01 260);
    --ink-3: oklch(60% 0.01 260);
    --rule: oklch(92.4% 0.006 260);
    --brand: oklch(58% 0.11 180);
    --focus: oklch(55% 0.16 250);
    --blocker: oklch(52% 0.2 25);   --blocker-bg: oklch(96% 0.025 25);
    --high: oklch(55% 0.14 60);     --high-bg: oklch(96.5% 0.04 75);
    --medium: oklch(52% 0.14 255);  --medium-bg: oklch(96% 0.02 255);
    --low: oklch(50% 0.16 295);     --low-bg: oklch(96% 0.025 295);
    --info: oklch(48% 0.02 260);    --info-bg: oklch(96% 0.006 260);
    --pass: oklch(50% 0.13 150);    --pass-bg: oklch(96% 0.04 150);
    --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html { overflow-x: clip; }
  body { margin: 0; overflow-x: clip; background: var(--paper-2); color: var(--ink); font: 15px/1.6 var(--sans); -webkit-font-smoothing: antialiased; }
  p, h1, h2, h3 { margin: 0; }
  h1, h2, h3 { text-wrap: balance; }
  a { color: inherit; text-decoration: none; }
  code { font-family: var(--mono); font-size: 0.86em; padding: 0.1em 0.35em; border-radius: 5px; background: var(--paper-3); overflow-wrap: anywhere; }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 6px; }
  .i { width: 1em; height: 1em; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

  .wrap { max-width: 920px; margin: 0 auto; padding: 32px 20px 64px; }

  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px; letter-spacing: -0.01em; }
  .brand .i { width: 20px; height: 20px; color: var(--brand); }
  .brand span { font-weight: 500; color: var(--ink-3); }
  .title { margin-top: 20px; }
  h1 { font-size: clamp(26px, 4vw, 34px); line-height: 1.15; letter-spacing: -0.03em; font-weight: 700; overflow-wrap: anywhere; }
  .sub { margin-top: 4px; color: var(--ink-3); font-size: 14px; }

  .panel { margin-top: 24px; background: var(--paper); border: 1px solid var(--rule); border-radius: 16px; overflow: hidden; }
  .verdict { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 32px; padding: 22px 24px; }
  .verdict__main { min-width: 0; }
  .status { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; font-weight: 600; font-size: 14px; }
  .status .i { stroke-width: 2.6; }
  .verdict__sub { margin-top: 8px; color: var(--ink-2); }
  .score { width: 200px; max-width: 100%; }
  .score__n { color: var(--ink-3); font-size: 14px; }
  .score__n b { color: var(--ink); font-size: 30px; font-weight: 700; letter-spacing: -0.03em; margin-right: 2px; }
  .meter { margin-top: 6px; height: 6px; border-radius: 999px; background: var(--paper-3); overflow: hidden; }
  .meter__fill { display: block; height: 100%; border-radius: inherit; background: currentColor; }

  .sums { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); border-top: 1px solid var(--rule); }
  .sum { padding: 14px 16px; border-right: 1px solid var(--rule); }
  .sum:last-child { border-right: 0; }
  a.sum:hover { background: var(--paper-2); }
  .sum__n { display: block; font-size: 26px; font-weight: 700; line-height: 1.1; letter-spacing: -0.02em; }
  .sum__n.is-zero { color: var(--ink-3); }
  .sum__l { font-size: 13px; color: var(--ink-2); }

  .t-blocker { color: var(--blocker); } .t-high { color: var(--high); } .t-medium { color: var(--medium); }
  .t-low { color: var(--low); } .t-info { color: var(--info); } .t-pass { color: var(--pass); }
  .status.t-blocker, .chip.t-blocker { background: var(--blocker-bg); }
  .status.t-high, .chip.t-high { background: var(--high-bg); }
  .status.t-pass { background: var(--pass-bg); }
  .chip.t-medium { background: var(--medium-bg); } .chip.t-low { background: var(--low-bg); } .chip.t-info { background: var(--info-bg); }

  .hint { display: flex; align-items: baseline; gap: 8px; margin-top: 16px; padding: 10px 14px; border-radius: 10px; background: var(--paper); border: 1px solid var(--rule); font-size: 14px; color: var(--ink-2); }
  .hint .i { color: var(--brand); transform: translateY(2px); }

  .group { margin-top: 40px; }
  .group__head { margin-bottom: 14px; }
  .group__head h2 { font-size: 20px; letter-spacing: -0.02em; font-weight: 700; }
  .group__head p { margin-top: 2px; font-size: 14px; color: var(--ink-3); }
  .count { display: inline-block; vertical-align: 2px; margin-left: 4px; padding: 1px 9px; border-radius: 999px; background: var(--paper-3); color: var(--ink-2); font-size: 13px; font-weight: 600; letter-spacing: 0; }

  .issue { background: var(--paper); border: 1px solid var(--rule); border-radius: 14px; padding: 18px 20px; break-inside: avoid; }
  .issue + .issue { margin-top: 10px; }
  .issue__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
  .chip { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .issue__gl { font-family: var(--mono); font-size: 12px; color: var(--ink-2); }
  .tag { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border: 1px solid var(--rule); border-radius: 999px; font-size: 12px; color: var(--ink-2); white-space: nowrap; }
  .tag--fix { color: var(--brand); border-color: currentColor; }
  .issue__t { margin-top: 10px; font-size: 16px; line-height: 1.35; font-weight: 600; letter-spacing: -0.01em; }
  .issue__no { color: var(--ink-3); font-weight: 500; }
  .issue__loc { margin-top: 4px; font-size: 13px; }
  .issue__d { margin-top: 8px; color: var(--ink-2); font-size: 14px; }
  .fix { margin-top: 12px; padding: 10px 14px; border-radius: 10px; background: var(--pass-bg); }
  .fix__l { font-size: 12px; font-weight: 600; color: var(--pass); }
  .fix__t { font-size: 14px; color: var(--ink); overflow-wrap: anywhere; }

  .passed { list-style: none; margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 24px; background: var(--paper); border: 1px solid var(--rule); border-radius: 14px; padding: 10px 20px; }
  .passed li { display: flex; align-items: flex-start; gap: 8px; padding: 6px 0; font-size: 14px; color: var(--ink-2); }
  .passed li .i { margin-top: 4px; color: var(--pass); stroke-width: 2.6; }

  .manual { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .manual__col { background: var(--paper); border: 1px solid var(--rule); border-radius: 14px; padding: 16px 20px; }
  .manual__h { font-weight: 600; margin-bottom: 6px; }
  .todo { display: flex; align-items: flex-start; gap: 10px; padding: 6px 0; font-size: 14px; color: var(--ink-2); cursor: pointer; }
  .todo input { margin: 3px 0 0; width: 16px; height: 16px; accent-color: var(--brand); flex: none; }
  .todo input:checked + span { color: var(--ink-3); text-decoration: line-through; }

  .empty { display: flex; align-items: center; gap: 8px; margin-top: 16px; padding: 14px 18px; border-radius: 12px; background: var(--pass-bg); color: var(--pass); font-weight: 600; }

  footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--rule); font-size: 13px; color: var(--ink-3); }

  @media (max-width: 680px) {
    .wrap { padding: 24px 14px 48px; }
    .verdict { padding: 18px; }
    .score { width: 100%; }
    .sums { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sum { border-bottom: 1px solid var(--rule); }
    .sum:nth-child(2n) { border-right: 0; }
    .sum:last-child { grid-column: 1 / -1; border-bottom: 0; }
    .issue { padding: 16px; }
    .passed, .manual { grid-template-columns: minmax(0, 1fr); }
  }
  @media print {
    body { background: var(--paper); }
    .wrap { padding: 0; max-width: none; }
    a.sum:hover { background: none; }
    .group { break-before: auto; }
  }
</style>
</head>
<body>
<main class="wrap">
  <p class="brand">${icon("shield")}Review Ready <span>${source === "cli" ? "CLI scan" : "Full audit"}</span></p>
  <div class="title">
    <h1>${project}</h1>
    <p class="sub">${stack}${scannedStr ? ` · Scanned ${escapeHtml(scannedStr)}` : ""}</p>
  </div>

  <div class="panel">
    <div class="verdict">
      <div class="verdict__main">
        <p class="status t-${verdict.tone}">${icon(verdict.icon)}${verdict.text}</p>
        <p class="verdict__sub">${escapeHtml(verdict.sub)}</p>
      </div>
      ${scoreBlock}
    </div>
    <nav class="sums" aria-label="Findings by severity">${summary}</nav>
  </div>
  ${fixHint}
  ${empty}
  ${sections}
  ${passedBlock}
  ${manualBlock}

  <footer>${scope} Policies current to ${POLICIES_AS_OF}. Generated by Review Ready${version}.</footer>
</main>
</body>
</html>`;
}

function writeHtmlReport(result, outDir, opts) {
  const html = buildReport(result, opts);
  const outPath = path.join(outDir || process.cwd(), "review-ready-report.html");
  fs.writeFileSync(outPath, html, "utf8");
  return outPath;
}

module.exports = { buildReport, writeHtmlReport, scoreColor, POLICIES_AS_OF };
