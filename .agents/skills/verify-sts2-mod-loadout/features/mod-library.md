# Mod Library

Mod Library は導入済みモッドと Steam Workshop モッドの一覧表示、検索・並べ替え・タグ絞り込み、有効/無効（`mods/` と `mods_disabled/`）の切替、古い保存版の整理と削除を扱う画面です。

## Sub-features

- `library-toggle` — 各モッドのスイッチで有効/無効フォルダ間を安全に移動し、バンドル重複時は置換元を表示する。
- `library-dependencies` — 不足依存バッジ・つながり数チップ・`DependencyGraphModal`（30 件ページング一覧・Focus SVG 関係図・循環依存警告・上流一括有効化 / ID コピー）・切替時の依存同伴 / 依存元巻き込み確認を提供する。
- `library-versions` — 版セレクタで導入版・アーカイブ版・Steam Workshop 版を切り替え、古い版を一括整理できる。
- `library-metadata` — ソース編集（GitHub / Nexus / メモ / タグ / 表示名上書き）を保存・反映する。
- `library-large-list` — 100 件超のモッドでもページング・スクロール保持で固まらず操作できる。

## How to get to it (user POV)

- 上部ナビゲーション（または左サイドバー）の `Library`（モッド一覧）タブを開く。
- 行の切り替えスイッチ・依存バッジ/つながり数チップ・版ドロップダウン・`⋯` ケバブメニュー・ツールバーの検索/並べ替え/依存関係/バージョン整理ボタンを操作する。

## Driving it with verify-env and smoke.mjs

Preconditions:

- `verify-env.mjs seed <run-id>` により隔離フォルダ（`game/`・`config/`・`cache/`）が作成済み。
- 隔離チェックは `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs verify mod-library --run-id <run-id>` を実行する。

- **Toggle state.** `qa/runner/smoke.mjs` の `specToggleMovesQaTestModToDisabled`（または隔離テスト）でスイッチを切り替える。`mods/` から `mods_disabled/` へ実フォルダが移動し、表示が `Stored` へ変わる。
- **Dependency graph & resolution.** `cargo test --manifest-path=src-tauri/Cargo.toml mods::dependencies` および `src/components/DependencyGraphModal.test.tsx`・`src/lib/dependencyGraph.test.ts` で、推移的依存解決・循環検出・30 件ページング・Focus SVG 関係図・切替確認ダイアログを検証する。
- **Version cleanup.** `specCleanupOldStoredVersions` および `src-tauri/src/mod_versions.rs` のテストで不要な古い版のみ整理する。アクティブ版やパック参照版が保護される。
- **Display override & delete.** `specDisplayNameOverrideUpdatesRow` と `specDeleteUpToDateMod` で表示名上書きと確認付き削除を駆動する。一覧とディスク実体の両方が一致する。
- **Proof.** `<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/mod-library.json` にコマンド・exitCode=0・出力末尾が保存される。

## Gotchas

- `qa-cassette` 機能なしでビルドすると `STS2_FIXTURE_GAME_PATH` と `STS2_CASSETTE_DIR` はコンパイル除外されるため、実バイナリ検証時は必ず `--features qa-cassette` を使う。
- Steam Workshop モッドは Steam 所有のため、削除・フォルダ移動・自動更新の対象外になる。
- macOS では `tauri-driver` 非対応のため、WebDriver 項目は Windows 自前ランナー CI で確認する。
