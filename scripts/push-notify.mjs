// HPのプッシュ通知（OneSignal）を自動で送る。GitHub Actions から1日3回（朝9時・昼15時・夜21時ごろ）実行。
// 送るもの：
//   ・シート「お知らせ」に新しく増えた行
//   ・シート「イベント」で「募集開始」の日になったイベント（今日〜2日前までに始まったもの）
// 送ったものは data/push-sent.json に記録して、同じ通知を二度送らない。
// はじめての実行（push-sent.json がない）ときは、今あるものを「送った」ことにするだけで通知は送らない（昔のお知らせが一気に届かないように）。
// 必要なリポジトリの Secrets：ONESIGNAL_REST_API_KEY（OneSignal → Settings → Keys & IDs の REST API Key）
//   ※ 鍵がないときは何も送らず、記録も変えない。
// 試すだけ：node scripts/push-notify.mjs --dry  （送らずに、送る予定の通知を表示）
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const SHEET = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const APP_ID = '0e3f6f4b-ed46-4e6b-b550-21209b7338dc';
const SITE = 'https://nana7x-x.github.io/playgame-site/';
const FILE = new URL('../data/push-sent.json', import.meta.url);
const MAX_PER_RUN = 3; // 1回の実行で送る通知の上限（多いときは1通にまとめる）
const DRY = process.argv.includes('--dry');

export function parseCSV(t) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head = [], ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}
export const ymd = (v) => { const m = String(v || '').normalize('NFKC').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''; };
const jstDay = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** シートの行から「送る候補」を作る。key は二度送らないための目印。 */
/** 「区分」が提携・一般でなく、「掲載」が空か承認済みの行（PGの公式イベント） */
export const isOfficial = (e) => !/^(提携|一般)$/.test(String(e['区分'] || '').trim()) && ['', '承認済み'].includes(String(e['掲載'] || '').trim());
/** HPに載ってよい行（掲載が空か承認済み） */
export const isListed = (e) => ['', '承認済み'].includes(String(e['掲載'] || '').trim());
export function candidates({ news = [], events = [] }, now = Date.now()) {
  const out = [];
  for (const n of news) {
    if (!n['タイトル']) continue;
    out.push({ key: `news|${ymd(n['日付']) || n['日付']}|${n['タイトル']}`, title: n['タグ'] ? `PLAY GAME｜${n['タグ']}` : 'PLAY GAME｜お知らせ', body: n['タイトル'], url: n['URL'] || `${SITE}#news` });
  }
  const today = jstDay(now), from = jstDay(now - 2 * 86400e3);
  for (const e of events) {
    const name = e['イベント名'], open = ymd(e['募集開始']);
    if (!name || /未定/.test(name) || !open || open > today || open < from) continue;
    // 掲示板（提携・一般）のイベントと、承認済みでない行は通知しない（PGの公式イベントだけ）
    if (!isOfficial(e)) continue;
    const when = e['日時'] || (ymd(e['日付']) ? ymd(e['日付']).replace(/-/g, '/') : '');
    out.push({ key: `open|${name}|${open}`, title: 'PLAY GAME｜募集開始', body: `「${name}」${when ? `（${when}）` : ''}の募集がはじまりました！`, url: /^[a-z0-9]{4,16}$/.test(e['ID'] || '') ? `${SITE}#e-${e['ID']}` : `${SITE}#events` });
  }
  return out;
}
/** まだ送っていないものだけ。多いときは最後の1通にまとめる。 */
export function plan(list, sent) {
  const fresh = list.filter((c) => !sent.has(c.key));
  if (fresh.length <= MAX_PER_RUN) return fresh.map((c) => ({ ...c, keys: [c.key] }));
  const head = fresh.slice(0, MAX_PER_RUN - 1).map((c) => ({ ...c, keys: [c.key] }));
  const rest = fresh.slice(MAX_PER_RUN - 1);
  head.push({ keys: rest.map((c) => c.key), title: 'PLAY GAME｜お知らせ', body: `新しいお知らせが${rest.length}件あります（${cut(rest[0].body, 40)} ほか）`, url: SITE });
  return head;
}

async function sheet(name) {
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`シート「${name}」を読めませんでした (${r.status})`);
  return parseCSV(await r.text());
}
async function send(n, key) {
  const r = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { 'content-type': 'application/json', authorization: `Key ${key}` },
    body: JSON.stringify({ app_id: APP_ID, included_segments: ['Subscribed Users'], target_channel: 'push',
      headings: { en: cut(n.title, 60), ja: cut(n.title, 60) }, contents: { en: cut(n.body, 150), ja: cut(n.body, 150) }, url: n.url }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.errors) throw new Error(`OneSignal ${r.status}: ${JSON.stringify(body.errors ?? body)}`);
  return body.id;
}

async function main() {
  const key = process.env.ONESIGNAL_REST_API_KEY;
  let state = null;
  try { state = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* はじめて */ }
  const [news, events] = await Promise.all([sheet('お知らせ'), sheet('イベント')]);
  const list = candidates({ news, events });
  if (!state) {
    if (DRY) { console.log(`（はじめての実行なので、今ある ${list.length} 件は送らずに記録だけします）`); return; }
    await mkdir(new URL('../data/', import.meta.url), { recursive: true });
    await writeFile(FILE, JSON.stringify({ _note: '送ったプッシュ通知の目印（自動で書き換わります）', sent: list.map((c) => c.key) }, null, 1) + '\n');
    console.log(`はじめての実行：今ある ${list.length} 件を記録しました（通知は送っていません）`);
    return;
  }
  const sent = new Set(state.sent);
  const todo = plan(list, sent);
  if (!todo.length) { console.log('新しい通知はありません'); return; }
  if (DRY) { for (const n of todo) console.log(`[送る予定] ${n.title} / ${n.body} → ${n.url}`); return; }
  if (!key) { console.log(`ONESIGNAL_REST_API_KEY が未設定なので送りません（送る予定：${todo.length} 件）`); return; }
  for (const n of todo) {
    try { const id = await send(n, key); console.log(`送信: ${n.title} / ${n.body} (${id})`); n.keys.forEach((k) => sent.add(k)); }
    catch (e) { console.warn('送信失敗（次の実行でもう一度）:', e.message); }
  }
  // シートから消えたものの記録は不要（もう候補に出てこないので）
  const now = new Set(list.map((c) => c.key));
  const keep = [...sent].filter((k) => now.has(k));
  await writeFile(FILE, JSON.stringify({ ...state, sent: keep }, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
