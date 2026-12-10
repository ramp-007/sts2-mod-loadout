# Launch Health

Launch Health はモッド付きで Slay the Spire 2 を起動する前に、過去の起動失敗ログ・不足依存関係・ゲーム最小バージョン非互換を検査し、問題モッドの隔離やバニラ起動への退避を行う安全機構です。

## Sub-features

- `health-inspect` — `get_launch_health` でゲーム版変化・不足依存・非互換・`godot.log` の失敗モッドを検出する。
- `health-enable-dependencies` — `enable_launch_health_dependencies` により保管中ローカル依存および編集可能パック内の無効 Workshop 依存を 1 クリックで推移有効化して再検査し、未導入の外部依存と区別表示する。
- `health-quarantine` — `resolve_launch_health_blockers` / `quarantine_launch_failures` で問題モッドを `mods_disabled/` へ退避し、アクティブパック設定を更新する。
- `health-bypass` — 利用者が「そのまま起動（Launch anyway）」またはバニラ起動を選べる。

## How to get to it (user POV)

- ヘッダーまたは Home 画面の `Launch` ボタン（または `Ctrl/⌘ + L`）を押す。
- ブロッカーが検出されると `LaunchHealthModal` が開き、自動解消可能な依存がある場合は依存の 1 クリック連鎖有効化ボタン、隔離して起動・ライブラリ確認・そのまま起動・キャンセルを選べる。
- 過去の起動失敗は `Settings -> Advanced -> LogsViewer` からも確認・隔離できる。

## Driving it with verify-env and smoke.mjs

Preconditions:

- `verify-env.mjs seed <run-id>` で隔離ゲーム・設定ディレクトリを作成済み。
- 実行コマンド: `node .agents/skills/verify-sts2-mod-loadout/scripts/verify-env.mjs verify launch-health --run-id <run-id>`

- **Diagnostic scan.** `cargo test --manifest-path=src-tauri/Cargo.toml launch_diagnostics` で、欠損依存・推移的依存解決・解消可能/外部不足の分離・ゲーム版更新・`godot.log` 失敗の検出とフレーム誤検知回避を検証する。
- **Modal actions.** `src/components/LaunchHealthModal.test.tsx` と `LaunchSpinner.test.tsx` で、狭い幅での操作到達性・ブロッカー一覧表示・依存自動有効化ボタンによる再検査と外部不足表示・隔離起動・キャンセルを確認する。
- **Proof.** `<os.tmpdir()>/sts2mm-verify-evidence/<run-id>/launch-health.json` に静的チェック・Rust 診断テスト・UI モーダルテストの全結果が残る。

## Gotchas

- `launch_diagnostics.rs` のログパスは環境によっては OS のゲームデータフォルダを参照するため、実アプリのログ診断確認時は `STS2_CONFIG_DIR` とゲームログ場所の切り分けに注意する。
- Steam Workshop 由来の依存モッドが問題源の場合、Steam 所有ファイルは移動せずローカル側の依存モッドのみ退避する仕様になっている。
