---
name: verify-sts2-mod-loadout
description: "sts2-mod-loadout（Tauri 2 + React + Rust デスクトップアプリ）を隔離環境と実経路テストで検証するプロジェクト固有スキル。UI・Rust バックエンド・設定変更の実装後や /verify-project の前に必ず使う。"
---

# Verify sts2-mod-loadout

`sts2-mod-loadout` の各機能を、利用者の実データ（ゲームフォルダや設定ディレクトリ）に触れず隔離状態で検証するための手順書。

## Launch

開発サーバー単体（Web のみ）は `npm run dev`、実バイナリ起動（カセット再生対応）は以下を使う。

```bash
npm run qa:smoke:build
```

実バイナリや統合テストを起動するときは、必ず `verify-env.mjs seed <run-id>` が作る一時フォルダへ以下の 4 環境変数を向けて隔離する。

- `STS2_FIXTURE_GAME_PATH`: 一時ゲームフォルダ（`release_info.json` と `mods/`・`mods_disabled/`）
- `STS2_CONFIG_DIR`: 一時設定フォルダ（`mod_sources.json`・`profiles/` 等）
- `STS2_CACHE_DIR`: 一時ダウンロードキャッシュ
- `STS2_CASSETTE_DIR`: `qa/fixtures`（GitHub / Nexus GET のオフライン再生）

準備完了は Tauri ウィンドウ表示およびログ出力（`==== sts2-mod-loadout v... starting ====`、`QA cassette playback ENABLED`）で確認する。`teardown` は自分が起動したプロセスだけを終了し、`verify-env.mjs cleanup <run-id>` で一時フォルダを片づける。

## Doctor

作業や検証を始める前に、読み取り専用の診断を 1 回実行する。

```bash
node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs doctor
```

Node / Rust / 静的解析（`npm run qa:static`）/ `qa/fixtures/game/release_info.json` の存在と、現在の OS での WebDriver（`tauri-driver`）対応可否が JSON で返る。

## Drive

検証は次の 3 層で回し、環境制約で通せない層は正直に「未検証・理由つき」と報告する。

1. **Layer 1（全 OS 対応・決定的な隔離実経路）**: `verify-env.mjs verify <feature> --run-id <id>` を実行する。`qa:static`、対象機能の Rust 結合テスト（`qa_scenarios` / `qa_cassette` / 対象モジュール）、対象 UI コンポーネントの操作テスト（Vitest）を隔離環境変数つきで通す。
2. **Layer 2（実バイナリ＋WebDriver、Windows / Linux）**: `npm run qa:smoke:build` の後に `npm run qa:smoke` および `npm run qa:smoke:cassette` を実行し、`qa/runner/smoke.mjs` で実ウィンドウを操作する。
3. **Layer 3（リリース前全門）**: `npm run qa:matrix && npm run qa:coverage && npm run qa:rust && npm run qa:rust:cassette`。

## Evidence

- 証跡の保存先: `<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/<feature>.json`
- 証跡に残すもの: 実行コマンド・終了コード・所要時間・stdout/stderr 末尾・隔離環境変数。
- 副作用（ファイルの移動・設定の書き込み）を変える変更では、画面表示だけでなく設定ファイルやフォルダ内の実状態も合わせて確かめる。
- macOS では `tauri-driver` が非対応のため、macOS 上では Layer 1・Layer 3（単体・結合）までを実測し、Layer 2（WebDriver smoke）は Windows 上で `tauri-driver` を使って実行して証明する（自前ランナーの CI は公開版では持たない）。プロキシ成功を実画面確認として言い張らない。

## Cleanup

検証後に一時作業フォルダだけを削除する（証跡ディレクトリは削除しない）。

```bash
node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs cleanup <run-id>
```

## Helpers

`node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs` の全サブコマンド：

- `doctor` — ツール・fixture・`qa:static`・WebDriver 可否を読み取り専用で確認
- `seed <run-id>` — 一時ゲーム/設定/キャッシュ環境を作成し、環境変数 JSON を出力
- `verify <feature> [--run-id <id>]` — 指定機能の検証コマンド群を隔離環境で実行し証跡 JSON を保存（`launch-health`, `mod-library`, `modpacks`, `updates-and-sources`）
- `cleanup <run-id>` — 一時フォルダを削除し、証跡 JSON が残っていることを確認

## Feature map

機能ごとの入口・駆動手順・落とし穴は [features/README.md](features/README.md) を正本とする。変更が入ったら `/maintain-verification-skill` で追従させる。
