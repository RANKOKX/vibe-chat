// VibeChat : Google Drive.
//
// Chaque photo, vocal ou fichier est chiffré ici (AES-256-GCM, une clé neuve par
// média), puis écrit sur le Google Drive de la personne qui l'envoie. Le fichier y
// reste privé : il n'a pas de lien public. La clé voyage dans le message, que seuls
// les membres de la conversation peuvent lire.
//
//  - J'envoie, je relis ou je supprime mes médias : directement avec Google Drive.
//  - Je lis ceux d'une autre personne : le serveur me les transmet, toujours
//    chiffrés, après avoir vérifié que je suis dans la conversation.
//
// L'accès permanent au Drive reste sur le serveur. L'app ne reçoit qu'un accès
// d'une heure, gardé en mémoire et jamais enregistré.

const SERVER = 'https://vibe-chat-relais.vercel.app';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const CACHE = 'vibemedia'; // médias déjà reçus, encore chiffrés
const LIFE = 7 * 86_400_000; // durée de vie maximale d'un média
const KEEP = 4_000_000; // plus lourd, un média n'est pas gardé sur l'appareil

const TEXTS = {
  // Connexion
  connect: 'Autorise VibeChat à ranger tes photos, vocaux et fichiers sur ton Google Drive.',
  revoked: 'Google ne reconnaît plus l\'autorisation de VibeChat. Elle a pu être retirée dans ton compte Google, ou annulée par Google (longue absence, sécurité du compte). Autorise de nouveau pour continuer.',
  refuse: 'Tu as refusé l\'autorisation. VibeChat ne peut pas fonctionner sans ton Google Drive.',
  portee: 'La case Google Drive n\'était pas cochée sur la page de Google. Recommence et coche-la.',
  compte: 'Tu as choisi un autre compte Google que celui de VibeChat. Recommence avec le même compte, ou déconnecte-toi pour changer de compte.',
  etat: 'Cette autorisation a expiré. Recommence.',
  policy: 'Ton compte est géré par une école ou une entreprise qui interdit Google Drive à VibeChat. Utilise un compte Google personnel.',
  // Pannes
  offline: 'Tu es hors connexion. VibeChat s\'ouvrira au retour du réseau.',
  network: 'Le serveur de VibeChat ne répond pas. Vérifie ta connexion, puis réessaie.',
  google: 'Google Drive ne répond pas pour l\'instant. Réessaie dans un moment.',
  config: 'Le serveur de VibeChat n\'est pas encore bien réglé. L\'administrateur doit vérifier les étapes du README.',
  quota: 'Le quota gratuit de Firebase est atteint. Il se remet à zéro chaque jour vers 9 h (heure de Paris).',
  session: 'Ta session a expiré. Déconnecte-toi, puis reconnecte-toi.',
  trop: 'Trop de demandes à la suite. Attends une minute.',
  serveur: 'Le serveur de VibeChat a rencontré un problème. Réessaie.',
  // Médias
  full: 'Ton Google Drive est plein. Libère de la place (Drive, Gmail et Google Photos partagent le même espace), puis réessaie.',
  gone: 'Ce média n\'est plus disponible : il a expiré, ou il a été supprimé du Drive de la personne qui l\'a envoyé.',
  owner: 'La personne qui a envoyé ce média a déconnecté son Google Drive.',
  corrupt: 'Ce média est abîmé ou a été modifié. Il ne peut pas être ouvert.',
  stopped: 'Envoi annulé.',
  interdit: 'Tu n\'as pas accès à ce média.',
};
// L'utilisateur doit agir chez Google : on lui montre le bouton de connexion.
const ACTION = new Set(['connect', 'revoked', 'refuse', 'portee', 'compte', 'etat', 'policy']);
// Le réseau ou un serveur est en cause : attendre et réessayer a du sens.
const PASSING = new Set(['offline', 'network', 'google', 'quota', 'serveur', 'trop']);

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const text = new TextEncoder();
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

export function createDrive({ UserError, idToken, me }) {
  class DriveError extends UserError {
    constructor(code) {
      super(TEXTS[code] || TEXTS.serveur);
      this.code = code;
      this.needsUser = ACTION.has(code);
      this.passing = PASSING.has(code);
    }
  }

  let pass = null; // { uid, token, until, folder, limit, usage }
  let checking = null; // une seule vérification à la fois

  // ───────────── Serveur ─────────────

  async function ask(path, body, { raw = false, timeout = 20_000 } = {}) {
    if (!navigator.onLine) throw new DriveError('offline');
    let token;
    try { token = await idToken(); } catch (e) { throw new DriveError(e.code === 'auth/network-request-failed' ? 'network' : 'session'); }
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeout);
    let r;
    try {
      r = await fetch(`${SERVER}/api/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: stop.signal,
      });
      if (r.ok) return raw ? r : await r.json();
    } catch { throw new DriveError(navigator.onLine ? 'network' : 'offline'); } finally { clearTimeout(timer); }
    throw new DriveError((await r.json().catch(() => ({}))).error || 'serveur');
  }

  // ───────────── Connexion ─────────────

  /** Le serveur vérifie auprès de Google que mon Drive répond, et prête un accès d'une heure. */
  function verify({ fresh = false } = {}) {
    if (!checking) {
      const uid = me();
      checking = ask('drive', { a: 'check', fresh }).then((r) => {
        pass = { uid, token: r.token, until: Date.now() + (r.until - r.now), folder: r.folder, limit: r.limit, usage: r.usage };
        return pass;
      }).finally(() => { checking = null; });
    }
    return checking;
  }

  const left = () => (pass && pass.uid === me() ? pass.until - Date.now() : 0);

  async function access() {
    if (left() > 60_000) return pass;
    return verify();
  }

  /** Part chez Google. Le retour se fait par le serveur, puis sur cette page (#drive=…). */
  async function begin() {
    const { url } = await ask('drive', { a: 'start' });
    if (!/^https:\/\/accounts\.google\.com\//.test(url)) throw new DriveError('serveur');
    location.assign(url);
  }

  async function disconnect() {
    await ask('drive', { a: 'disconnect' });
    pass = null;
  }

  // ───────────── Google Drive ─────────────

  async function failure(r) {
    const e = (await r.json().catch(() => ({})))?.error || {};
    const why = e.errors?.[0]?.reason || e.status || '';
    if (r.status === 401) return 'jeton';
    if (/storageQuotaExceeded|teamDriveFileLimitExceeded/.test(why)) return 'full';
    if (r.status === 404) return 'gone';
    if (why === 'domainPolicy') return 'policy';
    console.warn('Google Drive :', r.status, why);
    return 'google';
  }

  /** Appel à Drive avec mon accès, rejoué une fois s'il vient d'expirer. */
  async function google(url, options = {}) {
    for (let again = false; ; again = true) {
      const { token } = again ? await verify() : await access();
      let r;
      try { r = await fetch(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } }); } catch { throw new DriveError(navigator.onLine ? 'network' : 'offline'); }
      if (r.ok) return r;
      const code = await failure(r);
      if (code !== 'jeton') throw new DriveError(code);
      pass = null;
      if (again) throw new DriveError('google');
    }
  }

  // ───────────── Chiffrement ─────────────

  // Le média est lié à son message : déplacé ou recopié ailleurs, il ne s'ouvre pas.
  const bound = (cid, mid) => text.encode(`vibechat:${cid}:${mid}`);

  async function seal(bytes, cid, mid) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(cid, mid) }, key, bytes));
    const out = new Uint8Array(12 + body.length);
    out.set(iv);
    out.set(body, 12);
    return { bytes: out, key: toB64(raw) };
  }

  async function unseal(bytes, b64, cid, mid) {
    try {
      const key = await crypto.subtle.importKey('raw', fromB64(b64), 'AES-GCM', false, ['decrypt']);
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: bound(cid, mid) }, key, bytes.subarray(12)));
    } catch { throw new DriveError('corrupt'); }
  }

  // ───────────── Envoi ─────────────

  /** Chiffre puis envoie. Rend l'identifiant Drive et la clé à mettre dans le message. */
  async function send(job, onProgress) {
    if (!job.sealed) job.sealed = await seal(job.bytes, job.cid, job.id);
    if (!job.file) job.file = await upload(job, onProgress);
    return { file: job.file, key: job.sealed.key };
  }

  async function upload(job, onProgress) {
    const { bytes } = job.sealed;
    const { limit, usage } = await access();
    if (limit && limit - usage < bytes.length) {
      // Le chiffre date peut-être : on revérifie avant de refuser.
      const now = await verify();
      if (now.limit && now.limit - now.usage < bytes.length) throw new DriveError('full');
    }
    for (let attempt = 0; ; attempt += 1) {
      if (job.stopped) throw new DriveError('stopped');
      try {
        if (!job.session) job.session = await session(job);
        return await push(job, onProgress);
      } catch (e) {
        if (!(e instanceof DriveError)) throw e;
        if (e.code === 'gone') {
          // Session expirée, ou dossier VibeChat supprimé : on repart de zéro.
          job.session = '';
          job.begun = false;
          if (attempt >= 2) throw new DriveError('google');
          await verify({ fresh: true });
        } else if (!['network', 'google'].includes(e.code) || attempt >= 4) throw e;
        else await wait(800 * 2 ** attempt); // réseau instable : reprise là où l'envoi s'est arrêté
      }
    }
  }

  /** Ouvre un envoi reprenable. */
  async function session(job) {
    const { folder } = await access();
    const r = await google(`${UPLOAD}?uploadType=resumable&fields=id,size`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(job.sealed.bytes.length) },
      body: JSON.stringify({ name: `${job.id}.vibe`, parents: [folder], mimeType: 'application/octet-stream', appProperties: { vibechat: 'media' } }),
    });
    const url = r.headers.get('location');
    if (!url) throw new DriveError('google');
    return url;
  }

  async function push(job, onProgress) {
    const { bytes } = job.sealed;
    let from = 0;
    if (job.begun) {
      // Combien Drive a-t-il déjà reçu ?
      const r = await put(job, null, `bytes */${bytes.length}`);
      if (r.id) return r.id;
      from = r.next;
    }
    job.begun = true;
    const r = await put(job, bytes.subarray(from), `bytes ${from}-${bytes.length - 1}/${bytes.length}`, (sent) => onProgress((from + sent) / bytes.length));
    if (!r.id) throw new DriveError('network');
    return r.id;
  }

  /** XMLHttpRequest plutôt que fetch : c'est le seul qui dit où en est un envoi. */
  function put(job, body, range, onSent) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      job.abort = () => x.abort();
      x.open('PUT', job.session);
      x.setRequestHeader('content-range', range);
      if (onSent) x.upload.onprogress = (e) => onSent(e.loaded);
      x.onload = () => {
        if (x.status === 308) {
          const got = /-(\d+)$/.exec(x.getResponseHeader('range') || '');
          resolve({ next: got ? Number(got[1]) + 1 : 0 });
          return;
        }
        let data = {};
        try { data = JSON.parse(x.responseText); } catch { /* réponse vide */ }
        if (x.status < 300 && data.id) {
          if (Number(data.size) === job.sealed.bytes.length) { resolve({ id: data.id }); return; }
          // Reçu de travers : on jette, et on recommence tout l'envoi.
          remove(data.id).catch(() => {});
          reject(new DriveError('gone'));
          return;
        }
        const why = data.error?.errors?.[0]?.reason || '';
        reject(new DriveError(/storageQuotaExceeded/.test(why) ? 'full' : [404, 410].includes(x.status) ? 'gone' : 'google'));
      };
      x.onerror = () => reject(new DriveError(navigator.onLine ? 'network' : 'offline'));
      x.onabort = () => reject(new DriveError('stopped'));
      x.send(body);
    });
  }

  // ───────────── Lecture ─────────────

  const cache = () => (window.caches ? caches.open(CACHE).catch(() => null) : Promise.resolve(null));
  const slot = (file) => `${location.origin}/vibemedia/${file}`;

  // Quatre téléchargements à la fois : une galerie ne doit pas bloquer un vocal.
  let busy = 0;
  const queue = [];
  async function turn(run) {
    if (busy >= 4) await new Promise((r) => { queue.push(r); });
    busy += 1;
    try { return await run(); } finally { busy -= 1; queue.shift()?.(); }
  }

  async function collect(r, size, onProgress) {
    const total = Number(r.headers.get('content-length')) || size;
    if (!r.body?.getReader || !onProgress) return new Uint8Array(await r.arrayBuffer());
    const parts = [];
    let got = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(Math.min(1, got / total));
    }
    const out = new Uint8Array(got);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  /** Contenu en clair d'un média. */
  async function read(cid, m, onProgress) {
    const box = m.once ? null : await cache();
    const kept = box && await box.match(slot(m.file)).catch(() => null);
    if (kept) {
      try { return await unseal(new Uint8Array(await kept.arrayBuffer()), m.key, cid, m.id); } catch { await box.delete(slot(m.file)); }
    }
    return turn(async () => {
      const r = m.from === me()
        ? await google(`${DRIVE}/files/${m.file}?alt=media`)
        : await ask('drive', { a: 'media', cid, mid: m.id, from: m.from }, { raw: true, timeout: 60_000 });
      let bytes;
      try { bytes = await collect(r, m.size + 28, onProgress); } catch { throw new DriveError('network'); }
      const plain = await unseal(bytes, m.key, cid, m.id);
      if (box && bytes.length < KEEP) box.put(slot(m.file), new Response(bytes, { headers: { date: new Date().toUTCString() } })).catch(() => {}); // plus de place : tant pis
      return plain;
    });
  }

  // ───────────── Suppression ─────────────

  const uncache = async (file) => { const box = await cache(); if (box) await box.delete(slot(file)).catch(() => {}); };

  /** Supprime un de mes médias. */
  async function remove(file) {
    await uncache(file);
    await google(`${DRIVE}/files/${file}`, { method: 'DELETE' }).catch((e) => { if (e.code !== 'gone') throw e; });
  }

  /** Médias expirés ou effacés, de n'importe quel membre : le serveur vérifie, puis supprime. */
  async function purge(cid, mids) {
    for (let i = 0; i < mids.length; i += 50) {
      const r = await ask('drive', { a: 'purge', cid, mids: mids.slice(i, i + 50) });
      if (r.left) console.warn(`${r.left} médias pas encore supprimés de Drive : leur auteur s'en chargera.`);
    }
  }

  /**
   * Une fois par jour : tout ce que VibeChat a mis sur mon Drive il y a plus de
   * 7 jours a forcément expiré. Rattrape ce qui n'a pas pu l'être avant, et les
   * envois interrompus.
   */
  async function tidy() {
    const stamp = `vibechat-menage-${me()}`;
    try { if (Date.now() - Number(localStorage.getItem(stamp) || 0) < 86_400_000) return; } catch { return; }
    const before = new Date(Date.now() - LIFE - 3_600_000).toISOString();
    const q = new URLSearchParams({ q: `appProperties has { key='vibechat' and value='media' } and createdTime < '${before}'`, fields: 'files(id)', pageSize: '100' });
    for (let round = 0; round < 10; round += 1) {
      const { files } = await (await google(`${DRIVE}/files?${q}`)).json();
      for (const f of files) await remove(f.id);
      if (files.length < 100) break;
    }
    const box = await cache();
    if (box) {
      for (const k of await box.keys()) {
        const at = Date.parse((await box.match(k))?.headers.get('date') || 0);
        if (Date.now() - at > LIFE) await box.delete(k);
      }
    }
    try { localStorage.setItem(stamp, String(Date.now())); } catch { /* stockage bloqué */ }
  }

  /** Déconnexion : plus d'accès en mémoire, plus de copie sur l'appareil. */
  async function forget() {
    pass = null;
    if (window.caches) await caches.delete(CACHE).catch(() => {});
  }

  return {
    DriveError, verify, begin, disconnect, send, read, remove, purge, tidy, forget, left,
    admin: (body) => ask('admin', body, { timeout: 120_000 }),
    space: () => (pass ? { limit: pass.limit, usage: pass.usage } : null),
  };
}
