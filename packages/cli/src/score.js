"use strict";

/** 0–100 readiness score. Dependency-free so the plugin's report script can use it without loading the scanner. */

const SCORE_WEIGHT = { BLOCKER: 25, HIGH: 10, MEDIUM: 4, LOW: 1, INFO: 0 };

function computeScore(counts) {
  let penalty = 0;
  for (const sev of Object.keys(SCORE_WEIGHT)) penalty += (counts[sev] || 0) * SCORE_WEIGHT[sev];
  return Math.max(0, Math.min(100, 100 - penalty));
}

module.exports = { SCORE_WEIGHT, computeScore };
