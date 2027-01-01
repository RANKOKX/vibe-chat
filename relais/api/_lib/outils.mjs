// VibeChat, serveur : réglages, réponses HTTP et chiffrement.
//
// Aucun secret n'est écrit ici : ils viennent des variables d'environnement de
// Vercel (voir .env.example). Le dossier commence par « _ » : Vercel n'en fait pas
// des adresses publiques.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** Erreur prévue : « code » est lu par l'app, le détail reste dans les journaux. */
export class Refus extends Error {
  constructor(code, status = 400, detail = '') {
    super(detail || code);
    this.code = code;
    this.status = status;
  }
}

const env = (name) => (process.env[name] || '').trim();

function required(name) {
  const value = env(name);
  if (!value) throw new Refus('config', 503, `Variable d'environnement absente : ${name}`);
  return value;
}

export const conf = {
  get site() { return env('SITE_URL') || 'https://rankokx.github.io/vibe-chat/'; },
  get server() { return (env('SERVER_URL') || 'https://vibe-chat-relais.vercel.app').replace(/\/+$/, ''); },
  get redirect() { return `${this.server}/api/oauth`; },
  get clientId() { return required('GOOGLE_CLIENT_ID'); },
  get clientSecret() { return required('GOOGLE_CLIENT_SECRET'); },
  get admin() { return required('ADMIN_EMAIL').toLowerCase(); },
  get account() {
    const raw = required('FIREBASE_SERVICE_ACCOUNT');
    try {
      const a = JSON.parse(raw);
      if (a.project_id && a.client_email && a.private_key) return a;
    } catch { /* message commun ci-dessous */ }
    throw new Refus('config', 503, 'FIREBASE_SERVICE_ACCOUNT n\'est pas le JSON complet d\'un compte de service');
  },
};

// ───────────── Réponses ─────────────

/** Entoure une fonction : contrôle d'origine, CORS, taille, erreurs sans fuite. */
export function endpoint(run) {
  return async (request) => {
    const origin = request.headers.get('origin') || '';
    const known = origin === new URL(conf.site).origin;
    const headers = { vary: 'origin', 'cache-control': 'no-store', ...(known && { 'access-control-allow-origin': origin, 'access-control-expose-headers': 'content-length' }) };
    const answer = (body, status = 200) => Response.json(body, { status, headers });
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...headers, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '7200' } });
    }
    if (request.method !== 'POST') return answer({ error: 'methode' }, 405);
    if (!known) return answer({ error: 'origine' }, 403);
    try {
      const raw = await request.text();
      if (raw.length > 10_000) throw new Refus('demande', 413);
      let body;
      try { body = JSON.parse(raw); } catch { throw new Refus('demande'); }
      if (!body || typeof body !== 'object') throw new Refus('demande');
      const out = await run(request, body);
      if (!(out instanceof Response)) return answer(out);
      for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
      return out;
    } catch (e) {
      if (e instanceof Refus) {
        if (e.status >= 500) console.error(`[${e.code}] ${e.message}`);
        return answer({ error: e.code }, e.status);
      }
      console.error('Erreur imprévue :', e?.name, e?.message);
      return answer({ error: 'serveur' }, 500);
    }
  };
}

// Frein simple contre une app emballée. Il ne vaut que pour une instance du serveur.
const hits = new Map();
export function brake(uid, max = 240) {
  const minute = Math.floor(Date.now() / 60_000);
  const h = hits.get(uid);
  if (!h || h.minute !== minute) {
    if (hits.size > 5000) hits.clear();
    hits.set(uid, { minute, n: 1 });
  } else if ((h.n += 1) > max) throw new Refus('trop', 429);
}

/** Requête sortante limitée dans le temps. */
export async function call(url, options = {}, ms = 10_000) {
  try {
    return await fetch(url, { redirect: 'error', ...options, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    throw new Refus('google', 502, `${new URL(url).hostname} ne répond pas (${e.name})`);
  }
}

// ───────────── Chiffrement des accès Drive ─────────────
// DRIVE_SECRET ne sert jamais directement : une clé différente en est tirée pour
// chaque usage.

function key(usage) {
  const secret = Buffer.from(required('DRIVE_SECRET'), 'base64');
  if (secret.length < 32) throw new Refus('config', 503, 'DRIVE_SECRET doit contenir 32 octets en base64');
  return Buffer.from(hkdfSync('sha256', secret, 'vibechat', usage, 32));
}

/** AES-256-GCM. « owner » est lié au texte : un accès copié vers un autre compte est illisible. */
export function seal(text, owner) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key('acces'), iv);
  c.setAAD(Buffer.from(owner));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
}

export function open(sealed, owner) {
  try {
    if (!sealed.startsWith('v1.')) return '';
    const raw = Buffer.from(sealed.slice(3), 'base64url');
    const d = createDecipheriv('aes-256-gcm', key('acces'), raw.subarray(0, 12));
    d.setAAD(Buffer.from(owner));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch (e) {
    if (e instanceof Refus) throw e;
    return ''; // DRIVE_SECRET a changé : il faudra se reconnecter
  }
}

const mac = (text, usage) => createHmac('sha256', key(usage)).update(text).digest('base64url');

/** « state » OAuth signé, valable 10 minutes. Il dit pour quel compte la demande a été faite. */
export function makeState(data) {
  const body = Buffer.from(JSON.stringify({ ...data, n: randomBytes(16).toString('base64url'), exp: Date.now() + 600_000 })).toString('base64url');
  return `${body}.${mac(body, 'state')}`;
}

export function readState(state) {
  const [body, sign, more] = String(state || '').split('.');
  if (!body || !sign || more !== undefined) return null;
  const good = Buffer.from(mac(body, 'state'));
  const given = Buffer.from(sign);
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
}

/** Preuve PKCE : recalculée au retour, elle ne quitte jamais le serveur avant. */
export const pkce = (state) => mac(state, 'pkce');
