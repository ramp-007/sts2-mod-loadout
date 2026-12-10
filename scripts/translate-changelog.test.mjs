import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as translator from './translate-changelog.mjs';
import { parseLatestReleasedEntry, sectionBodyFor, run, LOCALES } from './translate-changelog.mjs';

const SAMPLE = `# Changelog

## [Unreleased]

### Added
- WIP, not released.

## [1.7.1] - 2026-06-03

### Added
- A player-facing thing.

## [1.7.0] - 2026-06-02

### Fixed
- Older fix.
`;

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'tc-test-'));
  mkdirSync(join(dir, 'src', 'i18n', 'changelog'), { recursive: true });
  writeFileSync(join(dir, 'CHANGELOG.md'), SAMPLE, 'utf8');
  for (const { key } of LOCALES) {
    writeFileSync(join(dir, 'src', 'i18n', 'changelog', `${key}.json`), '{}\n', 'utf8');
  }
  return dir;
}

const silent = { warn() {}, log() {}, error() {} };

test('parseLatestReleasedEntry picks the newest non-Unreleased entry', () => {
  const e = parseLatestReleasedEntry(SAMPLE);
  assert.equal(e.version, '1.7.1');
  assert.match(e.body, /A player-facing thing/);
  assert.doesNotMatch(e.body, /WIP, not released/);
});

test('sectionBodyFor returns a specific version body', () => {
  assert.match(sectionBodyFor(SAMPLE, '1.7.0'), /Older fix/);
});

test('run writes a translated body for every locale and merges, not overwrites', async () => {
  const dir = makeRepo();
  // Pre-seed an older version to prove it survives the merge.
  writeFileSync(join(dir, 'src/i18n/changelog/zh-Hans.json'), JSON.stringify({ '1.7.0': '旧版' }) + '\n');
  const translateFn = async (body, name) => `[${name}] ${body}`;
  const res = await run({ translateFn, rootDir: dir, log: silent });
  assert.equal(res.version, '1.7.1');
  assert.deepEqual(res.written.sort(), ['zh-Hans']);
  const zh = JSON.parse(readFileSync(join(dir, 'src/i18n/changelog/zh-Hans.json'), 'utf8'));
  assert.match(zh['1.7.1'], /\[Simplified Chinese\] /);
  assert.equal(zh['1.7.0'], '旧版'); // merge preserved the old version
});

test('run is idempotent — skips a version already present unless force', async () => {
  const dir = makeRepo();
  const translateFn = async (body, name) => `[${name}] ${body}`;
  await run({ translateFn, rootDir: dir, log: silent });
  const second = await run({ translateFn, rootDir: dir, log: silent });
  assert.deepEqual(second.skipped.sort(), ['zh-Hans']);
  assert.deepEqual(second.written, []);
  const forced = await run({ translateFn, rootDir: dir, force: true, log: silent });
  assert.deepEqual(forced.written.sort(), ['zh-Hans']);
});

test('default translator is configured for OpenAI', () => {
  assert.equal(translator.API_KEY_ENV, 'OPENAI_API_KEY');
  assert.match(translator.DEFAULT_MODEL, /^gpt-/);
});

test('run is non-blocking when OPENAI_API_KEY is absent (default translator)', async () => {
  const dir = makeRepo();
  const prev = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const res = await run({ rootDir: dir, log: silent }); // default real translator
    assert.deepEqual(res, { version: null, written: [], skipped: [] });
    // No file was modified.
    assert.equal(readFileSync(join(dir, 'src/i18n/changelog/zh-Hans.json'), 'utf8').trim(), '{}');
  } finally {
    if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
  }
});

test('run requireComplete rejects when OPENAI_API_KEY is absent and translations are missing', async () => {
  const dir = makeRepo();
  const prev = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    await assert.rejects(
      run({ rootDir: dir, requireComplete: true, log: silent }),
      /OPENAI_API_KEY.*missing changelog translations.*1\.7\.1.*zh-Hans/,
    );
  } finally {
    if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
  }
});

test('run requireComplete succeeds without OPENAI_API_KEY when every locale already has the version', async () => {
  const dir = makeRepo();
  for (const { key } of LOCALES) {
    writeFileSync(
      join(dir, 'src', 'i18n', 'changelog', `${key}.json`),
      JSON.stringify({ '1.7.1': `[${key}] translated` }) + '\n',
      'utf8',
    );
  }
  const prev = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const res = await run({ rootDir: dir, requireComplete: true, log: silent });
    assert.equal(res.version, '1.7.1');
    assert.deepEqual(res.written, []);
    assert.deepEqual(res.skipped.sort(), ['zh-Hans']);
  } finally {
    if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
  }
});

test('run leaves a failed locale without the new version instead of throwing', async () => {
  const dir = makeRepo();
  const translateFn = async () => {
    throw new Error('boom');
  };
  const res = await run({ translateFn, rootDir: dir, log: silent });
  assert.deepEqual(res.written, []);
  assert.equal(existsSync(join(dir, 'src/i18n/changelog/zh-Hans.json')), true);
  const zh = JSON.parse(readFileSync(join(dir, 'src/i18n/changelog/zh-Hans.json'), 'utf8'));
  assert.equal(zh['1.7.1'], undefined);
});

test('run requireComplete rejects a failed locale instead of leaving English fallback', async () => {
  const dir = makeRepo();
  const translateFn = async () => {
    throw new Error('boom');
  };
  await assert.rejects(
    run({ translateFn, rootDir: dir, requireComplete: true, log: silent }),
    /zh-Hans failed \(boom\)/,
  );
});
