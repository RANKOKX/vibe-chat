// VibeChat, serveur : identité Firebase et accès à Firestore.
// Écrit sans dépendance : rien à installer, rien à mettre à jour.

import { createPublicKey, createSign, verify } from 'node:crypto';
import { Refus, call, conf } from './outils.mjs';

// ───────────── Qui appelle ? ─────────────

const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let keys = { until: 0, list: [] };

async function publicKey(kid) {
  const find = () => keys.list.find((k) => k.kid === kid);
  if (Date.now() > keys.until || !find()) {
    const r = await call(KEYS);
    if (!r.ok) throw new Refus('google', 502, `Clés Firebase illisibles (${r.status})`);
    const age = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') || '')?.[1] || 3600);
    keys = { until: Date.now() + age * 1000, list: (await r.json()).keys };
  }
  return find();
}

/** Vérifie le jeton Firebase (signature, projet, durée) et renvoie le compte. */
export async function whoIs(request) {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) throw new Refus('session', 401);
  const [head, body, sign] = token.split('.');
  let h;
  let p;
  try {
    h = JSON.parse(Buffer.from(head, 'base64url').toString());
    p = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch { throw new Refus('session', 401); }
  const project = conf.account.project_id;
  const now = Date.now() / 1000;
  const fair = h.alg === 'RS256' && typeof h.kid === 'string'
    && p.aud === project && p.iss === `https://securetoken.google.com/${project}`
    && typeof p.sub === 'string' && /^[A-Za-z0-9]{1,128}$/.test(p.sub)
    && p.exp > now && p.iat < now + 300 && p.auth_time < now + 300;
  if (!fair) throw new Refus('session', 401);
  const jwk = await publicKey(h.kid);
  if (!jwk || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sign, 'base64url'))) {
    throw new Refus('session', 401);
  }
  const google = p.firebase?.sign_in_provider === 'google.com' ? p.firebase.identities?.['google.com']?.[0] : '';
  if (!google) throw new Refus('session', 401);
  const email = String(p.email || '').toLowerCase();
  return { uid: p.sub, google: String(google), email, isAdmin: p.email_verified === true && email === conf.admin };
}

// ───────────── Firestore, avec les droits du serveur ─────────────

let access = { until: 0, token: '' };

async function serverToken() {
  if (Date.now() < access.until) return access.token;
  const { client_email: iss, private_key: pem } = conf.account;
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claim = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  let signed;
  try { signed = createSign('RSA-SHA256').update(claim).sign(pem).toString('base64url'); } catch { throw new Refus('config', 503, 'private_key illisible dans FIREBASE_SERVICE_ACCOUNT'); }
  const r = await call('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claim}.${signed}` }) });
  const a = await r.json().catch(() => ({}));
  if (!a.access_token) throw new Refus('config', 503, `Compte de service refusé par Google (${a.error || r.status})`);
  access = { token: a.access_token, until: Date.now() + (a.expires_in - 120) * 1000 };
  return access.token;
}

const root = () => `projects/${conf.account.project_id}/databases/(default)/documents`;

async function firestore(path, body, method = 'POST') {
  const r = await call(`https://firestore.googleapis.com/v1/${root()}${path}`, {
    method,
    headers: { authorization: `Bearer ${await serverToken()}`, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (r.ok) return r.json();
  const e = (await r.json().catch(() => ({})));
  const status = (Array.isArray(e) ? e[0] : e)?.error?.status || r.status;
  if (status === 'RESOURCE_EXHAUSTED') throw new Refus('quota', 503, 'Quota Firestore atteint');
  if (status === 'PERMISSION_DENIED') throw new Refus('config', 503, 'Le compte de service n\'a pas le rôle « Utilisateur Cloud Datastore »');
  throw new Refus('google', 502, `Firestore a répondu ${status}`);
}

const encode = (v) => {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  switch (typeof v) {
    case 'boolean': return { booleanValue: v };
    case 'number': return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case 'string': return { stringValue: v };
    default: return { mapValue: { fields: fields(v) } };
  }
};
const fields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, encode(v)]));

const decode = (v) => {
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return plain(v.mapValue.fields);
  return Object.values(v)[0];
};
const plain = (f = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decode(v)]));

/** Lit plusieurs documents en une fois. Les dates deviennent des millisecondes, « null » si absent. */
export async function read(...paths) {
  const names = paths.map((p) => `${root()}/${p}`);
  const found = new Map((await firestore(':batchGet', { documents: [...new Set(names)] }))
    .filter((x) => x.found).map((x) => [x.found.name, plain(x.found.fields)]));
  return names.map((n) => found.get(n) || null);
}

/** Écrit un champ à la fois : les autres champs du document ne bougent pas. */
export const set = (path, data) => ({
  update: { name: `${root()}/${path}`, fields: fields(data) },
  updateMask: { fieldPaths: Object.keys(data) },
  updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
});
/** Comme set(), sans dater, et seulement si le document existe. */
export const patch = (path, data) => ({
  update: { name: `${root()}/${path}`, fields: fields(data) },
  updateMask: { fieldPaths: Object.keys(data) },
  currentDocument: { exists: true },
});
export const erase = (path) => ({ delete: `${root()}/${path}` });
export const write = (...writes) => firestore(':commit', { writes });

/** Parcourt une collection en ne lisant que les champs demandés. */
export async function* scan(collection, mask) {
  let page = '';
  do {
    const q = new URLSearchParams([['pageSize', '300'], ...mask.map((m) => ['mask.fieldPaths', m]), ...(page ? [['pageToken', page]] : [])]);
    const r = await firestore(`/${collection}?${q}`, null, 'GET');
    for (const d of r.documents || []) yield { id: d.name.split('/').pop(), ...plain(d.fields) };
    page = r.nextPageToken || '';
  } while (page);
}
