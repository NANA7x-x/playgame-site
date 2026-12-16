/**
 * PG 受付・記録の窓口（Google Apps Script）
 * ・HP（参加者向け）：Discordでログイン → サーバー参加の確認 → エントリー・気になるの受付（下の「HPの窓口」）
 * ・NANA Support（運営用BOT）：受付を取りに来て（pull）、結果を返し（ack）、エントリー状況をシートに書く
 * エントリーの正は、このスプレッドシートの「エントリーデータ」タブ。確定／キャンセル待ちはBOTが決めてここに書き、
 * 運営がこのタブで行を消す（取り消し）・チーム名を直すと、BOTが1分以内に読み直して Discord と HP に反映する。
 *
 * PG 参加記録の受け口（Google Apps Script）
 * NANA Support が、イベントが終わったら「だれが出席・欠席したか」をここに送ってきます。
 * スプレッドシートの「参加記録」タブに書き込み、「参加回数」タブで人ごとの出席回数を数えます。
 * エントリー（申し込み）が変わるたびに、「エントリー一覧」タブにも全イベントの申し込みを書きます。
 *
 * ・イベント登録ページ（もう1つの Apps Script）とは別のプロジェクトにしてください。
 * ・ウェブアプリとして公開するときは「次のユーザーとして実行：自分」「アクセスできるユーザー：全員」。
 *   合言葉（SECRET）が合わないと書き込まないので、URLを知られても大丈夫です。
 */
const SECRET = 'ここに合言葉';   // ← NANA Support の「参加記録 → スプレッドシート連携」で出る合言葉に書きかえる
const SHEET_ID = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const TAB = '参加記録';
const SUM_TAB = '参加回数';
const ENTRY_TAB = 'エントリー一覧';   // 見る用（1人1行）。正は下の DATA_TAB
const DATA_TAB = 'エントリーデータ'; // エントリーの正（1件1行）。見出しは BOT が送ってくる
const HEAD = ['キー', '日付', 'イベント名', 'イベントID', 'ユーザーID', '名前', '申込', 'チーム', 'VC（分）', 'チェックイン', '状態'];

/** 最初に1回だけ ▶実行：スプレッドシートを使う許可を出して、「参加記録」「参加回数」タブを作る */
function setup() {
  ensure_(SpreadsheetApp.openById(SHEET_ID), HEAD);
}

function doGet() {
  return ContentService.createTextOutput('PG 参加記録の受け口です（NANA Support から使います）');
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse(e.postData.contents);
    if (body.action) return out_(hp_(body));          // HP（参加者）から
    if (body.op) {                                    // NANA Support から（合言葉つき）
      if (!SECRET || SECRET === 'ここに合言葉' || body.secret !== SECRET) return out_({ ok: false, error: '合言葉が違います' });
      return out_(botOp_(body));
    }
    if (!SECRET || SECRET === 'ここに合言葉' || body.secret !== SECRET) return out_({ ok: false, error: '合言葉が違います（Apps Script の SECRET を確認して、新バージョンでデプロイしてください）' });
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sh = ensure_(ss, body.head);
    if ((body.days || []).length) save_(sh, body.head, body.rows || [], body.days);
    const res = { ok: true, n: (body.rows || []).length };
    if (body.entries) res.entries = saveEntries_(ss, body.entries);
    return out_(res);
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** 送られてきた日（イベントID|日付）の行を、まるごと新しい内容に入れかえる。何回送っても行は増えない。 */
function save_(sh, head, rows, days) {
  const last = sh.getLastRow();
  const old = last > 1 ? sh.getRange(2, 1, last - 1, head.length).getValues() : [];
  const drop = {};
  days.forEach(function (d) { drop[d] = true; });
  const keep = old.filter(function (r) { const k = String(r[0]).split('|'); return !drop[k[0] + '|' + k[1]]; });
  const all = keep.concat(rows).sort(function (a, b) {
    return String(b[1]).localeCompare(String(a[1])) || String(a[2]).localeCompare(String(b[2])) || (a[10] === '出席' ? 0 : 1) - (b[10] === '出席' ? 0 : 1);
  });
  if (last > 1) sh.getRange(2, 1, last - 1, head.length).clearContent();
  if (all.length) sh.getRange(2, 1, all.length, head.length).setNumberFormat('@').setValues(all.map(function (r) { return r.map(String); }));
}

/** エントリー一覧：送られてきたイベントの行をまるごと入れかえる（取り消された申し込みも消える）。新しいイベントが上。 */
function saveEntries_(ss, x) {
  const head = x.head, rows = x.rows || [];
  let sh = ss.getSheetByName(ENTRY_TAB);
  if (!sh) {
    sh = ss.insertSheet(ENTRY_TAB);
    sh.setFrozenRows(1);
    sh.hideColumns(1); // イベントIDは隠す
  }
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#2a1f45').setFontColor('#ffffff');
  const last = sh.getLastRow();
  const old = last > 1 ? sh.getRange(2, 1, last - 1, head.length).getValues() : [];
  const keep = old.filter(function (r) { return String(r[0]) && String(r[0]) !== String(x.eventId); });
  const num = function (v) { const n = parseInt(v, 10); return isNaN(n) ? 1e9 : n; };
  const all = keep.concat(rows).map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    return String(b.r[1]).localeCompare(String(a.r[1])) || String(a.r[2]).localeCompare(String(b.r[2])) || num(a.r[3]) - num(b.r[3]) || a.i - b.i;
  }).map(function (o) { return o.r; });
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(head.length, sh.getLastColumn())).clearContent();
  if (all.length) sh.getRange(2, 1, all.length, head.length).setNumberFormat('@').setValues(all.map(function (r) { return head.map(function (_, i) { return String(r[i] == null ? '' : r[i]); }); }));
  return rows.length;
}

function ensure_(ss, head) {
  let sh = ss.getSheetByName(TAB);
  if (!sh) {
    sh = ss.insertSheet(TAB);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#2a1f45').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.hideColumns(1); sh.hideColumns(4); // キー・イベントIDは隠す
  }
  if (!ss.getSheetByName(SUM_TAB)) {
    const s = ss.insertSheet(SUM_TAB);
    s.getRange('A1').setFormula("=QUERY('" + TAB + "'!A:K,\"select F, count(E) where K='出席' group by F order by count(E) desc label F '名前', count(E) '出席回数'\",1)");
    s.getRange('D1').setFormula("=QUERY('" + TAB + "'!A:K,\"select F, count(E) where K='欠席' group by F order by count(E) desc label F '名前', count(E) '欠席回数'\",1)");
    s.getRange('G1').setFormula("=QUERY('" + TAB + "'!A:K,\"select B, C, count(E) where K='出席' group by B, C order by B desc label B '日付', C 'イベント', count(E) '出席人数'\",1)");
    s.setFrozenRows(1);
  }
  return sh;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}


/* ==================================================================
 *  HPの窓口（B-1〜B-3・C-1・C-4・C-5）
 *  スクリプトのプロパティ（プロジェクトの設定 → スクリプト プロパティ）に入れるもの：
 *    DISCORD_CLIENT_ID … Discord Developer Portal → NANA Support → OAuth2 の CLIENT ID（Client Secret はいりません）
 *    GUILD_ID … PGサーバーのID
 *    HP_URL … https://nana7x-x.github.io/playgame-site/ （OAuth2 の Redirects にも同じURLを登録）
 *    INVITE_URL … PGサーバーの招待リンク
 * ================================================================== */
const Q_TAB = 'HP受付', TEAM_TAB = 'HPチーム', STATUS_TAB = 'エントリー状況', BOARD_TAB = '掲示板', EVENT_TAB = 'イベント', ARCHIVE_TAB = '過去のイベント';
const Q_HEAD = ['受付ID', '受付日時', '種類', 'シートID', 'イベント名', '日付', 'DiscordユーザーID', 'Discord名', '内容', '状態', '結果メモ', '処理日時'];
const TEAM_HEAD = ['チームコード', 'シートID', 'イベント名', '日付', 'リーダーID', 'チーム名', 'メンバー', '作成日時', '状態'];
const SESSION_HOURS = 6;
const prop_ = (k) => PropertiesService.getScriptProperties().getProperty(k) || '';
const now_ = () => Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
const uid_ = () => Utilities.getUuid().replace(/-/g, '').slice(0, 12);

/** タブがなければ作る（見出しは1行目）。既存のタブ・見出しは変えない */
function tab_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#2a1f45').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}
function rows_(sh, n) {
  const last = sh.getLastRow();
  return last > 1 ? sh.getRange(2, 1, last - 1, n).getDisplayValues() : [];
}

function hp_(b) {
  try {
    switch (b.action) {
      case 'config': return { ok: true, clientId: prop_('DISCORD_CLIENT_ID'), invite: prop_('INVITE_URL') };
      case 'login': return login_(b);
      case 'me': return me_(b);
      case 'interest': return interest_(b);
      case 'report': return report_(b);
      case 'teamInfo': {   // 招待リンクを開いたとき：どのイベントのチームか（中の個人情報は返さない）
        const ss0 = SpreadsheetApp.openById(SHEET_ID);
        const t = teamRows_(ss0).find((x) => x.code === String(b.code || '').toUpperCase().trim() && x.state === '作成中');
        if (!t) return { ok: false, error: 'チームが見つかりません（解散したか、もうエントリーを送ったチームです）' };
        return { ok: true, team: { code: t.code, sid: t.sid, name: t.name, date: t.date, team: t.team, count: t.members.length } };
      }
    }
    const u = session_(b.session);
    if (!u) return { ok: false, login: true, error: 'ログインが切れました。もう一度Discordでログインしてください。' };
    // サーバー参加の確認（毎回たしかめる）。参加していないと確定できない
    if (b.action !== 'cancel') {
      const m = member_(u);
      if (m === null) return { ok: false, login: true, error: 'Discordのログインが切れました。もう一度ログインしてください。' };
      if (!m) return { ok: false, notMember: true, invite: prop_('INVITE_URL'), error: 'PGのDiscordサーバーへの参加が確認できません。サーバーメンバーでないと、エントリー後のロール付与などができないため、エントリーを確定できません。先にサーバーに参加してください。' };
    }
    const ss = SpreadsheetApp.openById(SHEET_ID);
    switch (b.action) {
      case 'entry': return entry_(ss, u, b);
      case 'teamCreate': return teamCreate_(ss, u, b);
      case 'teamJoin': return teamJoin_(ss, u, b);
      case 'teamLeave': return teamLeave_(ss, u, b);
      case 'teamSubmit': return teamSubmit_(ss, u, b);
      case 'cancel': return cancel_(ss, u, b);
      case 'staff': return staff_(ss, u, b);
      case 'board': return board_(ss, u, b);
    }
    return { ok: false, error: '知らない操作です' };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ---------- Discordログイン（OAuth2：identify ＋ guilds.members.read） ---------- */
function discord_(path, token) {
  const r = UrlFetchApp.fetch('https://discord.com/api/v10' + path, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  return { code: r.getResponseCode(), body: r.getResponseCode() < 300 ? JSON.parse(r.getContentText()) : null };
}
function login_(b) {
  // HPがDiscordから直接もらったトークン（Client Secret はいらない方式）。念のため、Client Secret が設定してあれば code 方式も受ける
  let tok = { access_token: String(b.token || '') };
  if (!tok.access_token && b.code && prop_('DISCORD_CLIENT_SECRET')) {
    const r = UrlFetchApp.fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'post', muteHttpExceptions: true,
      payload: { client_id: prop_('DISCORD_CLIENT_ID'), client_secret: prop_('DISCORD_CLIENT_SECRET'), grant_type: 'authorization_code', code: String(b.code), redirect_uri: prop_('HP_URL') }
    });
    if (r.getResponseCode() < 300) tok = JSON.parse(r.getContentText());
  }
  if (!tok.access_token) return { ok: false, error: 'Discordでのログインに失敗しました。もう一度お試しください。' };
  const me = discord_('/users/@me', tok.access_token);
  if (!me.body) return { ok: false, error: 'Discordのアカウントを読めませんでした。' };
  const u = { id: me.body.id, name: me.body.global_name || me.body.username, username: me.body.username,
    avatar: me.body.avatar ? 'https://cdn.discordapp.com/avatars/' + me.body.id + '/' + me.body.avatar + '.png?size=256' : '', token: tok.access_token };
  const session = Utilities.getUuid();
  CacheService.getScriptCache().put('s:' + session, JSON.stringify(u), SESSION_HOURS * 3600);
  const m = member_(u);
  return { ok: true, session: session, user: pub_(u), member: !!m, invite: prop_('INVITE_URL') };
}
function session_(s) {
  if (!s) return null;
  const v = CacheService.getScriptCache().get('s:' + s);
  return v ? JSON.parse(v) : null;
}
const pub_ = (u) => ({ id: u.id, name: u.name, username: u.username, avatar: u.avatar });
/** PGサーバーのメンバーか。true／false、ログイン切れは null */
function member_(u) {
  const r = discord_('/users/@me/guilds/' + prop_('GUILD_ID') + '/member', u.token);
  if (r.code === 401) return null;
  return r.code === 200;
}

/* ---------- 受付箱（HP受付タブ）。確定はNANA Supportが決めて「状態」に書く ---------- */
function enqueue_(ss, type, u, ev, data) {
  const sh = tab_(ss, Q_TAB, Q_HEAD);
  const id = uid_();
  sh.appendRow([id, now_(), type, ev.sid || '', ev.name || '', ev.date || '', u.id, u.name, JSON.stringify(data || {}), '確認待ち', '', ''].map(String));
  return id;
}
function myRows_(ss, userId) {
  const sh = ss.getSheetByName(Q_TAB);
  if (!sh) return [];
  return rows_(sh, Q_HEAD.length).filter((r) => r[6] === String(userId)).map((r) => ({ id: r[0], at: r[1], type: r[2], sid: r[3], name: r[4], date: r[5], data: safe_(r[8]), state: r[9], note: r[10] }));
}
const safe_ = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };

/** イベント表の行（見出しの行は「イベント名」がある行を探す） */
function events_(ss) {
  const sh = ss.getSheetByName(EVENT_TAB);
  const v = sh.getDataRange().getDisplayValues();
  let h = 0;
  for (let i = 0; i < Math.min(5, v.length); i++) if (v[i].indexOf('イベント名') >= 0) { h = i; break; }
  const head = v[h];
  return { sh: sh, headRow: h + 1, head: head, list: v.slice(h + 1).map((r, i) => { const o = { _row: h + 2 + i }; head.forEach((k, j) => { if (k) o[k] = r[j]; }); return o; }).filter((o) => o['イベント名']) };
}
function findEvent_(ss, b) {
  const all = events_(ss).list;
  return all.find((e) => b.sid && e['ID'] === b.sid) || all.find((e) => e['イベント名'] === b.name && e['日付'] === b.date) || null;
}
const evKey_ = (e) => ({ sid: e['ID'] || '', name: e['イベント名'], date: e['日付'] });
/** 「2027-01-15 21:00」などを日本時間の Date に */
function when_(t, endOfDay) {
  const m = String(t || '').normalize('NFKC').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  if (m[4] != null) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]));
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + (endOfDay ? 1 : 0), -9, 0));
}
function startAt_(e) {
  const d = String(e['日付'] || ''), t = String(e['開始時刻'] || '').normalize('NFKC').match(/(\d{1,2}):(\d{2})/);
  return when_(d + (t ? ' ' + t[1] + ':' + t[2] : ''), false);
}
function entryOpen_(e) {
  if (!String(e['申込単位'] || '').trim()) return '申込不要のイベントです（当日そのまま参加できます）';
  const now = new Date(), o = when_(e['募集開始'], false), c = when_(e['募集締切'], true) || startAt_(e);
  if (o && now < o) return 'まだ募集が始まっていません';
  if (c && now >= c) return '募集は締め切りました';
  return '';
}
const isTeam_ = (e) => /チーム|部隊|ペア|組|デュオ|トリオ/.test(e['申込単位'] || '');
const isSolo_ = (e) => !isTeam_(e) || /SHUFFLE/i.test(e['イベント名'] || '');
const limits_ = (e) => { const n = (String(e['申込単位'] || '').normalize('NFKC').match(/\d+/g) || []).map(Number); return n.length ? { min: n[0], max: n.reduce((a, c) => a + c, 0) } : { min: 1, max: 10 }; };
const prize_ = (e) => /賞金/.test(e['形式'] || '');
function active_(rows, e, types) {
  return rows.filter((r) => types.indexOf(r.type) >= 0 && (r.sid ? r.sid === (e['ID'] || '') : r.name === e['イベント名'] && r.date === e['日付']) && !/取り消し|確定できない|NG/.test(r.state));
}
function ageCheck_(e, b) {
  if (prize_(e) && !b.adult) return '賞金大会は18歳以上の方のみ参加できます（「18歳以上です」にチェックしてください）';
  return '';
}

/** ひとりでエントリー（個人のイベント・SHUFFLE系） */
function entry_(ss, u, b) {
  const e = findEvent_(ss, b);
  if (!e) return { ok: false, error: 'イベントが見つかりません' };
  const ng = entryOpen_(e) || ageCheck_(e, b);
  if (ng) return { ok: false, error: ng };
  if (!isSolo_(e)) return { ok: false, error: 'このイベントはチームエントリーのみです（チームを作ってメンバーを招待してください）' };
  if (active_(myRows_(ss, u.id), e, ['entry']).length) return { ok: false, error: 'このイベントにはもうエントリーしています（マイページで確認できます）' };
  const id = enqueue_(ss, 'entry', u, evKey_(e), { mode: 'solo', fields: b.fields || [], adult: !!b.adult, avatar: u.avatar, username: u.username });
  return { ok: true, id: id, state: '確認待ち' };
}

/* ---------- チーム：リーダーが作る → メンバーがコードで参加（それぞれログイン＝在籍確認）→ 人数がそろったらリーダーが送信 ---------- */
function teams_(ss) { return tab_(ss, TEAM_TAB, TEAM_HEAD); }
function teamRows_(ss) { return rows_(teams_(ss), TEAM_HEAD.length).map((r, i) => ({ row: i + 2, code: r[0], sid: r[1], name: r[2], date: r[3], leader: r[4], team: r[5], members: safe_(r[6]) || [], at: r[7], state: r[8] })); }
function teamSave_(ss, t) {
  teams_(ss).getRange(t.row, 1, 1, TEAM_HEAD.length).setNumberFormat('@').setValues([[t.code, t.sid, t.name, t.date, t.leader, t.team, JSON.stringify(t.members), t.at, t.state]]);
}
function inTeam_(ss, e, userId) {
  return teamRows_(ss).find((t) => t.state === '作成中' && (t.sid ? t.sid === (e['ID'] || '') : t.name === e['イベント名'] && t.date === e['日付']) && t.members.some((m) => m.userId === userId));
}
function teamCreate_(ss, u, b) {
  const e = findEvent_(ss, b);
  if (!e) return { ok: false, error: 'イベントが見つかりません' };
  const ng = entryOpen_(e) || ageCheck_(e, b);
  if (ng) return { ok: false, error: ng };
  if (!isTeam_(e)) return { ok: false, error: 'このイベントは個人エントリーです' };
  if (inTeam_(ss, e, u.id) || active_(myRows_(ss, u.id), e, ['entry']).length) return { ok: false, error: 'このイベントにはもうチームに入っているか、エントリー済みです' };
  const code = uid_().slice(0, 8).toUpperCase();
  const k = evKey_(e);
  const t = { row: teams_(ss).getLastRow() + 1, code: code, sid: k.sid, name: k.name, date: k.date, leader: u.id, team: String(b.teamName || '').slice(0, 40),
    members: [{ userId: u.id, username: u.username, name: u.name, avatar: u.avatar, fields: b.memberFields || [], adult: !!b.adult }], at: now_(), state: '作成中', fields: b.fields || [] };
  t.members[0].teamFields = b.fields || [];
  teamSave_(ss, t);
  return { ok: true, code: code, team: teamPub_(t, e) };
}
function teamPub_(t, e) {
  const l = limits_(e || {});
  return { code: t.code, sid: t.sid, name: t.name, date: t.date, leader: t.leader, team: t.team, state: t.state, min: l.min, max: l.max,
    members: t.members.map((m) => ({ userId: m.userId, name: m.name, avatar: m.avatar })) };
}
function teamJoin_(ss, u, b) {
  const t = teamRows_(ss).find((x) => x.code === String(b.code || '').toUpperCase().trim());
  if (!t || t.state !== '作成中') return { ok: false, error: 'チームが見つかりません（コードを確認するか、リーダーに聞いてください）' };
  const e = findEvent_(ss, t);
  if (!e) return { ok: false, error: 'イベントが見つかりません' };
  const ng = entryOpen_(e) || ageCheck_(e, b);
  if (ng) return { ok: false, error: ng };
  const other = inTeam_(ss, e, u.id);
  if (other && other.code !== t.code) return { ok: false, error: 'このイベントでは、もうほかのチームに入っています' };
  if (active_(myRows_(ss, u.id), e, ['entry']).length) return { ok: false, error: 'このイベントにはもうエントリーしています' };
  const l = limits_(e);
  const mine = t.members.find((m) => m.userId === u.id);
  if (!mine && t.members.length >= l.max) return { ok: false, error: 'このチームはもう満員です（' + l.max + '人まで）' };
  const me = { userId: u.id, username: u.username, name: u.name, avatar: u.avatar, fields: b.memberFields || [], adult: !!b.adult };
  if (mine) Object.assign(mine, me); else t.members.push(me);
  teamSave_(ss, t);
  return { ok: true, team: teamPub_(t, e) };
}
function teamLeave_(ss, u, b) {
  const t = teamRows_(ss).find((x) => x.code === String(b.code || '').toUpperCase() && x.state === '作成中');
  if (!t) return { ok: false, error: 'チームが見つかりません' };
  if (t.leader === u.id) { t.state = '解散'; teamSave_(ss, t); return { ok: true, dissolved: true }; }
  t.members = t.members.filter((m) => m.userId !== u.id);
  teamSave_(ss, t);
  return { ok: true };
}
function teamSubmit_(ss, u, b) {
  const t = teamRows_(ss).find((x) => x.code === String(b.code || '').toUpperCase() && x.state === '作成中');
  if (!t) return { ok: false, error: 'チームが見つかりません' };
  if (t.leader !== u.id) return { ok: false, error: 'エントリーを送れるのはリーダーだけです' };
  const e = findEvent_(ss, t);
  if (!e) return { ok: false, error: 'イベントが見つかりません' };
  const ng = entryOpen_(e);
  if (ng) return { ok: false, error: ng };
  const l = limits_(e);
  if (t.members.length < l.min) return { ok: false, error: 'メンバーがそろっていません（あと' + (l.min - t.members.length) + '人。全員がこのチームに参加すると送れます）' };
  if (prize_(e) && t.members.some((m) => !m.adult)) return { ok: false, error: '賞金大会は18歳以上のみです。「18歳以上です」の確認がまだのメンバーがいます' };
  const leader = t.members.find((m) => m.userId === t.leader) || {};
  const id = enqueue_(ss, 'entry', u, { sid: t.sid, name: t.name, date: t.date }, { mode: 'team', teamName: t.team, fields: leader.teamFields || [], code: t.code,
    members: t.members.map((m) => ({ userId: m.userId, username: m.username, name: m.name, avatar: m.avatar, fields: m.fields || [] })) });
  t.state = '送信済み'; teamSave_(ss, t);
  return { ok: true, id: id, state: '確認待ち' };
}

/** キャンセル：当日開始3時間前まで */
function cancel_(ss, u, b) {
  const mine = myRows_(ss, u.id).find((r) => r.id === b.id);
  if (!mine) return { ok: false, error: '受付が見つかりません' };
  const e = findEvent_(ss, mine);
  const st = e && startAt_(e);
  if (mine.type === 'entry' && st && new Date() > new Date(st.getTime() - 3 * 3600000))
    return { ok: false, error: 'キャンセルは当日開始3時間前までです。それ以降の欠席は無断欠席として扱います（運営に連絡してください）' };
  enqueue_(ss, 'cancel', u, mine, { target: mine.id, kind: mine.type });
  return { ok: true };
}

/** 運営募集への応募：運営スタッフ募集はやめたので受け付けない（前の版のHPから送られてきたとき用） */
function staff_(ss, u, b) {
  return { ok: false, error: '運営スタッフの募集は終了しました。お手伝いしたい方は、Discordのお問い合わせから連絡してください。' };
}
/** マイページ：自分の受付とチーム */
function me_(b) {
  const u = session_(b.session);
  if (!u) return { ok: false, login: true };
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const m = member_(u);
  const teams = teamRows_(ss).filter((t) => t.state === '作成中' && t.members.some((x) => x.userId === u.id));
  const evs = events_(ss).list;
  return { ok: true, user: pub_(u), member: m === true, login: m === null, invite: prop_('INVITE_URL'), rows: myRows_(ss, u.id),
    teams: teams.map((t) => teamPub_(t, evs.find((e) => (t.sid && e['ID'] === t.sid) || (e['イベント名'] === t.name && e['日付'] === t.date)))) };
}

/* ---------- 気になる（C-1）：ログインなしで押せる。多重はHP側の保存で抑える（数字は目安） ---------- */
function interest_(b) {
  {   // doPost で順番待ち（ロック）しているので、ここではロックしない
    const ss = SpreadsheetApp.openById(SHEET_ID), ev = events_(ss);
    const col = ev.head.indexOf('気になる') + 1;
    if (!col) return { ok: false, error: '「気になる」列がありません' };
    const e = ev.list.find((x) => b.sid && x['ID'] === b.sid) || ev.list.find((x) => x['イベント名'] === b.name && x['日付'] === b.date);
    if (!e) return { ok: false, error: 'イベントが見つかりません' };
    const cell = ev.sh.getRange(e._row, col);
    const n = Math.max(0, (parseInt(cell.getValue(), 10) || 0) + (b.on ? 1 : -1));
    cell.setValue(n);
    return { ok: true, count: n };
  }
}

/* ---------- 掲示板：HPの掲示板はなくしたので受け付けない（前の版のHPから送られてきたとき用） ---------- */
function board_(ss, u, b) {
  return { ok: false, error: '掲示板の受付は終了しました。提携のご相談は、Discordのお問い合わせから連絡してください。' };
}
/** 通報（掲示板の投稿あて）：掲示板をなくしたので受け付けない */
function report_(b) {
  return { ok: false, error: '掲示板の受付は終了しました' };
}

/* ==================================================================
 *  NANA Support（BOT）からの操作。合言葉が合ったときだけ
 * ================================================================== */
function botOp_(b) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  if (b.op === 'ping') return { ok: true, version: 3 };
  if (b.op === 'entriesSync') return entriesSync_(ss, b);
  if (b.op === 'pull') {
    const sh = tab_(ss, Q_TAB, Q_HEAD);
    const list = rows_(sh, Q_HEAD.length).map((r) => ({ id: r[0], at: r[1], type: r[2], sid: r[3], name: r[4], date: r[5], userId: r[6], userName: r[7], data: safe_(r[8]), state: r[9] }))
      .filter((r) => r.state === '確認待ち').slice(0, 100);
    return { ok: true, rows: list };
  }
  if (b.op === 'ack') {
    const sh = tab_(ss, Q_TAB, Q_HEAD);
    const ids = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().map((r) => r[0]) : [];
    let n = 0;
    (b.results || []).forEach((x) => {
      const i = ids.indexOf(String(x.id));
      if (i < 0) return;
      sh.getRange(i + 2, 10, 1, 3).setNumberFormat('@').setValues([[String(x.state || ''), String(x.note || ''), now_()]]);
      n++;
    });
    return { ok: true, n: n };
  }
  if (b.op === 'status' || b.op === 'board') {
    const sh = tab_(ss, b.op === 'status' ? STATUS_TAB : BOARD_TAB, b.head);
    sh.getRange(1, 1, 1, b.head.length).setValues([b.head]);
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, Math.max(b.head.length, sh.getLastColumn())).clearContent();
    if ((b.rows || []).length) sh.getRange(2, 1, b.rows.length, b.head.length).setNumberFormat('@').setValues(b.rows.map((r) => b.head.map((_, i) => String(r[i] == null ? '' : r[i]))));
    return { ok: true, n: (b.rows || []).length };
  }
  if (b.op === 'archive') return { ok: true, n: archive_(ss, b.rows || []) };
  return { ok: false, error: '知らない操作です' };
}

/** エントリーデータ（エントリーの正）。BOTが送ってきたイベントの行をまるごと入れかえて（onlyIfEmpty のときは
 *  タブが空のときだけ書く＝最初の1回）、タブの全部の行を返す。運営が手で直した行も、そのまま BOT が読み直す。 */
function entriesSync_(ss, b) {
  const head = b.head || [];
  if (!head.length) return { ok: false, error: '見出しがありません' };
  let sh = ss.getSheetByName(DATA_TAB);
  if (!sh) {
    sh = ss.insertSheet(DATA_TAB);
    sh.setFrozenRows(1);
    // 見るのは「イベント名・種類・ユーザーID・名前・チーム名・チーム番号・受付日時」。ほかはBOT用なので隠す
    [1, 9, 10, 11, 12, 13, 14, 15, 16].forEach((c) => { if (c <= head.length) sh.hideColumns(c); });
  }
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#2a1f45').setFontColor('#ffffff');
  const last = sh.getLastRow();
  const old = last > 1 ? sh.getRange(2, 1, last - 1, head.length).getDisplayValues() : [];
  const ids = {};
  (b.eventIds || []).forEach((id) => { ids[String(id)] = true; });
  const used = old.filter((r) => r.some((c) => String(c).trim()));
  let wrote = false;
  if ((b.eventIds || []).length && (!b.onlyIfEmpty || !used.length)) {
    const keep = used.filter((r) => !ids[String(r[0]).trim()]);
    const all = keep.concat((b.rows || []).map((r) => head.map((_, i) => String(r[i] == null ? '' : r[i]))));
    if (last > 1) sh.getRange(2, 1, last - 1, Math.max(head.length, sh.getLastColumn())).clearContent();
    if (all.length) sh.getRange(2, 1, all.length, head.length).setNumberFormat('@').setValues(all);
    wrote = true;
  }
  if (b.read === false) return { ok: true, wrote: wrote };
  const n = sh.getLastRow();
  return { ok: true, wrote: wrote, rows: n > 1 ? sh.getRange(2, 1, n - 1, head.length).getDisplayValues() : [] };
}

/** 過去のイベント（D-2）：イベント名＋日付が同じ行は書きかえ、なければ足す。見出しは変えない */
function archive_(ss, list) {
  const sh = ss.getSheetByName(ARCHIVE_TAB);
  if (!sh) return 0;
  const v = sh.getDataRange().getDisplayValues(), head = v[0];
  const ci = (k) => head.indexOf(k);
  let n = 0;
  list.forEach((a) => {
    const r = v.findIndex((row, i) => i > 0 && row[ci('イベント名')] === a['イベント名'] && row[ci('日付')] === a['日付']);
    const line = head.map((k, i) => (k in a ? String(a[k]) : r > 0 ? v[r][i] : ''));
    if (r > 0) sh.getRange(r + 1, 1, 1, head.length).setNumberFormat('@').setValues([line]);
    else { sh.insertRowAfter(1); sh.getRange(2, 1, 1, head.length).setNumberFormat('@').setValues([line]); }
    n++;
  });
  return n;
}

/** HPの窓口を使う前に1回だけ ▶実行：Discord に問い合わせる許可（外部サービスへの接続）を出す */
function authorizeDiscord() {
  const r = UrlFetchApp.fetch('https://discord.com/api/v10/gateway', { muteHttpExceptions: true });
  Logger.log('Discord への接続：' + r.getResponseCode() + '（200ならOK）');
}

/** 最初に1回だけ ▶実行してもよい：イベント表の「最後」に、まだない列（ピックアップ・掲載）を足す（既存の列は動かさない） */
function addColumns() {
  const ev = events_(SpreadsheetApp.openById(SHEET_ID));
  ['ピックアップ'].forEach((k) => {
    if (ev.head.indexOf(k) >= 0) return;
    const c = ev.sh.getLastColumn() + 1;
    ev.sh.getRange(ev.headRow, c).setValue(k);
    ev.head.push(k);
  });
}
