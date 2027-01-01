// VibeChat, serveur : Google Drive des utilisateurs.
//
// POST, depuis le site seulement, avec un jeton Firebase vérifié :
//   check       Drive est-il connecté et joignable ? Rend un accès d'une heure.
//   start       adresse Google où donner l'autorisation.
//   disconnect  retire l'autorisation.
//   media       transmet un média chiffré à un membre de la conversation.
//   purge       supprime du Drive de leur auteur des médias expirés ou effacés.
//
// Le serveur ne reçoit jamais l'envoi d'un média : le navigateur l'écrit lui-même
// sur le Drive de son propriétaire, déjà chiffré.

import { createHash } from 'node:crypto';
import { Refus, brake, conf, endpoint, makeState, pkce } from './_lib/outils.mjs';
import { read, whoIs } from './_lib/firebase.mjs';
import { SCOPE, check, disconnect, download, remove, withAccess } from './_lib/drive.mjs';

const ID = /^[A-Za-z0-9]{1,128}$/;
const HOUR = 3_600_000;

async function start(me) {
  const [bar] = await read(`barred/${me.uid}`);
  if (bar) throw new Refus(bar.state === 'waiting' ? 'waiting' : 'banned', 403);
  const state = makeState({ uid: me.uid, google: me.google });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: conf.clientId,
    redirect_uri: conf.redirect,
    response_type: 'code',
    scope: `openid email ${SCOPE}`,
    access_type: 'offline', // accès permanent : pas de reconnexion à chaque ouverture
    prompt: 'consent', // sans cela, Google ne redonne pas d'accès permanent
    login_hint: me.email,
    state,
    code_challenge: createHash('sha256').update(pkce(state)).digest('base64url'),
    code_challenge_method: 'S256',
    hl: 'fr',
  });
  return { url: url.href };
}

/** Conversation dont je suis membre, sinon refus. */
function place(cid) {
  const group = /^g-([A-Za-z0-9]{1,40})$/.exec(cid);
  if (group) return `groups/${group[1]}`;
  const pair = String(cid).split('_');
  if (pair.length !== 2 || !pair.every((u) => ID.test(u))) throw new Refus('demande');
  return `conversations/${cid}`;
}

const over = (m, c) => Date.now() >= m.at + (c.ttl || 168) * HOUR;
const isFile = (f) => typeof f === 'string' && /^[A-Za-z0-9_-]{10,120}$/.test(f);

async function media(me, { cid, mid, from }) {
  const path = place(cid);
  if (!/^[A-Za-z0-9]{1,40}$/.test(mid) || !ID.test(from)) throw new Refus('demande');
  const [access, c, m, secret] = await read(`drives/${me.uid}`, path, `${path}/messages/${mid}`, `driveSecrets/${from}`);
  if (!access?.ok || access.barred) throw new Refus('connect', 401);
  if (!c?.members?.includes(me.uid)) throw new Refus('interdit', 403);
  if (!m || m.deleted || m.from !== from || !isFile(m.file) || m.once === 'seen' || over(m, c)) throw new Refus('gone', 404);
  let r;
  try {
    r = await withAccess(from, secret, (token) => download(token, m.file));
  } catch (e) {
    // « connect » et « revoked » parlent ici du Drive de l'expéditeur, pas du mien.
    throw ['connect', 'revoked'].includes(e.code) ? new Refus('owner', 410) : e;
  }
  const size = r.headers.get('content-length');
  return new Response(r.body, { headers: { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', ...(size && { 'content-length': size }) } });
}

/** Mêmes conditions que dans firestore.rules pour le chat éphémère. */
function wipeable(c, me) {
  const other = c.members.find((u) => u !== me);
  return c.eph?.on === true && c.unread && Object.values(c.unread).every((n) => n === 0)
    && !(c.inside?.[other] > Date.now() - 150_000);
}

async function purge(me, { cid, mids }) {
  const path = place(cid);
  if (!Array.isArray(mids) || !mids.length || mids.length > 50 || !mids.every((m) => /^[A-Za-z0-9]{1,40}$/.test(m))) throw new Refus('demande');
  const [c, ...list] = await read(path, ...mids.map((m) => `${path}/messages/${m}`));
  if (!c?.members?.includes(me.uid)) throw new Refus('interdit', 403);
  const alone = path.startsWith('groups/') ? c.members.length === 1 : wipeable(c, me.uid);
  const byOwner = new Map();
  for (const m of list) {
    if (!m || !isFile(m.file)) continue;
    if (m.from !== me.uid && !m.deleted && m.once !== 'seen' && !alone && !over(m, c)) continue;
    byOwner.set(m.from, [...(byOwner.get(m.from) || []), m.file]);
  }
  const owners = [...byOwner.keys()];
  if (!owners.length) return { done: 0, left: 0 };
  const secrets = await read(...owners.map((u) => `driveSecrets/${u}`));
  const results = await Promise.allSettled(owners.flatMap((uid, i) => byOwner.get(uid).map((file) => withAccess(uid, secrets[i], (token) => remove(token, file)))));
  const done = results.filter((r) => r.status === 'fulfilled').length;
  return { done, left: results.length - done };
}

export default {
  fetch: endpoint(async (request, body) => {
    const me = await whoIs(request);
    brake(me.uid);
    switch (body.a) {
      case 'check': return check(me.uid, body.fresh === true);
      case 'start': return start(me);
      case 'disconnect': await disconnect(me.uid); return { ok: true };
      case 'media': return media(me, body);
      case 'purge': return purge(me, body);
      default: throw new Refus('demande');
    }
  }),
};
