import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function isProdSourceFile(relPosix) {
  if (!/\.(ts|tsx)$/.test(relPosix)) return false;
  if (/\.test\.(ts|tsx)$/.test(relPosix)) return false;
  if (relPosix.startsWith('src/__test__/')) return false;
  return true;
}

function stripCommentsForLine(line, inBlockComment) {
  let out = '';
  let i = 0;
  let block = inBlockComment;
  while (i < line.length) {
    if (block) {
      const end = line.indexOf('*/', i);
      if (end === -1) {
        return { code: out, inBlockComment: true };
      }
      block = false;
      i = end + 2;
      continue;
    }
    const ch = line[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < line.length) {
        const cur = line[i];
        out += cur;
        if (cur === '\\' && i + 1 < line.length) {
          out += line[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (cur === quote) break;
      }
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      break;
    }
    if (ch === '/' && line[i + 1] === '*') {
      block = true;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return { code: out, inBlockComment: block };
}

function findLineViolations(content, matcher) {
  const lines = content.split(/\r?\n/);
  const hits = [];
  let inBlockComment = false;
  for (let index = 0; index < lines.length; index += 1) {
    const stripped = stripCommentsForLine(lines[index], inBlockComment);
    inBlockComment = stripped.inBlockComment;
    if (matcher(stripped.code)) {
      hits.push(index + 1);
    }
  }
  return hits;
}

function extractRegisteredCommands(libRsContent) {
  const start = libRsContent.indexOf('tauri::generate_handler![');
  if (start === -1) return new Set();
  const end = libRsContent.indexOf('])', start);
  if (end === -1) return new Set();
  const block = libRsContent.slice(start, end);
  const commands = new Set();
  for (const rawLine of block.split(/\r?\n/)) {
    const clean = rawLine.replace(/\/\/.*$/, '').trim().replace(/,$/, '');
    if (!clean || clean.startsWith('tauri::')) continue;
    const parts = clean.split('::');
    const name = parts[parts.length - 1]?.trim();
    if (name) commands.add(name);
  }
  return commands;
}

export function runStaticChecks(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const files = walkFiles(srcDir).sort();
  const violations = [];

  for (const fullPath of files) {
    const relPosix = toPosix(path.relative(rootDir, fullPath));

    if (relPosix.endsWith('.css') && relPosix !== 'src/styles.css') {
      violations.push({
        rule: 'single-css',
        file: relPosix,
        line: 1,
        message: 'CSS は src/styles.css にまとめてください。',
      });
      continue;
    }

    if (!isProdSourceFile(relPosix)) continue;
    const content = fs.readFileSync(fullPath, 'utf8');

    if (relPosix !== 'src/hooks/useTauri.ts') {
      const tauriImportLines = findLineViolations(content, (code) =>
        /@tauri-apps\/api\/core/.test(code) || /\binvoke\s*(?:<[^>]+>)?\s*\(/.test(code),
      );
      for (const line of tauriImportLines) {
        violations.push({
          rule: 'tauri-boundary',
          file: relPosix,
          line,
          message: 'コンポーネントや context から invoke を直接呼ばず、src/hooks/useTauri.ts 経由に統一してください。',
        });
      }
    }

    const consoleLines = findLineViolations(content, (code) => /\bconsole\.log\s*\(/.test(code));
    for (const line of consoleLines) {
      violations.push({
        rule: 'no-console-log',
        file: relPosix,
        line,
        message: '本番コードの console.log は削除してください（診断ログは logFrontendError や warn/error を使用）。',
      });
    }
  }

  const useTauriPath = path.join(rootDir, 'src/hooks/useTauri.ts');
  const libRsPath = path.join(rootDir, 'src-tauri/src/lib.rs');
  if (fs.existsSync(useTauriPath) && fs.existsSync(libRsPath)) {
    const useTauriContent = fs.readFileSync(useTauriPath, 'utf8');
    const libRsContent = fs.readFileSync(libRsPath, 'utf8');
    const registered = extractRegisteredCommands(libRsContent);
    const lines = useTauriContent.split(/\r?\n/);
    let inBlockComment = false;
    for (let index = 0; index < lines.length; index += 1) {
      const stripped = stripCommentsForLine(lines[index], inBlockComment);
      inBlockComment = stripped.inBlockComment;
      const matches = stripped.code.matchAll(/\binvoke\s*(?:<[^>]+>)?\s*\(\s*['"]([a-z0-9_]+)['"]/g);
      for (const match of matches) {
        const commandName = match[1];
        if (!registered.has(commandName)) {
          violations.push({
            rule: 'tauri-command-sync',
            file: 'src/hooks/useTauri.ts',
            line: index + 1,
            message: `コマンド '${commandName}' が src-tauri/src/lib.rs の generate_handler! に登録されていません。`,
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      checkedFiles: files.length,
      violationCount: violations.length,
    },
  };
}

function main() {
  const rootDir = process.cwd();
  const result = runStaticChecks(rootDir);
  if (result.ok) {
    console.log(`静的解析チェック合格（検査ファイル ${result.summary.checkedFiles} 件、違反 0 件）`);
    return;
  }
  console.error(`静的解析チェックで ${result.summary.violationCount} 件の違反が見つかりました:`);
  for (const item of result.violations) {
    console.error(`- [${item.rule}] ${item.file}:${item.line} ${item.message}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
