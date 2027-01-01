// VibeChat, serveur : retour de Google après l'autorisation Drive.
//
// Google renvoie ici un code à usage unique. Le serveur l'échange, garde l'accès
// permanent chiffré, et renvoie la personne dans l'app. Rien de secret ne passe
// par le navigateur.
//
// Protection contre un lien piégé : « state » est signé et dit pour quel compte la
// demande a été faite. Si la personne qui accepte chez Google n'est pas celle-là,
// l'autorisation est rendue aussitôt et rien n'est enregistré.

import { Refus, conf, pkce, readState, seal } from './_lib/outils.mjs';
import { read, set, write } from './_lib/firebase.mjs';
import { SCOPE, exchange, revoke } from './_lib/drive.mjs';

async function finish(q) {
  if (q.get('error')) throw new Refus(q.get('error') === 'access_denied' ? 'refuse' : 'etat');
  const state = readState(q.get('state'));
  if (!state || !q.get('code')) throw new Refus('etat');
  const got = await exchange(q.get('code'), pkce(q.get('state')));
  const back = async (code) => { await revoke(got.refresh || got.access); throw new Refus(code); };
  if (got.google !== state.google) await back('compte');
  if (!got.scopes.includes(SCOPE)) await back('portee');
  if (!got.refresh) await back('etat');
  const { uid } = state;
  const [bar] = await read(`barred/${uid}`);
  if (bar) await back('banned');
  await write(
    set(`driveSecrets/${uid}`, { refresh: seal(got.refresh, uid), access: seal(got.access, uid), until: got.until }),
    set(`drives/${uid}`, { ok: true }),
  );
}

export default {
  async fetch(request) {
    let result = 'ok';
    try {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      await finish(new URL(request.url, conf.server).searchParams);
    } catch (e) {
      result = e instanceof Refus ? e.code : 'serveur';
      if (!(e instanceof Refus) || e.status >= 500 || e.code === 'config') console.error('Autorisation Drive :', e.message);
    }
    return new Response(null, { status: 302, headers: { location: `${conf.site}#drive=${result}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  },
};
