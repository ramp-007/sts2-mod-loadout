#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

const FEATURES = {
  'launch-health': [
    ['npm', ['run', 'qa:static']],
    ['cargo', ['test', '--manifest-path=src-tauri/Cargo.toml', 'launch_diagnostics']],
    ['npx', ['vitest', 'run', 'src/components/LaunchHealthModal.test.tsx', 'src/components/LaunchSpinner.test.tsx']],
  ],
  'mod-library': [
    ['npm', ['run', 'qa:static']],
    ['cargo', ['test', '--manifest-path=src-tauri/Cargo.toml', '--test', 'qa_scenarios']],
    ['cargo', ['test', '--manifest-path=src-tauri/Cargo.toml', 'mods::dependencies']],
    ['npx', ['vitest', 'run', 'src/views/Mods.test.tsx', 'src/components/LibraryTable.test.tsx', 'src/components/LibraryRow.test.tsx', 'src/components/DependencyGraphModal.test.tsx', 'src/lib/dependencyGraph.test.ts']],
  ],
  modpacks: [
    ['npm', ['run', 'qa:static']],
    ['cargo', ['test', '--manifest-path=src-tauri/Cargo.toml', 'profiles::']],
    ['npx', ['vitest', 'run', 'src/views/Profiles.test.tsx', 'src/components/ModpackDetail.test.tsx']],
  ],
  'updates-and-sources': [
    ['npm', ['run', 'qa:static']],
    ['cargo', ['test', '--manifest-path=src-tauri/Cargo.toml', '--features', 'qa-cassette', '--test', 'qa_cassette']],
    ['npx', ['vitest', 'run', 'src/components/SourceEditor.test.tsx', 'src/components/UpdatePlanSheet.test.tsx']],
  ],
};

function sanitizeRunId(raw) {
  const cleaned = String(raw || 'default').replace(/[^a-zA-Z0-9._-]/g, '-');
  return cleaned || 'default';
}

function workDirFor(runId) {
  return path.join(os.tmpdir(), `sts2mm-verify-${runId}`);
}

function evidenceDirFor(runId) {
  return path.join(os.tmpdir(), 'sts2mm-verify-evidence', runId);
}

function commandExists(cmd) {
  const whichCmd = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(whichCmd, [cmd], { encoding: 'utf8' });
  return res.status === 0;
}

function runDoctor() {
  const staticCheck = spawnSync('node', ['scripts/check-static.mjs'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const fixturesDir = path.join(REPO_ROOT, 'qa', 'fixtures');
  const releaseInfoPath = path.join(fixturesDir, 'game', 'release_info.json');
  const nodeVersion = process.version;
  const cargoRes = spawnSync('cargo', ['--version'], { encoding: 'utf8' });
  const tauriDriverAvailable = commandExists('tauri-driver');
  const webdriverNote =
    process.platform === 'darwin'
      ? 'macOS は tauri-driver 非対応（Windows/Linux CI または隔離カセット統合テストを使用）'
      : tauriDriverAvailable
        ? 'tauri-driver 利用可能'
        : 'tauri-driver 未導入';

  const report = {
    ok: staticCheck.status === 0 && cargoRes.status === 0 && fs.existsSync(releaseInfoPath),
    repoRoot: REPO_ROOT,
    platform: process.platform,
    nodeVersion,
    cargoVersion: cargoRes.status === 0 ? cargoRes.stdout.trim() : null,
    staticChecksOk: staticCheck.status === 0,
    staticChecksOutput: (staticCheck.stdout || staticCheck.stderr || '').trim(),
    fixturesPresent: fs.existsSync(fixturesDir) && fs.existsSync(releaseInfoPath),
    webdriver: {
      supportedOnPlatform: process.platform !== 'darwin',
      tauriDriverAvailable,
      note: webdriverNote,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

function runSeed(runId) {
  const workDir = workDirFor(runId);
  const gameDir = path.join(workDir, 'game');
  const modsDir = path.join(gameDir, 'mods');
  const disabledDir = path.join(gameDir, 'mods_disabled');
  const configDir = path.join(workDir, 'config');
  const cacheDir = path.join(workDir, 'cache');

  fs.mkdirSync(modsDir, { recursive: true });
  fs.mkdirSync(disabledDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const fixtureReleaseInfo = path.join(REPO_ROOT, 'qa', 'fixtures', 'game', 'release_info.json');
  fs.copyFileSync(fixtureReleaseInfo, path.join(gameDir, 'release_info.json'));

  const envPayload = {
    runId,
    workDir,
    evidenceDir: evidenceDirFor(runId),
    env: {
      STS2_FIXTURE_GAME_PATH: gameDir,
      STS2_CONFIG_DIR: configDir,
      STS2_CACHE_DIR: cacheDir,
      STS2_CASSETTE_DIR: path.join(REPO_ROOT, 'qa', 'fixtures'),
    },
  };
  console.log(JSON.stringify(envPayload, null, 2));
}

function runVerify(feature, runId) {
  const steps = FEATURES[feature];
  if (!steps) {
    console.error(`不明な feature: ${feature}（候補: ${Object.keys(FEATURES).join(', ')}）`);
    process.exitCode = 2;
    return;
  }

  const workDir = workDirFor(runId);
  const gameDir = path.join(workDir, 'game');
  if (!fs.existsSync(path.join(gameDir, 'release_info.json'))) {
    runSeed(runId);
  }

  const evDir = evidenceDirFor(runId);
  fs.mkdirSync(evDir, { recursive: true });

  const isolatedEnv = {
    ...process.env,
    STS2_FIXTURE_GAME_PATH: gameDir,
    STS2_CONFIG_DIR: path.join(workDir, 'config'),
    STS2_CACHE_DIR: path.join(workDir, 'cache'),
    STS2_CASSETTE_DIR: path.join(REPO_ROOT, 'qa', 'fixtures'),
  };

  const results = [];
  let allPassed = true;

  for (const [cmd, args] of steps) {
    const started = Date.now();
    const res = spawnSync(cmd, args, {
      cwd: REPO_ROOT,
      env: isolatedEnv,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    const durationMs = Date.now() - started;
    const ok = res.status === 0;
    if (!ok) allPassed = false;
    results.push({
      command: [cmd, ...args].join(' '),
      exitCode: res.status ?? 1,
      durationMs,
      ok,
      stdoutTail: (res.stdout || '').trim().split(/\r?\n/).slice(-25).join('\n'),
      stderrTail: (res.stderr || '').trim().split(/\r?\n/).slice(-25).join('\n'),
    });
  }

  const proofPath = path.join(evDir, `${feature}.json`);
  const proof = {
    runId,
    feature,
    platform: process.platform,
    timestamp: new Date().toISOString(),
    isolatedEnv: {
      STS2_FIXTURE_GAME_PATH: isolatedEnv.STS2_FIXTURE_GAME_PATH,
      STS2_CONFIG_DIR: isolatedEnv.STS2_CONFIG_DIR,
      STS2_CACHE_DIR: isolatedEnv.STS2_CACHE_DIR,
      STS2_CASSETTE_DIR: isolatedEnv.STS2_CASSETTE_DIR,
    },
    ok: allPassed,
    results,
  };
  fs.writeFileSync(proofPath, JSON.stringify(proof, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ ok: allPassed, proofPath, stepCount: results.length }, null, 2));
  if (!allPassed) process.exitCode = 1;
}

function runCleanup(runId) {
  const workDir = workDirFor(runId);
  const evDir = evidenceDirFor(runId);
  if (fs.existsSync(workDir)) {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  console.log(
    JSON.stringify(
      {
        runId,
        workDirRemoved: !fs.existsSync(workDir),
        evidencePreserved: fs.existsSync(evDir),
        evidenceDir: evDir,
      },
      null,
      2,
    ),
  );
}

function parseArgs(argv) {
  const sub = argv[2];
  let runId = 'default';
  const positional = [];
  for (let i = 3; i < argv.length; i += 1) {
    if (argv[i] === '--run-id' && i + 1 < argv.length) {
      runId = argv[i + 1];
      i += 1;
    } else {
      positional.push(argv[i]);
    }
  }
  return { sub, positional, runId: sanitizeRunId(runId) };
}

const { sub, positional, runId } = parseArgs(process.argv);
if (sub === 'doctor') {
  runDoctor();
} else if (sub === 'seed') {
  runSeed(sanitizeRunId(positional[0] || runId));
} else if (sub === 'verify') {
  runVerify(positional[0] || '', runId);
} else if (sub === 'cleanup') {
  runCleanup(sanitizeRunId(positional[0] || runId));
} else {
  console.error('使い方: verify-env.mjs <doctor|seed <run-id>|verify <feature> [--run-id <id>]|cleanup <run-id>>');
  process.exitCode = 64;
}
