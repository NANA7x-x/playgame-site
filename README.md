# PLAY GAME 公式サイト

GitHub Pages で公開している PLAY GAME（PG）の公式サイトです。

## 更新のしかた

イベント・お知らせ・過去のイベントは Google スプレッドシートから読み込みます。
シートを書き換えると、サイトを開いたときに自動で反映されます。

- シートのID は `data.js` の `sheet.id` に設定します
- シートは「リンクを知っている全員：閲覧者」で共有してください
- シート名（イベント／お知らせ／過去のイベント）と1行目の見出しは変えないでください

紹介文・タグ・リンク（Discord / X）は `data.js` に書いてあります。

## プッシュ通知（自動）

`.github/workflows/push-notify.yml` が1日3回（日本時間 9時・15時・21時ごろ）シートを確認し、

- 「お知らせ」に新しく増えた行
- 「イベント」の「募集開始」の日になったイベント

を OneSignal でHPのプッシュ通知として送ります。手で送る必要はありません。

- はじめに1回だけ：GitHub のこのリポジトリ → Settings → Secrets and variables → Actions → **New repository secret** で、名前 `ONESIGNAL_REST_API_KEY`、値に OneSignal の「Settings → Keys & IDs」の REST API Key を入れる
- 送った通知は `data/push-sent.json` に記録され、同じ通知は二度送りません。最初の1回は、今あるお知らせを記録するだけで送りません
- すぐ確認したいときは Actions タブ →「HPのプッシュ通知を自動で送る」→ Run workflow

## 参加者向けの窓口（platform.js）

- **エントリー**：イベントの詳細ページから。Discordでログイン → PGサーバーに参加していることを確認 → エントリー。チームのイベントはリーダーがチームを作って招待コード（リンク）をメンバーに送り、全員がそろったらリーダーが送信します
- **マイページ**（`#mypage`）：申し込みの状態（確認待ち／確定／キャンセル待ち／確定できない）・キャンセル（当日開始3時間前まで）・作成中のチーム
- **気になる**・**シェア**（X・リンクのコピー）：イベントの詳細ページ
- **今月のピックアップ**：シートの「ピックアップ」列にチェック（TRUE・✓・○）を入れた今月のイベントがトップに出ます

`data.js` の `platform.gateway` に「HPの窓口」（`apps-script/attendance` の Apps Script）のURLを入れると動きます。空のあいだは「準備中」と表示します。準備の手順は `apps-script/attendance/README.md`。
