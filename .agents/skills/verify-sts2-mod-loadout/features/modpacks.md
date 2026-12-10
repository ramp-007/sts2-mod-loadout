# Modpacks

Modpacks はモッド構成パックの作成・切替・修復・ロード順保存・共有コード取り込み・サブスクリプション更新を扱う画面です。

## Sub-features

- `pack-create` — ウィザードから有効モッド・選択モッド・別パック複製で新規パックを作成する（非互換モッドは除外）。
- `pack-switch-drift` — パック切替時に凍結（pin）版・無効状態を維持し、ディスクとのズレ（drift）を検出・保存・修復できる。
- `pack-load-order` — モッドの読み込み順を並べ替え、`settings.save` へ同期する。
- `pack-share` — 共有コードや `.sts2loadout` ファイルでパックを出力・取り込みできる。

## How to get to it (user POV)

- 上部ナビゲーションの `Modpacks` タブ、またはトップバーのアクティブパックチップ（`ProfileSwitcher`）から開く。
- パックカードをクリックして `ModpackDetail` を開き、編集・切替・ロード順・詳細操作を行う。

## Driving it with verify-env and smoke.mjs

Preconditions:

- `verify-env.mjs seed <run-id>` 済みの隔離環境を用意する。
- 隔離結合検証は `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs verify modpacks --run-id <run-id>` を実行する。

- **Create & switch.** `qa/runner/smoke.mjs` の `specCreateModpack` と `specModpackSwitchPreservesFreeze` でパック作成と切替を行う。凍結済みモッドの版が変わらず維持される。
- **Sticky disabled & archive restore.** `specToggleStickyAcrossModpackSwitch` と `specActiveModpackRestoresArchivedRow` で無効維持とアーカイブ復元を確認する。
- **Drift converge.** `specSaveChangesConverges` で保存を実行し、2 回目の保存が差分 0 になることを確かめる。
- **Proof.** `<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/modpacks.json` に結果と `profiles::` Rust テスト結果が保存される。

## Gotchas

- `settings.save` へのロード順同期は、ゲーム実行中や複数アカウント候補がある場合に `skipped_*` ステータスを返すため、戻り値とトースト文言を確認する。
- モッドパックの削除や上書きは保護されたコピーに影響するため、検証時は必ず `STS2_CONFIG_DIR` を隔離する。
