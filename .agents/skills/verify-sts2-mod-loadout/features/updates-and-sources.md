# Updates and Sources

Updates and Sources は GitHub リリース・Nexus Mods ダウンロード監視・手動リンクのソース管理、互換バージョンへのウォークバック修復、および更新プラン一括適用を扱う機能群です。

## Sub-features

- `source-edit` — 行ごとのソース編集画面で GitHub / Nexus / カスタムリンク / 表示名 / タグを保存する。
- `audit-plan` — 更新確認後にダウンロード可能・手動・凍結・Steam 管理を分けて `UpdatePlanSheet` で確認適用する。
- `compat-walkback` — ゲーム版より新しいリリースを避け、互換性のある最新リリースを選んでインストール・修復する。
- `config-preserve` — モッド更新時に利用者が編集済みの `.cfg` / `.ini` / `.toml` / `.txt` を上書きから保護する。

## How to get to it (user POV)

- `Library` 画面ツールバーの `Check for updates`（更新確認）や `Update all` を押す。
- 各モッド行のケバブメニューからソース編集・凍結・修復・ロールバックを開く。

## Driving it with verify-env and smoke.mjs

Preconditions:

- `qa/fixtures/` 内の GitHub / Nexus カセットが利用可能であること。
- 隔離結合実行コマンド: `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs verify updates-and-sources --run-id <run-id>`

- **Cassette audit.** `qa_cassette.rs` および `smoke.mjs` の `specAuditAgainstCassettesShowsOnePending` で `qa-fixture/test-mod` の更新検出と `qa-fixture/uptodate-mod` の除外を確認する。
- **Walkback & selection.** `specRepairWalkback` と `specUpdatePlanHonorsEmptySelection`、および `UpdatePlanSheet.test.tsx` で選択項目のみ適用されることを確かめる。
- **Source editing.** `specAutoDetectedGitHubSavePromotesSource` と `SourceEditor.test.tsx` でソース昇格と保存状態を確認する。
- **Proof.** `<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/updates-and-sources.json` に全コマンドの結果が残る。

## Gotchas

- `qa-cassette` 機能は `STS2_CASSETTE_DIR` への HTTP GET を傍受する。通常ビルドでは無効化されているため、`--features qa-cassette` を忘れると実ネットワークへ通信してしまう。
- Nexus API の自動テストはダミー API キーが前提であり、実ダウンロード監視（`downloads_watcher`）の一部経路はカセット対象外のため別確認が要る。
