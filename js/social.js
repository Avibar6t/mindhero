// MindHero – חברים מחוץ לצוות: קוד חבר, בקשות חברות, קרבות ישירים וקרב חי
import * as DB from './store.js?v=39';
import { $, $$, esc, modal, toast, beep, confetti } from './ui.js?v=39';
import { heroSVG } from './hero.js?v=39';
import { battleScreen } from './battle.js?v=39';

let C = null; // P, save, setScreen, home, runQuiz, mixed, addXP, mentorPopup, duelScreen, app, isActive
export function initSocial(ctx) { C = ctx; }
const ONLINE_MS = 150000, INVITE_MS = 45000;
const now = () => Date.now();
const clean = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null));
export const isOnline = inbox => inbox?.seen && now() - inbox.seen < ONLINE_MS;

export function heroSnap(p) { return { name: p.name, style: p.style, skin: p.skin || '', equip: p.equip || {}, bg: p.bg || '', fpow: p.fpow || '', allies: p.allies || [], level: p.level || 1 }; }
export async function ensureCode() {
  const p = C.P(); if (p.fcode) return p.fcode;
  p.fcode = await DB.newFriendCode(); C.save(true);
  await DB.gset('fcodes', p.fcode, { ...heroSnap(p), created: now() });
  await DB.gset('friends', p.fcode, { name: p.name, seen: now() });
  return p.fcode;
}

// ----- נוכחות + האזנה לתיבה -----
let hbInt = null, unwatch = null, INBOX = null, lastSnap = '', handledLive = new Set(), refreshFriends = null;
export async function startSocial() {
  const p = C.P(); if (!p) return;
  try { await ensureCode(); } catch (e) { console.warn('social off', e); return; }
  const beat = async () => {
    const q = C.P(); if (!q?.fcode || document.hidden) return;
    try { const sn = JSON.stringify(heroSnap(q)); const w = [DB.gset('friends', q.fcode, { seen: now(), name: q.name })]; if (sn !== lastSnap) { lastSnap = sn; w.push(DB.gset('fcodes', q.fcode, heroSnap(q))); } await Promise.all(w); } catch (e) { console.warn(e); }
  };
  clearInterval(hbInt); beat(); hbInt = setInterval(beat, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
  if (unwatch) unwatch();
  unwatch = DB.gwatch('friends', p.fcode, doc => { INBOX = doc || {}; onInbox(); });
}
export function stopSocial() { clearInterval(hbInt); hbInt = null; if (unwatch) unwatch(); unwatch = null; INBOX = null; }
async function onInbox() {
  const lv = INBOX?.live;
  if (lv?.id && !handledLive.has(lv.id) && now() - lv.ts < INVITE_MS) {
    const d = await DB.gget('xduels', lv.id).catch(() => null);
    if (d?.status === 'invite') { handledLive.add(lv.id); liveInvitePopup(d); }
  }
  if (refreshFriends) refreshFriends();
}

// ----- בקשות חברות -----
export async function addFriend(input) {
  const p = C.P(), my = await ensureCode(), code = DB.cleanCode(input);
  if (code.length !== 6) return toast('קוד חבר הוא 6 תווים, למשל ' + DB.fmtCode('K7P3MQ'));
  if (code === my) return toast('זה הקוד שלך 😄');
  const card = await DB.gget('fcodes', code);
  if (!card) return toast('לא מצאתי גיבור עם הקוד הזה. בדוק שוב.');
  const mine = await DB.gget('friends', my) || {};
  if (mine.list?.[code]) return toast(`${card.name} כבר חבר שלך!`);
  if (mine.reqs?.[code]) return acceptFriend(code, card.name);
  await DB.gset('friends', code, { reqs: { [my]: { name: p.name, ts: now() } } });
  toast(`בקשת חברות נשלחה ל${card.name}. כשיאשר – תוכלו להילחם!`, 'gold'); beep('coin');
}
export async function acceptFriend(code, name) {
  const p = C.P(), my = await ensureCode(), t = now();
  await DB.gset('friends', my, { list: { [code]: { name, since: t } }, reqs: { [code]: null } });
  await DB.gset('friends', code, { list: { [my]: { name: p.name, since: t } }, reqs: { [my]: null } });
  toast(`${name} ו${p.name} עכשיו חברים! ⚔️`, 'gold'); beep('level');
}
export async function declineFriend(code) { const my = await ensureCode(); await DB.gset('friends', my, { reqs: { [code]: null } }); }
export async function removeFriend(my, code) { await DB.gset('friends', my, { list: { [code]: null } }); await DB.gset('friends', code, { list: { [my]: null } }); }

// ----- קרבות -----
const other = (d, my) => d.a === my ? 'b' : 'a';
const oCode = (d, my) => d[other(d, my)];
async function createX(code, name, live) {
  const p = C.P(), my = await ensureCode();
  const card = await DB.gget('fcodes', code) || { name };
  const qs = C.mixed(8, { env: 'duel', genOnly: true }).slice(0, 8);
  const id = 'x' + DB.newCode(10), t = now();
  const d = { id, a: my, b: code, an: p.name, bn: card.name || name, ah: heroSnap(p), bh: { ...card }, qs, live: !!live, status: live ? 'invite' : 'open', created: t, results: {}, prog: {} };
  await DB.gset('xduels', id, d);
  await DB.gset('friends', code, { duels: { [id]: t }, ...(live ? { live: { id, from: my, name: p.name, ts: t } } : {}) });
  await DB.gset('friends', my, { duels: { [id]: t } });
  return d;
}
export async function myXDuels(limit = 15) {
  const my = C.P()?.fcode; if (!my) return [];
  const inbox = INBOX || await DB.gget('friends', my) || {};
  const ids = Object.entries(inbox.duels || {}).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
  return (await Promise.all(ids.map(id => DB.gget('xduels', id).catch(() => null)))).filter(Boolean).map(d => ({ ...d, id: d.id || '' }));
}
const won = (a, b) => a.ok > b.ok || (a.ok === b.ok && a.t < b.t);
const tie = (a, b) => a.ok === b.ok && a.t === b.t;
function score(res) { return { ok: res.filter(x => x.ok).length, t: Math.round(res.reduce((s, x) => s + (x.t || 0), 0)), seq: res.map(x => !!x.ok) }; }

export function playX(d) {
  const my = C.P().fcode, on = d[other(d, my) + 'n'];
  C.runQuiz({ title: `דו-קרב מול ${on}`, qs: d.qs.map(q => JSON.parse(JSON.stringify(q))), kind: 'duel', onDone: async res => {
    const r = score(res); await DB.gset('xduels', d.id, { results: { [my]: r }, status: 'open' }); C.addXP(15); C.save(true);
    const fresh = await DB.gget('xduels', d.id);
    if (fresh?.results?.[oCode(d, my)]) return C.mentorPopup(`גם <b>${esc(on)}</b> כבר סיים. הזירה מוכנה!`, [{ t: 'לזירה', primary: true, fn: () => watchX({ ...fresh, id: d.id }) }]);
    C.mentorPopup(`סיימת! התוצאה נשמרה בסוד 🤐<br>כש<b>${esc(on)}</b> יסיים, תקבל הודעה ותוכלו לצפות בקרב.`, [{ t: 'מעולה', primary: true, fn: C.duelScreen }]);
  } });
}
export async function watchX(d) {
  const p = C.P(), my = p.fcode, oc = oCode(d, my), side = other(d, my);
  const me = d.results[my], them = d.results[oc];
  const card = await DB.gget('fcodes', oc).catch(() => null) || d[side + 'h'] || { style: 'comic', equip: {} };
  const first = !d.viewed?.[my];
  await DB.gset('xduels', d.id, { viewed: { [my]: true } });
  const win = won(me, them);
  if (first && win) { C.addXP(40); p.records.duelsWon++; C.save(true); }
  battleScreen(C.app(), { name: p.name, hero: p, res: me }, { name: d[side + 'n'], hero: card, res: them }, {
    myReact: d.reacts?.[my], theirReact: d.reacts?.[oc], theirGift: d.gifts?.[oc]?.id,
    gifts: p.gifts || {}, onGift: g => { if (!(p.gifts?.[g] > 0)) return; p.gifts[g]--; p.records.giftsSent = (p.records.giftsSent || 0) + 1; C.save(true); return DB.gset('xduels', d.id, { gifts: { [my]: { id: g, ts: now() } } }); },
    onReact: e => DB.gset('xduels', d.id, { reacts: { [my]: e } }),
    onRematch: async () => { const x = await createX(oc, d[side + 'n'], false); playX(x); },
    onDone: () => { if (first && win) toast('ניצחון בדו-קרב: +40 XP', 'gold'); C.duelScreen(); },
  });
}

// ----- קרב חי -----
async function startLiveInvite(code, name) {
  const inbox = await DB.gget('friends', code).catch(() => null);
  if (!isOnline(inbox)) return toast(`${name} לא מחובר כרגע. אפשר לשלוח אתגר רגיל.`);
  const d = await createX(code, name, true);
  let left = Math.round(INVITE_MS / 1000), done = false;
  const m = modal(`<div class="live-wait"><div class="lw-ring"><span id="lwn">${left}</span></div><h3>⚡ מזמין את ${esc(name)} לקרב חי…</h3><p class="muted">ברגע שיאשר – מתחילים ביחד.</p><button class="btn" id="lwc">ביטול</button></div>`, { closable: false });
  const stop = DB.gwatch('xduels', d.id, x => {
    if (!x || done) return;
    if (x.status === 'go') { done = true; clearInterval(ti); stop(); m.close(); runLive({ ...x, id: d.id }); }
    else if (x.status === 'declined') { done = true; clearInterval(ti); stop(); m.close(); toAsync(d, name, `${name} לא יכול כרגע.`); }
  });
  const ti = setInterval(() => { left--; const el = $('#lwn'); if (el) el.textContent = left; if (left <= 0 && !done) { done = true; clearInterval(ti); stop(); m.close(); toAsync(d, name, `${name} לא ענה בזמן.`); } }, 1000);
  $('#lwc', m.el).onclick = () => { done = true; clearInterval(ti); stop(); m.close(); DB.gset('xduels', d.id, { status: 'open', live: false }); toAsync(d, name, 'ביטלת את ההזמנה.'); };
}
function toAsync(d, name, why) {
  DB.gset('xduels', d.id, { status: 'open', live: false });
  C.mentorPopup(`${why}<br>הקרב נשמר כ<b>אתגר רגיל</b> – אפשר לשחק את התור שלך עכשיו, ו${esc(name)} ישחק כשיתפנה.`, [{ t: 'לשחק עכשיו', primary: true, fn: () => playX({ ...d, live: false }) }, { t: 'אחר כך', fn: C.duelScreen }]);
}
function liveInvitePopup(d) {
  beep('level');
  const m = modal(`<div class="live-inv"><div class="li-hero">${heroSVG(d.ah)}</div><h3>⚡ ${esc(d.an)} מזמין אותך לקרב חי!</h3><p class="muted">8 שאלות, שניכם באותו זמן. רואים את ההתקדמות של היריב בזמן אמת.</p>
    <div class="row-btns"><button class="btn gold big" id="lia">יאללה, לקרב!</button><button class="btn" id="lid">לא עכשיו</button></div></div>`, { closable: false });
  const t = setTimeout(() => { m.close(); toast(`ההזמנה של ${d.an} פגה – תמצא את האתגר ברשימת הקרבות.`); }, Math.max(3000, INVITE_MS - (now() - d.created)));
  $('#lia', m.el).onclick = async () => { clearTimeout(t); m.close(); const go = { status: 'go', startAt: now() + 3500 }; await DB.gset('xduels', d.id, go); await DB.gset('friends', C.P().fcode, { live: null }); runLive({ ...d, ...go }); };
  $('#lid', m.el).onclick = async () => { clearTimeout(t); m.close(); await DB.gset('xduels', d.id, { status: 'declined' }); await DB.gset('friends', C.P().fcode, { live: null }); };
}
function runLive(d) {
  const my = C.P().fcode, oc = oCode(d, my), on = d[other(d, my) + 'n'];
  const ov = document.createElement('div'); ov.className = 'live-cd'; document.body.appendChild(ov);
  const cd = () => { const s = Math.ceil((d.startAt - now()) / 1000); if (s > 0) { ov.innerHTML = `<div><small>קרב חי מול ${esc(on)}</small><b>${s}</b></div>`; beep('click'); setTimeout(cd, 1000); } else { ov.remove(); begin(); } };
  cd();
  function begin() {
    const bar = document.createElement('div'); bar.className = 'live-opp'; bar.innerHTML = `<span>⚡ ${esc(on)}</span><i><b id="lob" style="width:0%"></b></i><em id="loc">0/8</em>`; document.body.appendChild(bar);
    const stop = DB.gwatch('xduels', d.id, x => { const pr = x?.prog?.[oc]; if (pr) { const el = $('#lob'); if (el) { el.style.width = (pr.i / 8 * 100) + '%'; $('#loc').textContent = pr.i >= 8 ? 'סיים!' : `${pr.i}/8`; } } });
    C.runQuiz({ title: `⚡ קרב חי מול ${on}`, qs: d.qs.map(q => JSON.parse(JSON.stringify(q))), kind: 'duel',
      onStep: i => { if (i >= d.qs.length) { stop(); bar.remove(); } return DB.gset('xduels', d.id, { prog: { [my]: { i, ts: now() } } }); },
      onDone: async res => {
        stop(); bar.remove();
        const r = score(res); await DB.gset('xduels', d.id, { results: { [my]: r }, prog: { [my]: { i: 8, ts: now() } } }); C.addXP(15); C.save(true);
        const x = await DB.gget('xduels', d.id);
        if (x?.results?.[oc]) return watchX({ ...x, id: d.id });
        // מחכים ליריב
        C.setScreen(`<main class="center-screen live-wait-s"><div class="lw-ring spin"><span>⚡</span></div><h2>סיימת! מחכים ל${esc(on)}…</h2><p class="muted" id="lws">${esc(on)} עוד פותר</p><p class="muted small">אפשר לחכות כאן – הזירה תיפתח אוטומטית כששניכם סיימתם.</p><button class="btn" id="lwl">לחזור אחר כך</button></main>`);
        const st2 = DB.gwatch('xduels', d.id, y => { if (!y) return; const pr = y.prog?.[oc]; const el = $('#lws'); if (el && pr) el.textContent = `${on}: ${pr.i}/8`; if (y.results?.[oc]) { st2(); beep('level'); watchX({ ...y, id: d.id }); } });
        $('#lwl').onclick = () => { st2(); C.duelScreen(); };
      } });
  }
}

// ----- מסך: חברים בתוך מסך הדו-קרב -----
export async function renderFriends(el) {
  const p = C.P(); let my;
  try { my = await ensureCode(); } catch { el.innerHTML = '<div class="p-card"><h4>👥 חברים מחוץ לצוות</h4><p class="muted">האפשרות הזו עוד לא פעילה – ההורה צריך לסיים הגדרה קטנה, או שאין חיבור לאינטרנט. נסה שוב מאוחר יותר.</p></div>'; return; }
  const draw = async () => {
    const inbox = INBOX || await DB.gget('friends', my).catch(() => null) || {};
    const reqs = Object.entries(clean(inbox.reqs)), list = Object.entries(clean(inbox.list));
    const info = await Promise.all(list.map(async ([c, f]) => ({ c, f, card: await DB.gget('fcodes', c).catch(() => null), box: await DB.gget('friends', c).catch(() => null) })));
    const xs = await myXDuels();
    const rec = c => { let w = 0, l = 0; xs.filter(d => oCode(d, my) === c && d.results?.[my] && d.results?.[c] && d.viewed?.[my]).forEach(d => { const a = d.results[my], b = d.results[c]; if (won(a, b)) w++; else if (!tie(a, b)) l++; }); return w + l ? `<small class="rival">${w}–${l}</small>` : ''; };
    el.innerHTML = `<div class="p-card friends-card"><h4>👥 חברים מחוץ לצוות</h4>
      <div class="my-code"><div><small>קוד החבר שלך – תגיד אותו לחבר</small><b dir="ltr">${DB.fmtCode(my)}</b></div><button class="btn small" id="cpc">📋 העתקה</button></div>
      <div class="add-f"><input id="fcin" dir="ltr" maxlength="7" placeholder="קוד של חבר" autocomplete="off"/><button class="btn primary" id="fcadd">הוספה</button></div>
      ${reqs.map(([c, r]) => `<div class="f-req"><span>🤝 <b>${esc(r.name)}</b> רוצה להיות חבר שלך</span><button class="btn small gold" data-acc="${c}" data-n="${esc(r.name)}">אישור</button><button class="btn small" data-dec="${c}">לא</button></div>`).join('')}
      ${info.length ? info.map(({ c, f, card, box }) => { const on = isOnline(box); return `<div class="f-row"><span class="mini-h">${card ? heroSVG(card) : ''}</span><div class="f-main"><b>${esc(card?.name || f.name)}</b><small><i class="dot ${on ? 'on' : ''}"></i>${on ? 'מחובר עכשיו' : 'לא מחובר'} · רמה ${card?.level || 1}</small></div>${rec(c)}
        <button class="btn small gold" data-live="${c}" data-n="${esc(card?.name || f.name)}" ${on ? '' : 'disabled'} title="${on ? 'שניכם באותו זמן' : 'זמין כשהחבר מחובר'}">⚡ קרב חי</button><button class="btn small primary" data-xch="${c}" data-n="${esc(card?.name || f.name)}">⚔️ אתגר</button></div>`; }).join('') : '<p class="muted small">עוד אין לך חברים כאן. תן לחבר את הקוד שלך, או הקלד את הקוד שלו.</p>'}
      ${xs.length ? `<h4 style="margin-top:12px">קרבות עם חברים</h4>${xs.map(d => xRow(d, my)).join('')}` : ''}</div>`;
    $('#cpc', el).onclick = async () => { try { await navigator.clipboard.writeText(DB.fmtCode(my)); toast('הקוד הועתק'); } catch { toast(DB.fmtCode(my)); } };
    const add = async () => { const v = $('#fcin', el).value; if (!v.trim()) return; $('#fcadd', el).disabled = true; try { await addFriend(v); $('#fcin', el).value = ''; } catch (e) { toast('משהו השתבש – נסה שוב'); console.warn(e); } $('#fcadd', el).disabled = false; draw(); };
    $('#fcadd', el).onclick = add; $('#fcin', el).onkeydown = e => { if (e.key === 'Enter') add(); };
    $$('[data-acc]', el).forEach(b => b.onclick = async () => { await acceptFriend(b.dataset.acc, b.dataset.n); draw(); });
    $$('[data-dec]', el).forEach(b => b.onclick = async () => { await declineFriend(b.dataset.dec); draw(); });
    $$('[data-live]', el).forEach(b => b.onclick = () => startLiveInvite(b.dataset.live, b.dataset.n));
    $$('[data-xch]', el).forEach(b => b.onclick = async () => { b.disabled = true; const d = await createX(b.dataset.xch, b.dataset.n, false); playX(d); });
    $$('[data-xplay]', el).forEach(b => b.onclick = () => playX(xs.find(d => d.id === b.dataset.xplay)));
    $$('[data-xwatch]', el).forEach(b => b.onclick = () => watchX(xs.find(d => d.id === b.dataset.xwatch)));
  };
  refreshFriends = () => { if (document.body.contains(el)) draw(); else refreshFriends = null; };
  await draw();
}
function xRow(d, my) {
  const oc = oCode(d, my), on = d[other(d, my) + 'n'], me = d.results?.[my], them = d.results?.[oc];
  let st, info = '';
  if (!me) st = `<button class="btn small primary" data-xplay="${d.id}">לקרב</button>${them ? `<small class="muted">${esc(on)} כבר סיים – התוצאה סודית</small>` : ''}`;
  else if (!them) st = `<span class="muted">מחכים ל${esc(on)}</span>`;
  else if (!d.viewed?.[my]) st = `<button class="btn small gold" data-xwatch="${d.id}">⚔️ לצפייה בקרב</button>`;
  else { const w = won(me, them), t = tie(me, them); info = `אתה: ${me.ok}/8 | ${esc(on)}: ${them.ok}/8`; st = `<b class="${w ? 'win' : 'lose'}">${t ? 'תיקו' : w ? 'ניצחת' : 'הפעם הוא ניצח'}</b><button class="btn small" data-xwatch="${d.id}">צפייה חוזרת</button>`; }
  return `<div class="duel-row"><span>${d.live ? '⚡ ' : ''}מול <b>${esc(on)}</b></span><span class="muted small">${info}</span>${st}</div>`;
}

// ----- באנרים בדף הבית -----
export async function homeBanners(el) {
  const my = C.P()?.fcode; if (!my || !el) return;
  const inbox = INBOX || await DB.gget('friends', my).catch(() => null) || {};
  const reqs = Object.entries(clean(inbox.reqs));
  const xs = await myXDuels(10);
  const toPlay = xs.filter(d => d.status !== 'invite' && !d.results?.[my] && d.a !== my);
  const ready = xs.filter(d => d.results?.[my] && d.results?.[oCode(d, my)] && !d.viewed?.[my]);
  el.innerHTML = reqs.map(([c, r]) => `<div class="banner msg"><span>🤝 <b>${esc(r.name)}</b> רוצה להיות חבר שלך</span><button class="btn small gold" data-acc="${c}" data-n="${esc(r.name)}">אישור</button></div>`).join('')
    + toPlay.map(d => `<div class="banner duel"><span>⚔️ <b>${esc(d.an)}</b> (חבר) מאתגר אותך לדו-קרב</span><button class="btn small primary" data-xplay="${d.id}">לקרב</button></div>`).join('')
    + ready.map(d => `<div class="banner duel ready"><span>🏆 תוצאות הקרב מול <b>${esc(d[other(d, my) + 'n'])}</b> מוכנות!</span><button class="btn small gold" data-xwatch="${d.id}">לזירה</button></div>`).join('');
  $$('[data-acc]', el).forEach(b => b.onclick = async () => { await acceptFriend(b.dataset.acc, b.dataset.n); homeBanners(el); });
  $$('[data-xplay]', el).forEach(b => b.onclick = () => playX(xs.find(d => d.id === b.dataset.xplay)));
  $$('[data-xwatch]', el).forEach(b => b.onclick = () => watchX(xs.find(d => d.id === b.dataset.xwatch)));
}

// ----- מסך הורה -----
export async function parentFriendsHTML(p) {
  if (!p.fcode) return `<p class="muted small">ל${esc(p.name)} עוד אין קוד חבר (נוצר בכניסה הבאה שלו למשחק).</p>`;
  const inbox = await DB.gget('friends', p.fcode).catch(() => null) || {};
  const list = Object.entries(clean(inbox.list));
  return `<p class="muted small">קוד החבר של ${esc(p.name)}: <b dir="ltr">${DB.fmtCode(p.fcode)}</b>. רק מי שקיבל את הקוד יכול לשלוח בקשה, ו${esc(p.name)} צריך לאשר. אין צ׳אט – רק קרבות, תגובות ומתנות מוכנות מראש.</p>
    ${list.length ? list.map(([c, f]) => `<div class="f-row"><div class="f-main"><b>${esc(f.name)}</b><small>חברים מ-${new Date(f.since).toLocaleDateString('he-IL')}</small></div><button class="btn small" data-rmf="${c}" data-my="${p.fcode}" data-n="${esc(f.name)}">הסרה</button></div>`).join('') : '<p class="muted">אין חברים מחוץ לצוות.</p>'}`;
}
export function bindParentFriends(el, after) {
  $$('[data-rmf]', el).forEach(b => b.onclick = () => {
    const m = modal(`<h3>להסיר את ${b.dataset.n}?</h3><p class="muted">הוא יוסר מרשימת החברים, ולא יוכלו להתאתגר עד שיתווספו שוב.</p><div class="row-btns"><button class="btn primary" id="rmy">כן, להסיר</button><button class="btn" id="rmn">ביטול</button></div>`);
    $('#rmn', m.el).onclick = () => m.close();
    $('#rmy', m.el).onclick = async () => { m.close(); await removeFriend(b.dataset.my, b.dataset.rmf); after(); };
  });
}
