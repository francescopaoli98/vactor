// VActor - ricevitore delle take.
// Pubblicalo come App web: Esegui come Me, Chi ha accesso Chiunque.
// Salva tutto nel tuo Google Drive, cartella VActor.
// La chiave la registra VActor da solo al primo collegamento.

function doGet(e) { return handle_((e && e.parameter) || {}); }
function doPost(e) {
  let p = {};
  try { p = JSON.parse(e.postData.contents); } catch (err) {}
  return handle_(p);
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function folder_(path) {
  let f = DriveApp.getRootFolder();
  for (const name of path) { const it = f.getFoldersByName(name); f = it.hasNext() ? it.next() : f.createFolder(name); }
  return f;
}
function readJson_(dir, name, fallback) {
  const it = dir.getFilesByName(name);
  if (!it.hasNext()) return fallback;
  try { return JSON.parse(it.next().getBlob().getDataAsString()); } catch (err) { return fallback; }
}
function writeJson_(dir, name, data) {
  const it = dir.getFilesByName(name);
  const txt = JSON.stringify(data);
  if (it.hasNext()) it.next().setContent(txt); else dir.createFile(name, txt, 'application/json');
}
function clean_(s) { return String(s || '').replace(/[\\/:*?"<>|#]/g, ' ').trim().slice(0, 80) || 'senza nome'; }
function share_(id) { return id ? readJson_(folder_(['VActor', 'Condivisi']), id + '.json', null) : null; }
function owner_(p) {
  const sp = PropertiesService.getScriptProperties();
  let key = sp.getProperty('SECRET');
  if (!key && p.action === 'ping' && p.secret && String(p.secret).length >= 20) { sp.setProperty('SECRET', String(p.secret)); key = String(p.secret); }
  if (!key || p.secret !== key) throw new Error('chiave non valida');
}
function guest_(p) {
  const s = share_(String(p.id || ''));
  if (!s) throw new Error('leggio non trovato');
  const r = (s.recipients || []).find((x) => x.token === p.t);
  if (!r) throw new Error('link non valido');
  return { s, r };
}
function b64_(fileId) {
  const b = DriveApp.getFileById(fileId).getBlob();
  return { mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}

function handle_(p) {
  try {
    switch (p.action) {
      case 'ping': owner_(p); return out_({ ok: true, version: 1 });
      case 'register': {
        owner_(p);
        const s = p.share; if (!s || !s.id) throw new Error('dati mancanti');
        writeJson_(folder_(['VActor', 'Condivisi']), s.id + '.json', s);
        return out_({ ok: true });
      }
      case 'reward-put': {
        owner_(p);
        const blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime, clean_(p.name));
        const f = folder_(['VActor', 'Premi']).createFile(blob);
        return out_({ ok: true, id: f.getId() });
      }
      case 'share': {
        const g = guest_(p);
        const w = g.s.reward || null;
        return out_({ ok: true, title: g.s.title, body: g.s.body, note: g.s.note || '', allowRec: g.s.allowRec !== false, name: g.r.name,
          reward: w && w.kind ? { kind: w.kind, image: !!w.image, audio: !!w.audio, video: !!w.video } : null });
      }
      case 'reward': {
        const g = guest_(p);
        const id = g.s.reward && g.s.reward[p.part];
        if (!id) throw new Error('nessun premio');
        return out_({ ok: true, ...b64_(id) });
      }
      case 'upload': {
        const g = guest_(p);
        if (g.s.allowRec === false) throw new Error('invio non permesso');
        const lock = LockService.getScriptLock(); lock.waitLock(20000);
        try {
          const root = folder_(['VActor']);
          const dir = folder_(['VActor', 'Ricevute', clean_(g.s.title), clean_(g.r.name)]);
          const index = readJson_(root, 'ricevute.json', []);
          const saved = [];
          for (const t of p.takes || []) {
            const ext = /mp4/.test(t.mime) ? 'm4a' : /ogg/.test(t.mime) ? 'ogg' : 'webm';
            const f = dir.createFile(Utilities.newBlob(Utilities.base64Decode(t.data), t.mime, clean_(t.name) + '.' + ext));
            const row = { id: f.getId(), share: g.s.id, title: g.s.title, person: g.r.name, name: clean_(t.name), dur: t.dur || 0, mime: t.mime, at: Date.now() };
            index.push(row); saved.push(row.id);
          }
          writeJson_(root, 'ricevute.json', index);
          return out_({ ok: true, saved: saved.length });
        } finally { lock.releaseLock(); }
      }
      case 'list': owner_(p); return out_({ ok: true, items: readJson_(folder_(['VActor']), 'ricevute.json', []) });
      case 'get': owner_(p); return out_({ ok: true, ...b64_(p.fileId) });
      default: return out_({ ok: false, error: 'azione sconosciuta' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}
