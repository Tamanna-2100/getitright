#!/usr/bin/env node
require('dotenv').config({ path: '.env.local', override: true });

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const schedulePath = path.join(__dirname, '..', 'config', 'ingestion-schedule.json');
const statePath = path.join(__dirname, '..', 'data', 'ingestion-state.json');

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    all: argv.includes('--all')
  };
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function isDue({ job, lastRunAt, nowMs, forceAll }) {
  if (forceAll) {
    return true;
  }

  if (!lastRunAt) {
    return true;
  }

  const elapsedMs = nowMs - new Date(lastRunAt).getTime();
  const intervalMs = Number(job.intervalHours || 24) * 60 * 60 * 1000;
  return elapsedMs >= intervalMs;
}

function buildHarvesterArgs(job, defaults) {
  const args = [path.join('scripts', 'harvester.js')];
  const sources = Array.isArray(job.sources) ? job.sources : [];
  const target = job.target || defaults.target || 'postgres';
  const limit = Number(job.limit || defaults.limit || 200);
  const noDelay = job.noDelay !== undefined ? job.noDelay : Boolean(defaults.noDelay);

  if (sources.length > 0) {
    args.push(`--sources=${sources.join(',')}`);
  }
  args.push(`--target=${target}`);
  args.push(`--limit=${limit}`);
  if (noDelay) {
    args.push('--no-delay');
  }

  return args;
}

function runJob(job, defaults) {
  const start = Date.now();
  const args = buildHarvesterArgs(job, defaults);
  const result = spawnSync(process.execPath, args, {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit',
    env: process.env
  });

  return {
    ok: result.status === 0,
    durationMs: Date.now() - start,
    exitCode: result.status
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const schedule = readJson(schedulePath, null);

  if (!schedule || !Array.isArray(schedule.jobs)) {
    throw new Error(`Invalid schedule file at ${schedulePath}`);
  }

  const state = readJson(statePath, { jobs: {} });
  const now = new Date();
  const nowMs = now.getTime();
  const defaults = schedule.defaults || {};

  const dueJobs = schedule.jobs.filter((job) => {
    if (!job.enabled) {
      return false;
    }
    const lastRunAt = state.jobs?.[job.id]?.lastRunAt;
    return isDue({ job, lastRunAt, nowMs, forceAll: options.all });
  });

  if (dueJobs.length === 0) {
    console.log('No ingestion jobs are due.');
    return;
  }

  if (options.dryRun) {
    console.log(JSON.stringify({ dueJobs: dueJobs.map((job) => job.id) }, null, 2));
    return;
  }

  let failures = 0;
  for (const job of dueJobs) {
    console.log(`Running scheduled job: ${job.id}`);
    const result = runJob(job, defaults);

    state.jobs[job.id] = {
      lastRunAt: new Date().toISOString(),
      lastStatus: result.ok ? 'succeeded' : 'failed',
      lastDurationMs: result.durationMs,
      lastExitCode: result.exitCode
    };

    if (!result.ok) {
      failures += 1;
      console.error(`Job failed: ${job.id}`);
    }
  }

  writeJson(statePath, state);

  if (failures > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});