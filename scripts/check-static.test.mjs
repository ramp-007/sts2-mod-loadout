import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runStaticChecks } from './check-static.mjs';

function makeFixtureRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sts2mm-static-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function cleanFiles() {
  return {
    'src/styles.css': 'body { color: #fff; }\n',
    'src/hooks/useTauri.ts': [
      "import { invoke } from '@tauri-apps/api/core';",
      "export async function ping() { return invoke('ping_cmd'); }",
    ].join('\n'),
    'src-tauri/src/lib.rs': [
      'pub fn run() {',
      '  tauri::Builder::default().invoke_handler(tauri::generate_handler![',
      '    game::ping_cmd,',
      '  ]);',
      '}',
    ].join('\n'),
    'src/App.tsx': [
      "import { ping } from './hooks/useTauri';",
      '// invoke(\'comment_only\') and console.log("ignored")',
      'export function App() { return ping(); }',
    ].join('\n'),
  };
}

test('passes when all static architecture rules hold', () => {
  const dir = makeFixtureRepo(cleanFiles());
  try {
    const res = runStaticChecks(dir);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects direct @tauri-apps/api/core invoke outside useTauri.ts', () => {
  const files = cleanFiles();
  files['src/views/Home.tsx'] = [
    "import { invoke } from '@tauri-apps/api/core';",
    "export function load() { return invoke<string>('ping_cmd'); }",
  ].join('\n');
  const dir = makeFixtureRepo(files);
  try {
    const res = runStaticChecks(dir);
    assert.equal(res.ok, false);
    assert.equal(res.violations.filter((v) => v.rule === 'tauri-boundary').length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects console.log in production source while ignoring tests', () => {
  const files = cleanFiles();
  files['src/views/Mods.tsx'] = 'export function debug() { console.log("leak"); }\n';
  files['src/views/Mods.test.tsx'] = 'console.log("allowed in tests");\n';
  const dir = makeFixtureRepo(files);
  try {
    const res = runStaticChecks(dir);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].rule, 'no-console-log');
    assert.equal(res.violations[0].file, 'src/views/Mods.tsx');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects extra CSS files outside src/styles.css', () => {
  const files = cleanFiles();
  files['src/components/Card.module.css'] = '.card { padding: 4px; }\n';
  const dir = makeFixtureRepo(files);
  try {
    const res = runStaticChecks(dir);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].rule, 'single-css');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects Tauri command invoked in useTauri.ts missing from lib.rs', () => {
  const files = cleanFiles();
  files['src/hooks/useTauri.ts'] += "\nexport async function ghost() { return invoke('missing_cmd'); }\n";
  const dir = makeFixtureRepo(files);
  try {
    const res = runStaticChecks(dir);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].rule, 'tauri-command-sync');
    assert.match(res.violations[0].message, /missing_cmd/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('passes on the real repository checkout', () => {
  const res = runStaticChecks(process.cwd());
  assert.equal(res.ok, true, JSON.stringify(res.violations, null, 2));
});
