/* ============================================================
   PLAY GAME 公式サイト：参加者向けの窓口（platform.js）
   ・Discordログイン＋サーバー参加の確認 → イベントのエントリー／チーム／運営募集への応募（B-1〜B-3）
   ・マイページ（申し込みの確認・キャンセル）、気になる（C-1）、シェア（C-2）、今月のピックアップ（C-3）、掲示板（C-4・C-5）
   受付の正は NANA Support（BOT）。HPは「HPの窓口」（Apps Script）に送るだけで、確定はBOTが決めて「状態」が変わる。
   設定は data.js の SITE.platform（gateway：HPの窓口のURL、discordClientId）
   ============================================================ */
(() => {
  const CFG = (window.SITE && SITE.platform) || {};
  const GW = CFG.gateway || "";
  const HP_URL = CFG.hpUrl || (location.origin + location.pathname);
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  let API = null;              // index.html から渡される描画の道具（EV など）
  let me = null;               // ログイン中の人とマイページの中身
  const status = new Map();    // 「イベント名|日付」→ エントリー状況（BOTが書く表示用ミラー）
  let board = [];              // 掲示板（承認済みだけ）

  /* ---------- 見た目 ---------- */
  const css = document.createElement("style");
  css.textContent = `
.pf{margin:18px 0 0;display:grid;gap:14px}
.pf .card h3{margin:0 0 8px}
.pf-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.pf-btn{display:inline-flex;align-items:center;gap:6px;min-height:42px;padding:8px 14px;border-radius:10px;border:2px solid var(--line);background:var(--panel2);color:var(--ink);font:inherit;cursor:pointer;text-decoration:none}
.pf-btn.main{background:var(--pink);border-color:var(--ink);color:#fff}
.pf-btn.on{border-color:var(--pink);color:var(--pink)}
.pf-btn:disabled{opacity:.5;cursor:not-allowed}
.pf-st{display:inline-block;border-radius:999px;padding:2px 10px;font-size:13px;border:1px solid var(--line)}
.pf-st.ok{border-color:var(--mint);color:var(--mint)}.pf-st.wait{border-color:#ffd84a;color:#ffd84a}.pf-st.ng{border-color:#ff6b6b;color:#ff9b9b}.pf-st.full{border-color:var(--pink);color:var(--pink);font-weight:700}
.pf form{display:grid;gap:10px}
.pf label{display:grid;gap:4px;font-size:14px;color:var(--muted)}
.pf input,.pf select,.pf textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;min-height:40px}
.pf textarea{min-height:80px}
.pf .chk{display:flex;gap:8px;align-items:center;color:var(--ink)}
.pf .chk input{min-height:auto;width:18px;height:18px}
.pf-msg{border-radius:10px;padding:10px 12px;font-size:14px}
.pf-msg.ng{background:#3a1020;border:1px solid #ff6b6b;color:#ffd0d0}.pf-msg.ok{background:#0f2e26;border:1px solid var(--mint)}
.pf-list{display:grid;gap:10px;margin:0;padding:0;list-style:none}
.pf-list li{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:6px}
.pf-user{display:flex;align-items:center;gap:10px}.pf-user img{width:36px;height:36px;border-radius:50%}
.pf-code{font:700 20px "DotGothic16",monospace;letter-spacing:.12em;color:var(--cyan)}
.pf-note{font-size:13px;color:var(--muted);margin:0}
.pf-chip{display:inline-block;font-size:12px;border-radius:999px;padding:1px 8px;margin-right:6px;border:1px solid var(--line)}
.pf-chip.off{border-color:var(--pink);color:var(--ink);background:#ff3fd022}.pf-chip.pt{border-color:var(--cyan);color:var(--cyan)}.pf-chip.gen{color:var(--muted)}
.pf-chip.paid{border-color:#ffd84a;color:#ffd84a}.pf-chip.free{border-color:var(--mint);color:var(--mint)}
.pf-board{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
.pf-board article{display:grid;gap:6px;align-content:start}.pf-board article.official{border-color:var(--pink)}
.pf-board .credit{font-size:12px;color:var(--muted);border-top:1px dashed var(--line);padding-top:6px}
.pf-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}
.pickup{margin:22px 0 0}.pickup .pf-board article{border-color:#ffd84a}
.pf-hide{display:none!important}`;
  document.head.appendChild(css);

  /* ---------- HPの窓口（Apps Script）へ ---------- */
  async function call(action, body = {}) {
    if (!GW) return { ok: false, error: "受付の準備中です（もうしばらくお待ちください）" };
    try {
      const r = await fetch(GW, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, session: LS.get("pg-session", ""), ...body }) });
      const out = await r.json();
      if (out.login) { LS.set("pg-session", ""); me = null; }
      return out;
    } catch (e) { return { ok: false, error: "通信できませんでした。少し待ってからもう一度お試しください。" }; }
  }

  /* ---------- Discordログイン（OAuth2） ---------- */
  function login(back) {
    if (!CFG.discordClientId) return alert("ログインの準備中です。");
    const state = Math.random().toString(36).slice(2);
    sessionStorage.setItem("pg-oauth", JSON.stringify({ state, back: back || location.hash || "#mypage" }));
    // Discordの「トークンを直接もらう」方式（Client Secret を置かなくてよい）。トークンはHPの窓口で本人確認に使うだけ
    const q = new URLSearchParams({ client_id: CFG.discordClientId, response_type: "token", scope: "identify guilds.members.read", redirect_uri: HP_URL, state, prompt: "none" });
    location.href = "https://discord.com/oauth2/authorize?" + q;
  }
  function logout() { LS.set("pg-session", ""); me = null; rerender(); }
  async function finishLogin() {
    const q = new URLSearchParams(location.hash.slice(1));
    if (!q.get("access_token")) return;
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem("pg-oauth") || "{}"); } catch (e) {}
    sessionStorage.removeItem("pg-oauth");
    history.replaceState(null, "", location.pathname + location.search + (saved.back || "#mypage"));
    if (saved.state !== q.get("state")) return;
    const out = await call("login", { token: q.get("access_token") });
    if (out.ok) LS.set("pg-session", out.session);
    else sessionStorage.setItem("pg-login-error", out.error || "ログインに失敗しました");
  }
  async function loadMe() {
    if (!LS.get("pg-session", "")) { me = null; return; }
    const out = await call("me");
    me = out.ok ? out : null;
  }

  /* ---------- シート（表示用ミラー：エントリー状況・掲示板）を読む ---------- */
  function parseCSV(t) {
    const rows = []; let row = [], c = "", q = false;
    for (let i = 0; i < t.length; i++) { const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
      else if (ch === '"') q = true; else if (ch === ",") { row.push(c); c = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(c); rows.push(row); row = []; c = ""; } else c += ch; }
    if (c !== "" || row.length) { row.push(c); rows.push(row); }
    const h = rows.shift() || [];
    return rows.map((r) => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] || "").trim()])));
  }
  async function tabRows(name) {
    const S = window.SITE.sheet; if (!S || !S.id) return [];
    const r = await fetch(`https://docs.google.com/spreadsheets/d/${S.id}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(name)}`, { cache: "no-store" });
    if (!r.ok) return [];
    return parseCSV(await r.text());
  }
  const key = (name, date) => `${name}|${date}`;
  window.PG_PRELOAD = async () => {
    // チームへの招待リンク（#join-コード）は、マイページで開く
    const j = /^#join-([A-Z0-9]{4,12})$/i.exec(location.hash);
    if (j) { sessionStorage.setItem("pg-join", j[1].toUpperCase()); history.replaceState(null, "", location.pathname + location.search + "#mypage"); }
    await finishLogin();
    const [st, bd] = await Promise.all([tabRows("エントリー状況").catch(() => []), tabRows("掲示板").catch(() => []), loadMe().catch(() => {})]);
    st.forEach((r) => status.set(key(r["イベント名"], r["日付"]), r));
    board = bd.filter((r) => r["掲載"] === "承認済み");
  };

  /* ---------- イベントの情報 ---------- */
  const raw = (e) => e.raw || {};
  const unit = (e) => String(raw(e)["申込単位"] || "").trim();
  const isTeam = (e) => /チーム|部隊|ペア|組|デュオ|トリオ/.test(unit(e));
  const isShuffle = (e) => /SHUFFLE/i.test(e.name || "");
  const soloOk = (e) => !isTeam(e) || isShuffle(e);
  const isPrize = (e) => /賞金/.test(e.kind || "");
  const limits = (e) => { const n = (unit(e).normalize("NFKC").match(/\d+/g) || []).map(Number); return n.length ? { min: n[0], max: n.reduce((a, b) => a + b, 0) } : { min: 1, max: 10 }; };
  const fieldsOf = (t) => String(t || "").split(/\s*[／\n]\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 5).map((l) => ({ label: l.slice(0, 45), req: !/[（(]任意[)）]/.test(l) }));
  const teamFields = (e) => { const f = fieldsOf(raw(e)["入力項目"]); return (f.length ? f : [{ label: "チーム名", req: true }, { label: "ひとこと（任意）", req: false }]).filter((x) => !/チーム名|部隊名/.test(x.label)); };
  const memberFields = (e) => fieldsOf(raw(e)["メンバー項目"]);
  const isRegular = (e) => (e.type || raw(e)["種類"] || "") === "定期";
  const soloFields = (e) => { if (isRegular(e)) return []; const f = fieldsOf(raw(e)["入力項目"]); return f.length ? f : [{ label: "ゲーム内ID", req: true }, { label: "ランク（任意）", req: false }]; };
  const jst = (t, end) => { const m = String(t || "").normalize("NFKC").match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/); if (!m) return null;
    return m[4] != null ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]) : Date.UTC(+m[1], +m[2] - 1, +m[3] + (end ? 1 : 0), -9); };
  const startAt = (e) => { const t = String(raw(e)["開始時刻"] || "").match(/(\d{1,2}):(\d{2})/); return jst((e.d || "") + (t ? ` ${t[1]}:${t[2]}` : ""), false); };
  function entryPhase(e) {
    if (!unit(e)) return "none";
    const now = Date.now(), o = jst(raw(e)["募集開始"], false), c = jst(raw(e)["募集締切"], true) || startAt(e);
    if (o && now < o) return "before";
    if (c && now >= c) return "closed";
    return "open";
  }
  const staffOpen = (e) => { const o = jst(raw(e)["運営募集開始"], false), c = jst(raw(e)["運営募集締切"], true), now = Date.now(); return !!o && now >= o && (!c || now < c); };
  const staffRoles = (e) => String(raw(e)["運営の役割"] || "").normalize("NFKC").split(/\s*[・、,，／/\n]\s*/).map((s) => s.replace(/\s*[x×]?\s*\d+\s*(人|名)?$/, "").trim()).filter(Boolean);
  const stOf = (e) => status.get(key(e.name, raw(e)["日付"] || e.d || ""));
  const full = (e) => /定員到達/.test((stOf(e) || {})["状態"] || "");
  const stateClass = (s) => /^確定|応募済み|取り消しました/.test(s) ? "ok" : /待ち/.test(s) ? "wait" : /できない|取り消し|NG|非表示/.test(s) ? "ng" : "";
  const sameEv = (r, e) => (r.sid && r.sid === e.sid) || (r.name === e.name && r.date === (raw(e)["日付"] || e.d || ""));

  /* ---------- 一覧のチップ：定員到達 ---------- */
  const chips = (e) => full(e) ? '<span class="pf-st full">定員到達・キャンセル待ち受付中</span>' : "";

  /* ---------- フォームの部品 ---------- */
  const inputs = (list, prefix) => list.map((f, i) => `<label>${esc(f.label)}${f.req ? " *" : ""}<input name="${prefix}${i}" data-label="${esc(f.label)}" ${f.req ? "required" : ""} maxlength="200"></label>`).join("");
  const pairs = (form, prefix) => [...form.querySelectorAll(`[name^="${prefix}"]`)].map((x) => [x.dataset.label, x.value.trim()]);
  const adult = (e) => isPrize(e) ? `<label class="chk"><input type="checkbox" name="adult" required>18歳以上です（賞金大会は18歳以上の方のみ）</label><p class="pf-note">⚠ 運営関係者は参加できません</p>` : "";
  const msg = (el, text, ok) => { el.innerHTML = text ? `<div class="pf-msg ${ok ? "ok" : "ng"}">${text}</div>` : ""; };
  const loginBox = (why) => `<p>${esc(why)}</p><button type="button" class="pf-btn main" data-act="login">Discordでログイン</button>
    <p class="pf-note">ログインすると、PGのDiscordサーバーに参加しているかを確認します（名前・アイコン・サーバー参加の有無だけを使います）。</p>`;
  const notMember = () => `<div class="pf-msg ng">PGのDiscordサーバーへの参加が確認できません。サーバーメンバーでないと、エントリー後のロール付与などができないため、<b>エントリーを確定できません</b>。先にサーバーに参加してください。</div>
    <div class="pf-row" style="margin-top:8px">${me && me.invite ? `<a class="pf-btn main" href="${esc(me.invite)}" target="_blank" rel="noopener">PGのDiscordサーバーに参加する</a>` : ""}<button type="button" class="pf-btn" data-act="recheck">参加したので確認する</button></div>`;
  const shareBtns = (e) => {
    const url = HP_URL + "#" + e.id;
    const text = [`🎮 ${e.name}`, `📅 ${e.date}`, e.games && e.games.length ? `🕹 ${e.games.join("／")}` : "", url, "#プレイゲーム #PLAYGAME"].filter(Boolean).join("\n");
    return `<a class="pf-btn" href="https://x.com/intent/post?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">𝕏 でシェア</a><button type="button" class="pf-btn" data-act="copy" data-url="${esc(url)}">🔗 リンクをコピー</button>`;
  };

  /* ---------- 気になる（C-1）：押す／もう一度押すと取り消し。ログインなしでOK（数字は目安） ---------- */
  const likedSet = () => new Set(LS.get("pg-liked", []));
  const likeCount = (e) => { const base = parseInt(raw(e)["気になる"], 10) || 0, adj = LS.get("pg-liked-adj", {})[e.sid || e.id] || 0; return Math.max(0, base + adj); };
  const likeBtn = (e) => { const on = likedSet().has(e.sid || e.id); return `<button type="button" class="pf-btn ${on ? "on" : ""}" data-act="like" aria-pressed="${on}">${on ? "💗" : "🤍"} 気になる <b>${likeCount(e)}</b></button>`; };
  async function toggleLike(e, btn) {
    const k = e.sid || e.id, set = likedSet(), on = !set.has(k);
    on ? set.add(k) : set.delete(k); LS.set("pg-liked", [...set]);
    const adj = LS.get("pg-liked-adj", {}); adj[k] = (adj[k] || 0) + (on ? 1 : -1); LS.set("pg-liked-adj", adj);
    btn.outerHTML = likeBtn(e);
    call("interest", { sid: e.sid, name: e.name, date: raw(e)["日付"] || e.d || "", on });
  }

  /* ---------- イベント詳細：エントリー・運営募集・気になる・シェア ---------- */
  /* 詳細ページ上部の大きな「エントリーする」ボタン（手書きメモ配置）。
     押すと下のエントリー欄へ移動する。募集の状態で文言を変える。 */
  function entryTopBtn(e) {
    const ph = entryPhase(e);
    if (ph === "open") return `<button type="button" class="dEntryBtn" data-act="gotoEntry">${full(e) ? "キャンセル待ちで申し込む" : "エントリーする"}</button>`;
    if (ph === "closed") return `<button type="button" class="dEntryBtn off" disabled>募集は締め切りました</button>`;
    if (ph === "before") return `<button type="button" class="dEntryBtn off" disabled>募集前</button>`;
    return `<button type="button" class="dEntryBtn off" disabled>申込不要</button>`;
  }
  function detail(e, el) {
    if (!el) return;
    el.innerHTML = `<div class="pf" id="dEntryCard">${entryCard(e)}${staffCard(e)}</div>`;
    const top = $("#dEntryTop"), share = $("#dShareTop");
    if (top) top.innerHTML = entryTopBtn(e);
    if (share) share.innerHTML = `<div class="pf-row"><span class="pf-note">📣 広める（リンクシェア）</span>${likeBtn(e)}${shareBtns(e)}</div>`;
    [top, share].forEach((x) => { if (!x) return; x._ev = e; if (!x.dataset.bound) { x.dataset.bound = "1"; bind(x, null); } });
    const fill = sessionStorage.getItem("pg-join-fill"), jf = el.querySelector('form[data-form="teamJoin"]');
    if (fill && jf) { jf.code.value = fill; sessionStorage.removeItem("pg-join-fill"); jf.scrollIntoView({ block: "center" }); }
    if (!el.dataset.bound) { el.dataset.bound = "1"; bind(el, null); }
    el._ev = e;
  }
  function entryCard(e) {
    const ph = entryPhase(e), st = stOf(e);
    const cap = st && st["定員"] ? `<p>📊 エントリー状況：<b>${esc(st["確定"])}</b>／${esc(st["定員"])}${isTeam(e) ? "チーム" : "人"}${+st["キャンセル待ち"] ? `（キャンセル待ち ${esc(st["キャンセル待ち"])}）` : ""}${full(e) ? ' <span class="pf-st full">定員到達・キャンセル待ち受付中</span>' : ""}</p>` : "";
    const head = `<h3>📝 エントリー</h3>${cap}`;
    if (ph === "none") return `<div class="card st">${head}<p>申込不要！当日、PGのDiscordのイベント用VCに来るだけでOKです（途中参加・途中抜けOK、ひとり参加大歓迎）。</p></div>`;
    if (ph === "before") return `<div class="card st">${head}<p>まだ募集が始まっていません（${esc(raw(e)["募集開始"])}から）。気になるを押して待っててね。</p></div>`;
    if (ph === "closed") return `<div class="card st">${head}<p>募集は締め切りました。</p></div>`;
    const rules = `<p class="pf-note">エントリーは<b>先着順</b>です。定員に達し次第、締切前でも募集を終了し、以後はキャンセル待ちのみ受け付けます。キャンセルは当日開始3時間前まで（それ以降の欠席は無断欠席として扱います）。エントリー後にサーバーを退会すると、エントリーは取り消しになります。</p>`;
    if (!GW) return `<div class="card st">${head}<p>HPからのエントリーは準備中です。PGのDiscordの告知から申し込んでください。</p></div>`;
    if (!me) return `<div class="card st">${head}${loginBox("エントリーにはDiscordでのログインが必要です。")}${rules}</div>`;
    if (!me.member) return `<div class="card st">${head}${notMember()}</div>`;
    const mine = (me.rows || []).filter((r) => r.type === "entry" && sameEv(r, e) && !/取り消し|できない/.test(r.state));
    const myTeam = (me.teams || []).find((t) => sameEv(t, e));
    if (mine.length) return `<div class="card st">${head}<p>エントリー済みです：<span class="pf-st ${stateClass(mine[0].state)}">${esc(mine[0].state)}</span></p><a class="pf-btn" href="#mypage">マイページで確認・キャンセル</a></div>`;
    if (myTeam) return `<div class="card st">${head}<p>チーム「${esc(myTeam.team || "名前なし")}」に参加中（${myTeam.members.length}／${myTeam.min}人）。</p><a class="pf-btn main" href="#mypage">チームを確認する</a></div>`;
    const wait = full(e) ? `<div class="pf-msg ng">定員に達したため募集を終了しました。いまからの申し込みは<b>キャンセル待ち</b>になります（繰り上がる場合は運営から連絡します）。</div>` : "";
    const user = `<div class="pf-user">${me.user.avatar ? `<img src="${esc(me.user.avatar)}" alt="">` : ""}<span>${esc(me.user.name)} でログイン中</span></div>`;
    let forms = "";
    if (soloOk(e)) forms += `<form data-form="solo"><b>${isShuffle(e) ? "ひとりでエントリー（締切後に運営がチームを組みます）" : "エントリー"}</b>${inputs(isTeam(e) ? memberFields(e).length ? memberFields(e) : soloFields(e) : soloFields(e), "fx_s")}${adult(e)}
      <button class="pf-btn main">${full(e) ? "キャンセル待ちで申し込む" : isRegular(e) ? "エントリーします" : "エントリーする"}</button><div data-msg></div></form>`;
    if (isTeam(e) && !isShuffle(e)) {
      const l = limits(e);
      forms += `<form data-form="teamCreate"><b>🛡 チームを作る（リーダー）</b><p class="pf-note">チームエントリーのみ。チームを作ると招待コードが出るので、メンバーに送ってください。メンバー全員（${l.min}人${l.max > l.min ? `〜${l.max}人` : ""}）がそれぞれログインしてチームに入ると、リーダーがエントリーを送れます。</p>
        <label>${/部隊/.test(unit(e)) ? "部隊名" : "チーム名"} *<input name="teamName" required maxlength="40"></label>${inputs(teamFields(e), "fx_t")}${memberFields(e).length ? `<p class="pf-note">あなた（リーダー）の情報</p>${inputs(memberFields(e), "fx_m")}` : ""}${adult(e)}
        <button class="pf-btn main">チームを作る</button><div data-msg></div></form>
        <form data-form="teamJoin"><b>🤝 招待コードでチームに入る</b><label>招待コード *<input name="code" required maxlength="12" style="text-transform:uppercase"></label>${inputs(memberFields(e), "fx_m")}${adult(e)}
        <button class="pf-btn">チームに入る</button><div data-msg></div></form>`;
    }
    return `<div class="card st">${head}${user}${wait}${rules}${forms}</div>`;
  }
  function staffCard(e) {
    if (!staffOpen(e)) return "";
    const head = `<h3>🙋 運営スタッフ募集</h3><p class="pf-note">条件：当日の開始30分前から最後まで参加できること／VCで声を出して案内できること。担当する回は参加者として参加できません（担当外のイベントには参加できます）。${raw(e)["運営募集締切"] ? `締切：${esc(raw(e)["運営募集締切"])}` : ""}</p>`;
    if (!GW) return `<div class="card st">${head}<p>HPからの応募は準備中です。</p></div>`;
    if (!me) return `<div class="card st">${head}${loginBox("応募にはDiscordでのログインが必要です。")}</div>`;
    if (!me.member) return `<div class="card st">${head}${notMember()}</div>`;
    const done = (me.rows || []).find((r) => r.type === "staff" && sameEv(r, e) && !/取り消し|できない/.test(r.state));
    if (done) return `<div class="card st">${head}<p>応募済みです：<span class="pf-st ${stateClass(done.state)}">${esc(done.state)}</span>（マイページで取り消せます）</p></div>`;
    const roles = staffRoles(e);
    return `<div class="card st">${head}<form data-form="staff">${roles.length ? `<div>${roles.map((r) => `<label class="chk"><input type="checkbox" name="role" value="${esc(r)}">${esc(r)}</label>`).join("")}</div>` : ""}
      <label>ひとこと（任意）<textarea name="note" maxlength="300"></textarea></label><button class="pf-btn main">運営に応募する</button><div data-msg></div></form></div>`;
  }

  /* ---------- 送信 ---------- */
  function bind(root, e0) {
    const cur = () => e0 || root._ev || null;
    root.addEventListener("click", async (ev) => {
      const e = cur();
      const b = ev.target.closest("[data-act]"); if (!b) return;
      const act = b.dataset.act;
      if (act === "gotoEntry") { const t = $("#dEntryCard"); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
      if (act === "login") return login(location.hash);
      if (act === "logout") return logout();
      if (act === "recheck") { await loadMe(); return rerender(); }
      if (act === "like" && e) return toggleLike(e, b);
      if (act === "copy") { try { await navigator.clipboard.writeText(b.dataset.url); b.textContent = "✅ コピーしました"; } catch (er) { prompt("このリンクをコピーしてください", b.dataset.url); } return; }
      if (act === "cancel") {
        if (!confirm("この申し込みを取り消しますか？\n（取り消すと、キャンセル待ちの人が繰り上がることがあります）")) return;
        b.disabled = true; const out = await call("cancel", { id: b.dataset.id });
        if (!out.ok) { b.disabled = false; return alert(out.error); }
        alert("取り消しを受け付けました。運営のBOTが処理すると、状態が「取り消し」に変わります。"); await loadMe(); return rerender();
      }
      if (act === "teamSubmit" || act === "teamLeave") {
        if (act === "teamLeave" && !confirm(b.dataset.leader ? "チームを解散しますか？" : "このチームから抜けますか？")) return;
        b.disabled = true; const out = await call(act, { code: b.dataset.code });
        if (!out.ok) { b.disabled = false; return alert(out.error); }
        if (act === "teamSubmit") alert("エントリーを送りました！運営のBOTが確認すると、マイページの状態が「確定」（定員に達していたら「キャンセル待ち」）に変わります。");
        await loadMe(); return rerender();
      }
      if (act === "report") return report(b);
    });
    root.addEventListener("submit", async (ev) => {
      const e = cur();
      const f = ev.target.closest("form[data-form]"); if (!f) return;
      ev.preventDefault();
      const kind = f.dataset.form, out$ = f.querySelector("[data-msg]"), btn = f.querySelector("button");
      const evKey = e ? { sid: e.sid, name: e.name, date: raw(e)["日付"] || e.d || "" } : {};
      const ad = !!(f.adult && f.adult.checked);
      let out;
      btn.disabled = true; msg(out$, "送信中…", true);
      if (kind === "solo") out = await call("entry", { ...evKey, fields: pairs(f, "fx_s"), adult: ad });
      if (kind === "teamCreate") out = await call("teamCreate", { ...evKey, teamName: f.teamName.value.trim(), fields: pairs(f, "fx_t"), memberFields: pairs(f, "fx_m"), adult: ad });
      if (kind === "teamJoin") out = await call("teamJoin", { code: f.code.value.trim().toUpperCase(), memberFields: pairs(f, "fx_m"), adult: ad });
      if (kind === "staff") out = await call("staff", { ...evKey, roles: [...f.querySelectorAll('[name="role"]:checked')].map((x) => x.value), note: f.note.value });
      if (kind === "board") return boardSubmit(f, out$, btn);
      btn.disabled = false;
      if (!out || !out.ok) { if (out && out.notMember) { await loadMe(); return rerender(); } return msg(out$, esc((out && out.error) || "送れませんでした")); }
      if (kind === "teamCreate") { sessionStorage.setItem("pg-new-team", out.code); location.hash = "#mypage"; }
      msg(out$, kind === "staff" ? "応募を受け付けました！運営から連絡します。" : "受け付けました！運営のBOTが確認すると、マイページの状態が変わります。", true);
      await loadMe(); setTimeout(rerender, 1200);
    });
  }

  /* ---------- マイページ ---------- */
  function renderMy() {
    const el = $("#myBody"); if (!el) return;
    const err = sessionStorage.getItem("pg-login-error"); sessionStorage.removeItem("pg-login-error");
    if (!GW) { el.innerHTML = `<div class="empty"><b>COMING SOON</b>HPからのエントリーは準備中です。</div>`; return; }
    if (!me) { el.innerHTML = `<div class="pf"><div class="card">${err ? `<div class="pf-msg ng">${esc(err)}</div>` : ""}${loginBox("エントリーの確認・キャンセル、チームへの招待の受け取りには、Discordでログインしてください。")}</div></div>`; bindOnce(el); return; }
    const join = sessionStorage.getItem("pg-join") || "";
    const fresh = sessionStorage.getItem("pg-new-team"); sessionStorage.removeItem("pg-new-team");
    const EV = API ? API.EV : [];
    const evOf = (r) => EV.find((e) => sameEv(r, e));
    const rows = (me.rows || []).filter((r) => r.type !== "cancel" && r.type !== "report");
    const latest = new Map(); rows.forEach((r) => latest.set(r.id, r));
    const canCancel = (r) => { const e = evOf(r); if (/取り消し|できない|NG/.test(r.state) || r.type === "board") return false; if (r.type === "staff") return true; const s = e && startAt(e); return !s || Date.now() < s - 3 * 3600000; };
    const label = { entry: "エントリー", staff: "運営への応募", board: "掲示板" };
    const teams = (me.teams || []).map((t) => {
      const lead = t.leader === me.user.id, link = HP_URL + "#join-" + t.code;
      return `<li><b>🛡 ${esc(t.team || "名前なしのチーム")}</b><span>${esc(t.name)}（${esc(t.date)}）</span>
        <span>メンバー ${t.members.length}／${t.min}人${t.max > t.min ? `（${t.max}人まで）` : ""}：${t.members.map((m) => esc(m.name)).join("・")}</span>
        <span>招待コード <span class="pf-code">${esc(t.code)}</span>　<button type="button" class="pf-btn" data-act="copy" data-url="${esc(link)}">招待リンクをコピー</button></span>
        ${fresh === t.code ? `<div class="pf-msg ok">チームを作りました！招待リンクをメンバーに送ってください。全員がチームに入ったら「エントリーを送る」を押します。</div>` : ""}
        <div class="pf-row">${lead ? `<button type="button" class="pf-btn main" data-act="teamSubmit" data-code="${esc(t.code)}" ${t.members.length < t.min ? "disabled" : ""}>エントリーを送る${t.members.length < t.min ? `（あと${t.min - t.members.length}人）` : ""}</button>` : `<span class="pf-note">リーダーがエントリーを送るのを待っています</span>`}
        <button type="button" class="pf-btn" data-act="teamLeave" data-code="${esc(t.code)}" ${lead ? 'data-leader="1"' : ""}>${lead ? "チームを解散" : "チームから抜ける"}</button></div></li>`;
    }).join("");
    const joinForm = join ? `<div class="card"><h3>🤝 チームに招待されています</h3><p>招待コード <span class="pf-code">${esc(join)}</span></p><div data-joinmsg>チームの情報を読んでいます…</div></div>` : "";
    sessionStorage.removeItem("pg-join");
    el.innerHTML = `<div class="pf">
      <div class="card"><div class="pf-row" style="justify-content:space-between"><div class="pf-user">${me.user.avatar ? `<img src="${esc(me.user.avatar)}" alt="">` : ""}<b>${esc(me.user.name)}</b></div><button type="button" class="pf-btn" data-act="logout">ログアウト</button></div>
        ${me.member ? "" : notMember()}</div>
      ${joinForm}
      ${teams ? `<div class="card"><h3>作成中のチーム</h3><ul class="pf-list">${teams}</ul></div>` : ""}
      <div class="card"><h3>申し込み</h3>${[...latest.values()].length ? `<ul class="pf-list">${[...latest.values()].reverse().map((r) => `<li><span><b>${esc(label[r.type] || r.type)}</b>　${esc(r.name)}${r.date ? `（${esc(r.date)}）` : ""}</span>
        <span><span class="pf-st ${stateClass(r.state)}">${esc(r.state)}</span> ${r.note ? `<span class="pf-note">${esc(r.note)}</span>` : ""}</span>
        <span class="pf-note">受付：${esc(r.at)}</span>${canCancel(r) ? `<div><button type="button" class="pf-btn" data-act="cancel" data-id="${esc(r.id)}">${r.type === "staff" ? "応募を取り消す" : "キャンセルする"}</button></div>` : ""}</li>`).join("")}</ul>` : `<p>まだ申し込みはありません。<a href="#events">イベント情報</a>から探してみてね。</p>`}
        <p class="pf-note">「確認待ち」は、運営のBOTが確認するまでの状態です（ふつうは数分。運営のPCが止まっているあいだは確認待ちのままです）。キャンセルは当日開始3時間前まで。</p></div></div>`;
    bindOnce(el);
    if (join) openJoin(join, el.querySelector("[data-joinmsg]"));
  }
  /** 招待コード → そのチームのイベントのページで、コードを入れた状態の「チームに入る」を開く */
  async function openJoin(code, box) {
    const out = await call("teamInfo", { code });
    if (!out.ok) { if (box) box.innerHTML = `<div class="pf-msg ng">${esc(out.error)}</div>`; return; }
    const e = API && API.EV.find((x) => sameEv(out.team, x));
    if (!e) { if (box) box.innerHTML = `<div class="pf-msg ng">イベントが見つかりません</div>`; return; }
    sessionStorage.setItem("pg-join-fill", code);
    if (box) box.innerHTML = `<p>「${esc(out.team.team || "名前なし")}」（${esc(out.team.name)}）に招待されています。</p><a class="pf-btn main" href="#${esc(e.id)}">イベントのページで参加する</a>`;
  }
  const bound = new WeakSet();
  function bindOnce(el) { if (bound.has(el)) return; bound.add(el); bind(el, null); }

  /* ---------- 今月のピックアップ（C-3）：シートの「ピックアップ」列にチェックした今月のイベント ---------- */
  const picked = (e) => /^(TRUE|true|✓|✔|○|◯|1|済|yes)$/.test(String(raw(e)["ピックアップ"] || "").trim());
  function renderPickup() {
    const about = $("#about"); if (!about || !API) return;
    const ym = API.todayStr.slice(0, 7);
    const list = API.EV.filter((e) => picked(e) && e.month === ym);
    let box = $("#pickup");
    if (!list.length) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement("div"); box.id = "pickup"; box.className = "pickup st"; const grid = about.querySelector(".topgrid"); about.insertBefore(box, grid); }
    box.innerHTML = `<h3 class="sh"><span class="ic" style="--c:#ffd84a"></span>⭐ 今月のピックアップ</h3><div class="pf-board">${list.map((e) => `<article class="card"><b>${esc(e.name)}</b><span>${esc(e.date)}${e.games.length ? "・" + esc(e.games.join("／")) : ""}</span>
      <p class="pf-note">${esc(String(e.detail || "").split("\n")[0])}</p><a class="pf-btn main" href="#${esc(e.id)}">くわしく見る</a></article>`).join("")}</div>`;
  }

  /* ---------- 掲示板（C-4・C-5）：公式（シート）＋提携・一般（承認済み） ---------- */
  let tab = "event";
  const CATS = { event: "イベント", tester: "テストプレイヤー募集", caster: "実況者募集" };
  function renderBoard() {
    const el = $("#boardBody"); if (!el || !API) return;
    const items = [];
    if (tab === "event") API.EV.filter((e) => !e.ended && API.fixed(e)).forEach((e) => items.push({ official: true, e }));
    board.filter((r) => (tab === "event" ? r["カテゴリ"] === "イベント" : r["カテゴリ"] === CATS[tab])).forEach((r) => items.push({ r }));
    const card = (x) => {
      if (x.official) { const e = x.e; return `<article class="card official"><span><span class="pf-chip off">PLAYGAMEプレゼンツ</span>${e.kind ? `<span class="pf-chip">${esc(e.kind)}</span>` : ""}</span><b>${esc(e.name)}</b><span>📅 ${esc(e.date)}${e.games.length ? "　🕹 " + esc(e.games.join("／")) : ""}</span><a class="pf-btn" href="#${esc(e.id)}">くわしく</a></article>`; }
      const r = x.r, pt = r["区分"] === "提携", rec = r["カテゴリ"] !== "イベント";
      if (r["区分"] === "公式") return `<article class="card official"><span><span class="pf-chip off">PLAYGAMEプレゼンツ</span>${r["ゲーム"] ? `<span class="pf-chip">${esc(r["ゲーム"])}</span>` : ""}</span><b>${esc(r["タイトル"])}</b><span>${r["日時"] ? "📅 " + esc(r["日時"]) : ""}</span><p style="white-space:pre-line;margin:0">${esc(r["内容"])}</p></article>`;
      return `<article class="card"><span>${pt ? `<span class="pf-chip pt">提携</span>` : `<span class="pf-chip gen">一般</span>`}${rec ? `<span class="pf-chip ${/有償/.test(r["条件"]) ? "paid" : "free"}">${/有償/.test(r["条件"]) ? "有償" : "無償"}</span>` : ""}${r["ゲーム"] ? `<span class="pf-chip">${esc(r["ゲーム"])}</span>` : ""}</span>
        <b>${esc(r["タイトル"])}</b><span>${r["日時"] ? "📅 " + esc(r["日時"]) + "　" : ""}主催：${esc(r["主催"])}${pt && r["主催サーバー"] ? `（${esc(r["主催サーバー"])}）` : ""}</span>
        <p style="white-space:pre-line;margin:0">${esc(r["内容"])}</p>${r["条件"] ? `<span class="pf-note">条件：${esc(r["条件"])}</span>` : ""}${r["応募方法"] ? `<span class="pf-note">応募方法：${esc(r["応募方法"])}</span>` : ""}${r["締切"] ? `<span class="pf-note">⏰ 締切：${esc(r["締切"])}</span>` : ""}
        <div class="pf-row">${/^https:\/\//.test(r["URL"] || "") ? `<a class="pf-btn" href="${esc(r["URL"])}" target="_blank" rel="noopener nofollow">くわしく ↗</a>` : ""}<button type="button" class="pf-btn" data-act="report" data-id="${esc(r["ID"])}">🚩 通報</button></div>
        <span class="credit">掲載：PLAY GAME 掲示板（PG主催ではありません）　<a href="${esc(HP_URL)}">${esc(HP_URL.replace(/^https?:\/\//, ""))}</a></span></article>`;
    };
    const formOpen = el.dataset.form === "1";
    el.innerHTML = `<p class="lead">PGのイベントと、提携サーバー・みなさんのイベントや募集をまとめて載せています。<a href="#partner">載せ方と区分について ▶</a></p>
      <div class="pf-tabs">${Object.entries(CATS).map(([k, v]) => `<button type="button" class="pf-btn ${tab === k ? "on" : ""}" data-tab="${k}">${v}</button>`).join("")}<button type="button" class="pf-btn main" data-open="1">＋ 掲載を申し込む</button></div>
      <div id="boardForm" class="pf ${formOpen ? "" : "pf-hide"}">${boardForm()}</div>
      <div class="pf-board" style="margin-top:14px">${items.map(card).join("") || `<div class="empty"><b>NO POST</b>まだ載っているものはありません。</div>`}</div>`;
    el.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; renderBoard(); }));
    el.querySelector("[data-open]").addEventListener("click", () => { el.dataset.form = formOpen ? "" : "1"; renderBoard(); });
    bindOnce(el);
  }
  function boardForm() {
    if (!GW) return `<div class="card"><p>掲載の申し込みは準備中です。</p></div>`;
    if (!me) return `<div class="card">${loginBox("掲載の申し込みにはDiscordでのログインが必要です（本人確認のため）。")}</div>`;
    return `<div class="card"><form data-form="board" data-step="edit">
      <label>載せたいもの *<select name="category">${Object.values(CATS).map((v) => `<option>${v}</option>`).join("")}</select></label>
      <label>区分 *<select name="tier"><option value="一般">一般（だれでも）</option><option value="提携">提携（PGが承認した提携サーバー）</option></select></label>
      <label>タイトル *<input name="title" required maxlength="80"></label>
      <label>ゲーム（案件）<input name="game" maxlength="60"></label>
      <label>日時（イベントのとき）<input name="date" maxlength="40" placeholder="2027/02/14 21:00〜"></label>
      <label>主催者名 *<input name="organizer" required maxlength="60"></label>
      <label>主催サーバー名（提携のとき）<input name="server" maxlength="60"></label>
      <label>内容 *<textarea name="body" required maxlength="1500"></textarea></label>
      <label>有償・無償（募集のとき必須）<select name="paid"><option value="">—</option><option>無償</option><option>有償</option></select></label>
      <label>条件（期間・人数など）<input name="cond" maxlength="200"></label>
      <label>応募方法（DiscordのDM先・フォームなど）<input name="apply" maxlength="200"></label>
      <label>締切<input name="deadline" maxlength="40"></label>
      <label>くわしいページのURL（https://）<input name="url" type="url" maxlength="200"></label>
      <p class="pf-note">Discordの招待リンク・許可していないサイトのリンク・NGワードは載せられません。送ったあと、ルールとAIで確認してから載ります（要確認のものは運営が見ます）。一般のイベントには、PG主催ではないことが分かる表示とPGのクレジットが付きます。</p>
      <div data-preview></div><button class="pf-btn main">確認画面へ</button><div data-msg></div></form></div>`;
  }
  async function boardSubmit(f, out$, btn) {
    const g = (k) => (f[k] ? f[k].value.trim() : "");
    const post = { category: g("category"), tier: g("tier"), title: g("title"), game: g("game"), date: g("date"), organizer: g("organizer"), server: g("server"), body: g("body"), paid: g("paid"), cond: g("cond"), apply: g("apply"), deadline: g("deadline"), url: g("url") };
    btn.disabled = false;
    if (/募集/.test(post.category) && !post.paid) return msg(out$, "募集は「有償／無償」を必ず選んでください");
    if (f.dataset.step === "edit") {   // 確認画面（確定するまで登録しない）
      f.dataset.step = "confirm";
      f.querySelector("[data-preview]").innerHTML = `<div class="pf-msg ok"><b>この内容で送りますか？</b><br>${Object.entries(post).filter(([, v]) => v).map(([k, v]) => `${esc(k)}：${esc(v)}`).join("<br>")}</div>`;
      btn.textContent = "この内容で送る"; msg(out$, ""); return;
    }
    btn.disabled = true; msg(out$, "送信中…", true);
    const out = await call("board", { post });
    btn.disabled = false;
    if (!out.ok) { f.dataset.step = "edit"; btn.textContent = "確認画面へ"; return msg(out$, esc(out.error)); }
    f.reset(); f.dataset.step = "edit"; btn.textContent = "確認画面へ"; f.querySelector("[data-preview]").innerHTML = "";
    msg(out$, "受け付けました！確認が終わると掲示板に載ります（結果はマイページで見られます）。", true);
  }
  async function report(b) {
    const id = b.dataset.id, done = new Set(LS.get("pg-reported", []));
    if (done.has(id)) return alert("この掲載はもう通報しています。");
    const reason = prompt("通報の理由を教えてください（例：内容がちがう、危ないリンク、迷惑など）");
    if (reason == null) return;
    const out = await call("report", { postId: id, reason });
    if (!out.ok) return alert(out.error);
    done.add(id); LS.set("pg-reported", [...done]); b.disabled = true; b.textContent = "通報しました";
  }

  /* ---------- index.html とのつなぎ ---------- */
  let curPage = "";
  function rerender() {
    if (!API) return;
    if (curPage === "mypage") renderMy();
    if (curPage === "board") renderBoard();
    if (curPage === "detail") { const id = location.hash.slice(1), e = API.EV.find((x) => x.id === id); if (e) detail(e, $("#dExtra")); }
  }
  window.PG_HOOKS = {
    chips,
    detail,
    page(id) { curPage = id; if (id === "mypage") renderMy(); if (id === "board") renderBoard(); },
    ready(api) { API = api; renderPickup(); },
  };
  // テスト用（ブラウザのテストから中身を確かめる）
  window.PG_PLATFORM = { status, get board() { return board; }, get me() { return me; }, entryPhase, soloOk, limits };
})();
