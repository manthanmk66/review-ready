#!/usr/bin/env node
/**
 * Review Ready — HTML report generator.
 *
 * Turns aggregated scan findings (JSON) into a self-contained HTML report.
 * The markup lives in packages/cli/src/report-html.js, shared with the CLI's
 * --html output, so both reports look the same. Zero npm dependencies; all
 * CSS and icons are inline, so the file opens offline.
 *
 * Usage:
 *   node render-report.js <findings.json> [outputDir]
 *
 * findings.json shape:
 * {
 *   "project": "Acme",
 *   "stack": "Expo SDK 54 / React Native 0.81",
 *   "scannedAt": "2026-06-14T10:00:00Z",   // optional, defaults to now
 *   "issues": [
 *     {
 *       "severity": "BLOCKER|HIGH|MEDIUM|LOW|INFO",
 *       "store": "apple|google|both",
 *       "guideline": "Apple 5.1.1 — Data Collection and Storage",
 *       "file": "app.json",                 // optional
 *       "line": 15,                          // optional
 *       "title": "Missing NSCameraUsageDescription",
 *       "description": "expo-camera is installed but ...",
 *       "fix": "Add to ios.infoPlist: ...",  // optional
 *       "auto_fixable": true                 // optional
 *     }
 *   ],
 *   "passed": ["PrivacyInfo.xcprivacy present", "Target SDK 35", ...], // optional
 *   "score": 72        // optional 0–100; computed from the severities when absent
 * }
 *
 * Output: writes <outputDir>/review-ready-report.html and prints the path.
 */

const fs = require("fs");
const path = require("path");

// The renderer is shared with the CLI and ships in the same repo.
function loadRenderer() {
  try {
    return {
      buildReport: require("../packages/cli/src/report-html").buildReport,
      computeScore: require("../packages/cli/src/score").computeScore,
    };
  } catch (e) {
    console.error(
      "Review Ready's report renderer is missing (packages/cli/src). Reinstall the plugin from " +
        "https://github.com/manthanmk66/review-ready, or run `npx review-ready-cli --html` instead.\n" + e.message
    );
    process.exit(1);
  }
}

const SEVERITIES = ["BLOCKER", "HIGH", "MEDIUM", "LOW", "INFO"];

function loadFindings(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("findings JSON must be an object");
  data.issues = Array.isArray(data.issues) ? data.issues.filter((i) => i && typeof i === "object") : [];
  data.passed = Array.isArray(data.passed)
    ? data.passed
        .map((p) => (p && typeof p === "object" ? p.title || p.name || p.check : p))
        .filter((p) => p != null && typeof p !== "object" && String(p).trim())
        .map((p) => String(p).trim())
    : [];
  return data;
}

function pluginVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", ".claude-plugin", "plugin.json"), "utf8")).version;
  } catch {
    return undefined;
  }
}

function main() {
  const findingsPath = process.argv[2];
  const outDir = process.argv[3] || process.cwd();
  if (!findingsPath) {
    console.error("Usage: node render-report.js <findings.json> [outputDir]");
    process.exit(2);
  }
  let data;
  try {
    data = loadFindings(findingsPath);
  } catch (e) {
    console.error("Failed to read findings JSON:", e.message);
    process.exit(1);
  }
  const { buildReport, computeScore } = loadRenderer();
  if (!Number.isFinite(data.score)) {
    const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
    for (const i of data.issues) {
      const sev = String(i.severity || "").toUpperCase();
      counts[SEVERITIES.includes(sev) ? sev : "INFO"]++;
    }
    data.score = computeScore(counts);
  }
  const html = buildReport(data, { source: "plugin", version: pluginVersion() });
  const outPath = path.join(outDir, "review-ready-report.html");
  fs.writeFileSync(outPath, html, "utf8");
  // Print only the path on stdout so callers can capture it for `open`.
  console.log(outPath);
}

main();
