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

## 気になる・シェア

イベント詳細ページに「♡ 気になる」ボタンとシェアボタン（スマホの共有・X・リンクをコピー）があります。

- 「気になる」の数はシートの「イベント」の **気になる** 列に入ります。使い始めるには [apps-script/interest](apps-script/interest/README.md) の準備（1回だけ）をして、`data.js` の `interest.url` にURLを入れます
- シェアするURLは `https://nana7x-x.github.io/playgame-site/e/ID/` です。XやDiscordに貼るとイベント名・日時・画像のカードが出て、開くとHPのそのイベントに移動します
- このページ（`e/` フォルダ）は、プッシュ通知と同じ1日3回の自動実行でシートから作り直されます。すぐ作りたいときは Actions タブ →「HPのプッシュ通知を自動で送る」→ Run workflow
- ページができる前のイベントのURLも、開けばHPのそのイベントに移動します（カードはサイト共通のものになります）
- シートの **ID** 列はイベントごとの変わらない番号です。一度入ったIDは書きかえないでください
