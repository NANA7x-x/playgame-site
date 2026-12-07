// イベントごとのシェア用ページ（e/<ID>/index.html）を作る。GitHub Actions から1日3回実行。
// XやDiscordにリンクを貼ったとき、イベント名・日時・画像入りのカードが出るようにするためのページで、
// 人が開くとすぐにHPのそのイベントの詳細へ移動する。
// シートの「イベント」でIDが入っている行だけ作る。シートから消えたイベントのページは消す。
// 試すだけ：node scripts/build-event-pages.mjs --dry
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { parseCSV, ymd, isListed } from './push-notify.mjs';

const SHEET = '1LB24cc6LTDr2vjWspo_GD8tI6QsYJ1Y7x2V4LCLdo_0';
const SITE = 'https://nana7x-x.github.io/playgame-site/';
const DIR = new URL('../e/', import.meta.url);
const DRY = process.argv.includes('--dry');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function page(e) {
  const id = e['ID'];
  const name = e['イベント名'];
  const when = e['日時'] || (ymd(e['日付']) ? ymd(e['日付']).replace(/-/g, '/') : '日程調整中');
  const games = String(e['ゲーム'] || '').split(/\s*[／/、,]\s*/).filter(Boolean).join('／');
  const detail = String(e['詳細'] || '').replace(/\s+/g, ' ').trim();
  const desc = cut([when, games, detail && detail !== '未定' ? detail : ''].filter(Boolean).join('｜'), 150);
  const img = /^https:\/\/\S+$/.test(e['画像'] || '') ? e['画像'] : `${SITE}og.png`;
  const url = `${SITE}e/${id}/`;
  const to = `${SITE}#e-${id}`;
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}｜PLAY GAME</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="PLAY GAME">
<meta property="og:title" content="${esc(name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@7x_x7x_x7">
<meta name="twitter:title" content="${esc(name)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<meta name="theme-color" content="#0b0814">
<meta http-equiv="refresh" content="0; url=${esc(to)}">
<script>location.replace(${JSON.stringify(to)});</script>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0814;color:#f3efff;font:16px system-ui,sans-serif}a{color:#2fd8ff}</style>
</head>
<body><p><a href="${esc(to)}">${esc(name)} のページへ移動します ▶</a></p></body>
</html>
`;
}

async function main() {
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent('イベント')}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`シート「イベント」を読めませんでした (${r.status})`);
  const rows = parseCSV(await r.text()).filter((e) => /^[a-z0-9]{4,16}$/.test(e['ID'] || '') && e['イベント名'] && isListed(e)); // 承認待ち・却下・非表示はページを作らない（あれば消す）
  if (!rows.length) { console.log('IDの入ったイベントがないので何もしません'); return; }
  const keep = new Set();
  let wrote = 0;
  for (const e of rows) {
    keep.add(e['ID']);
    const dir = new URL(`${e['ID']}/`, DIR), file = new URL('index.html', dir), html = page(e);
    const old = await readFile(file, 'utf8').catch(() => '');
    if (old === html) continue;
    wrote++;
    if (DRY) { console.log('作る:', e['ID'], e['イベント名']); continue; }
    await mkdir(dir, { recursive: true });
    await writeFile(file, html);
  }
  const have = await readdir(DIR).catch(() => []);
  const gone = have.filter((d) => !keep.has(d));
  for (const d of gone) { if (DRY) console.log('消す:', d); else await rm(new URL(`${d}/`, DIR), { recursive: true, force: true }); }
  console.log(`イベントページ：${rows.length}件（更新 ${wrote}・削除 ${gone.length}）`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((err) => { console.error(err.message); process.exit(1); });
