// VibeChat, serveur : actions réservées à l'administrateur.
//
// L'adresse de l'administrateur vient d'ADMIN_EMAIL et se compare à celle du jeton
// signé par Firebase. Masquer un bouton dans l'app ne protège rien : c'est ici et
// dans firestore.rules que le refus a lieu.
//
//   state      le serveur est-il bien réglé ?
//   unlink     déconnecte le Drive d'un compte (il devra le reconnecter).
//   life       applique la durée de vie par défaut aux conversations existantes.

import { Refus, brake, conf, endpoint } from './_lib/outils.mjs';
import { patch, read, scan, set, whoIs, write } from './_lib/firebase.mjs';
import { disconnect } from './_lib/drive.mjs';

const LIVES = [1, 5, 10, 16, 20, 24, 168];

const log = (me, action, detail) => set(`adminLog/s${Date.now()}${Math.random().toString(36).slice(2, 8)}`, { by: me.uid, action, detail });

async function life(me, { all }) {
  const [app] = await read('settings/app');
  const allowed = app?.ttls || LIVES;
  const ttl = app?.ttl || 168;
  const writes = [];
  for (const where of ['conversations', 'groups']) {
    // Seul le champ « ttl » est lu : ni les membres, ni l'aperçu, ni les messages.
    for await (const c of scan(where, ['ttl'])) {
      const now = c.ttl || 168;
      if (now !== ttl && (all === true || !allowed.includes(now))) writes.push(patch(`${where}/${c.id}`, { ttl }));
    }
  }
  for (let i = 0; i < writes.length; i += 300) await write(...writes.slice(i, i + 300));
  await write(log(me, 'life', `Conversations modifiées : ${writes.length}. Nouvelle durée : ${ttl === 168 ? '7 jours' : `${ttl} h`}${all === true ? '' : ' (durées non permises seulement)'}`));
  return { changed: writes.length, ttl };
}

export default {
  fetch: endpoint(async (request, body) => {
    const me = await whoIs(request);
    if (!me.isAdmin) throw new Refus('interdit', 403);
    brake(me.uid);
    switch (body.a) {
      case 'state':
        // Chaque lecture lève « config » si la variable manque.
        return { ok: Boolean(conf.clientId && conf.clientSecret), redirect: conf.redirect, site: conf.site };
      case 'unlink':
        if (!/^[A-Za-z0-9]{1,128}$/.test(body.uid)) throw new Refus('demande');
        await disconnect(body.uid);
        await write(log(me, 'unlink', body.uid));
        return { ok: true };
      case 'life': return life(me, body);
      default: throw new Refus('demande');
    }
  }),
};
