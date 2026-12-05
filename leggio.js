// VActor · leggio condiviso: la pagina che ricevono i colleghi
import { LEGGIO_API } from './config.js';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const ls = {
  get(k, d) { try { const v = localStorage.getItem('vl.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vl.' + k, JSON.stringify(v)); } catch {} },
};
const show = (id) => { document.querySelectorAll('.screen').forEach((s) => (s.hidden = s.id !== id)); };
const fail = (msg) => { show('scLoad'); $('#loadMsg').textContent = msg; };

/* ---------- link ---------- */
// link corto: l#<8 caratteri leggio><8 caratteri persona> · link lungo: l#s=…&id=…&t=…
const RAW = location.hash.slice(1);
const H = new URLSearchParams(RAW.includes('=') ? RAW : '');
const decodeB64 = (s) => { try { return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))); } catch { return ''; } };
const SHORT = !RAW.includes('=') && /^[a-z0-9]{16}$/.test(RAW);
const API = SHORT ? LEGGIO_API : decodeB64(H.get('s') || '') || LEGGIO_API;
const SID = SHORT ? RAW.slice(0, 8) : H.get('id') || '', TOK = SHORT ? RAW.slice(8) : H.get('t') || '';
const KEY = `${SID}:${TOK}`;
async function api(params, body) {
  const r = body
    ? await fetch(API, { method: 'POST', body: JSON.stringify({ ...params, ...body }) })
    : await fetch(`${API}?${new URLSearchParams(params)}`);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'errore');
  return j;
}

/* ---------- take salvate sul telefono di chi legge ---------- */
const db = await new Promise((res) => {
  const r = indexedDB.open('vactor-leggio', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => res(null);
});
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const TK = {
  all: async () => (db ? (await req(db.transaction('takes').objectStore('takes').getAll())).filter((t) => t.key === KEY).sort((a, b) => a.at - b.at) : []),
  put: (t) => (db ? req(db.transaction('takes', 'readwrite').objectStore('takes').put(t)) : null),
};

/* ---------- stato ---------- */
const S = { share: null, mode: ls.get('mode', 'voce'), speed: ls.get('speed', 3), font: ls.get('font', 26), takes: [], rec: null, player: null, paused: false };

/* ---------- testo ---------- */
const norm = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const F = { words: [], pos: 0, shown: -1, committed: 0, rec: null, node: null, el: (i) => document.querySelector(`#ptext .w[data-i="${i}"]`) };
function buildPrompter(body) {
  const words = []; let html = ''; let inEm = false;
  for (const line of body.split('\n')) {
    let rest = line;
    const m = rest.match(/^\s*[A-ZÀ-ÖØ-Ý][A-ZÀ-ÖØ-Ý0-9 .'’-]{0,24}:/);
    if (m) { html += `<span class="spk">${esc(m[0])}</span>`; rest = rest.slice(m[0].length); }
    for (const part of rest.split(/(\([^)\n]{1,80}\))/)) {
      if (!part) continue;
      if (/^\(.*\)$/.test(part)) { html += `<span class="par">${esc(part)}</span>`; continue; }
      for (const tok of part.split(/(\s+)/)) {
        if (!tok) continue;
        if (/^\s+$/.test(tok)) { html += tok; continue; }
        if (/^\/{1,2}$/.test(tok)) { html += `<span class="pz">${tok.length > 1 ? '‖' : '|'}</span>`; continue; }
        const startsEm = tok.startsWith('*'), endsEm = tok.length > 1 && /\*[^\w]*$/.test(tok);
        if (startsEm) inEm = true;
        const em = inEm; if (endsEm) inEm = false;
        const shownTok = tok.replace(/\*/g, ''), n = norm(shownTok);
        if (!n) { html += esc(shownTok); continue; }
        html += `<span class="w${em ? ' em' : ''}" data-i="${words.length}">${esc(shownTok)}</span>`; words.push(n);
      }
    }
    html += '\n';
  }
  return { html, words };
}
function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return d[b.length];
}
function similar(a, b) {
  if (a === b) return true;
  const L = Math.max(a.length, b.length), m = Math.min(a.length, b.length);
  if (L < 4) return false;
  if (m >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return lev(a, b) <= (L >= 7 ? 2 : 1);
}
function advance(pos, heard) {
  const words = F.words;
  for (let k = 0; k < heard.length; k++) {
    const w = heard[k]; const win = w.length <= 2 ? 3 : 8; let found = -1;
    for (let j = pos; j < Math.min(words.length, pos + win); j++) if (similar(words[j], w)) { found = j; break; }
    if (found < 0 && k > 0) { const p = heard[k - 1]; for (let j = pos + 1; j < Math.min(words.length, pos + 80); j++) if (similar(words[j], w) && similar(words[j - 1], p)) { found = j; break; } }
    if (found >= 0) pos = found + 1;
  }
  return pos;
}
function paint() {
  if (F.pos === F.shown) return;
  const from = Math.max(0, Math.min(F.shown, F.pos)), to = Math.max(F.shown, F.pos);
  for (let i = from; i <= to + 1 && i < F.words.length; i++) { const el = F.el(i); if (el) { el.classList.toggle('r', i < F.pos); el.classList.toggle('cur', i === F.pos); } }
  F.shown = F.pos;
}
function resetFollow() {
  document.querySelectorAll('#ptext .w.r, #ptext .w.cur').forEach((e) => e.classList.remove('r', 'cur'));
  F.pos = 0; F.committed = 0; F.shown = -1;
}
function toTop(smooth = true) { $('#prompter').scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); }
function alignPad() { const pr = $('#prompter'); pr.style.paddingTop = Math.max(16, pr.clientHeight * 0.28 - S.font * 0.9) + 'px'; }
function hint(msg) { const h = $('#hint'); h.textContent = msg || ''; h.hidden = !msg; }

/* ---------- riconoscimento vocale offline (stesso motore di VActor) ---------- */
const VOSK = { model: null, loading: null, pct: 0 };
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); }); }
function loadVosk() {
  if (VOSK.model) return Promise.resolve(VOSK.model);
  return (VOSK.loading ||= (async () => {
    if (!window.Vosk) await loadScript('lib/vosk.js');
    const URL_M = 'models/vosk-it.tar.gz';
    let blob = null, cache = null;
    try { cache = await caches.open('vactor-models'); const hit = await cache.match(URL_M); if (hit) blob = await hit.blob(); } catch {}
    if (!blob) {
      const r = await fetch(URL_M); if (!r.ok) throw new Error('download');
      const total = +r.headers.get('content-length') || 49664886; const rd = r.body.getReader(); const parts = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; VOSK.pct = Math.min(99, Math.round((got / total) * 100)); if (S.mode === 'voce' && !S.rec) hint(`⬇️ Preparo l'ascolto della voce (una volta sola) ${VOSK.pct}%`); }
      blob = new Blob(parts, { type: 'application/gzip' });
      try { await cache?.put(URL_M, new Response(blob)); } catch {}
    }
    if (S.mode === 'voce' && !S.rec) hint('⚙️ Quasi pronto…');
    const u = URL.createObjectURL(blob); VOSK.model = await Vosk.createModel(u, -1); URL.revokeObjectURL(u);
    if (S.mode === 'voce' && !S.rec) hint('🎯 Pronto: premi il cerchio rosso e leggi');
    return VOSK.model;
  })().catch((e) => { VOSK.loading = null; throw e; }));
}
function grammarOf(text) {
  const set = new Set();
  for (const tok of text.replace(/^\s*[A-ZÀ-ÖØ-Ý][A-ZÀ-ÖØ-Ý0-9 .'’-]{0,24}:/gm, ' ').replace(/\([^)\n]*\)/g, ' ').toLowerCase().split(/[^a-zà-öø-ÿ0-9'’]+/)) {
    const w = tok.replace(/’/g, "'").replace(/^'+|'+$/g, ''); if (!w) continue; set.add(w);
    if (w.includes("'")) w.split("'").forEach((x, i, a) => x && set.add(i < a.length - 1 ? x + "'" : x).add(x));
  }
  return JSON.stringify([...set, '[unk]']);
}
async function startFollow(R) {
  resetFollow(); paint();
  let model;
  try { if (!VOSK.model) hint(VOSK.pct ? `⬇️ Preparo l'ascolto ${VOSK.pct}%…` : '⚙️ Preparo l\'ascolto della voce…'); model = await loadVosk(); }
  catch { if (S.rec === R) hint('Ascolto non disponibile: usa «Da solo» o «A mano»'); return; }
  if (S.rec !== R) return;
  let rec; try { rec = new model.KaldiRecognizer(R.ctx.sampleRate, grammarOf(S.share.body)); } catch { rec = new model.KaldiRecognizer(R.ctx.sampleRate); }
  const words = (t) => (t || '').split(/\s+/).filter((w) => w && w !== '[unk]').map(norm).filter(Boolean);
  rec.on('partialresult', (m) => { if (F.rec !== rec) return; F.pos = Math.max(F.pos, advance(F.committed, words(m?.result?.partial))); paint(); });
  rec.on('result', (m) => { if (F.rec !== rec) return; F.committed = advance(F.committed, words(m?.result?.text)); F.pos = Math.max(F.pos, F.committed); F.committed = F.pos; paint(); });
  const node = R.ctx.createScriptProcessor(4096, 1, 1); const mute = R.ctx.createGain(); mute.gain.value = 0;
  node.onaudioprocess = (e) => { try { if (F.rec === rec) rec.acceptWaveform(e.inputBuffer); } catch {} };
  R.src.connect(node); node.connect(mute); mute.connect(R.ctx.destination);
  F.rec = rec; F.node = node;
  hint('🎯 Ti seguo: leggi');
}
function stopFollow() { const rec = F.rec; F.rec = null; try { F.node?.disconnect(); } catch {} F.node = null; try { rec?.remove(); } catch {} }

/* ---------- modalità ---------- */
const SPEEDS = [0, 18, 26, 34, 44, 56, 70, 86, 104, 124];
function setMode(m) {
  S.mode = m; ls.set('mode', m);
  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#spd').hidden = m !== 'auto';
  $('#spdVal').textContent = S.speed;
  if (S.rec) return;
  stopAuto(); resetFollow();
  if (m === 'voce') { hint(VOSK.model ? '🎯 Premi il cerchio rosso e leggi: il testo ti segue' : '🎯 Premi il cerchio rosso e leggi'); loadVosk().catch(() => hint('Ascolto non disponibile: usa «Da solo» o «A mano»')); }
  else if (m === 'auto') hint('▶ Parte quando premi il cerchio rosso · tocca il testo per provarlo');
  else hint('✋ Scorri il testo con il dito');
  requestAnimationFrame(alignPad);
}
document.querySelectorAll('.mbig').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('.tabs [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#spdDown').onclick = () => { S.speed = Math.max(1, S.speed - 1); ls.set('speed', S.speed); $('#spdVal').textContent = S.speed; };
$('#spdUp').onclick = () => { S.speed = Math.min(9, S.speed + 1); ls.set('speed', S.speed); $('#spdVal').textContent = S.speed; };
$('#fUp').onclick = () => { S.font = Math.min(48, S.font + 2); ls.set('font', S.font); applyFont(); };
$('#fDown').onclick = () => { S.font = Math.max(16, S.font - 2); ls.set('font', S.font); applyFont(); };
function applyFont() { document.documentElement.style.setProperty('--pfont', S.font + 'px'); alignPad(); }

// scorrimento automatico
const AUTO = { on: false, raf: 0, last: 0 };
function startAuto() {
  if (AUTO.on) return; AUTO.on = true; S.paused = false; AUTO.last = performance.now();
  const pr = $('#prompter');
  const loop = (now) => {
    if (!AUTO.on) return;
    const dt = (now - AUTO.last) / 1000; AUTO.last = now;
    if (!S.paused) pr.scrollTop += SPEEDS[S.speed] * dt;
    AUTO.raf = requestAnimationFrame(loop);
  };
  AUTO.raf = requestAnimationFrame(loop);
}
function stopAuto() { AUTO.on = false; cancelAnimationFrame(AUTO.raf); S.paused = false; }
$('#prompter').addEventListener('click', () => {
  if (S.mode !== 'auto') return;
  if (!AUTO.on) { startAuto(); hint('▶ Scorre · tocca per mettere in pausa'); return; }
  S.paused = !S.paused; hint(S.paused ? '⏸ In pausa · tocca per ripartire' : '▶ Scorre · tocca per mettere in pausa');
});
// segue la voce: porta la parola corrente sulla linea
function followLoop() {
  if (!S.rec) return;
  if (S.mode === 'voce' && F.words.length) {
    const el = F.el(Math.min(F.pos, F.words.length - 1)); const pr = $('#prompter');
    if (el) { const target = el.offsetTop - pr.clientHeight * 0.28 + el.offsetHeight * 0.2; pr.scrollTop += (target - pr.scrollTop) * 0.12; }
  }
  S.rec.raf2 = requestAnimationFrame(followLoop);
}

/* ---------- registrazione ---------- */
function pickMime() { for (const m of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) if (window.MediaRecorder?.isTypeSupported?.(m)) return m; return ''; }
$('#btnRec').onclick = () => (S.rec ? (S.rec.counting ? endRec(false) : endRec(true)) : startRec());
async function startRec() {
  stopPlayer(); stopAuto(); resetFollow(); toTop(false);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); }
  catch { alert('Per registrare serve il permesso del microfono.'); return; }
  const ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume?.().catch(() => {});
  const src = ctx.createMediaStreamSource(stream);
  const R = (S.rec = { stream, ctx, src, counting: true });
  document.body.classList.add('recording'); $('#recT').innerHTML = '<b>Pronti…</b>tocca per annullare';
  const cd = $('#count'); cd.hidden = false;
  for (const n of [3, 2, 1]) { cd.textContent = n; await sleep(750); if (S.rec !== R) return; }
  cd.hidden = true; R.counting = false;
  const mimeType = pickMime();
  const mr = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 192000 });
  R.chunks = []; R.mr = mr; R.mime = mr.mimeType || mimeType || 'audio/webm';
  mr.ondataavailable = (e) => e.data.size && R.chunks.push(e.data);
  mr.start(250); R.t0 = performance.now();
  try { R.lock = await navigator.wakeLock?.request('screen'); } catch {}
  if (S.mode === 'voce') startFollow(R);
  if (S.mode === 'auto') { startAuto(); hint('▶ Scorre · tocca il testo per mettere in pausa'); }
  if (S.mode === 'mano') hint('✋ Scorri tu con il dito');
  const tick = () => { if (S.rec !== R) return; $('#recT').innerHTML = `<b>● ${fmt(performance.now() - R.t0)}</b>tocca per fermare`; R.raf = requestAnimationFrame(tick); };
  tick(); followLoop();
}
async function endRec(save) {
  const R = S.rec; if (!R || R.stopping) return; R.stopping = true;
  let blob = null, dur = 0;
  if (R.mr && save) { const stopped = new Promise((r) => (R.mr.onstop = r)); R.mr.stop(); dur = performance.now() - R.t0; await stopped; blob = new Blob(R.chunks, { type: R.mime }); }
  stopFollow(); stopAuto(); cancelAnimationFrame(R.raf); cancelAnimationFrame(R.raf2);
  R.stream.getTracks().forEach((t) => t.stop()); R.ctx.close().catch(() => {}); R.lock?.release?.().catch(() => {});
  $('#count').hidden = true; document.body.classList.remove('recording'); $('#recT').innerHTML = '<b>Registra</b>a fine take il testo torna su';
  S.rec = null;
  // il testo torna all'inizio per la prossima take
  setTimeout(() => { resetFollow(); toTop(true); }, 350);
  setMode(S.mode);
  if (blob && dur > 800) {
    const n = S.takes.length + 1;
    const t = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), key: KEY, name: `Take ${n}`, blob, mime: R.mime, dur, at: Date.now(), sel: true, sent: false };
    await TK.put(t); S.takes.push(t); renderTakes();
    $('#takes').scrollTop = $('#takes').scrollHeight;
  }
}

/* ---------- take ---------- */
function renderTakes() {
  const box = $('#takes');
  box.innerHTML = S.takes.map((t) => `<div class="take ${t.sel ? 'sel' : ''}" data-id="${t.id}">
    <button class="pl" data-play aria-label="Ascolta">▶</button>
    <div class="m"><div class="nm" data-ren>${esc(t.name)}</div><small>${fmt(t.dur)}${t.sent ? ' · <span class="sent">inviata</span>' : ''}</small></div>
    <button class="pen" data-ren aria-label="Rinomina">✏️</button>
    ${S.share.allowRec ? `<button class="ck" data-sel aria-label="Scegli per l'invio">${t.sel ? '✓' : ''}</button>` : ''}</div>`).join('');
  const n = S.takes.filter((t) => t.sel).length;
  const b = $('#btnSend'); b.disabled = !n; b.textContent = n ? `Invia ${n} ${n === 1 ? 'take' : 'take'}` : 'Invia';
}
function stopPlayer() { if (S.player) { S.player.a.pause(); URL.revokeObjectURL(S.player.a.src); S.player.b.textContent = '▶'; S.player = null; } }
$('#takes').addEventListener('click', async (e) => {
  const row = e.target.closest('.take'); if (!row || S.rec) return;
  const t = S.takes.find((x) => x.id === row.dataset.id); if (!t) return;
  if (e.target.closest('[data-play]')) {
    const b = e.target.closest('[data-play]'); const same = S.player?.id === t.id; stopPlayer(); if (same) return;
    const a = new Audio(URL.createObjectURL(t.blob)); S.player = { id: t.id, a, b }; b.textContent = '❚❚'; a.onended = stopPlayer; a.play();
  } else if (e.target.closest('[data-sel]')) {
    t.sel = !t.sel; await TK.put(t); renderTakes();
  } else if (e.target.closest('[data-ren]')) {
    const m = row.querySelector('.m'); if (m.querySelector('input')) return;
    const inp = document.createElement('input'); inp.className = 'ed'; inp.value = t.name; inp.maxLength = 40; inp.enterKeyHint = 'done';
    m.querySelector('.nm').replaceWith(inp); inp.focus(); inp.select();
    const save = async () => { const v = inp.value.trim(); if (v) t.name = v; await TK.put(t); renderTakes(); };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') inp.blur(); });
    inp.addEventListener('blur', save, { once: true });
  }
});

/* ---------- invio ---------- */
$('#btnSend').onclick = () => {
  if (S.rec) return;
  const sel = S.takes.filter((t) => t.sel); if (!sel.length) return;
  $('#mdlP').textContent = `Mandi ${sel.length === 1 ? 'questa registrazione' : `queste ${sel.length} registrazioni`} a chi ti ha condiviso il leggio. Dopo l'invio non potrai più modificarle.`;
  $('#mdlList').innerHTML = sel.map((t) => `<div class="li">🎙️ ${esc(t.name)} <small>· ${fmt(t.dur)}</small></div>`).join('');
  $('#mdlYes').disabled = false; $('#mdlYes').textContent = 'Sì, invia';
  $('#mdl').hidden = false;
};
$('#mdlNo').onclick = () => { $('#mdl').hidden = true; };
const toB64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
$('#mdlYes').onclick = async () => {
  const b = $('#mdlYes'); b.disabled = true; b.textContent = 'Invio in corso…'; stopPlayer();
  const rewardReady = prepareReward(); // intanto scarica il premio
  try {
    const sel = S.takes.filter((t) => t.sel);
    const takes = await Promise.all(sel.map(async (t) => ({ name: t.name, mime: t.mime, dur: Math.round(t.dur), data: await toB64(t.blob) })));
    await api({ action: 'upload', id: SID, t: TOK }, { takes });
    for (const t of sel) { t.sent = true; t.sel = false; await TK.put(t); }
    renderTakes();
    $('#mdl').hidden = true;
    await showReward(sel.length, rewardReady);
  } catch (e) { b.disabled = false; b.textContent = 'Riprova'; $('#mdlP').textContent = `Invio non riuscito (${e.message}). Controlla la connessione e riprova.`; }
};

/* ---------- premio ---------- */
let REW = null;
function prepareReward() {
  const w = S.share.reward; if (!w) return Promise.resolve(null);
  if (REW) return REW;
  REW = (async () => {
    const get = async (part) => { const j = await api({ action: 'reward', id: SID, t: TOK, part }); const bin = atob(j.data); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u8], { type: j.mime })); };
    const out = {};
    if (w.image) out.image = await get('image').catch(() => null);
    if (w.audio) out.audio = await get('audio').catch(() => null);
    if (w.video) out.video = await get('video').catch(() => null);
    return out;
  })();
  return REW;
}
async function showReward(n, ready) {
  $('#rwMsg').innerHTML = `<b>Inviate, grazie ${esc(S.share.name)}!</b> ${n === 1 ? 'La tua take è arrivata.' : `Le tue ${n} take sono arrivate.`}`;
  const media = $('#rwMedia'); media.innerHTML = '<div class="big">🎙️</div>';
  $('#rwAudio').hidden = true; $('#rwPlay').hidden = true;
  show('scReward');
  const r = await ready.catch(() => null);
  if (!r) return;
  let el = null;
  if (r.video) {
    el = document.createElement('video'); el.src = r.video; el.playsInline = true; el.controls = false; media.innerHTML = ''; media.append(el);
  } else {
    if (r.image) { const img = new Image(); img.src = r.image; img.alt = ''; media.innerHTML = ''; media.append(img); }
    if (r.audio) {
      el = new Audio(r.audio); $('#rwAudio').hidden = false;
      el.ontimeupdate = () => { $('#rwBar').style.width = `${(el.currentTime / (el.duration || 1)) * 100}%`; $('#rwTime').textContent = `${fmt(el.currentTime * 1000)} / ${fmt((el.duration || 0) * 1000)}`; };
      el.onplay = () => ($('#rwPP').textContent = '❚❚'); el.onpause = () => ($('#rwPP').textContent = '▶');
      $('#rwPP').onclick = () => (el.paused ? el.play() : el.pause());
    }
  }
  if (el) {
    S.rewardEl = el;
    try { await el.play(); } catch { $('#rwPlay').hidden = false; $('#rwPlay').onclick = () => { $('#rwPlay').hidden = true; el.play(); }; }
    if (el.tagName === 'VIDEO') el.addEventListener('click', () => (el.paused ? el.play() : el.pause()));
  }
}
$('#rwBack').onclick = () => { try { S.rewardEl?.pause(); } catch {} show('scRead'); };

/* ---------- avvio ---------- */
async function boot() {
  if (!API || !SID || !TOK) return fail('Questo link non è completo. Chiedi a chi te l\'ha mandato di rimandarlo.');
  try { S.share = await api({ action: 'share', id: SID, t: TOK }); }
  catch (e) { return fail(/non trovato|non valido/.test(e.message) ? 'Questo leggio non esiste più o il link non è valido.' : 'Non riesco ad aprire il leggio. Controlla la connessione e riprova.'); }
  const sh = S.share;
  document.title = `${sh.title} · VActor`;
  $('#hiName').textContent = `Ciao ${sh.name} 👋`;
  $('#stTitle').textContent = sh.title; $('#rdTitle').textContent = sh.title;
  const b = buildPrompter(sh.body); F.words = b.words; $('#ptext').innerHTML = b.html;
  const secs = Math.max(5, Math.round(F.words.length / 2.4 / 5) * 5);
  const kind = /^\s*[A-ZÀ-Ý][A-ZÀ-Ý .'’-]{1,24}:/m.test(sh.body) ? 'Copione' : 'Testo';
  $('#stMeta').textContent = `${kind} · circa ${secs < 60 ? secs + ' secondi' : Math.round(secs / 60) + ' minuti'}`;
  if (sh.note) { $('#stNote').hidden = false; $('#stNote span').textContent = sh.note; }
  if (!sh.allowRec) { $('#dock').hidden = true; $('#privacy').hidden = true; }
  S.takes = await TK.all(); renderTakes();
  applyFont(); setMode(S.mode);
  show('scStart');
  if (sh.reward) prepareReward().catch(() => {});
}
$('#btnOpen').onclick = () => { show('scRead'); requestAnimationFrame(() => { alignPad(); toTop(false); }); };
new ResizeObserver(alignPad).observe(document.querySelector('.pwrap'));
boot();
