<p align="center">
  <img src="public/icon.png?v=2" alt="STS2 Mod Loadout" width="96" height="96" />
</p>

<h1 align="center">STS2 Mod Loadout</h1>

<p align="center">
  <a href="README.md">English</a> | 日本語
</p>

<p align="center">
  無料でオープンソースの <strong>Slay the Spire 2 用モッドマネージャー</strong>です。
  すばやい起動、共有できるモッドパック、入手元に合わせた更新、安全なバックアップを重視しています。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-f4bf4f" alt="版: 1.0.0" />
  <img src="https://img.shields.io/badge/Windows-0078D6?logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Linux-FCC624?logo=linux&logoColor=black" alt="Linux" />
</p>

<p align="center">
  <a href="https://github.com/ramp-007/sts2-mod-loadout/releases/latest"><strong>GitHub Releases からダウンロード</strong></a>
  &nbsp;|&nbsp;
  <a href="https://ramp-007.github.io/sts2-mod-loadout/">Web サイト</a>
  &nbsp;|&nbsp;
  <a href="https://github.com/ramp-007/sts2-mod-loadout/issues">不具合を報告</a>
</p>

<p align="center">
  <strong><a href="https://github.com/MohamedSerhan/sts2-mod-manager">MohamedSerhan/sts2-mod-manager</a>（MIT）をもとにしています。</strong><br />
  GitHub の fork ではなく、独立したプロジェクトです。共有の形式（<code>sts2loadout://</code> のリンク、
  <code>.sts2loadout</code> ファイル、<code>&lt;ユーザー名&gt;/sts2loadout-packs</code> リポジトリ）は、元のツールとわざと互換にしていません。
</p>

> **お知らせ:** 配布用のビルドは準備中です。Releases に出るまでは、下の「ソースからビルドする」の手順で動かしてください。アプリ内の自動更新は、いまは無効にしてあります。

<p align="center">
  <img src="docs/screenshots/hero-home.png?v=2" alt="STS2 Mod Loadout のホーム画面（架空のモッドパックのデータ）" width="960" />
</p>

## ひと目でわかる機能

| やりたいこと | アプリがすること |
| --- | --- |
| 友だちと同じ構成で遊ぶ | 共有コードを貼るか `sts2loadout://` のリンクを開くと、モッドパックを入れる・切り替える・更新する。 |
| 入手元を区別して管理する | GitHub のリリース、Nexus のページとダウンロード、Steam Workshop の購読、手元のアーカイブを、混ぜずに別々に追う。 |
| 起動の失敗を防ぐ | 修復のときは、手元の Slay the Spire 2 の版に合う一番新しいモッドを選ぶ。起動前のチェックでは、有効な Workshop の購読も依存先として数える。 |
| すぐ元に戻す | 起動の前に自動でバックアップを取り、前の構成に戻せる。 |
| プライバシーを守る | 利用状況は送らない。アカウントやサポート用の情報は、自分で選んだときだけ使う。 |

## 使われている理由

- **モッドパックが中心。** 友だちのパックをコードで追いかけ、自分のパックを公開し、公開パックを探せます。共有し直しても同じコードのままなので、追いかけている人に更新として届きます。
- **上のバーで操作する。** ホーム・モッドパック・モッドライブラリ・設定は上のバーにあり、使っているパックと起動のボタンにいつでも手が届きます。
- **入手元に合わせた更新。** GitHub のリリースは自動で更新できます。Nexus のファイルはブラウザーとダウンロードの見張りで扱い、Workshop のものは Steam に任せます。
- **意図して固定する。** 固定すると、版と有効・無効の両方が止まります。パックの作者が更新しても、自分で固定したモッドは変わりません。
- **ずれに気づく。** ディスクの状態が使っているモッドパックとずれると、知らせて、1回の操作で直せます。
- **中身を確かめられる。** MIT ライセンスで、Tauri 2・React・TypeScript・Rust で作り、ソースを公開しています。

## 元のツールから足したもの

- Workshop のモッドのオン・オフを、ゲームの設定に正しく反映する
- モッドの各行にサムネイルを出し、自分で差し替えられる
- 行から直接タグを付け外しする。「新しく追加した順」の並べ替えとタグの候補
- 依存するモッドを自動で有効にし、つながりを表示する
- 起動前のチェックで、クラッシュの直前にログを書いただけのモッドを犯人扱いしない

詳しくは [CHANGELOG.md](CHANGELOG.md) を見てください。

## 画面

画面の画像は、架空のサンプルデータです。

| ホーム | モッドパック | モッドライブラリ |
| --- | --- | --- |
| <img src="docs/screenshots/hero-home.png?v=2" alt="サンプルのパックを開いたホーム画面" width="320" /> | <img src="docs/screenshots/modpacks-dark.png?v=2" alt="架空の共有コードと更新の状態が出たモッドパックの画面" width="320" /> | <img src="docs/screenshots/library-dark.png?v=2" alt="架空のモッドと入手元の表示が並んだモッドライブラリの画面" width="320" /> |

## はじめ方

1. [GitHub Releases](https://github.com/ramp-007/sts2-mod-loadout/releases/latest) から、最新のインストーラーかポータブル版を入手します（準備中のあいだは「ソースからビルドする」を使います）。
2. アプリを起動し、最初の案内で Slay the Spire 2 を見つけてもらうか、ゲームのフォルダーを自分で選びます。
3. モッドを足します。アーカイブのドラッグ＆ドロップ、GitHub・Nexus の URL、ダウンロードの見張り、Steam が管理している Workshop の購読のどれでも使えます。
4. 友だちの `ユーザー名/コード` を貼るか、`sts2loadout://import/...` のリンクを開くか、`.sts2loadout` を取り込むか、アプリ内で公開パックを探します。
5. **Launch** を押します。先にバックアップを取ってから、選んだモッドパックでゲームを起動します。

## 対応している入手元

アプリ本体の配布は **GitHub Releases だけ**です。下の連携は、モッドとモッドパックのためのもので、このアプリの配布には使いません。

| 入手元 | できること |
| --- | --- |
| GitHub のリリース | リポジトリを結び付け、合うリリースのファイルを入れ、リリースから更新する。再配布できるファイルは共有パックに含められる。 |
| Nexus Mods | モッドのページを結び付け、入手元を点検する。Files のページをブラウザーで開き、ダウンロードのフォルダーに保存されたアーカイブを見張りが入れる。 |
| Steam Workshop | 購読している Workshop のモッドをライブラリに出す。手元の古い写しが隠してしまう場合は、新しい Workshop のほうを優先する。モッドパックでは Workshop のアイテム ID で参照する。ファイルの持ち主は Steam のままで、このアプリは Workshop のファイルを消したり直したり自動更新したりしない。 |
| 手元のアーカイブ | 入手元を結び付けられないモッドは、`.zip`・`.7z`・`.rar` をドラッグ＆ドロップするか取り込む。 |

## モッドパックの共有

「共有」と「共有し直す」は、あなたの GitHub アカウントの public リポジトリ `<あなたのユーザー名>/sts2loadout-packs` に、小さな設定ファイルを置きます。友だちはコードで入れられます。自分で選べば、公開パックがアプリ内の「Browse Modpacks」に並びます。

- パックは、はじめはコードを知っている人だけが使える共有です。
- 共有し直しても同じコードを使うので、追いかけている人は新しいリンクを受け取らなくても更新を受け取れます。
- パックを消したいときは、GitHub アカウントからその JSON ファイルか `sts2loadout-packs` リポジトリを消します。
- このプロジェクトは、非公開のパックをまとめた一覧を持っていません。
- アプリ本体は GitHub Releases で配ります。Nexus Mods や Steam Workshop では配りません。

## プライバシーと公開性

STS2 Mod Loadout は、利用状況を送りません。GitHub へのサインインが要るのは、パックを公開するときと、GitHub の API の利用上限を上げたいときだけです。Nexus の API キーが要るのは、Nexus を見て回るときと点検するときだけです。アプリ内のサポート用の情報は、不具合を報告すると選んだときだけ作って送ります。送る前に、パス・トークン・ユーザー名などの見られたくない情報を伏せます。

<details>
<summary><strong>インストールの注意</strong></summary>

### Windows

ふつうに入れるならセットアップの `.exe`、1つのフォルダーにまとめたいならポータブル版の `.zip` を使います。署名していない個人のアプリなので、ウイルス対策ソフトが一般的な警告を出すことがあります。リリースは、このリポジトリから GitHub Actions で公開の場でビルドします。

### macOS

Apple の開発者証明書で署名していません。初めて起動したとき macOS に止められたら、**システム設定 → プライバシーとセキュリティ** を開き、STS2 Mod Loadout の **このまま開く** を選びます。

必要なら、次を実行します。

```bash
xattr -dr com.apple.quarantine "/Applications/STS2 Mod Loadout.app"
```

### Linux

GitHub Releases の `.deb`・`.rpm`・`.AppImage` を使います。Arch 系のディストリビューションで FUSE の問題があり、AppImage が真っ白な画面で開くときは、`.deb` か `.rpm` を試してください。

</details>

<details>
<summary><strong>ソースからビルドする</strong></summary>

Rust の stable、Node.js 22 以上、使う OS 向けの [Tauri 2 の前提](https://v2.tauri.app/start/prerequisites/) が要ります。

```bash
git clone https://github.com/ramp-007/sts2-mod-loadout
cd sts2-mod-loadout
npm install
npm run tauri dev
npm run tauri build
```

画面側のコードは `src/`、Rust の裏側のコードは `src-tauri/` にあります。

</details>

<details>
<summary><strong>貢献と翻訳</strong></summary>

PR を歓迎します。画面に出る文字列は必ず `react-i18next` を通し、すべての言語ファイルをそろえてください。決まりの全文は [AGENTS.md](AGENTS.md) にあります。遊ぶ人が気づく動きの変更には、的を絞ったテストが要ります。文書だけの変更には、変更履歴の断片は要りません。

アプリが持っている言語は、英語と簡体字中国語です。翻訳の正確さは、協力してくださる方々に支えられています。

謝辞:

- 簡体字中国語の翻訳: 最初の作業は [@xiatinfeng](https://github.com/xiatinfeng) さんです。
- ロシア語の翻訳（いまはアプリから外しています）、QA、機能の案: [@Solomag](https://github.com/Solomag) さん。

</details>

## ライセンス

MIT です。[LICENSE](LICENSE) を見てください。Slay the Spire 2 は Mega Crit の商標です。このプロジェクトは Mega Crit とは関係ありません。
