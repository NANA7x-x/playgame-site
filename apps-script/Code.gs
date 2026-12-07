/**
 * PG イベント登録ページ（Google Apps Script）
 * スプレッドシート「イベント」タブに、改行つきでイベントを登録・編集するための専用ページです。
 *
 * ・ウェブアプリとして公開するときは「次のユーザーとして実行：ウェブアプリにアクセスしているユーザー」
 *   「アクセスできるユーザー：Google アカウントを持つ全員」にします。
 *   こうすると、そのシートを編集できる人だけが保存でき、ほかの人は保存できません。
 * ・「募集開始」「募集締切」の列は式で自動入力されるので、このページからは書き換えません。
 * ・画面（HTML）もこのファイルの最後に入っているので、貼り付けるのはこのファイル1つだけです。
 */
const SHEET_ID = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const TAB = 'イベント';
const HEADER_ROW = 2;
// このページから書く列（見出しの名前）。ここにない列（募集開始・募集締切など）は触りません。
const FIELDS = ['月', '日付', '日時', '種類', 'ゲーム', 'イベント名', '詳細', '確定', '募集状況', '募集期間', '定員',
  '応募条件', '参加方法', 'ルール', '備考', 'リンク名', 'リンクURL', '開始時刻', '配信URL', '参加サーバー', '画像', '形式', '対象', '申込単位', '入力項目', '受付上限', 'メンバー項目', '参加者ロール', 'チームロール', '記録するVC', '運営募集開始', '運営募集締切', '運営の役割'];
const AUTO = ['募集開始', '募集締切'];
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const NEWS_TAB = 'お知らせ';
const IMAGE_FOLDER = 'PG イベント画像'; // 登録ページで選んだ画像は、登録した人のGoogleドライブのこのフォルダに入る

function doGet() {
  return HtmlService.createHtmlOutput(PAGE_HTML)
    .setTitle('PG イベント登録')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function sheet_() {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  if (!sh) throw new Error('「' + TAB + '」シートが見つかりません');
  return sh;
}
function headers_(sh) {
  const head = sh.getRange(HEADER_ROW, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(String);
  const col = {};
  head.forEach((h, i) => { if (h.trim()) col[h.trim()] = i + 1; });
  const missing = FIELDS.concat(['イベント名']).filter((f) => !col[f]);
  if (missing.length) throw new Error('見出しが見つかりません：' + missing.join('、') + '（シートの見出しを変えていないか確認してください）');
  return col;
}

/** 登録済みのイベント一覧（編集用） */
function listEvents() {
  const sh = sheet_(), col = headers_(sh);
  const last = sh.getLastRow();
  if (last <= HEADER_ROW) return [];
  const values = sh.getRange(HEADER_ROW + 1, 1, last - HEADER_ROW, sh.getLastColumn()).getDisplayValues();
  const out = [];
  values.forEach((r, i) => {
    const get = (k) => (col[k] ? r[col[k] - 1] : '');
    if (!get('イベント名') && !get('月') && !get('日付')) return;
    if (/^(提携|一般)$/.test(get('区分'))) return; // 掲示板のイベントは NANA Support で管理する
    const e = { row: HEADER_ROW + 1 + i };
    FIELDS.concat(AUTO).forEach((k) => { e[k] = get(k); });
    out.push(e);
  });
  return out;
}

/** 新しいイベントを足す、または row の行を書き換える。保存後の行（募集開始・締切の自動入力つき）を返す */
function saveEvent(input, row) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), col = headers_(sh);
    const e = clean_(input);
    if (!e['イベント名']) throw new Error('イベント名を入れてください');
    if (!e['月']) throw new Error('日付か月を入れてください');
    const isNew = !row;
    if (!row) row = emptyRow_(sh, col);
    else if (row <= HEADER_ROW) throw new Error('行の指定が正しくありません');
    FIELDS.forEach((k) => {
      const cell = sh.getRange(row, col[k]);
      cell.setNumberFormat('@'); // 日付や時刻が勝手に変換されないよう文字として入れる
      cell.setValue(e[k] || '');
    });
    // イベントID（シェア用URLと「気になる」の数に使う）。空のときだけ入れ、一度入ったら変えない
    if (col['ID']) {
      const idCell = sh.getRange(row, col['ID']);
      if (!idCell.getDisplayValue()) {
        const used = new Set(sh.getRange(HEADER_ROW + 1, col['ID'], Math.max(sh.getLastRow() - HEADER_ROW, 1), 1).getDisplayValues().map((r) => r[0]));
        let id; do { id = newId_(); } while (used.has(id));
        idCell.setNumberFormat('@').setValue(id);
      }
    }
    // 掲示板の列（apps-script/board の setup 済みなら）：このページで登録するのは公式のイベント
    if (col['区分'] && !sh.getRange(row, col['区分']).getDisplayValue()) sh.getRange(row, col['区分']).setValue('公式');
    SpreadsheetApp.flush();
    // HPの「お知らせ」にも載せる（ページでチェックが入っているときだけ）
    let news = '';
    const want = String((input && input.__news) || '');
    if (want === 'new' || want === 'update') news = addNews_(e, want === 'new' && isNew ? '公開' : '更新');
    return { row: row, news: news, saved: listEvents().find((x) => x.row === row) };
  } catch (err) {
    throw new Error(friendly_(err));
  } finally {
    lock.releaseLock();
  }
}

/**
 * 登録ページで選んだ画像（ページ側で縮めた data URL）をGoogleドライブに保存し、
 * 「リンクを知っている全員が閲覧可」にして、HPとDiscordで表示できるURLを返す。
 */
function uploadImage(dataUrl) {
  try {
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(String(dataUrl || ''));
    if (!m) throw new Error('画像を読み込めませんでした（JPEG・PNG・WebP・GIF を選んでください）');
    const bytes = Utilities.base64Decode(m[2]);
    if (bytes.length > 8 * 1024 * 1024) throw new Error('画像が大きすぎます（8MBまで）');
    const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
    const name = 'pg-event-' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss') + '.' + ext;
    const it = DriveApp.getFoldersByName(IMAGE_FOLDER);
    const folder = it.hasNext() ? it.next() : DriveApp.createFolder(IMAGE_FOLDER);
    const file = folder.createFile(Utilities.newBlob(bytes, m[1], name));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return 'https://lh3.googleusercontent.com/d/' + file.getId();
  } catch (err) {
    throw new Error('画像をGoogleドライブに保存できませんでした：' + String(err && err.message || err));
  }
}

/** row の行の内容を消す（募集開始・締切の式は残す） */
function deleteEvent(row) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), col = headers_(sh);
    if (!row || row <= HEADER_ROW) throw new Error('行の指定が正しくありません');
    FIELDS.forEach((k) => sh.getRange(row, col[k]).setValue(''));
    // 空いた行に次のイベントが入っても、前のIDと「気になる」の数を引き継がないように消す
    ['ID', '気になる', '区分', '掲載', 'ピックアップ', '通報数'].forEach((k) => { if (col[k]) sh.getRange(row, col[k]).setValue(''); });
    return true;
  } catch (err) {
    throw new Error(friendly_(err));
  } finally {
    lock.releaseLock();
  }
}

/** 「お知らせ」シートの一番上（見出しのすぐ下）に1行足す。足したタイトルを返す */
function addNews_(e, kind) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(NEWS_TAB);
  if (!sh) return '';
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy.MM.dd');
  const when = e['日時'] ? '（' + e['日時'] + (e['開始時刻'] ? ' ' + e['開始時刻'] + '〜' : '') + '）' : '';
  const title = kind === '公開'
    ? '「' + e['イベント名'] + '」' + when + 'の情報を公開しました'
    : '「' + e['イベント名'] + '」' + when + 'の情報を更新しました';
  sh.insertRowBefore(2);
  const cells = sh.getRange(2, 1, 1, 4);
  cells.setNumberFormat('@');
  cells.setValues([[date, 'イベント', title, '']]);
  return title;
}

function emptyRow_(sh, col) {
  const last = Math.max(sh.getLastRow(), HEADER_ROW + 1);
  const names = sh.getRange(HEADER_ROW + 1, col['イベント名'], last - HEADER_ROW, 1).getDisplayValues();
  const months = sh.getRange(HEADER_ROW + 1, col['月'], last - HEADER_ROW, 1).getDisplayValues();
  for (let i = 0; i < names.length; i++) if (!names[i][0] && !months[i][0]) return HEADER_ROW + 1 + i;
  return last + 1;
}

function clean_(input) {
  const e = {};
  FIELDS.forEach((k) => { e[k] = String((input && input[k]) || '').replace(/\r\n?/g, '\n').trim(); });
  // 日付（YYYY-MM-DD）があれば、月と表示用の日時を自動で埋める
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e['日付']);
  if (d) {
    if (!e['月']) e['月'] = d[1] + '-' + d[2];
    if (!e['日時']) {
      const w = WEEK[new Date(+d[1], +d[2] - 1, +d[3]).getDay()];
      e['日時'] = d[1] + '/' + (+d[2]) + '/' + (+d[3]) + '（' + w + '）';
    }
  }
  e['確定'] = e['確定'] === '済' ? '済' : '';
  return e;
}

function newId_() {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

function friendly_(err) {
  const m = String(err && err.message || err);
  if (/permission|権限|access|アクセス/i.test(m)) return 'このシートを編集する権限がありません。シートの持ち主に編集者として追加してもらってください。';
  return m;
}

// ---- 画面（ここは触らなくてOK）----
const PAGE_HTML = "<!DOCTYPE html>\n<html lang=\"ja\">\n<head>\n<base target=\"_top\">\n<meta charset=\"utf-8\">\n<style>\n:root{--bg:#0b0814;--panel:#16121f;--panel2:#1f1a2c;--line:#3a3050;--ink:#f3eefc;--sub:#b9add0;--pink:#ff3fd0;--cyan:#2fd8ff;--mint:#3dffb0}\n*{box-sizing:border-box}\n[hidden]{display:none!important}\nbody{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 system-ui,-apple-system,\"Hiragino Sans\",\"Noto Sans JP\",sans-serif}\nmain{max-width:860px;margin:0 auto;padding:20px 16px 80px}\nh1{font-size:22px;margin:0 0 4px}\n.sub{color:var(--sub);margin:0 0 16px;font-size:13px}\n.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:16px}\n.bar select{flex:1 1 280px}\nfieldset{border:1px solid var(--line);border-radius:12px;padding:14px;margin:0 0 14px;background:var(--panel)}\nlegend{padding:0 6px;color:var(--cyan);font-weight:700}\n.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}\nlabel{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--sub)}\nlabel.full,.full{grid-column:1/-1}\n.req::after{content:\" *\";color:var(--pink)}\ninput,select,textarea{font:inherit;color:var(--ink);background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:9px 10px;min-height:42px;width:100%}\ntextarea{min-height:96px;resize:vertical}\ninput:focus,select:focus,textarea:focus{outline:2px solid var(--cyan);border-color:transparent}\ninput[type=date],input[type=time],input[type=month]{color-scheme:dark}\n.hint{font-size:12px;color:var(--sub);opacity:.85}\n.check{flex-direction:row;align-items:center;gap:8px;color:var(--ink)}\n.check input{width:20px;min-height:20px}\n.auto{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:13px;color:var(--sub)}\n.auto b{color:var(--mint);font-weight:600}\nbutton{font:inherit;border-radius:10px;padding:10px 18px;min-height:44px;border:1px solid var(--line);background:var(--panel2);color:var(--ink);cursor:pointer}\nbutton.primary{background:var(--pink);border-color:var(--pink);color:#1a0718;font-weight:700}\nbutton.danger{border-color:#ff6b6b;color:#ff9b9b}\nbutton:disabled{opacity:.5;cursor:wait}\n.actions{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:flex-end;background:linear-gradient(transparent,var(--bg) 30%);padding:18px 0 8px}\n#msg{flex:1 1 240px;font-size:14px}\n#msg.ok{color:var(--mint)}#msg.ng{color:#ff9b9b}\n.newsck{flex:1 1 100%;justify-content:flex-end;font-size:14px}\n.err{flex:1 1 100%;background:#3a1020;border:2px solid #ff6b6b;color:#ffd0d0;border-radius:10px;padding:12px 14px;font-size:15px;white-space:pre-line}\n.done{background:var(--panel);border:2px solid var(--mint);border-radius:16px;padding:28px 20px;text-align:center;margin:10px 0 20px}\n.done h2{margin:0 0 6px;font-size:24px;color:var(--mint)}\n.done .nm{font-size:18px;font-weight:700;margin:6px 0 4px;word-break:break-word}\n.done .info{color:var(--sub);font-size:14px;margin:0 0 4px}\n.done .btns{display:flex;flex-direction:column;gap:10px;max-width:360px;margin:20px auto 0}\n.imgrow{display:flex;flex-wrap:wrap;gap:10px;align-items:center}\n.imgprev{display:block;max-width:100%;max-height:260px;border-radius:10px;border:1px solid var(--line);background:#000;margin-bottom:10px}\n.filebtn{display:inline-flex;flex-direction:row;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;border-radius:10px;border:1px solid var(--cyan);background:var(--panel2);color:var(--cyan);font-size:15px;cursor:pointer}\n.filebtn input{display:none}\n.tplbox{border:1px dashed var(--line);border-radius:10px;padding:10px 12px}\n.tplrow{display:flex;flex-wrap:wrap;gap:8px;align-items:center}\n.pvrow{display:flex;flex-wrap:wrap;gap:10px}\n.pv{flex:1 1 260px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:rgba(88,101,242,.08)}\n.pv b{display:block;font-size:13px;margin-bottom:6px}\n.pvf{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:5px 8px;margin:4px 0;border-radius:6px;background:rgba(0,0,0,.18)}\n.pvf i{font-style:normal;opacity:.7;white-space:nowrap}\n.tplbtn{min-height:36px;padding:6px 14px;border-radius:999px;border:1px solid var(--cyan);background:var(--panel2);color:var(--cyan);cursor:pointer}\n.tips{margin-top:6px;font-size:14px;color:var(--muted)}.tips summary{cursor:pointer}.tips ul{margin:6px 0 0;padding-left:20px}\n.done a.btnlink{display:block;text-align:center;text-decoration:none;font:inherit;border-radius:10px;padding:10px 18px;border:1px solid var(--line);background:var(--panel2);color:var(--cyan)}\n</style>\n</head>\n<body>\n<main>\n  <h1>PG イベント登録</h1>\n  <p class=\"sub\">保存すると、スプレッドシートの「イベント」に入ります。HPとDiscordの告知（NANA Support）にもそのまま反映されます。詳細やルールの欄は、そのまま改行できます。</p>\n\n  <div class=\"done\" id=\"done\" hidden>\n    <h2>✅ 保存しました！</h2>\n    <p class=\"nm\" id=\"doneName\"></p>\n    <p class=\"info\" id=\"doneInfo\"></p>\n    <p class=\"info\" id=\"doneNews\"></p>\n    <p class=\"info\">HPとDiscordの告知に反映されます（HPは開き直すと出ます）。</p>\n    <div class=\"btns\">\n      <button type=\"button\" class=\"primary\" id=\"again\">＋ 続けて別のイベントを登録する</button>\n      <button type=\"button\" id=\"editMore\">このイベントをもう少し直す</button>\n      <a class=\"btnlink\" href=\"https://nana7x-x.github.io/playgame-site/#events\" target=\"_blank\" rel=\"noopener\">HPで確認する ↗</a>\n    </div>\n  </div>\n\n  <div id=\"editor\">\n  <div class=\"bar\">\n    <select id=\"pick\" aria-label=\"編集するイベント\"><option value=\"\">＋ 新しいイベントを登録する</option></select>\n    <button type=\"button\" id=\"reload\">一覧を読み直す</button>\n  </div>\n\n  <form id=\"f\" autocomplete=\"off\" novalidate onsubmit=\"return false\">\n    <fieldset><legend>基本</legend>\n      <div class=\"grid\">\n        <label class=\"full\"><span class=\"req\">イベント名</span><input name=\"イベント名\" maxlength=\"100\" placeholder=\"PROFLUX CUP 01\"><span class=\"hint\">「イベント名未定」のあいだは Discord の告知は出ません</span></label>\n        <label>種類<select name=\"種類\"><option>メイン</option><option>小規模</option><option>Nexus Server</option></select></label>\n        <label>形式<select name=\"形式\"><option>大会</option><option>祭り</option><option>交流会</option></select><span class=\"hint\">HPの「形式」の絞り込みに使います</span></label>\n        <label>対象<select name=\"対象\"><option>誰でも</option><option>配信者だけ</option><option>配信者と一般</option></select><span class=\"hint\">HPの「対象」の絞り込みに使います</span></label>\n        <label>ゲーム<input name=\"ゲーム\" list=\"games\" placeholder=\"例：VALORANT　複数なら Party Animals／Gang Beasts\"><span class=\"hint\">具体的なゲーム名を書いてください（「いろいろ」「パーティゲーム」はNG）。複数のときは「／」で区切ります</span></label>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>日程</legend>\n      <div class=\"grid\">\n        <label>実施日<input type=\"date\" name=\"日付\"><span class=\"hint\">まだ決まっていなければ空でOK</span></label>\n        <label>開始時刻<input type=\"time\" name=\"開始時刻\"><span class=\"hint\">入れると当日の朝と30分前に告知します</span></label>\n        <label id=\"monthBox\">実施予定の月（実施日が未定のとき）<input type=\"month\" name=\"月\"><span class=\"hint\">実施日を入れたら不要です</span></label>\n        <label>募集開始日<input type=\"date\" id=\"p1d\"><span class=\"hint\">この日の朝9時に「募集開始」を告知します</span></label>\n        <label>募集開始の時刻（任意）<input type=\"time\" id=\"p1t\"><span class=\"hint\">入れるとその時刻に告知します</span></label>\n        <label>募集締切日<input type=\"date\" id=\"p2d\"><span class=\"hint\">この日の朝9時に「今日が締切」を告知します</span></label>\n        <label>締切の時刻（任意）<input type=\"time\" id=\"p2t\"><span class=\"hint\">空ならその日いっぱい</span></label>\n        <input type=\"hidden\" name=\"募集期間\"><p class=\"hint full\" id=\"pOld\" hidden></p>\n        <label class=\"full\">参加記録をとるVC（任意）<input name=\"記録するVC\" placeholder=\"例：ロビー　カテゴリー名でもOK・複数なら「／」で区切る（例：ロビー／VALORANT大会）\"><span class=\"hint\">イベントの時間にここにいた人を、NANA Support が「出席」として記録します。空なら BOT の設定のVC</span></label>\n        <label class=\"full\">HPに出す日にちの書き方（ふだんは空でOK）<input name=\"日時\" placeholder=\"空なら実施日から自動で「2026/11/22（日）」\"><span class=\"hint\">「1月中（日程調整中）」のように書きたいときだけ使います</span></label>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>運営スタッフ募集（任意）</legend>\n      <div class=\"grid\">\n        <label>運営募集の開始日<input type=\"date\" name=\"運営募集開始\"><span class=\"hint\">この日の朝9時に「運営スタッフ募集！」を告知します（応募ボタンつき）</span></label>\n        <label>運営募集の締切日<input type=\"date\" name=\"運営募集締切\"><span class=\"hint\">この日の朝9時に「今日まで！」を告知します</span></label>\n        <label class=\"full\">募集する役割<input name=\"運営の役割\" placeholder=\"例：部屋立て 6人・アナウンス 1人\"><span class=\"hint\">「・」で区切ると、応募するときに役割を選べます。人数は書かなくてもOK</span></label>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>内容</legend>\n      <div class=\"grid\">\n        <div class=\"full tplbox\">\n          <div class=\"tplrow\"><b>📝 ひな形</b><button type=\"button\" class=\"tplbtn\" data-t=\"大会\">大会</button><button type=\"button\" class=\"tplbtn\" data-t=\"祭り\">祭り</button><button type=\"button\" class=\"tplbtn\" data-t=\"交流会\">交流会</button></div>\n          <p class=\"hint\">押すと詳細に書き方の見本が入ります（ルール・応募条件・参加方法も、空なら一緒に入ります）。（　）の中を書きかえて、いらない行は消してください。</p>\n          <details class=\"tips\"><summary>書き方のコツ</summary><ul>\n            <li>1行目に「どんなイベントか」をひとことで（HPの一覧とDiscordの告知でいちばん目に入ります）</li>\n            <li>長い文は書かずに、1行に1つずつ。「・」で始めると箇条書きっぽく読めます</li>\n            <li>日時・定員・募集期間は、それぞれの欄に書けばHPに表で出るので、詳細にはくり返さなくてOK</li>\n            <li>絵文字を見出しがわりにすると読みやすくなります（🏆 大会　🎉 祭り　🎮 交流会　📅 流れ　🎁 賞品）</li>\n          </ul></details>\n        </div>\n        <label class=\"full\">詳細<textarea name=\"詳細\" placeholder=\"どんなイベントか（上の「ひな形」を押すと見本が入ります）\"></textarea></label>\n        <label class=\"full\">ルール<textarea name=\"ルール\" placeholder=\"1行に1つ書くと、HPで箇条書きになります\"></textarea></label>\n        <label class=\"full\">備考<textarea name=\"備考\"></textarea></label>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>募集</legend>\n      <div class=\"grid\">\n        <label>募集状況<select name=\"募集状況\"><option>調整中</option><option>募集前</option><option>募集中</option><option>締切</option><option>開催終了</option></select></label>\n        <label>定員<input name=\"定員\" placeholder=\"8チーム\"></label>\n        <label class=\"full\">応募条件<textarea name=\"応募条件\" placeholder=\"1行に1つ書くと、HPで箇条書きになります\"></textarea></label>\n        <label class=\"full\">参加方法<textarea name=\"参加方法\" placeholder=\"Discordの募集開始のお知らせにある「📝 エントリー」ボタンから申し込み\"></textarea></label>\n        <div class=\"full tplbox\">\n          <b>📝 Discordのエントリー（申し込み）</b>\n          <div class=\"tplrow\" style=\"margin:6px 0 4px\"><span class=\"hint\">受付のしかた：</span>\n            <button type=\"button\" class=\"tplbtn\" data-mode=\"none\">申込不要</button>\n            <button type=\"button\" class=\"tplbtn\" data-mode=\"solo\">ひとりずつ申し込み</button>\n            <button type=\"button\" class=\"tplbtn\" data-mode=\"team\">代表者がチームでまとめて</button>\n            <button type=\"button\" class=\"tplbtn\" data-mode=\"roster\">リーダーが申し込み＋メンバーが各自入力</button>\n          </div>\n          <div class=\"tplrow\"><span class=\"hint\">ゲーム別の見本：</span>\n            <button type=\"button\" class=\"tplbtn\" data-f=\"valoTeam\">VALORANT 5人＋補欠</button>\n            <button type=\"button\" class=\"tplbtn\" data-f=\"apexTeam\">Apex 3人</button>\n            <button type=\"button\" class=\"tplbtn\" data-f=\"owTeam\">OW 5人＋補欠</button>\n            <button type=\"button\" class=\"tplbtn\" data-f=\"solo\">個人（ドラフトなど）</button>\n          </div>\n          <div class=\"grid\" style=\"margin-top:8px\">\n            <label>申込単位<input name=\"申込単位\" list=\"units\" placeholder=\"空なら申込不要（ボタンなし）\"><span class=\"hint\">「チーム（5人＋補欠1人）」なら5人で完了・6人まで。空のイベントにはエントリーボタンが付きません</span></label>\n            <label>受付上限（任意）<input name=\"受付上限\" inputmode=\"numeric\" placeholder=\"空なら定員の数字\"><span class=\"hint\">申し込み（チーム）の件数。超えても申し込めますが「参加できない可能性があります」と表示されます</span></label>\n            <label class=\"full\">申し込む人が入れる項目<textarea name=\"入力項目\" rows=\"2\" placeholder=\"チーム名（任意）／運営に共有しておきたいこと（任意）\"></textarea><span class=\"hint\">「／」区切りで最大5つ・1つ45文字まで。「（任意）」を付けると空でもOK</span></label>\n            <label class=\"full\" id=\"mfRow\">メンバーが各自入れる項目<textarea name=\"メンバー項目\" rows=\"2\" placeholder=\"活動名と読み方／VALORANTユーザー名#タグ／最高ランク・現在ランク／tracker.gg のURL\"></textarea><span class=\"hint\">書くと「リーダーが申し込み＋メンバーが各自入力」の形になります。Discord名・アイコンは自動</span></label>\n            <label>参加者ロール（任意）<input name=\"参加者ロール\" placeholder=\"例：PGP VALORANT LEAGUE 01\"><span class=\"hint\">エントリーした人に付けるロール。なければBOTが作ります</span></label>\n            <label>チームロール（任意）<input name=\"チームロール\" placeholder=\"例：T{番号}|{チーム名}\"><span class=\"hint\">{番号}→チーム番号、{チーム名}→チーム名。チーム名が空なら「T1」だけになります</span></label>\n            <div class=\"full\" id=\"entryPreview\"></div>\n          </div>\n        </div>\n        <div class=\"auto full\" id=\"auto\"></div>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>画像</legend>\n      <img class=\"imgprev\" id=\"imgPrev\" alt=\"イベント画像のプレビュー\" hidden>\n      <div class=\"imgrow\">\n        <label class=\"filebtn\">🖼 画像を選ぶ<input type=\"file\" id=\"imgFile\" accept=\"image/*\"></label>\n        <button type=\"button\" id=\"imgClear\" hidden>画像を外す</button>\n      </div>\n      <div class=\"grid\" style=\"margin-top:10px\">\n        <label class=\"full\">画像のURL（画像を選ぶと自動で入ります）<input name=\"画像\" type=\"url\" placeholder=\"https://...\"><span class=\"hint\">Discordの告知（募集開始・当日の朝）とHPのイベント詳細に出ます。横長（16:9くらい）がきれいに見えます。画像は登録した人のGoogleドライブ「PG イベント画像」に保存されます。</span></label>\n      </div>\n    </fieldset>\n\n    <fieldset><legend>リンク</legend>\n      <div class=\"grid\">\n        <label>リンク名<input name=\"リンク名\" placeholder=\"エントリー\"></label>\n        <label>リンクURL<input name=\"リンクURL\" type=\"url\" placeholder=\"https://...\"></label>\n        <label>配信URL<input name=\"配信URL\" type=\"url\" placeholder=\"https://youtube.com/...\"><span class=\"hint\">当日朝・30分前の告知に載ります</span></label>\n        <label>参加サーバー<input name=\"参加サーバー\" type=\"url\" placeholder=\"https://discord.gg/...\"><span class=\"hint\">募集開始・締切・当日朝の告知に載ります</span></label>\n      </div>\n    </fieldset>\n\n    <div class=\"actions\">\n      <label class=\"check newsck\"><input type=\"checkbox\" id=\"news\" checked><span id=\"newsLabel\">HPのお知らせに「情報を公開しました」を載せる</span></label>\n      <div id=\"err\" class=\"err\" role=\"alert\" hidden></div>\n      <span id=\"msg\" role=\"status\"></span>\n      <button type=\"button\" class=\"danger\" id=\"del\" hidden>このイベントを消す</button>\n      <button type=\"button\" class=\"primary\" id=\"save\">保存する</button>\n    </div>\n  </form>\n  </div>\n  <datalist id=\"units\"><option>チーム（5人）</option><option>部隊（3人）</option><option>個人</option><option>ペア（2人）</option></datalist>\n  <datalist id=\"games\"><option>VALORANT</option><option>OW</option><option>Apex</option><option>Minecraft</option><option>複数タイトル</option></datalist>\n</main>\n<script>\nconst $ = (s) => document.querySelector(s);\nconst form = $('#f');\nlet events = [], current = null;\nconst run = (fn, ...args) => new Promise((ok, ng) => {\n  const slow = setTimeout(() => { $('#msg').textContent = 'Googleからの返事を待っています…（30秒以上かかるときは、ページを開き直してください）'; }, 8000);\n  google.script.run.withSuccessHandler((r) => { clearTimeout(slow); ok(r); }).withFailureHandler((e) => { clearTimeout(slow); ng(e); })[fn](...args);\n});\nconst msg = (t, cls, title) => {\n  const err = cls === 'ng';\n  $('#err').hidden = !err; $('#err').textContent = err ? '⚠ ' + (title || '保存できませんでした') + '\\n' + t : '';\n  $('#msg').textContent = err ? '' : t; $('#msg').className = err ? '' : (cls || '');\n  if (err) $('#err').scrollIntoView({ block: 'center', behavior: 'smooth' });\n};\nconst busy = (on) => { $('#save').disabled = $('#del').disabled = on; };\n\n/* シートの表示（2027/01/23 や 2027-01-23、20:00:00）を入力欄の形にそろえる */\nconst toDate = (v) => { const m = /(\\d{4})\\D(\\d{1,2})\\D(\\d{1,2})/.exec(v || ''); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''; };\nconst toMonth = (v) => { const m = /(\\d{4})\\D(\\d{1,2})/.exec(v || ''); return m ? `${m[1]}-${m[2].padStart(2, '0')}` : ''; };\nconst toTime = (v) => { const m = /(\\d{1,2}):(\\d{2})/.exec(v || ''); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };\n\nfunction fill(e) {\n  current = e;\n  form.reset();\n  if (e) for (const el of form.elements) {\n    if (!el.name) continue;\n    const v = e[el.name] || '';\n    if (el.type === 'checkbox') el.checked = /^(済|確定|○|◯|TRUE|true|yes|1)$/.test(v);\n    else if (el.name === '日付') el.value = toDate(v);\n    else if (el.name === '月') el.value = toMonth(v);\n    else if (el.name === '開始時刻') el.value = toTime(v);\n    else if (el.tagName === 'SELECT') { if (![...el.options].some((o) => o.value === v) && v) el.add(new Option(v)); el.value = v || el.options[0].value; }\n    else el.value = v;\n  }\n  $('#del').hidden = !e;\n  $('#news').checked = !e;\n  $('#newsLabel').textContent = e ? 'HPのお知らせに「情報を更新しました」を載せる' : 'HPのお知らせに「情報を公開しました」を載せる';\n  periodToInputs(form.elements['募集期間'].value);\n  if (typeof entryPreview === 'function') entryPreview();\n  syncMonth();\n  showImg();\n  $('#save').textContent = e ? '変更を保存する' : '登録する';\n  showAuto(e);\n}\n/* 募集期間はシートに「2026/11/04-2026/12/05」（時刻つきなら「2026/11/04 12:00-2026/12/05 23:59」）の形で入れる */\nconst PERIOD = /(\\d{4})\\D(\\d{1,2})\\D(\\d{1,2})(?:\\s*(\\d{1,2}:\\d{2}))?\\s*[-〜～~－]\\s*(\\d{4})\\D(\\d{1,2})\\D(\\d{1,2})(?:\\s*(\\d{1,2}:\\d{2}))?/;\nconst ymd = (y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;\nfunction periodToInputs(v) {\n  const m = PERIOD.exec(v || '');\n  $('#p1d').value = m ? ymd(m[1], m[2], m[3]) : ''; $('#p1t').value = m && m[4] ? toTime(m[4]) : '';\n  $('#p2d').value = m ? ymd(m[5], m[6], m[7]) : ''; $('#p2t').value = m && m[8] ? toTime(m[8]) : '';\n  $('#pOld').hidden = !(v && !m);\n  $('#pOld').textContent = v && !m ? `前の書き方の募集期間：「${v}」→ 上の日付で選び直してください` : '';\n}\nfunction inputsToPeriod() {\n  const d1 = $('#p1d').value, d2 = $('#p2d').value, t1 = $('#p1t').value, t2 = $('#p2t').value;\n  if (!d1 && !d2) return $('#pOld').hidden ? '' : form.elements['募集期間'].value;\n  if (!d1 || !d2) throw new Error('募集期間は「募集開始日」と「募集締切日」の両方を入れてください（募集しないなら両方とも空に）');\n  if (d1 + (t1 || '') > d2 + (t2 || '99')) throw new Error('募集締切日が募集開始日より前になっています');\n  const sl = (d) => d.replace(/-/g, '/');\n  return `${sl(d1)}${t1 ? ' ' + t1 : ''}-${sl(d2)}${t2 ? ' ' + t2 : ''}`;\n}\nfunction showAuto(e) {\n  $('#auto').innerHTML = e && (e['募集開始'] || e['募集締切'])\n    ? `募集開始（自動）<b>${e['募集開始'] || '—'}</b>　募集締切（自動）<b>${e['募集締切'] || '—'}</b>`\n    : '保存すると、募集開始日・募集締切日がシートに入り、その日に告知されます。';\n}\nfunction label(e) { return `${e['日付'] || e['日時'] || e['月'] || ''}　${e['イベント名'] || '（名前なし）'}`; }\nasync function load(selectRow) {\n  msg('読み込み中…');\n  try {\n    events = await run('listEvents');\n    const pick = $('#pick');\n    pick.length = 1;\n    for (const e of events) pick.add(new Option(label(e), e.row));\n    pick.value = selectRow ? String(selectRow) : '';\n    const games = new Set(['VALORANT', 'OW', 'Apex', 'Minecraft']);\n    for (const e of events) for (const g of gameList(e['ゲーム'])) if (!VAGUE.test(g)) games.add(g);\n    $('#games').innerHTML = '';\n    for (const g of games) $('#games').append(new Option(g));\n    fill(events.find((e) => e.row === +pick.value) || null);\n    msg('');\n  } catch (err) { msg(err.message, 'ng'); }\n}\n$('#pick').addEventListener('change', (ev) => { fill(events.find((e) => e.row === +ev.target.value) || null); msg(''); });\n$('#reload').addEventListener('click', () => load(current && current.row));\nconst syncMonth = () => { const d = form.elements['日付'].value; if (d) form.elements['月'].value = d.slice(0, 7); $('#monthBox').hidden = !!d; };\nform.elements['日付'].addEventListener('change', syncMonth);\nform.elements['日付'].addEventListener('input', syncMonth);\n\n/* Enter キーなどでページが読み込み直されないよう、フォームの送信は使わずボタンで保存する */\nform.addEventListener('submit', (ev) => { ev.preventDefault(); save(); });\n$('#save').addEventListener('click', save);\nlet saving = false;\nfunction showDone(e) {\n  $('#doneName').textContent = e ? e['イベント名'] : '';\n  const parts = [];\n  if (e && (e['日時'] || e['日付'])) parts.push('日時：' + (e['日時'] || e['日付']) + (e['開始時刻'] ? ' ' + e['開始時刻'] + '〜' : ''));\n  if (e && (e['募集開始'] || e['募集締切'])) parts.push('募集開始：' + (e['募集開始'] || '—') + '　募集締切：' + (e['募集締切'] || '—'));\n  $('#doneInfo').textContent = parts.join('\\n');\n  $('#doneInfo').style.whiteSpace = 'pre-line';\n  $('#editor').hidden = true; $('#done').hidden = false;\n  window.scrollTo(0, 0);\n}\nfunction showEditor() { $('#done').hidden = true; $('#editor').hidden = false; window.scrollTo(0, 0); }\n$('#again').addEventListener('click', () => { $('#pick').value = ''; fill(null); msg(''); showEditor(); });\n$('#editMore').addEventListener('click', () => { msg(''); showEditor(); });\nasync function save() {\n  if (saving) return;\n  try { form.elements['募集期間'].value = inputsToPeriod(); } catch (err) { msg(err.message, 'ng'); return; }\n  const data = {};\n  for (const el of form.elements) if (el.name) data[el.name] = el.type === 'checkbox' ? (el.checked ? '済' : '') : el.value;\n  if (!data['イベント名'].trim()) { msg('イベント名を入れてください', 'ng'); return; }\n  if (!data['日付'] && !data['月']) { msg('実施日（未定なら実施予定の月）を入れてください', 'ng'); return; }\n  const gl = gameList(data['ゲーム']);\n  if (!gl.length) { msg('ゲームを入れてください（複数なら「／」で区切ります）', 'ng'); return; }\n  const bad = gl.find((g) => VAGUE.test(g));\n  if (bad) { msg(`ゲームは「${bad}」ではなく、具体的なゲーム名を書いてください（例：Party Animals／Gang Beasts）`, 'ng'); return; }\n  data['ゲーム'] = gl.join('／');\n  const ef = checkEntryFields(data['入力項目']) || checkEntryFields(data['メンバー項目']);\n  if (ef) { msg(ef, 'ng'); return; }\n  if (data['受付上限'] && !/^\\d+$/.test(data['受付上限'].trim())) { msg('受付上限は数字だけで書いてください（例：40）', 'ng'); return; }\n  for (const k of ['リンクURL', '配信URL', '参加サーバー', '画像']) if (data[k] && !/^https?:\\x2f\\x2f/.test(data[k])) { msg(`${k} は https: で始まるURLを書いてください`, 'ng'); return; }\n  /* 「日付」と「日時」の日にちが食い違っていたら止める（年の選び間違いを防ぐ） */\n  const shown = /(\\d{4})\\D(\\d{1,2})\\D(\\d{1,2})/.exec(data['日時'] || '');\n  if (data['日付'] && shown && toDate(shown[0]) !== data['日付']) {\n    msg(`「実施日」(${data['日付'].replace(/-/g, '/')}) と「HPに出す日にちの書き方」(${shown[0]}) の日にちが違います。どちらかを直すか、「HPに出す日にちの書き方」を空にしてください（実施日から自動で入ります）。`, 'ng'); return;\n  }\n  data.__news = $('#news').checked ? (current ? 'update' : 'new') : '';\n  saving = true; busy(true); msg('保存中…');\n  try {\n    const res = await run('saveEvent', data, current ? current.row : 0);\n    await load(res.row);\n    msg('');\n    showDone(res.saved || current);\n    $('#doneNews').textContent = res.news ? '📰 HPのお知らせにも載せました：' + res.news : '';\n  } catch (err) { msg((err && err.message) || String(err), 'ng'); console.error(err); }\n  saving = false; busy(false);\n}\n$('#del').addEventListener('click', async () => {\n  if (!current || !confirm(`「${current['イベント名']}」を消しますか？（HPと告知からも消えます）`)) return;\n  busy(true); msg('消しています…');\n  try { await run('deleteEvent', current.row); await load(); msg('消しました。', 'ok'); }\n  catch (err) { msg(err.message, 'ng'); }\n  busy(false);\n});\n/* 画像：選んだら横幅1600pxまでに縮めてGoogleドライブに保存し、URLを入れる */\nconst imgInput = form.elements['画像'];\nfunction showImg() {\n  const u = imgInput.value.trim();\n  $('#imgPrev').hidden = !u; $('#imgClear').hidden = !u;\n  if (u) $('#imgPrev').src = u; else $('#imgPrev').removeAttribute('src');\n}\nimgInput.addEventListener('change', showImg);\n$('#imgPrev').addEventListener('error', () => { $('#imgPrev').hidden = true; });\n$('#imgClear').addEventListener('click', () => { imgInput.value = ''; showImg(); });\nconst shrink = (file) => new Promise((ok, ng) => {\n  const img = new Image(), src = URL.createObjectURL(file);\n  img.onload = () => {\n    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));\n    const c = document.createElement('canvas');\n    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));\n    const g = c.getContext('2d'); g.fillStyle = '#0b0814'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);\n    URL.revokeObjectURL(src); ok(c.toDataURL('image/jpeg', 0.88));\n  };\n  img.onerror = () => { URL.revokeObjectURL(src); ng(new Error('この画像は読み込めませんでした。JPEG か PNG を選んでください。')); };\n  img.src = src;\n});\n$('#imgFile').addEventListener('change', async (ev) => {\n  const file = ev.target.files[0]; ev.target.value = '';\n  if (!file) return;\n  busy(true); msg('画像を縮めています…');\n  try {\n    const data = await shrink(file);\n    msg('画像をアップロード中…');\n    imgInput.value = await run('uploadImage', data);\n    showImg();\n    msg('画像を入れました。「' + $('#save').textContent + '」を押すと反映されます。', 'ok');\n  } catch (err) { msg((err && err.message) || String(err), 'ng', '画像を入れられませんでした'); }\n  busy(false);\n});\n/* 詳細のひな形 */\nconst TPL = {\n  '大会': {\n    '詳細': '🏆 （どんな大会か、ひとことで）\\n\\n📅 当日の流れ\\n・20:00 集合・ルール説明\\n・20:15 試合開始\\n・22:30ごろ 結果発表\\n\\n🎁 賞品・表彰\\n・（優勝チームに〇〇、MVPに〇〇）\\n\\n💬 ひとこと\\n（どんな人に来てほしいか、雰囲気など）',\n    'ルール': '試合形式：（トーナメント／総当たり／ポイント制）\\n1試合の形式：（BO1など）\\nマップ・モード：（運営が指定など）\\n遅刻・欠席：（開始時刻にそろわないチームは不戦敗など）',\n    '応募条件': 'PGのDiscordサーバーに参加していること\\nDiscordのVCで運営の話を聞けること\\n当日の開始時刻から最後まで参加できること',\n    '参加方法': 'Discordの募集開始のお知らせにある「📝 エントリー」ボタンから申し込み（代表者が1回申し込めばOK）'\n  },\n  '祭り': {\n    '詳細': '🎉 （どんな祭りか、ひとことで）\\n\\n🎮 部屋の例\\n・（ゲーム名）\\n・（ゲーム名）\\n\\n📌 楽しみ方\\n・好きな部屋に出入り自由\\n・途中参加・途中抜けOK\\n\\n💬 ひとこと\\n（初めての人へのメッセージなど）',\n    'ルール': '順位なし\\n好きな部屋に出入り自由\\n部屋ごとに担当の運営がいます',\n    '応募条件': 'PGのDiscordサーバーに参加していること',\n    '参加方法': '申込不要。当日、PGのDiscordのイベント用VCに来るだけでOK'\n  },\n  '交流会': {\n    '詳細': '🎮 （何をして遊ぶか、ひとことで）\\n\\n📌 こんな人におすすめ\\n・（初めての人、〇〇が好きな人など）\\n\\n💬 ひとこと\\n（雰囲気・用意するものなど）',\n    '応募条件': 'PGのDiscordサーバーに参加していること',\n    '参加方法': '申込不要。当日、PGのDiscordのイベント用VCに来るだけでOK'\n  }\n};\nfor (const b of document.querySelectorAll('.tplbtn[data-t]')) b.addEventListener('click', () => {\n  const t = TPL[b.dataset.t], el = form.elements['詳細'];\n  if (el.value.trim() && !confirm('いまの詳細を、ひな形で置きかえますか？')) return;\n  el.value = t['詳細'];\n  for (const k of ['ルール', '応募条件', '参加方法']) if (t[k] && !form.elements[k].value.trim()) form.elements[k].value = t[k];\n  form.elements['形式'].value = b.dataset.t;\n  el.focus(); el.setSelectionRange(0, 0);\n});\n/* エントリーの入力項目の見本 */\nconst FSET = {\n  valoTeam: ['チーム（5人＋補欠1人）', 'チーム名（任意）／運営に共有しておきたいこと（任意）', '活動名と読み方（例：なな・ナナ）／VALORANTユーザー名#タグ（例：NANA#0000）／最高ランク・現在ランク（例：ダイヤ2・プラチナ3）／VALORANT tracker.gg のURL', 'T{番号}|{チーム名}'],\n  apexTeam: ['部隊（3人）', '部隊名（任意）／運営に共有しておきたいこと（任意）', '活動名と読み方（例：なな・ナナ）／EA ID／最高ランク・現在ランク（例：ダイヤ2・プラチナ1）', 'T{番号}|{チーム名}'],\n  owTeam: ['チーム（5人＋補欠1人）', 'チーム名（任意）／運営に共有しておきたいこと（任意）', '活動名と読み方（例：なな・ナナ）／BattleTag（例：NANA#1234）／ランク・得意なロール（例：ダイヤ・サポート）', 'T{番号}|{チーム名}'],\n  solo: ['個人', '活動名と読み方（例：なな・ナナ）／ゲーム内ID／ランク（任意）／運営に共有しておきたいこと（任意）', '', '']\n};\nconst MODE = {\n  none: ['', '', '', ''],\n  solo: ['個人', '活動名と読み方（例：なな・ナナ）／ゲーム内ID／運営に共有しておきたいこと（任意）', '', ''],\n  team: ['チーム（5人）', 'チーム名／代表者のゲーム内ID／メンバー全員のゲーム内ID（1行に1人）／運営に共有しておきたいこと（任意）', '', ''],\n  roster: ['チーム（5人＋補欠1人）', 'チーム名（任意）／運営に共有しておきたいこと（任意）', '活動名と読み方（例：なな・ナナ）／ゲーム内ID／ランク', 'T{番号}|{チーム名}']\n};\nfunction setEntry(v) {\n  const f = form.elements;\n  if ((f['入力項目'].value.trim() || f['メンバー項目'].value.trim()) && !confirm('いまのエントリーの設定を置きかえますか？')) return;\n  f['申込単位'].value = v[0]; f['入力項目'].value = v[1]; f['メンバー項目'].value = v[2]; f['チームロール'].value = v[3];\n  if (v[0] && !f['参加者ロール'].value.trim()) f['参加者ロール'].value = (f['イベント名'].value || '').replace(/\\s*〜.*$/, '').trim();\n  if (!v[0]) f['参加者ロール'].value = '';\n  entryPreview();\n}\nfor (const b of document.querySelectorAll('[data-f]')) b.addEventListener('click', () => setEntry(FSET[b.dataset.f]));\nfor (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setEntry(MODE[b.dataset.mode]));\nconst esc = (t) => String(t).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));\nconst splitF = (v) => String(v || '').split(/\\s*[／\\n]\\s*/).map((x) => x.trim()).filter(Boolean);\nconst LONGF = /メンバー|全員|1行に|ひとこと|備考|メモ|自己紹介|意気込み|コメント|共有|伝えたい|要望/;\nfunction formBox(title, list) {\n  return '<div class=\"pv\"><b>' + esc(title) + '</b>' + list.map((x) => '<div class=\"pvf\"><span>' + esc(x.slice(0, 45)) + '</span><i>' +\n    (/[（(]任意[)）]/.test(x) ? '任意' : '必須') + (LONGF.test(x) ? '・複数行' : '') + '</i></div>').join('') + '</div>';\n}\nfunction entryPreview() {\n  const f = form.elements, box = document.getElementById('entryPreview'), unit = f['申込単位'].value.trim();\n  const ff = splitF(f['入力項目'].value), mf = splitF(f['メンバー項目'].value);\n  if (!unit) { box.innerHTML = '<p class=\"hint\">申込不要：Discordにエントリーボタンは付きません。</p>'; return; }\n  const nums = (unit.normalize('NFKC').match(/\\d+/g) || []).map(Number), min = nums[0] || 1, max = nums.reduce((a, b) => a + b, 0) || 10;\n  const team = /チーム|部隊|ペア|組/.test(unit), roster = mf.length > 0;\n  const evRole = f['参加者ロール'].value.trim(), pat = f['チームロール'].value.trim();\n  const tr = (name) => pat.replace(/\\{番号\\}/g, '1').replace(/\\{チーム名\\}/g, name);\n  const trEmpty = pat.replace(/\\{番号\\}/g, '1').replace(/\\s*[|｜\\-・:：／]?\\s*\\{チーム名\\}\\s*/g, '').trim();\n  let html = '<p class=\"hint\" style=\"margin:4px 0\">▼ Discordではこう見えます</p><div class=\"pvrow\">';\n  html += formBox(roster ? '① リーダーの入力画面（チーム登録）' : team ? '代表者の入力画面' : '申し込む人の入力画面', ff.length ? ff : ['（項目なし：標準の項目になります）']);\n  if (roster) html += formBox('② メンバーが各自入れる画面', mf);\n  html += '</div><p class=\"hint\">' + [\n    roster ? 'リーダーがメンバーを' + max + '人までまとめて選び、' + min + '人そろって全員が入力したら登録完了' + (max > min ? '（' + (min + 1) + '人目からは補欠）' : '') : team ? '代表者が1回申し込めばOK' : 'ひとりずつ申し込み',\n    'Discord名・アイコンは自動で受け取ります',\n    evRole || (roster && pat) ? '付くロール：' + [evRole && '「' + evRole + '」', roster && pat && ('「' + trEmpty + '」（チーム名なし）／「' + tr('チーム名') + '」')].filter(Boolean).join('＋') : ''\n  ].filter(Boolean).map(esc).join('<br>') + '</p>';\n  const errs = [checkEntryFields(f['入力項目'].value), checkEntryFields(f['メンバー項目'].value)].filter(Boolean);\n  if (errs.length) html += '<p class=\"hint\" style=\"color:#e66\">⚠ ' + esc(errs.join(' ／ ')) + '</p>';\n  box.innerHTML = html;\n}\nfor (const n of ['申込単位', '入力項目', 'メンバー項目', '参加者ロール', 'チームロール']) form.elements[n].addEventListener('input', entryPreview);\nfunction checkEntryFields(v) {\n  const list = String(v || '').split(/\\s*[／\\n]\\s*/).filter(Boolean);\n  if (list.length > 5) return `入力してもらう項目は5つまでです（いま${list.length}つ）`;\n  const long = list.find((x) => x.length > 45);\n  if (long) return `入力項目「${long.slice(0, 20)}…」が長すぎます（1つ45文字まで）`;\n  return '';\n}\n/* ゲーム名のチェック（具体的なゲーム名だけ） */\nconst VAGUE = /^(いろいろ|色々|パーティゲーム|協力ゲーム|スマホゲーム|Switch|スイッチ|人狼系|複数タイトル|未定|その他|ゲーム)$/i;\nconst gameList = (v) => String(v || '').split(/\\s*[／\\/、,]\\s*/).map((g) => g.trim()).filter(Boolean);\nload();\n</script>\n</body>\n</html>\n";
