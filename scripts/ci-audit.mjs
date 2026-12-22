#!/usr/bin/env node
/* global console, process */
import { spawnSync } from "node:child_process";

/**
 * Explicit, temporary high-severity production dependency audit exceptions.
 *
 * Policy:
 * - Zero critical advisories are permitted.
 * - Any high-severity advisory NOT listed below FAILS CI immediately.
 * - Every exception requires an advisory ID, affected package, rationale, and target.
 * - Moderate/low advisories are reported visibly without hiding output.
 */
const HIGH_SEVERITY_EXCEPTIONS = [
  {
    id: "GHSA-mrhx-c7xc-m3w5",
    module: "zod",
    rationale:
      "Direct dependency zod@3.25.76 is the latest 3.x release; patch requires major upgrade to zod >=4.6.6, which breaks _def schema introspection in packages/node-sdk/src/manifest.ts and 26 files. Mitigated at runtime by 2 MB JSON / 1 MB webhook body caps and workflow graph limits.",
    target: "FlowForge v1.1.0 (dedicated Zod 4 migration)",
  },
  {
    id: "GHSA-ggr8-5vv4-36mx",
    module: "deepmerge-ts",
    rationale:
      "Transitive CLI/config-time dependency via @prisma/config@6.19.3 (deepmerge-ts@7.1.5). Not imported at runtime by @prisma/client queries; patch requires major deepmerge-ts >=8.0.0. Prisma 6.19.3 is the latest 6.x release.",
    target: "FlowForge v1.1.0 (dedicated Prisma 7 migration)",
  },
];

const exceptionById = new Map(HIGH_SEVERITY_EXCEPTIONS.map((e) => [e.id, e]));

const isWin = process.platform === "win32";
const pnpmBin = isWin ? "pnpm.cmd" : "pnpm";
const corepackBin = isWin ? "corepack.cmd" : "corepack";

const result = spawnSync(pnpmBin, ["audit", "--prod", "--json"], {
  encoding: "utf8",
  maxBuffer: 20 * 1024 * 1024,
  shell: isWin,
});

// Fallback for environments where pnpm is invoked through corepack rather than directly on PATH.
const auditRun =
  result.error || !(result.stdout || "").trim()
    ? spawnSync(corepackBin, ["pnpm", "audit", "--prod", "--json"], {
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
        shell: isWin,
      })
    : result;

const rawOut = (auditRun.stdout || "").trim();
if (!rawOut) {
  console.error("ERROR: `pnpm audit --prod --json` returned empty output.");
  if (auditRun.stderr) console.error(auditRun.stderr.trim());
  process.exit(1);
}

let report;
try {
  report = JSON.parse(rawOut);
} catch {
  console.error("ERROR: Failed to parse JSON output from `pnpm audit --prod --json`.");
  console.error(rawOut.slice(0, 1000));
  process.exit(1);
}

const counts = report.metadata?.vulnerabilities ?? {};
const advisories = Object.values(report.advisories ?? {});

console.log(
  `Production dependency audit totals: critical=${counts.critical ?? 0}, high=${counts.high ?? 0}, moderate=${counts.moderate ?? 0}, low=${counts.low ?? 0}, info=${counts.info ?? 0}`,
);

const unexpectedCriticalOrHigh = [];
const matchedExceptions = new Set();
const nonBlocking = [];

for (const adv of advisories) {
  const severity = String(adv.severity || "").toLowerCase();
  const id = String(adv.github_advisory_id || adv.id || "UNKNOWN");
  const mod = String(adv.module_name || "unknown");

  if (severity === "critical") {
    unexpectedCriticalOrHigh.push(adv);
    continue;
  }

  if (severity === "high") {
    const exception = exceptionById.get(id);
    if (exception && exception.module === mod) {
      matchedExceptions.add(id);
      console.warn(
        `[EXCEPTION][HIGH] ${id} (${mod}, patch ${adv.patched_versions}): ${exception.rationale} [target: ${exception.target}]`,
      );
    } else {
      unexpectedCriticalOrHigh.push(adv);
    }
    continue;
  }

  nonBlocking.push(adv);
}

for (const adv of nonBlocking) {
  const id = String(adv.github_advisory_id || adv.id || "UNKNOWN");
  console.log(
    `[ADVISORY][${String(adv.severity).toUpperCase()}] ${id} (${adv.module_name}, patch ${adv.patched_versions}): ${adv.title}`,
  );
}

for (const exc of HIGH_SEVERITY_EXCEPTIONS) {
  if (!matchedExceptions.has(exc.id)) {
    console.warn(
      `[STALE EXCEPTION] ${exc.id} (${exc.module}) is no longer reported by pnpm audit; remove it from scripts/ci-audit.mjs.`,
    );
  }
}

if (unexpectedCriticalOrHigh.length > 0) {
  console.error(
    `\nERROR: ${unexpectedCriticalOrHigh.length} unapproved critical/high production advisory(ies) found:`,
  );
  for (const adv of unexpectedCriticalOrHigh) {
    console.error(
      `  - [${String(adv.severity).toUpperCase()}] ${adv.github_advisory_id || adv.id} (${adv.module_name}): ${adv.title} (patch ${adv.patched_versions})`,
    );
  }
  process.exit(1);
}

console.log(
  `\nAudit policy check passed: 0 critical, 0 unapproved high (${matchedExceptions.size} documented exception(s), ${nonBlocking.length} moderate/low advisory(ies)).`,
);
