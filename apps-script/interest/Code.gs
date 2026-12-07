/**
 * PG「気になる」ボタンの受け口（Google Apps Script）
 * HPのイベント詳細にある「♡ 気になる」が押されると、ここに届きます。
 *
 * ・「気になるログ」タブに 1人1イベント1行（イベントID・端末ごとの番号・押した日時）を記録
 * ・「イベント」タブの「気になる」列に、そのイベントの合計を書き込む（HPはこの列を表示）
 * ・同じ端末が同じイベントを何回押しても1回分。もう一度押すと取り消し
 * ・ログインなしで押せるので、数字は「目安」として見てください
 *
 * ウェブアプリとして公開するときは「実行するユーザー：自分」「アクセスできるユーザー：全員」。
 */
const SHEET_ID = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const TAB = 'イベント';
const HEADER_ROW = 2;
const LOG_TAB = '気になるログ';

function doGet() {
  return ContentService.createTextOutput('PG「気になる」ボタンの受け口です（HPから使います）');
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const id = String(body.id || '');
    const cid = String(body.cid || '');
    const on = body.on === true;
    if (!/^[a-z0-9]{4,16}$/.test(id) || !/^[a-zA-Z0-9-]{8,64}$/.test(cid)) return json_({ ok: false, error: 'bad request' });
    lock.waitLock(15000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const ev = ss.getSheetByName(TAB);
    const col = cols_(ev);
    const row = findRow_(ev, col, id);
    if (!row) return json_({ ok: false, error: 'unknown event' });

    const log = logSheet_(ss);
    const n = log.getLastRow() - 1;
    const data = n > 0 ? log.getRange(2, 1, n, 2).getValues() : [];
    let mine = -1, count = 0;
    data.forEach((r, i) => {
      if (String(r[0]) !== id) return;
      count++;
      if (String(r[1]) === cid) mine = i;
    });
    if (on && mine < 0) { log.appendRow([id, cid, new Date()]); count++; }
    if (!on && mine >= 0) { log.deleteRow(mine + 2); count--; }
    ev.getRange(row, col['気になる']).setValue(count);
    return json_({ ok: true, id: id, on: on, count: count });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/** 最初に1回だけ ▶ 実行：見出し・ログのタブを用意し、IDのないイベントにIDをつけ、合計を数え直す */
function setup() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const ev = ss.getSheetByName(TAB);
  const col = cols_(ev);
  logSheet_(ss);
  fillIds(ev, col);
  recount();
}

/** 「イベント」でIDが空の行（イベント名か月が入っている行）にIDをつける */
function fillIds(ev, col) {
  ev = ev || SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  col = col || cols_(ev);
  const last = ev.getLastRow();
  if (last <= HEADER_ROW) return;
  const n = last - HEADER_ROW;
  const ids = ev.getRange(HEADER_ROW + 1, col['ID'], n, 1).getDisplayValues();
  const names = ev.getRange(HEADER_ROW + 1, col['イベント名'], n, 1).getDisplayValues();
  const months = ev.getRange(HEADER_ROW + 1, col['月'], n, 1).getDisplayValues();
  const used = new Set(ids.map((r) => r[0]).filter(Boolean));
  let changed = false;
  ids.forEach((r, i) => {
    if (r[0] || (!names[i][0] && !months[i][0])) return;
    let id; do { id = newId_(); } while (used.has(id));
    used.add(id); r[0] = id; changed = true;
  });
  if (changed) ev.getRange(HEADER_ROW + 1, col['ID'], n, 1).setNumberFormat('@').setValues(ids);
}

/** ログから「気になる」列を全部数え直す（ずれたと思ったときに ▶ 実行） */
function recount() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const ev = ss.getSheetByName(TAB);
  const col = cols_(ev);
  const log = logSheet_(ss);
  const counts = {};
  const n = log.getLastRow() - 1;
  if (n > 0) log.getRange(2, 1, n, 1).getValues().forEach((r) => { const k = String(r[0]); counts[k] = (counts[k] || 0) + 1; });
  const last = ev.getLastRow();
  if (last <= HEADER_ROW) return;
  const ids = ev.getRange(HEADER_ROW + 1, col['ID'], last - HEADER_ROW, 1).getDisplayValues();
  ev.getRange(HEADER_ROW + 1, col['気になる'], last - HEADER_ROW, 1)
    .setValues(ids.map((r) => [r[0] ? (counts[r[0]] || 0) : '']));
}

function cols_(sh) {
  const head = sh.getRange(HEADER_ROW, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const col = {};
  head.forEach((h, i) => { if (String(h).trim()) col[String(h).trim()] = i + 1; });
  ['ID', '気になる'].forEach((k) => {
    if (col[k]) return;
    const c = sh.getLastColumn() + 1;
    if (sh.getMaxColumns() < c) sh.insertColumnAfter(sh.getMaxColumns());
    sh.getRange(HEADER_ROW, c).setValue(k);
    col[k] = c;
  });
  if (!col['イベント名'] || !col['月']) throw new Error('「イベント」タブの見出しが見つかりません');
  return col;
}

function findRow_(sh, col, id) {
  const last = sh.getLastRow();
  if (last <= HEADER_ROW) return 0;
  const ids = sh.getRange(HEADER_ROW + 1, col['ID'], last - HEADER_ROW, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return HEADER_ROW + 1 + i;
  return 0;
}

function logSheet_(ss) {
  let sh = ss.getSheetByName(LOG_TAB);
  if (!sh) {
    sh = ss.insertSheet(LOG_TAB);
    sh.getRange(1, 1, 1, 3).setValues([['イベントID', '端末', '押した日時']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function newId_() {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
