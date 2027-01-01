// VibeChat, serveur : accès au Google Drive de chaque utilisateur.
//
// driveSecrets/{uid} : accès permanent chiffré. Aucune règle Firestore ne l'ouvre :
//                      seul ce serveur le lit.
// drives/{uid}       : « ok », lu par l'app et par les règles. Seul ce serveur
//                      peut le mettre à vrai.

import { Refus, call, conf, open, seal } from './outils.mjs';
import { erase, read, set, write } from './firebase.mjs';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3';

/** L'autorisation n'existe plus : l'app de cette personne revient à l'écran de connexion. */
export async function forget(uid) {
  await write(erase(`driveSecrets/${uid}`), set(`drives/${uid}`, { ok: false }));
}

/** Accès d'une heure au plus, renouvelé si moins de « left » ms restent. */
export async function accessOf(uid, secret, left = 300_000, fresh = false) {
  if (!secret) throw new Refus('connect', 401);
  if (!fresh && secret.access && secret.until - Date.now() > left) {
    const token = open(secret.access, uid);
    if (token) return { token, until: secret.until };
  }
  const refresh = open(secret.refresh, uid);
  if (!refresh) { await forget(uid); throw new Refus('connect', 401); }
  const r = await call(TOKEN, { method: 'POST', body: new URLSearchParams({ client_id: conf.clientId, client_secret: conf.clientSecret, grant_type: 'refresh_token', refresh_token: refresh }) });
  const a = await r.json().catch(() => ({}));
  if (!a.access_token) {
    // Seul « invalid_grant » veut dire que l'utilisateur doit agir. Une panne de
    // Google ou un mauvais réglage du serveur ne doit déconnecter personne.
    if (a.error === 'invalid_grant') { await forget(uid); throw new Refus('revoked', 401); }
    throw new Refus(['invalid_client', 'unauthorized_client'].includes(a.error) ? 'config' : 'google', 503, `Renouvellement refusé : ${a.error || r.status}`);
  }
  const until = Date.now() + (a.expires_in - 60) * 1000;
  await write(set(`driveSecrets/${uid}`, { access: seal(a.access_token, uid), until }));
  return { token: a.access_token, until };
}

const bearer = (token) => ({ authorization: `Bearer ${token}` });

/** Traduit un refus de Drive. */
async function refusal(r) {
  const e = (await r.json().catch(() => ({})))?.error || {};
  const why = e.errors?.[0]?.reason || e.status || '';
  if (r.status === 401) return new Refus('jeton', 401);
  if (['accessNotConfigured', 'SERVICE_DISABLED'].includes(why)) return new Refus('config', 503, 'L\'API Google Drive n\'est pas activée dans Google Cloud');
  if (why === 'domainPolicy') return new Refus('policy', 403);
  if (r.status === 404) return new Refus('gone', 404);
  return new Refus('google', 502, `Drive a répondu ${r.status} ${why}`);
}

async function drive(token, path, options = {}) {
  const r = await call(`${API}${path}`, { ...options, headers: { ...bearer(token), 'content-type': 'application/json' } });
  if (!r.ok) throw await refusal(r);
  return r.status === 204 ? null : r.json();
}

/** Dossier « VibeChat » : celui qui existe déjà, sinon un nouveau. */
async function folderOf(token, known) {
  if (known) {
    const f = await drive(token, `/files/${known}?fields=id,trashed`).catch((e) => { if (e.code === 'gone') return null; throw e; });
    if (f && !f.trashed) return known;
  }
  const q = new URLSearchParams({ q: "mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='vibechat' and value='dossier' } and trashed = false", fields: 'files(id)', pageSize: '1' });
  const found = (await drive(token, `/files?${q}`)).files?.[0]?.id;
  if (found) return found;
  const made = await drive(token, '/files?fields=id', {
    method: 'POST',
    body: JSON.stringify({ name: 'VibeChat', mimeType: 'application/vnd.google-apps.folder', description: 'Photos, vocaux et fichiers envoyés dans VibeChat, chiffrés. Supprimer un fichier ici le rend introuvable pour la personne qui l\'a reçu.', appProperties: { vibechat: 'dossier' } }),
  });
  return made.id;
}

/** Vérifie pour de vrai que Drive répond, et rend de quoi envoyer des médias. */
export async function check(uid, fresh) {
  const [secret, state, bar] = await read(`driveSecrets/${uid}`, `drives/${uid}`, `barred/${uid}`);
  if (bar) throw new Refus(bar.state === 'waiting' ? 'waiting' : 'banned', 403);
  if (!secret) {
    if (state?.ok) await write(set(`drives/${uid}`, { ok: false }));
    throw new Refus('connect', 401);
  }
  const look = async ({ token, until }) => {
    const about = await drive(token, '/about?fields=storageQuota(limit,usage)');
    const folder = !state?.folder || fresh ? await folderOf(token, state?.folder) : state.folder;
    return { token, until, folder, quota: about.storageQuota || {} };
  };
  let out;
  try {
    out = await look(await accessOf(uid, secret, 1_200_000));
  } catch (e) {
    if (e.code !== 'jeton') throw e;
    // Accès retiré entre-temps : le renouvellement dira si c'est définitif.
    out = await look(await accessOf(uid, secret, 0, true)).catch((x) => { throw x.code === 'jeton' ? new Refus('google', 502, 'Drive refuse un accès neuf') : x; });
  }
  if (!state?.ok || state.folder !== out.folder) await write(set(`drives/${uid}`, { ok: true, folder: out.folder }));
  const { limit, usage } = out.quota;
  return { token: out.token, until: out.until, now: Date.now(), folder: out.folder, limit: limit ? Number(limit) : null, usage: Number(usage || 0) };
}

/** Échange le code de Google contre un accès permanent. */
export async function exchange(code, verifier) {
  const r = await call(TOKEN, { method: 'POST', body: new URLSearchParams({ client_id: conf.clientId, client_secret: conf.clientSecret, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: conf.redirect }) });
  const a = await r.json().catch(() => ({}));
  if (!a.access_token) throw new Refus(a.error === 'invalid_grant' ? 'etat' : 'config', 400, `Code refusé : ${a.error || r.status}`);
  // Reçu directement de Google par une liaison chiffrée : la signature est inutile.
  const who = JSON.parse(Buffer.from(String(a.id_token).split('.')[1] || '', 'base64url').toString() || '{}');
  return { access: a.access_token, until: Date.now() + (a.expires_in - 60) * 1000, refresh: a.refresh_token || '', google: String(who.sub || ''), scopes: String(a.scope || '').split(' ') };
}

export async function revoke(token) {
  await call('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) }).catch(() => {});
}

/** Coupe l'accès d'un compte, chez Google et ici. */
export async function disconnect(uid) {
  const [secret] = await read(`driveSecrets/${uid}`);
  const refresh = secret && open(secret.refresh, uid);
  if (refresh) await revoke(refresh);
  await forget(uid);
}

/** Flux d'un fichier. « run » est rejoué une fois avec un accès neuf si besoin. */
export async function withAccess(uid, secret, run) {
  const go = async (fresh) => run((await accessOf(uid, secret, 60_000, fresh)).token);
  try { return await go(false); } catch (e) { if (e.code !== 'jeton') throw e; return go(true); }
}

export async function download(token, file) {
  const r = await call(`${API}/files/${file}?alt=media`, { headers: bearer(token), redirect: 'follow' }, 120_000);
  if (!r.ok) throw await refusal(r);
  return r;
}

export async function remove(token, file) {
  const r = await call(`${API}/files/${file}`, { method: 'DELETE', headers: bearer(token) });
  if (!r.ok && r.status !== 404) throw await refusal(r);
}
