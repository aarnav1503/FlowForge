import { PrismaClient } from "@prisma/client";
import { getApiEnv } from "../env";
import { rotateWebhookSecrets } from "../triggers/rotate-webhook-secrets";

interface CliArgs {
  dryRun: boolean;
  verifyOnly: boolean;
  batchSize: number;
  targetKeyVersion?: number;
}

function parseArgs(argv: string[]): CliArgs {
  let dryRun = false;
  let verifyOnly = false;
  let batchSize = 50;
  let targetKeyVersion: number | undefined;

  for (const arg of argv) {
    if (arg === "--") {
      // pnpm 10 forwards the `--` separator into script argv.
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--verify-only") {
      verifyOnly = true;
      dryRun = true;
    } else if (arg.startsWith("--batch-size=")) {
      const n = Number(arg.slice("--batch-size=".length));
      if (!Number.isInteger(n) || n < 1 || n > 500) {
        throw new Error("--batch-size must be an integer between 1 and 500.");
      }
      batchSize = n;
    } else if (arg.startsWith("--target-key-version=")) {
      const v = Number(arg.slice("--target-key-version=".length));
      if (!Number.isInteger(v) || v < 1) {
        throw new Error("--target-key-version must be a positive integer.");
      }
      targetKeyVersion = v;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { dryRun, verifyOnly, batchSize, targetKeyVersion };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const env = getApiEnv();

  if (env.ENCRYPTION_KEY_IS_EPHEMERAL) {
    console.error(
      "ERROR: CREDENTIAL_ENCRYPTION_KEY is not configured in environment. Refusing to rotate with an ephemeral key.",
    );
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  try {
    const report = await rotateWebhookSecrets({
      prisma,
      primaryKey: env.CREDENTIAL_ENCRYPTION_KEY,
      previousKeys: env.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS_LIST,
      targetKeyVersion: args.targetKeyVersion,
      batchSize: args.batchSize,
      dryRun: args.dryRun,
    });

    console.log(JSON.stringify({ verifyOnly: args.verifyOnly, ...report }, null, 2));

    if (report.failed.length > 0) {
      process.exitCode = 1;
    } else if (args.verifyOnly && report.requiresMigration > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(
    `Rotation CLI error: ${err instanceof Error ? err.message : "unexpected error"}`,
  );
  process.exit(1);
});
