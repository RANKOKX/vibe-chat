// VibeChat : relais de notifications.
//
// Apple, Google et Mozilla n'acceptent pas qu'une page web leur envoie une
// notification : il faut un serveur. Celui-ci ne fait que transmettre. Le contenu
// arrive déjà chiffré pour l'appareil du destinataire, et l'autorisation d'envoi
// est déjà signée : le relais ne peut ni le lire ni le modifier. Il n'a aucun mot
// de passe, n'enregistre rien et n'accède pas à Firebase.
//
// Fonctionne tel quel sur Vercel (dossier « relais » comme Root Directory) et sur
// Cloudflare Workers (copier ce fichier).

// Sites autorisés à utiliser ce relais.
const SITES = ['https://rankokx.github.io'];

// Seuls services joignables : le relais ne peut pas servir à autre chose.
const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)+(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/;

const B64 = /^[A-Za-z0-9_-]+$/;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export default {
  async fetch(request) {
    const origin = request.headers.get('origin') || '';
    const known = SITES.includes(origin);
    const headers = { vary: 'origin', 'cache-control': 'no-store', ...(known && { 'access-control-allow-origin': origin }) };
    const answer = (status, code) => Response.json({ status }, { status: code, headers });

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...headers, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' } });
    }
    if (request.method !== 'POST') return answer(405, 405);
    if (!known) return answer(403, 403);

    const raw = await request.text();
    if (raw.length > 8000) return answer(413, 413);
    let p;
    let url;
    try {
      p = JSON.parse(raw);
      url = new URL(p.endpoint);
    } catch {
      return answer(400, 400);
    }
    const valid = url.protocol === 'https:' && !url.port && !url.username && SERVICES.test(url.hostname)
      && typeof p.jwt === 'string' && p.jwt.length < 1000 && JWT.test(p.jwt)
      && typeof p.pub === 'string' && p.pub.length < 100 && B64.test(p.pub)
      && typeof p.topic === 'string' && p.topic.length <= 32 && B64.test(p.topic)
      && Number.isInteger(p.ttl) && p.ttl >= 0 && p.ttl <= 2_419_200
      && typeof p.body === 'string' && B64.test(p.body);
    if (!valid) return answer(400, 400);

    try {
      const sent = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          authorization: `vapid t=${p.jwt}, k=${p.pub}`,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(p.ttl),
          urgency: 'high',
          topic: p.topic,
        },
        body: Uint8Array.from(atob(p.body.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      });
      return answer(sent.status, 200);
    } catch {
      return answer(504, 502);
    }
  },
};
