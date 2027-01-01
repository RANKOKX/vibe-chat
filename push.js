// VibeChat : notifications de nouveaux messages et d'appels.
//
// Deux chemins :
//  1. App ouverte en arrière-plan (ordinateur, Android) : l'app affiche
//     elle-même la notification. Rien à installer.
//  2. App fermée, et toujours sur iPhone : Apple, Google et Mozilla n'acceptent
//     une notification que d'un serveur. L'app de l'expéditeur la chiffre, et le
//     petit relais du dossier « relais » la transmet. Le relais ne peut pas la lire,
//     n'a aucun mot de passe et n'accède pas à Firebase.
//
// Une notification dit qui écrit, jamais ce qui est écrit.

// Adresse du relais, par exemple 'https://mon-relais.vercel.app/api/notify'.
// Vide : seul le chemin 1 fonctionne (voir « Notifications » dans README.md).
const RELAY = 'https://vibe-chat-relais.vercel.app/api/notify';

const STORE = 'vibechat-push';
const DAY = 86_400_000;
const QUIET = 10_000; // une notification au plus toutes les 10 s par conversation
const PRESENT = 75_000; // un ami vu en ligne depuis moins longtemps a l'app sous les yeux

// ═════════════ Outils de chiffrement ═════════════

const text = (s) => new TextEncoder().encode(s);
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const toB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hkdf(salt, secret, info, size) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8));
}

/** Chiffre une notification pour un seul appareil (RFC 8291, « aes128gcm »). */
export async function encrypt(target, message) {
  const theirs = fromB64(target.p256dh);
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) },
    pair.privateKey,
    256,
  ));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const secret = await hkdf(fromB64(target.auth), shared, join(text('WebPush: info\0'), theirs, mine), 32);
  const key = await hkdf(salt, secret, text('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, secret, text('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, join(text(message), new Uint8Array([2])));
  // En-tête : sel, taille de bloc (4096), longueur de clé (65), clé publique.
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), mine, new Uint8Array(sealed));
}

/** Jeton signé qui prouve au service de notification que l'envoi est autorisé (RFC 8292). */
export async function signature(target, site, now = Date.now()) {
  const pub = fromB64(target.pub);
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: target.key, x: toB64(pub.slice(1, 33)), y: toB64(pub.slice(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => toB64(text(JSON.stringify(o)));
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(target.endpoint).origin, exp: Math.floor(now / 1000) + 20 * 3600, sub: site,
  })}`;
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(head));
  return `${head}.${toB64(sign)}`;
}

// ═════════════ Module ═════════════

export function createPush(app) {
  const { ref, UserError } = app;
  const site = new URL('./', location.href).href.replace(/[?#].*$/, '');
  const jwts = new Map(); // appareil → { jwt, until } : Apple demande de ne pas en changer sans cesse
  const lists = new Map(); // destinataire → { at, targets }
  const sentAt = new Map(); // conversation → dernier envoi
  const seen = new Map(); // conversation → dernier message connu
  const reminders = new Map(); // conversation → vérification prévue
  let first = true; // le premier affichage ne notifie rien

  // Une seule opération d'abonnement à la fois.
  let queue = Promise.resolve();
  const oneByOne = (task) => { queue = queue.then(task, task); return queue; };

  const blank = { on: false, uid: '', dev: '', endpoint: '', pub: '', key: '', at: 0, groups: [] };
  let mine = { ...blank };
  try { mine = { ...blank, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { /* réglage illisible : repart de zéro */ }
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(mine)); } catch { /* stockage bloqué */ } };

  const possible = 'Notification' in window && 'serviceWorker' in navigator;
  const canSubscribe = 'PushManager' in window;
  const allowed = () => possible && Notification.permission === 'granted';
  const active = () => mine.on && mine.uid === app.me() && allowed();
  const worker = () => app.within(8000, navigator.serviceWorker.ready);

  // ───────────── Abonnement de cet appareil ─────────────

  async function subscribe() {
    const registration = await worker();
    const current = await registration.pushManager.getSubscription();
    if (current && current.endpoint === mine.endpoint && mine.uid === app.me()) { await publish(); return; }
    if (current) await current.unsubscribe();
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pub });
    const { endpoint, keys } = subscription.toJSON();
    mine = {
      ...mine, uid: app.me(), dev: mine.dev || app.randomId().slice(0, 16), endpoint, p256dh: keys.p256dh, auth: keys.auth, pub: toB64(pub), key: d, groups: [],
    };
    await publish();
  }

  const record = () => ({
    uid: mine.uid, endpoint: mine.endpoint, p256dh: mine.p256dh, auth: mine.auth, pub: mine.pub, key: mine.key, at: app.serverTimestamp(),
  });

  /** Adresse de notification, lisible seulement par mes amis (voir les règles). */
  async function publish() {
    await app.setDoc(ref.push(mine.uid, mine.dev), record());
    mine.at = Date.now();
    save();
    await syncGroups(app.groups());
  }

  /** Et par les membres de mes groupes, qui ne sont pas tous mes amis. */
  async function syncGroups(cids) {
    if (!mine.endpoint || !active() || !cids) return;
    try {
      for (const cid of cids.filter((c) => !mine.groups.includes(c))) {
        await app.setDoc(ref.groupPush(cid, `${mine.uid}_${mine.dev}`), record());
        mine.groups = [...mine.groups, cid];
        save();
      }
      for (const cid of mine.groups.filter((c) => !cids.includes(c))) {
        await app.deleteDoc(ref.groupPush(cid, `${mine.uid}_${mine.dev}`)).catch(() => {}); // groupe supprimé
        mine.groups = mine.groups.filter((c) => c !== cid);
        save();
      }
    } catch (e) {
      console.warn('Notifications de groupe non préparées :', e.code || e);
    }
  }

  /** Retire l'adresse de cet appareil, partout. */
  async function unsubscribe() {
    const old = mine;
    mine = { ...mine, endpoint: '', p256dh: '', auth: '', pub: '', key: '', at: 0, groups: [] };
    save();
    if (!old.endpoint) return;
    const registration = await worker();
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
    if (old.uid !== app.me()) return; // autre compte : ses adresses ne répondent plus
    await Promise.allSettled([
      app.deleteDoc(ref.push(old.uid, old.dev)),
      ...old.groups.map((cid) => app.deleteDoc(ref.groupPush(cid, `${old.uid}_${old.dev}`))),
    ]);
  }

  // ───────────── Réglage dans le profil ─────────────

  /** Ce que l'app peut promettre sur cet appareil, dans son état actuel. */
  function state() {
    const off = (text, extra) => ({ on: false, locked: true, text, ...extra });
    if (app.isIos && !app.installed()) {
      return off('Sur iPhone, ajoute d\'abord VibeChat à l\'écran d\'accueil. Touche ici pour voir comment.', { locked: false, install: true });
    }
    if (!possible) {
      return app.isIos ? off('Elles demandent iOS 16.4 ou plus récent. Mets à jour ton iPhone, puis reviens ici.') : null;
    }
    if (Notification.permission === 'denied') {
      return off(app.isIos
        ? 'Elles ont été refusées. Autorise-les dans Réglages, Notifications, VibeChat, puis reviens ici.'
        : 'Elles sont bloquées pour VibeChat. Autorise-les dans les réglages de ton navigateur, puis reviens ici.');
    }
    const what = 'Nouveaux messages et appels. Seul le nom s\'affiche, jamais le message.';
    return { on: active(), locked: false, text: RELAY ? what : `${what} Pour l'instant, VibeChat doit rester ouverte.` };
  }

  /** À appeler directement depuis l'appui : iPhone l'exige. */
  async function enable() {
    const answer = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (answer !== 'granted') throw new UserError('Les notifications n\'ont pas été autorisées.');
    if (canSubscribe) {
      if (RELAY) app.requireNewRules();
      try {
        mine.on = true;
        await oneByOne(subscribe);
      } catch (e) {
        console.warn('Abonnement aux notifications :', e.name || e, e.message || '');
        // Sans relais, l'app sait encore notifier elle-même : on n'échoue pas.
        if (RELAY) {
          mine.on = false;
          throw e.code ? e : new UserError('Cet appareil n\'a pas pu s\'abonner aux notifications. Vérifie ta connexion, puis réessaie.');
        }
      }
    }
    mine = { ...mine, on: true, uid: app.me() };
    save();
  }

  async function disable() {
    mine.on = false;
    save();
    await oneByOne(unsubscribe);
  }

  /** Au début d'une session : même compte, on reprend ; autre compte, on coupe. */
  async function resume() {
    first = true;
    seen.clear();
    try {
      if (mine.uid && mine.uid !== app.me()) {
        await unsubscribe();
        mine = { ...blank };
        save();
        return;
      }
      if (!active() || !canSubscribe) return;
      const subscription = await (await worker()).pushManager.getSubscription();
      if (!subscription || subscription.endpoint !== mine.endpoint) await subscribe();
      else if (Date.now() - mine.at > DAY) await publish();
      else await syncGroups(app.groups());
    } catch (e) {
      console.warn('Notifications non reprises :', e.code || e.name || e);
    }
  }

  /** Nouvelle adresse : une personne retirée ou bloquée ne connaît plus la bonne. */
  async function renew() {
    if (!mine.endpoint || !active()) return;
    try {
      await unsubscribe();
      await subscribe();
    } catch (e) {
      console.warn('Adresse de notification non renouvelée :', e.code || e.name || e);
    }
  }

  // ───────────── Afficher (app ouverte en arrière-plan) ─────────────

  async function show(cid, title, body) {
    if (!active() || (RELAY && mine.endpoint)) return; // le relais s'en charge
    const registration = await worker();
    await registration.showNotification(title, {
      body, tag: cid, renotify: true, icon: './icon-192.png', badge: './icon-192.png', data: { cid },
    });
  }

  function watch(convs) {
    for (const c of convs.values()) {
      const key = `${c.last?.id || ''}|${c.call?.state === 'ringing' ? c.call.id : ''}`;
      const before = seen.get(c.cid);
      seen.set(c.cid, key);
      if (first || before === key || document.visibilityState === 'visible' || app.isBlocked(c.other)) continue;
      const [lastId, callId] = (before || '|').split('|');
      const warn = (e) => console.warn('Notification non affichée :', e.name || e);
      if (c.call?.state === 'ringing' && c.call.id !== callId && c.call.from !== app.me() && app.serverNow() - c.call.at < 40_000) {
        show(c.cid, app.titleOf(c), c.call.kind === 'video' ? 'Appel vidéo entrant' : 'Appel audio entrant').catch(warn);
      } else if (c.last && c.last.id !== lastId && c.last.from !== app.me() && c.unread && !c.mute?.[app.me()]) {
        show(c.cid, app.titleOf(c), wording(c.last.kind, c.last.text, c.group ? app.nameOf(c.last.from) : '')).catch(warn);
      }
    }
    first = false;
  }

  function wording(kind, label, who) {
    const what = kind === 'image' ? 'Nouvelle photo' : kind === 'audio' ? 'Nouveau message vocal' : kind === 'call' ? label : kind === 'file' ? 'Nouveau fichier' : 'Nouveau message';
    return who ? `${who} : ${what.toLowerCase()}` : what;
  }

  /** Conversation ouverte : ses notifications n'ont plus lieu d'être. */
  async function clear(cid) {
    if (!allowed()) return;
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    for (const n of await registration.getNotifications({ tag: cid })) n.close();
  }

  // ───────────── Envoyer (par le relais) ─────────────

  async function targetsOf(key, collection) {
    const known = lists.get(key);
    if (known && Date.now() - known.at < 300_000) return known.targets;
    const snap = await app.getDocs(collection);
    const targets = snap.docs.map((d) => d.data()).filter((t) => t.at && Date.now() - app.millis(t.at) < 60 * DAY);
    lists.set(key, { at: Date.now(), targets });
    return targets;
  }

  /**
   * Prévient tout de suite les personnes absentes. Celles qui semblent là sont
   * revues 20 s plus tard : un téléphone verrouillé d'un coup paraît encore en ligne.
   */
  function send(job) {
    if (!RELAY) return;
    const here = (uid) => app.lastSeen(uid) !== null && app.serverNow() - app.lastSeen(uid) < PRESENT;
    deliverTo(job.to.filter((uid) => !here(uid)), job);
    const present = job.to.filter(here);
    clearTimeout(reminders.get(job.cid));
    if (present.length && !job.ringing) {
      reminders.set(job.cid, setTimeout(() => deliverTo(present.filter((uid) => app.hasNotRead(job.cid, uid)), job), 20_000));
    }
  }

  async function deliverTo(away, { cid, title, body, urgent = false, ringing = false }) {
    if (!away.length || !navigator.onLine || !app.me()) return;
    if (!urgent && Date.now() - (sentAt.get(cid) || 0) < QUIET) return;
    sentAt.set(cid, Date.now());
    try {
      const targets = app.isGroup(cid)
        ? (await targetsOf(cid, ref.groupPushes(cid))).filter((t) => away.includes(t.uid))
        : (await Promise.all(away.map((uid) => targetsOf(uid, ref.pushes(uid))))).flat();
      const message = JSON.stringify({ t: title.slice(0, 60), b: body.slice(0, 120), c: cid });
      const topic = toB64((await crypto.subtle.digest('SHA-256', text(cid))).slice(0, 24));
      await Promise.all(targets.map((t) => deliver(t, message, topic, ringing ? 40 : 2 * 86_400)));
    } catch (e) {
      console.warn('Notification non envoyée :', e.code || e.message || e);
    }
  }

  async function deliver(target, message, topic, ttl) {
    let pass = jwts.get(target.endpoint);
    if (!pass || pass.until < Date.now()) {
      pass = { jwt: await signature(target, site), until: Date.now() + 18 * 3_600_000 };
      jwts.set(target.endpoint, pass);
    }
    const response = await fetch(RELAY, {
      method: 'POST',
      keepalive: true, // part même si l'app est fermée juste après l'envoi
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({
        endpoint: target.endpoint, jwt: pass.jwt, pub: target.pub, topic, ttl, body: toB64(await encrypt(target, message)),
      }),
    });
    const { status } = await response.json().catch(() => ({}));
    if (status === 404 || status === 410) lists.clear(); // appareil désabonné
    else if (!response.ok || status >= 400) console.warn('Le relais ou le service de notification a refusé :', response.status, status);
  }

  return {
    state, enable, disable, watch, clear, send,
    resume: () => oneByOne(resume),
    renew: () => oneByOne(renew),
    suspend: () => oneByOne(unsubscribe),
    syncGroups: (cids) => oneByOne(() => syncGroups(cids)),
  };
}
