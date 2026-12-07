/**
 * PG イベント掲示板の受け口（Google Apps Script）
 *
 * ・NANA Support から：提携イベントの行を「イベント」タブに書く／掲載の状態を変える／月ごとの数字を送る（合言葉が必要）
 * ・HP から：「気になる」の数・閲覧数・通報を数える（合言葉なし。数字は目安）
 * ・毎日1回、「数字」タブに今月の数字をまとめる。1時間ごとに、IDのない行にIDを付ける。
 *
 * イベント登録ページ・参加記録とは別のプロジェクトにしてください。
 * ウェブアプリとして公開するときは「次のユーザーとして実行：自分」「アクセスできるユーザー：全員」。
 */
const SECRET = 'ここに合言葉';     // ← NANA Support の「🤝 掲示板 → シート連携」で出る合言葉に書きかえる
const SHEET_ID = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const TAB = 'イベント';
const HEADER_ROW = 2;
const STATS_TAB = '数字';
const REPORT_HIDE = 3;            // 提携・一般のイベントは、HPからの通報がこの数で自動で非表示
const OPS_WEBHOOK = '';           // 任意：自動で非表示にしたときに知らせる、運営用チャンネルのWebhook URL
// 掲示板で使う列。なければ setup() が見出しの右端に足す
const BOARD_COLS = ['ID', '区分', '主催', '掲載', '場所', '終了時刻', '気になる数', 'ピックアップ', '通報数'];
// NANA Support が書いてよい列（これ以外は触らない）
const WRITABLE = ['ID', '区分', '主催', '掲載', 'イベント名', '月', '日付', '日時', '開始時刻', '終了時刻', '場所', 'ゲーム', '詳細', '画像', '種類', '募集状況', '確定'];
const STATS_HEAD = ['月', '掲載（公式）', '掲載（提携）', '掲載（一般）', 'ゲーム別', '気になるの合計', 'HPの訪問', 'Discordからの訪問', 'イベント詳細の表示',
  '提携サーバー数', '提携の登録', '提携の承認', '提携の却下', '通報で非表示', 'Discordへの配信数', '更新'];

/** 最初に1回だけ ▶実行：列を足し、IDを付け、「数字」タブと自動実行（毎時・毎日）を作る */
function setup() {
  const sh = sheet_();
  const head = headRow_(sh);
  BOARD_COLS.forEach(function (c) {
    if (head.indexOf(c) < 0) { sh.getRange(HEADER_ROW, sh.getLastColumn() + 1).setValue(c); head.push(c); }
  });
  fillIds();
  statsSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('fillIds').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('updateStats').timeBased().everyDays(1).atHour(5).create();
  updateStats();
}

function doGet() {
  return ContentService.createTextOutput('PG イベント掲示板の受け口です（NANA Support とHPから使います）');
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: '読めませんでした' }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    // ---- HPから（合言葉なし）。同じ端末からの連打は CacheService で少しだけ抑える
    if (body.action === 'interest') return out_(interest_(String(body.id || ''), Number(body.delta) < 0 ? -1 : 1));
    if (body.action === 'hit') return out_(hit_(String(body.kind || ''), String(body.src || '')));
    if (body.action === 'report') return out_(report_(String(body.id || '')));
    // ---- NANA Support から（合言葉が必要）
    if (!SECRET || SECRET === 'ここに合言葉' || body.secret !== SECRET) return out_({ ok: false, error: '合言葉が違います（Apps Script の SECRET を確認して、新バージョンでデプロイしてください）' });
    if (body.action === 'ping') return out_({ ok: true });
    if (body.action === 'upsert') return out_(upsert_(body.row || {}));
    if (body.action === 'stats') return out_(botStats_(body.stats || {}));
    return out_({ ok: false, error: 'action が違います' });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- 行の読み書き ----------
function sheet_() {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  if (!sh) throw new Error('「' + TAB + '」シートが見つかりません');
  return sh;
}
function headRow_(sh) { return sh.getRange(HEADER_ROW, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); }); }
function col_(sh) {
  const c = {};
  headRow_(sh).forEach(function (h, i) { if (h) c[h] = i + 1; });
  BOARD_COLS.forEach(function (k) { if (!c[k]) throw new Error('「' + k + '」列がありません。Apps Script で setup を1回実行してください'); });
  return c;
}
function rowOf_(sh, c, id) {
  if (!id) return 0;
  const last = sh.getLastRow();
  if (last <= HEADER_ROW) return 0;
  const ids = sh.getRange(HEADER_ROW + 1, c['ID'], last - HEADER_ROW, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return HEADER_ROW + 1 + i;
  return 0;
}
function emptyRow_(sh, c) {
  const last = Math.max(sh.getLastRow(), HEADER_ROW + 1);
  const n = last - HEADER_ROW;
  const names = sh.getRange(HEADER_ROW + 1, c['イベント名'], n, 1).getDisplayValues();
  const months = sh.getRange(HEADER_ROW + 1, c['月'], n, 1).getDisplayValues();
  const ids = sh.getRange(HEADER_ROW + 1, c['ID'], n, 1).getDisplayValues();
  for (let i = 0; i < n; i++) if (!names[i][0] && !months[i][0] && !ids[i][0]) return HEADER_ROW + 1 + i;
  return last + 1;
}

/** 掲示板のイベント（提携・一般）を ID で探して書き換える。なければ空いている行に足す */
function upsert_(row) {
  const id = String(row['ID'] || '');
  if (!/^[a-z][0-9a-z]{4,20}$/.test(id)) return { ok: false, error: 'ID が正しくありません' };
  if (!/^(提携|一般)$/.test(String(row['区分'] || ''))) return { ok: false, error: '区分は 提携 か 一般 だけ書けます' };
  const sh = sheet_(), c = col_(sh);
  let r = rowOf_(sh, c, id);
  if (r && !/^(提携|一般)$/.test(sh.getRange(r, c['区分']).getDisplayValue())) return { ok: false, error: '公式のイベントの行は書き換えられません' };
  if (!r) r = emptyRow_(sh, c);
  WRITABLE.forEach(function (k) {
    if (!(k in row) || !c[k]) return;
    const cell = sh.getRange(r, c[k]);
    cell.setNumberFormat('@');
    cell.setValue(String(row[k] == null ? '' : row[k]).slice(0, 2000));
  });
  return { ok: true, row: r };
}

/** IDのない行（公式のイベント）に ID を付ける。HPの個別リンク・気になるボタンに使う */
function fillIds() {
  const sh = sheet_(), c = col_(sh);
  const last = sh.getLastRow();
  if (last <= HEADER_ROW) return;
  const n = last - HEADER_ROW;
  const names = sh.getRange(HEADER_ROW + 1, c['イベント名'], n, 1).getDisplayValues();
  const range = sh.getRange(HEADER_ROW + 1, c['ID'], n, 1);
  const ids = range.getDisplayValues();
  let changed = false;
  for (let i = 0; i < n; i++) {
    if (names[i][0] && !ids[i][0]) { ids[i][0] = 'e' + Utilities.getUuid().replace(/-/g, '').slice(0, 9); changed = true; }
  }
  if (changed) { range.setNumberFormat('@'); range.setValues(ids); }
}

// ---------- HPから ----------
/** 同じ種類の操作を、1分に max 回まで（HPのボタン連打・いたずら対策。数字は目安） */
function limited_(key, max) {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(key) || 0);
  if (n >= max) return true;
  cache.put(key, String(n + 1), 60);
  return false;
}
function interest_(id, delta) {
  if (limited_('interest:' + id, 60)) return { ok: false, error: 'busy' };
  const sh = sheet_(), c = col_(sh), r = rowOf_(sh, c, id);
  if (!r) return { ok: false, error: 'not found' };
  const cell = sh.getRange(r, c['気になる数']);
  const n = Math.max(0, (Number(cell.getValue()) || 0) + delta);
  cell.setValue(n);
  return { ok: true, count: n };
}
function report_(id) {
  if (limited_('report:' + id, 10)) return { ok: false, error: 'busy' };
  const sh = sheet_(), c = col_(sh), r = rowOf_(sh, c, id);
  if (!r) return { ok: false, error: 'not found' };
  const cell = sh.getRange(r, c['通報数']);
  const n = (Number(cell.getValue()) || 0) + 1;
  cell.setValue(n);
  const kind = sh.getRange(r, c['区分']).getDisplayValue();
  if (/^(提携|一般)$/.test(kind) && n >= REPORT_HIDE && sh.getRange(r, c['掲載']).getDisplayValue() === '承認済み') {
    sh.getRange(r, c['掲載']).setValue('非表示');
    notify_('🚩 HPからの通報が ' + n + ' 件集まったので、「' + sh.getRange(r, c['イベント名']).getDisplayValue() + '」（' + kind + '・ID ' + id + '）をHPで非表示にしました。シートの「掲載」列で確認してください。');
  }
  return { ok: true };
}
function notify_(text) {
  if (!OPS_WEBHOOK) return;
  try { UrlFetchApp.fetch(OPS_WEBHOOK, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }), muteHttpExceptions: true }); } catch (err) {}
}
/** HPの訪問（kind=visit、src=discord ならDiscordから）と、イベント詳細の表示（kind=view）を今月の行に数える */
function hit_(kind, src) {
  if (limited_('hit', 300)) return { ok: false, error: 'busy' };
  const key = kind === 'view' ? 'イベント詳細の表示' : kind === 'visit' ? (src === 'discord' ? 'Discordからの訪問' : 'HPの訪問') : '';
  if (!key) return { ok: false };
  const s = statsRow_(thisMonth_());
  const cell = s.sh.getRange(s.row, STATS_HEAD.indexOf(key) + 1);
  cell.setValue((Number(cell.getValue()) || 0) + 1);
  return { ok: true };
}

// ---------- 数字 ----------
function thisMonth_() { return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM'); }
function statsSheet_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(STATS_TAB);
  if (!sh) { sh = ss.insertSheet(STATS_TAB); sh.getRange(1, 1, 1, STATS_HEAD.length).setValues([STATS_HEAD]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function statsRow_(month) {
  const sh = statsSheet_();
  const last = sh.getLastRow();
  if (last > 1) {
    const months = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (let i = 0; i < months.length; i++) if (months[i][0] === month) return { sh: sh, row: i + 2 };
  }
  sh.insertRowBefore(2);
  sh.getRange(2, 1).setNumberFormat('@').setValue(month);
  return { sh: sh, row: 2 };
}
function setStats_(month, values) {
  const s = statsRow_(month);
  Object.keys(values).forEach(function (k) {
    const i = STATS_HEAD.indexOf(k);
    if (i > 0) s.sh.getRange(s.row, i + 1).setValue(values[k]);
  });
  s.sh.getRange(s.row, STATS_HEAD.indexOf('更新') + 1).setValue(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'));
}
/** NANA Support から届く、掲示板の数字（提携サーバー数・登録・承認など） */
function botStats_(stats) {
  const month = String(stats['月'] || thisMonth_());
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: '月が正しくありません' };
  const v = {};
  Object.keys(stats).forEach(function (k) { if (k !== '月' && STATS_HEAD.indexOf(k) > 0) v[k] = Number(stats[k]) || 0; });
  setStats_(month, v);
  return { ok: true };
}
/** シートから、今月の掲載数（区分別・ゲーム別）と気になるの合計をまとめる（毎日5時） */
function updateStats() {
  const sh = sheet_(), c = col_(sh);
  const last = sh.getLastRow();
  if (last <= HEADER_ROW) return;
  const month = thisMonth_();
  const rows = sh.getRange(HEADER_ROW + 1, 1, last - HEADER_ROW, sh.getLastColumn()).getDisplayValues();
  const get = function (r, k) { return c[k] ? String(r[c[k] - 1]).trim() : ''; };
  const count = { '公式': 0, '提携': 0, '一般': 0 }, games = {};
  let interest = 0;
  rows.forEach(function (r) {
    if (!get(r, 'イベント名')) return;
    const m = (/(\d{4})\D(\d{1,2})/.exec(get(r, '月') || get(r, '日付')) || []);
    if (!m[1] || m[1] + '-' + ('0' + m[2]).slice(-2) !== month) return;
    const st = get(r, '掲載');
    if (st && st !== '承認済み') return;
    const kind = /^(提携|一般)$/.test(get(r, '区分')) ? get(r, '区分') : '公式';
    count[kind]++;
    get(r, 'ゲーム').split(/\s*[／\/、,]\s*/).filter(String).forEach(function (g) { games[g] = (games[g] || 0) + 1; });
    interest += Number(get(r, '気になる数')) || 0;
  });
  setStats_(month, {
    '掲載（公式）': count['公式'], '掲載（提携）': count['提携'], '掲載（一般）': count['一般'],
    'ゲーム別': Object.keys(games).sort(function (a, b) { return games[b] - games[a]; }).map(function (g) { return g + ' ' + games[g]; }).join(' / '),
    '気になるの合計': interest,
  });
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
