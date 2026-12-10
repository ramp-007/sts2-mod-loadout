# sts2-mod-loadout verification map

このディレクトリは `sts2-mod-loadout` の利用者視点での検証手順の正本です。検証を始める前に必ずこの索引を読み、該当する機能のファイルを辿ってください。

## Baseline preconditions

- `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs doctor` が `ok: true` を返すこと。
- `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs seed <run-id>` で隔離ディレクトリを作成すること。
- `STS2_FIXTURE_GAME_PATH`・`STS2_CONFIG_DIR`・`STS2_CACHE_DIR`・`STS2_CASSETTE_DIR` を使い、利用者の実ディレクトリを絶対に触らないこと。
- 複数セッションや並列テストで同じ `<run-id>` を共有しないこと。

## Driving conventions

- ボタン・見出し・タブ・入力欄の操作は、座標や CSS 構造ではなくアクセシブル名（role / aria-label / 表示文言）を優先する。
- WebDriver 検証が可能な環境（Windows / Linux）では `qa/runner/smoke.mjs`（`CASSETTE=1` を含む）を使って実バイナリを駆動する。
- macOS など `tauri-driver` 非対応環境では `verify-env.mjs verify <feature>` で隔離バックエンド結合＋UI テストを回し、実画面の WebDriver 検証は Windows 上で `qa/runner/smoke.mjs` を実行して確認する（自前ランナーの CI は公開版では持たない）。

## Proof and skip reporting

- 各検証で実行コマンド・終了コード・証跡 JSON（`<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/<feature>.json`）を必ず残す。
- `cleanup <run-id>` 後も証跡 JSON が残っていることを確かめる。
- 実行できなかった環境境界（macOS での WebDriver smoke など）は「スキップ（理由と代替確認先）」として正直に報告し、別のチェックで置き換えて完了と書かない。

## Feature entry contract

各機能ファイルは H1 タイトルと 1 段落の概要に続き、以下の 4 つの H2 セクションをこの順で持つ。

1. `Sub-features` — 短縮 ID と 1 行の振る舞い説明
2. `How to get to it (user POV)` — 利用者がその画面・操作へ辿り着く全入口
3. `Driving it with verify-env and smoke.mjs` — `Preconditions:` と操作・観測結果の対
4. `Gotchas` — 検証時の落とし穴と誤判定しやすいポイント

## Features

- [Mod Library](./mod-library.md) — モッド一覧の検索・並べ替え・有効/無効切替・古い版整理・削除・タグ編集
- [Modpacks](./modpacks.md) — パック作成・切替・差分修復・共有コード読込・ロード順保存
- [Launch Health](./launch-health.md) — 起動前チェック・依存不足警告・過去失敗ログ隔離・ゲーム起動
- [Updates and Sources](./updates-and-sources.md) — 更新確認・一括更新プラン・設定ファイル保護・ソース編集・カセット再生
