// VibeChat : application. Aucune donnée locale inventée : tout vient de
// Firebase Auth et de Firestore, en temps réel. Le contenu des utilisateurs est
// toujours inséré avec textContent, jamais avec innerHTML.

import {
  auth, db, isConfigured, googleClientId, googleWindow,
  GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, updateCurrentUser,
  collection, doc, getDoc, getDocFromCache, getDocFromServer, setDoc, updateDoc,
  onSnapshot, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  serverTimestamp, increment, deleteField, terminate, clearIndexedDbPersistence,
  waitForPendingWrites,
} from './firebase.js';

const VERSION = '1.0.2';

const MAX = {
  name: 40,
  bio: 150,
  text: 2000,
  photo: 200_000, // caractères base64 d'une photo de profil (même limite dans les règles)
  image: 500_000, // caractères base64 d'une image envoyée (même limite dans les règles)
  file: 30 * 1024 * 1024, // fichier choisi, avant compression
};
const PAGE = 40; // messages chargés à la fois
const HEARTBEAT = 60_000; // battement de présence
const ONLINE_FOR = 150_000; // au-delà, l'ami est considéré comme parti
const GAP = 20 * 60_000; // écart qui fait apparaître un horodatage
const TABS = ['messages', 'contacts', 'profil'];

// ═════════════ Petits outils ═════════════

const $ = (id) => document.getElementById(id);
const wide = window.matchMedia('(min-width: 820px)');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Erreur dont le message est écrit pour être lu tel quel à l'écran. */
class UserError extends Error {}

/** Crée un élément : h('p', { class: 'x', text: 'y', onclick }, ...enfants) */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  compose: 'M12 5H7a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-5M10 14l.6-3L18.4 3.2a1.7 1.7 0 0 1 2.4 2.4L13 13.4z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.2 16.2L20.5 20.5',
  chat: 'M12 4c-4.7 0-8.5 3.3-8.5 7.4 0 2.3 1.2 4.300 3.100 5.700L6 20.500l3.900-1.900c.7.100 1.400.200 2.100.200 4.700 0 8.500-3.300 8.500-7.400S16.700 4 12 4z',
  people: 'M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 19.500c.4-3.400 3-5.500 6.500-5.500s6.100 2.100 6.500 5.500M15.500 4.900a3.500 3.500 0 0 1 0 6.300M18 14.600c2 .8 3.300 2.500 3.600 4.900',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20.500c.6-3.900 3.500-6 7.500-6s6.900 2.100 7.500 6',
  addUser: 'M10 11.500a3.800 3.800 0 1 0 0-7.500 3.800 3.800 0 0 0 0 7.500zM3 20c.5-3.600 3.200-5.700 7-5.700 1.300 0 2.500.200 3.500.700M18 13.500v6M15 16.500h6',
  copy: 'M9 9h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-9a1 1 0 0 1 1-1zM15.500 5.500A2 2 0 0 0 13.500 4H6a2 2 0 0 0-2 2v8a2 2 0 0 0 1.500 1.900',
  share: 'M12 15V3.500M7.500 7.500L12 3l4.500 4.500M5 12.500V18a2.500 2.500 0 0 0 2.500 2.500h9A2.500 2.500 0 0 0 19 18v-5.500',
  refresh: 'M20 11a8 8 0 0 0-14.300-4L3.500 9.500M3.500 4.500v5h5M4 13a8 8 0 0 0 14.300 4l2.200-2.500M20.500 19.500v-5h-5',
  camera: 'M4 8.500A2.500 2.500 0 0 1 6.500 6h1.300l1.400-2h5.600l1.400 2h1.300A2.500 2.500 0 0 1 20 8.500v8a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 16.500zM12 9a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z',
  image: 'M6.500 4h11A2.500 2.500 0 0 1 20 6.500v11a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 17.500v-11A2.500 2.500 0 0 1 6.500 4zM4.500 17l4.500-4.500 3.500 3.500 3-3 4 4M14.500 9.500a1 1 0 1 0 2 0 1 1 0 0 0-2 0z',
  send: 'M12 20V5M5.500 11.500L12 5l6.500 6.500',
  down: 'M12 4v15M5.500 12.500L12 19l6.500-6.500',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M6 6l12 12M18 6L6 18',
};

function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ic ic-${name}`);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** Met à jour une liste en gardant les éléments inchangés (ni clignotement ni saut). */
function reconcile(box, items) {
  const old = box.vcNodes || new Map();
  const next = new Map();
  let cursor = box.firstChild;
  for (const it of items) {
    let el = old.get(it.key);
    if (el && el.vcSig !== it.sig) {
      if (cursor === el) cursor = el.nextSibling;
      el.remove();
      el = null;
    }
    if (!el) {
      el = it.make();
      el.vcSig = it.sig;
    }
    if (el === cursor) cursor = cursor.nextSibling;
    else box.insertBefore(el, cursor);
    if (it.patch) it.patch(el);
    next.set(it.key, el);
  }
  for (const [key, el] of old) if (next.get(key) !== el) el.remove();
  box.vcNodes = next;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const plural = (n, one, many) => (n > 1 ? many : one);
const pairId = (a, b) => [a, b].sort().join('_');
const millis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);

// ── Dates ──

let clockOffset = 0; // écart entre l'horloge du téléphone et celle du serveur
const serverNow = () => Date.now() + clockOffset;

const fmt = (options) => new Intl.DateTimeFormat('fr-FR', options);
const fTime = fmt({ hour: '2-digit', minute: '2-digit' });
const fDay = fmt({ weekday: 'long' });
const fDate = fmt({ day: 'numeric', month: 'short' });
const fDateYear = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const fFull = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function dayDiff(ms) {
  const a = new Date(serverNow()); a.setHours(0, 0, 0, 0);
  const b = new Date(ms); b.setHours(0, 0, 0, 0);
  return Math.round((a - b) / 86_400_000);
}

function dateLabel(ms) {
  return new Date(ms).getFullYear() === new Date().getFullYear() ? fDate.format(ms) : fDateYear.format(ms);
}

/** Séparateur dans une conversation : « Aujourd'hui 14:32 », « Lundi 09:10 ». */
function stampLabel(ms) {
  const d = dayDiff(ms);
  const time = fTime.format(ms);
  if (d <= 0) return `Aujourd'hui ${time}`;
  if (d === 1) return `Hier ${time}`;
  if (d < 7) { const day = fDay.format(ms); return `${day[0].toUpperCase()}${day.slice(1)} ${time}`; }
  return `${dateLabel(ms)} à ${time}`;
}

/** Heure courte dans la liste des conversations. */
function shortLabel(ms) {
  const d = dayDiff(ms);
  if (d <= 0) return fTime.format(ms);
  if (d === 1) return 'Hier';
  if (d < 7) return fmt({ weekday: 'short' }).format(ms);
  return dateLabel(ms);
}

function presenceLabel(uid) {
  const p = S.presence.get(uid);
  if (!p || !p.lastSeen) return 'Hors ligne';
  if (isOnline(uid)) return 'En ligne';
  const min = Math.floor(Math.max(0, serverNow() - p.lastSeen) / 60_000);
  if (min < 1) return 'Vu à l\'instant';
  if (min < 60) return `Vu il y a ${min} min`;
  if (min < 24 * 60) return `Vu il y a ${Math.floor(min / 60)} h`;
  const d = dayDiff(p.lastSeen);
  if (d <= 1) return 'Vu hier';
  if (d < 7) return `Vu il y a ${d} jours`;
  return `Vu le ${dateLabel(p.lastSeen)}`;
}

function isOnline(uid) {
  const p = S.presence.get(uid);
  return Boolean(p && p.online && serverNow() - p.lastSeen < ONLINE_FOR);
}

// ── Messages d'erreur en français ──

function explain(e) {
  if (e instanceof UserError) return e.message;
  const code = String((e && e.code) || '');
  if (code.startsWith('auth/api-key-not-valid') || code === 'auth/invalid-api-key') {
    return 'La clé API Firebase n\'est pas valide. Vérifie la configuration dans firebase.js.';
  }
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'La fenêtre Google a été fermée avant la fin. Réessaie quand tu veux.';
    case 'auth/popup-blocked':
      return 'Ton navigateur a bloqué la fenêtre Google. Autorise les fenêtres pop-up pour ce site, puis réessaie.';
    case 'auth/unauthorized-domain':
      return 'Ce site n\'est pas encore autorisé dans Firebase (Authentication, Paramètres, Domaines autorisés).';
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return 'La connexion Google n\'est pas activée dans la console Firebase (Authentication, Méthode de connexion).';
    case 'auth/invalid-credential':
    case 'auth/missing-or-invalid-nonce':
      return 'Google a répondu, mais Firebase n\'a pas accepté la connexion. Réessaie.';
    case 'auth/user-disabled':
      return 'Ce compte a été désactivé.';
    case 'auth/web-storage-unsupported':
      return 'Le stockage est bloqué par ton navigateur. Quitte la navigation privée ou autorise les cookies, puis réessaie.';
    case 'auth/network-request-failed':
      return 'Impossible de joindre Google. Vérifie ta connexion internet, puis réessaie.';
    case 'auth/internal-error':
      return 'La fenêtre Google n\'a pas pu s\'ouvrir. Vérifie ta connexion, désactive ton bloqueur de contenu pour ce site, puis réessaie.';
    case 'auth/too-many-requests':
      return 'Trop de tentatives. Attends quelques minutes, puis réessaie.';
    case 'permission-denied':
      return 'Action refusée par le serveur.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Le serveur ne répond pas. Vérifie ta connexion internet, puis réessaie.';
    case 'resource-exhausted':
      return 'Le quota gratuit de Firebase est atteint. Il se remet à zéro chaque jour vers 9 h (heure de Paris).';
    case 'aborted':
      return 'Une autre modification était en cours. Réessaie.';
    default:
      return `Une erreur est survenue${code ? ` (${code})` : ''}. Réessaie.`;
  }
}

function requireOnline() {
  if (!navigator.onLine) throw new UserError('Tu es hors connexion. Réessaie quand le réseau est revenu.');
}

// ── Notifications courtes, feuilles et confirmations ──

function toast(text, kind = '') {
  $('toasts').replaceChildren(); // une seule à la fois
  const el = h('p', { class: `toast ${kind}`, text });
  // Un <dialog> modal passe au-dessus de tout : la notification s'y accroche.
  const dialogs = document.querySelectorAll('dialog[open]');
  const host = dialogs.length ? dialogs[dialogs.length - 1] : document.body;
  host.append($('toasts'));
  $('toasts').append(el);
  setTimeout(() => el.classList.add('out'), kind === 'error' ? 5200 : 2800);
  setTimeout(() => el.remove(), kind === 'error' ? 5600 : 3200);
}

const openSheets = new Set();
let fingerDown = false; // un doigt est posé sur l'écran
window.addEventListener('pointerdown', (e) => { fingerDown = e.pointerType !== 'mouse'; }, true);
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { fingerDown = false; }, true);

/** Feuille modale : glisse depuis le bas sur mobile, centrée sur grand écran. */
function sheet(title, { cls = '', onClose } = {}) {
  const body = h('div', { class: 'sheet-body' });
  const el = h('dialog', { class: `sheet ${cls}`, 'aria-label': title });
  const api = { el, body, close: () => { if (el.open) el.close(); } };
  el.append(h('div', { class: 'sheet-in' },
    h('div', { class: 'sheet-head' },
      h('h2', { text: title }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onclick: api.close }, icon('close'))),
    body));
  // Ouverte par un appui long : relâcher le doigt ne doit ni la fermer, ni
  // toucher un de ses boutons.
  let held = fingerDown;
  if (held) {
    const release = () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      setTimeout(() => { held = false; }, 350);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
  }
  el.addEventListener('click', (e) => {
    if (held) { e.stopPropagation(); e.preventDefault(); } else if (e.target === el) api.close();
  }, true);
  el.addEventListener('close', () => {
    if (el.contains($('toasts'))) document.body.append($('toasts'));
    openSheets.delete(api);
    el.remove();
    if (onClose) onClose();
  });
  document.body.append(el);
  openSheets.add(api);
  el.showModal();
  return api;
}

function ask({ title, text, ok, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const s = sheet(title, { cls: 'small', onClose: () => resolve(answer) });
    s.body.append(
      h('p', { text }),
      h('div', { class: 'stack' },
        h('button', { class: `btn wide ${danger ? 'danger-full' : 'primary'}`, type: 'button', text: ok, onclick: () => { answer = true; s.close(); } }),
        h('button', { class: 'btn wide', type: 'button', text: 'Annuler', onclick: s.close })));
  });
}

/** Lance une action depuis un bouton : bouton occupé, erreur affichée. */
async function busy(button, action) {
  if (button.disabled) return false;
  button.disabled = true;
  button.classList.add('busy');
  try {
    await action();
    return true;
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    toast(explain(e), 'error');
    return false;
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
  }
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h('textarea', { class: 'offscreen', readonly: true });
    area.value = text;
    const host = document.querySelector('dialog[open]') || document.body;
    host.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) { toast('La copie a échoué. Sélectionne le texte à la main.', 'error'); return; }
  }
  toast(done);
}

// ═════════════ Écouteurs Firestore ═════════════
// Tous passent par listen() : une clé par écouteur, jamais deux fois le même,
// et stop() / stopPrefix() garantissent le désabonnement.

const subs = new Map();

function listen(key, ref, onNext, { meta = false, onError } = {}) {
  stop(key);
  const entry = { off: null };
  subs.set(key, entry);
  const current = () => subs.get(key) === entry;
  entry.off = onSnapshot(ref, { includeMetadataChanges: meta },
    (snap) => { if (current()) onNext(snap); },
    (err) => {
      if (!current()) return;
      subs.delete(key); // Firestore a déjà coupé cet écouteur
      console.warn(`Écouteur « ${key} » arrêté :`, err.code || err);
      if (onError) onError(err);
    });
}

function stop(key) {
  const entry = subs.get(key);
  if (!entry) return;
  subs.delete(key);
  if (entry.off) entry.off();
}

function stopPrefix(prefix) {
  for (const key of [...subs.keys()]) if (key.startsWith(prefix)) stop(key);
}

// ═════════════ Écrans et connexion ═════════════

let S = null; // session de l'utilisateur connecté
let chat = null; // conversation ouverte
let sessionId = 0;
let splashTimer = null;

function showScreen(name) {
  if (name !== 'splash') clearTimeout(splashTimer);
  for (const id of ['splash', 'login', 'fatal', 'app']) $(id).hidden = id !== name;
}

function showFatal(title, text, { retry, canLogout = false } = {}) {
  $('fatal-title').textContent = title;
  $('fatal-text').textContent = text;
  $('fatal-retry').hidden = !retry;
  $('fatal-retry').onclick = retry || null;
  $('fatal-logout').hidden = !canLogout;
  showScreen('fatal');
}

/** Écran d'attente. S'il dure, il l'explique et propose de recharger. */
function showSplash(text) {
  $('splash-text').textContent = text;
  $('splash-retry').hidden = true;
  showScreen('splash');
  clearTimeout(splashTimer);
  splashTimer = setTimeout(() => {
    $('splash-text').textContent = 'C\'est plus long que prévu. Vérifie ta connexion internet.';
    $('splash-retry').hidden = false;
  }, 8000);
}

function loginError(text, reload = false) {
  $('login-error').textContent = text;
  $('login-error').hidden = !text;
  $('login-reload').hidden = !reload;
  if (text) loginHint('');
}

function loginHint(text) {
  $('login-hint').textContent = text;
  $('login-hint').hidden = !text;
}

/** Abandonne une attente trop longue : un message vaut mieux qu'un écran figé. */
const within = (ms, promise) => Promise.race([promise, wait(ms).then(() => {
  throw new UserError('Le serveur met trop de temps à répondre. Vérifie ta connexion internet.');
})]);

// Retient seulement qu'une session est ouverte ici, pour choisir le premier
// écran sans attendre Firebase. La vraie session reste gérée par Firebase Auth.
function rememberSession(open) {
  try {
    if (open) localStorage.setItem('vibechat-session', '1');
    else localStorage.removeItem('vibechat-session');
  } catch { /* stockage bloqué */ }
}

// ── Connexion directe (iPhone et iPad) ──
// La fenêtre de Firebase revient par une page de firebaseapp.com. Safari sur iPhone
// la coupe de l'app : elle reste blanche. Ici, Google revient directement sur
// VibeChat, dans le même onglet. L'adresse de l'app doit être déclarée une fois
// dans Google Cloud (voir le README).

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ATTEMPT = 'vibechat-google';
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Lit puis efface la tentative en cours (une seule utilisation, 30 min au plus). */
function takeAttempt() {
  try {
    const saved = JSON.parse(localStorage.getItem(ATTEMPT) || 'null');
    localStorage.removeItem(ATTEMPT);
    return saved && Date.now() - saved.at < 30 * 60_000 ? saved : null;
  } catch { return null; }
}

function loginDirect() {
  loginError('');
  if (!navigator.onLine) {
    loginError('Tu es hors connexion. Réessaie quand le réseau est revenu.');
    return;
  }
  const attempt = {
    state: randomId(),
    nonce: randomId(),
    at: Date.now(),
    after: location.hash.startsWith('#ajout/') ? location.hash : '',
  };
  try {
    localStorage.setItem(ATTEMPT, JSON.stringify(attempt));
  } catch {
    loginError('Le stockage est bloqué par ton navigateur. Quitte la navigation privée ou autorise les cookies, puis réessaie.');
    return;
  }
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: googleClientId,
    redirect_uri: new URL('./', location.href).href.split('#')[0],
    response_type: 'id_token token',
    scope: 'openid email profile',
    state: attempt.state,
    nonce: attempt.nonce,
    prompt: 'select_account',
    hl: 'fr',
  });
  loginHint('Ouverture de Google…');
  location.assign(url.href);
}

/** Google a répondu : on vérifie que c'est bien notre demande, puis on ouvre la session. */
let finishing = false;

async function finishDirect(back) {
  finishing = true;
  showSplash('Connexion…');
  try {
    const saved = takeAttempt();
    if (back.error === 'access_denied') throw new UserError('La connexion a été annulée. Réessaie quand tu veux.');
    if (back.error) throw new UserError(`Google a refusé la connexion (${back.error}). Réessaie.`);
    if (!saved || saved.state !== back.state || nonceOf(back.id_token) !== saved.nonce) {
      throw new UserError('Cette connexion a expiré. Appuie de nouveau sur « Continuer avec Google ».');
    }
    if (saved.after) history.replaceState(null, '', saved.after);
    await within(20_000, signInWithGoogleTokens(back));
    // La suite se passe dans onAuthStateChanged.
  } catch (e) {
    console.error(e);
    showScreen('login');
    loginError(explain(e));
    offerWindow();
  } finally {
    finishing = false;
  }
}

function nonceOf(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).nonce;
  } catch { return undefined; }
}

async function signInWithGoogleTokens({ id_token: idToken, access_token: accessToken }) {
  try {
    return await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  } catch (e) {
    // Même compte, autre preuve : utile si Firebase refuse le premier jeton.
    if (!accessToken || e.code === 'auth/network-request-failed' || e.code === 'auth/user-disabled') throw e;
    console.warn('Jeton d\'identité refusé, essai avec le jeton d\'accès :', e.code);
    return signInWithCredential(auth, GoogleAuthProvider.credential(null, accessToken));
  }
}

/** Revenu sur la page sans réponse de Google (bouton retour, page d'erreur Google). */
function reportInterrupted() {
  if (!takeAttempt()) return;
  loginError('La connexion avec Google n\'est pas allée au bout. Réessaie, ou utilise l\'autre méthode.');
  offerWindow();
}

/** Deuxième méthode : la fenêtre Google, préparée seulement quand on la propose. */
function offerWindow() {
  if (!isIos) return;
  $('login-window').hidden = false;
  prepareGoogle();
}

// Safari peut ressortir la page de sa mémoire, telle qu'elle était au départ vers Google.
window.addEventListener('pageshow', (e) => {
  if (!e.persisted || S || !isIos) return;
  loginHint('');
  reportInterrupted();
});

// ── Connexion par fenêtre (ordinateur, Android) ──
// Sur mobile, la fenêtre Google ne peut s'ouvrir que si son cadre est déjà chargé
// au moment de l'appui. On le prépare donc à l'avance, sans bloquer l'écran.
let google = null;
let googleReady = false;
let loginWanted = false; // appui reçu avant que la fenêtre soit prête

function prepareGoogle() {
  if (google) return;
  google = googleWindow();
  const late = setTimeout(() => {
    loginError('Google met trop de temps à répondre. Vérifie ta connexion, désactive ton bloqueur de contenu pour ce site, puis recharge la page.', true);
  }, 12_000);
  google.authStateReady().then(() => {
    googleReady = true;
    clearTimeout(late);
    if ($('login-error').textContent.startsWith('Google met trop de temps')) loginError('');
    if (loginWanted) loginHint('C\'est prêt. Appuie de nouveau.');
  });
}

const REDIRECT_FLAG = 'vibechat-redirect';
const flag = {
  set() { try { sessionStorage.setItem(REDIRECT_FLAG, '1'); } catch { /* stockage bloqué */ } },
  take() {
    try {
      const v = sessionStorage.getItem(REDIRECT_FLAG);
      sessionStorage.removeItem(REDIRECT_FLAG);
      return v === '1';
    } catch { return false; }
  },
};

async function loginWithWindow(button) {
  if (button.disabled) return;
  if (!googleReady) {
    loginWanted = true;
    if ($('login-error').hidden) loginHint('La fenêtre Google se prépare. Encore un instant…');
    return;
  }
  loginWanted = false;
  loginError('');
  loginHint('');
  button.disabled = true;
  button.classList.add('busy');
  const release = () => { button.disabled = false; button.classList.remove('busy'); };
  const stuck = () => loginError('La fenêtre Google n\'a pas transmis la connexion. Ferme-la si elle est blanche, autorise les pop-up pour ce site, puis réessaie.', true);
  // Aucune réponse alors que la page est restée au premier plan : on rend la main.
  const guard = setTimeout(() => {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
    release();
    stuck();
  }, 15_000);
  // Revenu ici alors que la fenêtre Google n'a rien transmis (page restée blanche).
  let backTimer = null;
  const cameBack = () => {
    clearTimeout(backTimer);
    if (document.visibilityState !== 'visible') return;
    backTimer = setTimeout(() => { if ($('splash').hidden && document.hasFocus()) { release(); stuck(); } }, 8000);
  };
  document.addEventListener('visibilitychange', cameBack);
  window.addEventListener('focus', cameBack);
  loginHint('Termine la connexion dans la fenêtre Google, puis reviens ici.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(google, provider);
    clearTimeout(guard);
    showSplash('Connexion…');
    await within(20_000, updateCurrentUser(auth, result.user));
    // La suite se passe dans onAuthStateChanged.
  } catch (e) {
    if (!$('splash').hidden) showScreen('login');
    const noPopup = ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'];
    if (noPopup.includes(e.code) && !isIos) {
      // Fenêtre impossible (réglage du navigateur) : on passe par une redirection
      // complète. Pas sur iPhone, où elle finirait aussi sur une page blanche.
      try {
        flag.set();
        await signInWithRedirect(google, provider);
        return;
      } catch (e2) {
        flag.take();
        console.error(e2);
        loginError(explain(e2));
      }
    } else if (e.code !== 'auth/cancelled-popup-request') {
      console.error(e);
      loginError(explain(e));
    }
  } finally {
    clearTimeout(guard);
    clearTimeout(backTimer);
    document.removeEventListener('visibilitychange', cameBack);
    window.removeEventListener('focus', cameBack);
    loginHint('');
    release();
  }
}

function login() {
  if (isIos) loginDirect();
  else loginWithWindow($('btn-login'));
}

async function logout() {
  const sure = await ask({
    title: 'Se déconnecter ?',
    text: 'Tes messages restent enregistrés : tu les retrouveras en te reconnectant.',
    ok: 'Se déconnecter',
  });
  if (!sure) return;
  await leave();
}

async function leave() {
  showSplash('Déconnexion…');
  if (S) await Promise.race([beat(false), wait(1500)]);
  await Promise.race([waitForPendingWrites(db).catch(() => {}), wait(2500)]);
  endSession();
  rememberSession(false);
  try {
    await signOut(auth);
    // On efface aussi la copie locale des messages (utile sur un appareil partagé).
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (e) {
    console.warn('Nettoyage après déconnexion :', e.code || e);
  }
  location.replace(location.pathname);
}

/** Le résultat de redirection doit être lu une fois, même s'il est vide. */
async function reportRedirect(redirect) {
  const { error, done } = await redirect;
  if (done) {
    flag.take();
  } else if (error) {
    flag.take();
    console.error(error);
    loginError(explain(error));
  } else if (flag.take()) {
    loginError('Ton navigateur a bloqué le retour depuis Google. Autorise les fenêtres pop-up pour ce site (iPhone : Réglages, Apps, Safari, décoche « Bloquer les pop-up »), puis réessaie.');
  }
}

function start() {
  setupViewport();
  setupStaticUi();
  registerServiceWorker();
  $('version').textContent = `VibeChat ${VERSION}`;

  if (!isConfigured) {
    showFatal('Firebase n\'est pas encore relié',
      'Ouvre le fichier firebase.js du dépôt et colle les valeurs de ton projet Firebase. Les étapes exactes sont dans le README.');
    return;
  }

  // L'écran de connexion est déjà visible (index.html) : rien ici ne le retarde.
  loginWanted = !isIos && !$('login-hint').hidden;
  loginError('');
  if (isIos) loginHint('');
  else prepareGoogle();

  const redirect = isIos ? null : getRedirectResult(google)
    .then(async (result) => {
      if (!result) return {};
      await updateCurrentUser(auth, result.user);
      return { done: true };
    })
    .catch((error) => ({ error }));

  // Session illisible (stockage de l'iPhone bloqué) : on montre quand même l'écran.
  const late = setTimeout(() => {
    if (finishing) return;
    showScreen('login');
    loginError('La vérification de ta session est plus longue que prévu. Recharge la page si rien ne change.', true);
  }, 6000);

  onAuthStateChanged(auth, (user) => {
    clearTimeout(late);
    if ($('login-error').textContent.startsWith('La vérification de ta session')) loginError('');
    if (user) {
      flag.take();
      startSession(user);
    } else if (finishing) {
      // Réponse de Google en cours de vérification : on garde l'écran d'attente.
      endSession();
    } else {
      endSession();
      rememberSession(false);
      showScreen('login');
      if (isIos) reportInterrupted();
      else reportRedirect(redirect);
    }
  });
  if (window.vibeReturn) {
    finishDirect(window.vibeReturn);
    window.vibeReturn = null;
  }
}

// ═════════════ Session ═════════════

const ref = {
  user: (uid) => doc(db, 'users', uid),
  account: (uid) => doc(db, 'users', uid, 'private', 'account'),
  friend: (uid, fid) => doc(db, 'users', uid, 'friends', fid),
  block: (uid, bid) => doc(db, 'users', uid, 'blocks', bid),
  photo: (uid) => doc(db, 'photos', uid),
  code: (code) => doc(db, 'codes', code),
  presence: (uid) => doc(db, 'presence', uid),
  conv: (cid) => doc(db, 'conversations', cid),
  messages: (cid) => collection(db, 'conversations', cid, 'messages'),
  message: (cid, mid) => doc(db, 'conversations', cid, 'messages', mid),
  media: (cid, mid) => doc(db, 'conversations', cid, 'media', mid),
  typing: (cid, uid) => doc(db, 'conversations', cid, 'typing', uid),
};

async function startSession(user) {
  if (S && S.uid === user.uid) return;
  endSession();
  const id = ++sessionId;
  showSplash('Chargement…');

  try {
    await within(20_000, ensureProfile(user));
  } catch (e) {
    if (id !== sessionId) return;
    console.error(e);
    const denied = e.code === 'permission-denied';
    showFatal(denied ? 'Accès refusé par Firestore' : 'Connexion au serveur impossible',
      denied
        ? 'Les règles de sécurité ne sont pas publiées, ou pas à jour. Publie le contenu de firestore.rules dans la console Firebase, puis réessaie.'
        : `${explain(e)} Si l'app vient d'être installée, vérifie aussi que la base Firestore est créée.`,
      { retry: e instanceof UserError ? () => location.reload() : () => { S = null; startSession(user); }, canLogout: true });
    return;
  }
  if (id !== sessionId) return;
  try {
    openSession(user);
  } catch (e) {
    console.error(e);
    showFatal('L\'app n\'a pas pu s\'ouvrir', 'Ta connexion a réussi, mais l\'affichage a échoué. Recharge la page.',
      { retry: () => location.reload(), canLogout: true });
  }
}

function openSession(user) {
  S = {
    uid: user.uid,
    code: '',
    tab: 'messages',
    friends: new Map(), // uid → { since }
    blocks: new Set(),
    convs: new Map(), // cid → conversation
    people: new Map(), // uid → profil public (null si le compte n'existe plus)
    presence: new Map(), // uid → { online, lastSeen }
    drafts: new Map(), // cid → texte commencé
    ready: { friends: false, convs: false },
  };

  const failed = (e) => toast(explain(e), 'error');

  listen('account', ref.account(S.uid), (snap) => {
    S.code = snap.exists() ? snap.data().code : '';
    render();
  }, { onError: failed });

  listen('friends', collection(db, 'users', S.uid, 'friends'), (snap) => {
    S.friends = new Map(snap.docs.map((d) => [d.id, { since: millis(d.data({ serverTimestamps: 'estimate' }).since) }]));
    S.ready.friends = true;
    syncPeople();
    render();
  }, { onError: failed });

  listen('blocks', collection(db, 'users', S.uid, 'blocks'), (snap) => {
    S.blocks = new Set(snap.docs.map((d) => d.id));
    syncPeople();
    render();
  }, { onError: failed });

  // Tri fait ici plutôt que dans la requête : aucun index composite à créer.
  listen('convs', query(collection(db, 'conversations'), where('members', 'array-contains', S.uid)), (snap) => {
    S.convs = new Map(snap.docs.map((d) => [d.id, readConv(d)]));
    S.ready.convs = true;
    syncPeople();
    markRead();
    render();
  }, { onError: failed });

  syncPeople();
  startPresence();
  rememberSession(true);
  showScreen('app');
  route();
}

function endSession() {
  sessionId += 1;
  closeChat();
  stopPresence();
  stopPrefix('');
  for (const s of [...openSheets]) s.close();
  photoCache.clear();
  S = null;
  document.title = 'VibeChat';
}

function readConv(d) {
  const c = d.data({ serverTimestamps: 'estimate' });
  const other = c.members.find((m) => m !== S.uid);
  const last = c.last ? { ...c.last, at: millis(c.last.at) } : null;
  return {
    cid: d.id,
    other,
    last,
    unread: c.unread[S.uid] || 0,
    seenByOther: millis(c.readAt[other]),
    sortAt: last ? last.at : millis(c.createdAt),
  };
}

/** Suit le profil des personnes utiles, et la présence des amis seulement. */
function syncPeople() {
  const wanted = new Set([S.uid, ...S.friends.keys(), ...S.blocks, ...[...S.convs.values()].map((c) => c.other)]);
  for (const uid of wanted) {
    if (!subs.has(`user:${uid}`)) {
      listen(`user:${uid}`, ref.user(uid), (snap) => {
        S.people.set(uid, snap.exists() ? snap.data() : null);
        render();
      });
    }
  }
  for (const uid of S.friends.keys()) {
    if (!subs.has(`presence:${uid}`)) {
      listen(`presence:${uid}`, ref.presence(uid), (snap) => {
        const p = snap.data({ serverTimestamps: 'estimate' });
        S.presence.set(uid, p ? { online: p.online, lastSeen: millis(p.lastSeen) } : null);
        render();
      });
    }
  }
  for (const key of [...subs.keys()]) {
    const [kind, uid] = key.split(':');
    if (kind === 'user' && !wanted.has(uid)) stop(key);
    if (kind === 'presence' && !S.friends.has(uid)) stop(key);
  }
  for (const uid of [...S.presence.keys()]) if (!S.friends.has(uid)) S.presence.delete(uid);
}

// ── Création du profil et code ami unique ──

// 32 caractères : pas de I, O, 0 ni 1, pour recopier un code sans se tromper.
// 256 est un multiple de 32 : chaque caractère a exactement la même chance.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => CODE_CHARS[b % 32]).join('');
}

/** Photo Google, seulement si elle vient bien d'un serveur Google (vérifié aussi par les règles). */
function googlePhoto(user) {
  const url = user.photoURL || '';
  return url.length <= 1000 && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//.test(url) ? url : '';
}

async function ensureProfile(user) {
  const account = await getDoc(ref.account(user.uid));
  if (!account.exists()) {
    await createProfile(user);
    return;
  }
  // La photo Google a pu changer depuis la dernière visite.
  const profile = await getDoc(ref.user(user.uid));
  const photoURL = googlePhoto(user);
  if (profile.exists() && photoURL && profile.data().photoURL !== photoURL && navigator.onLine) {
    updateDoc(ref.user(user.uid), { photoURL, updatedAt: serverTimestamp() })
      .catch((e) => console.warn('Photo Google non actualisée :', e.code || e));
  }
}

async function createProfile(user) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newCode();
    const done = await runTransaction(db, async (tx) => {
      const mine = await tx.get(ref.account(user.uid));
      if (mine.exists()) return true; // déjà créé dans un autre onglet
      const taken = await tx.get(ref.code(code));
      if (taken.exists()) return false; // code déjà pris : on en tire un autre
      tx.set(ref.user(user.uid), {
        name: (user.displayName || '').trim().slice(0, MAX.name).trim() || 'Sans nom',
        bio: '',
        photoURL: googlePhoto(user),
        photoV: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.set(ref.account(user.uid), { code, updatedAt: serverTimestamp() });
      tx.set(ref.code(code), { uid: user.uid, createdAt: serverTimestamp() });
      return true;
    });
    if (done) return;
  }
  throw new UserError('Impossible de créer ton code ami. Réessaie.');
}

async function changeCode() {
  requireOnline();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newCode();
    const done = await runTransaction(db, async (tx) => {
      const mine = await tx.get(ref.account(S.uid));
      const taken = await tx.get(ref.code(code));
      if (taken.exists()) return false;
      tx.set(ref.account(S.uid), { code, updatedAt: serverTimestamp() });
      tx.set(ref.code(code), { uid: S.uid, createdAt: serverTimestamp() });
      tx.delete(ref.code(mine.data().code));
      return true;
    });
    if (done) return;
  }
  throw new UserError('Impossible de changer ton code. Réessaie.');
}

// ── Présence ──

let beatTimer = null;
let beating = false;
let clockKnown = false;

async function beat(online) {
  if (!S || !navigator.onLine || (beating && online)) return;
  beating = true;
  const mine = ref.presence(S.uid);
  try {
    await setDoc(mine, { online, lastSeen: serverTimestamp() });
    if (!clockKnown && online) {
      const snap = await getDocFromServer(mine);
      const at = millis(snap.data()?.lastSeen);
      if (at) { clockOffset = at - Date.now(); clockKnown = true; }
    }
  } catch (e) {
    console.warn('Présence non envoyée :', e.code || e);
  } finally {
    beating = false;
  }
}

function startPresence() {
  stopPresence();
  if (document.visibilityState !== 'visible') return;
  beat(true);
  beatTimer = setInterval(() => beat(true), HEARTBEAT);
}

function stopPresence() {
  clearInterval(beatTimer);
  beatTimer = null;
}

document.addEventListener('visibilitychange', () => {
  if (!S) return;
  if (document.visibilityState === 'visible') {
    startPresence();
    markRead();
    render();
  } else {
    stopPresence();
    stopTyping();
    beat(false);
  }
});
window.addEventListener('pagehide', () => { if (S) beat(false); });
window.addEventListener('offline', () => { $('offline').hidden = false; });
window.addEventListener('online', () => {
  $('offline').hidden = true;
  if (S && document.visibilityState === 'visible') startPresence();
});
// « Vu il y a 5 min » vieillit même quand rien ne change en base.
setInterval(() => { if (S && document.visibilityState === 'visible') render(); }, 30_000);

// ═════════════ Navigation (adresse #…) ═════════════

function route() {
  if (!S) return;
  let hash = location.hash.slice(1);
  try { hash = decodeURIComponent(hash); } catch { hash = ''; }
  const slash = hash.indexOf('/');
  const page = slash < 0 ? hash : hash.slice(0, slash);
  const arg = slash < 0 ? '' : hash.slice(slash + 1);
  const pair = arg.split('_');

  if (page === 'c' && pair.length === 2 && pair.includes(S.uid) && pair[0] < pair[1]) {
    openChat(arg);
  } else {
    closeChat();
    if (page === 'ajout') {
      S.tab = 'contacts';
      history.replaceState(null, '', '#contacts');
      openAdd(arg);
    } else {
      S.tab = TABS.includes(page) ? page : 'messages';
    }
  }
  render();
}

let inApp = false; // vrai dès qu'on a navigué dans l'app : « retour » a un sens
window.addEventListener('hashchange', () => { inApp = true; route(); });

const openConversation = (fid) => { location.hash = `c/${pairId(S.uid, fid)}`; };

function leaveChat() {
  if (inApp && !wide.matches) history.back();
  else location.replace('#messages');
}

// ═════════════ Affichage ═════════════

let renderTimer = null;

/** Regroupe les rafraîchissements : plusieurs changements, un seul rendu. */
function render() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    if (!S) return;
    try {
      draw();
    } catch (e) {
      console.error(e);
      if (!drawFailed) toast('Un affichage a échoué. Recharge la page si quelque chose manque.', 'error');
      drawFailed = true;
    }
  }, 16);
}

let drawFailed = false;

function draw() {
  renderTabs();
  if (S.tab === 'messages') renderConversations();
  if (S.tab === 'contacts') renderContacts();
  if (S.tab === 'profil') renderProfile();
  if (chat) renderChat();
}

// ── Photos et avatars ──

const photoCache = new Map(); // uid → { v, src }
const photoLoading = new Map(); // uid:v → promesse

function nameOf(uid) {
  const p = S.people.get(uid);
  if (p === undefined) return '…';
  return p ? p.name : 'Compte supprimé';
}

function photoOf(uid) {
  const p = S.people.get(uid);
  if (!p) return '';
  if (p.photoV > 0) {
    const cached = photoCache.get(uid);
    if (!cached || cached.v !== p.photoV) loadPhoto(uid, p.photoV);
    return cached ? cached.src : '';
  }
  return p.photoURL || '';
}

function loadPhoto(uid, v) {
  const key = `${uid}:${v}`;
  if (photoLoading.has(key)) return photoLoading.get(key);
  const job = (async () => {
    let src = '';
    try {
      let snap = await getDocFromCache(ref.photo(uid)).catch(() => null);
      if (!snap || !snap.exists() || snap.data().v !== v) snap = await getDoc(ref.photo(uid));
      if (snap.exists()) src = `data:image/jpeg;base64,${snap.data().data}`;
    } catch (e) {
      console.warn('Photo de profil indisponible :', e.code || e);
      setTimeout(() => { if (!photoCache.get(uid)?.src) photoCache.delete(uid); }, 30_000);
    }
    photoCache.set(uid, { v, src });
    photoLoading.delete(key);
    render();
  })();
  photoLoading.set(key, job);
  return job;
}

function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => [...w][0]).join('').toUpperCase() || '?';
}

function avatar(uid, size = 'm', { dot = false } = {}) {
  const el = h('span', { class: `av ${size}`, 'aria-hidden': 'true' });
  const src = photoOf(uid);
  const letters = h('span', { class: 'av-in', text: initials(nameOf(uid)) });
  el.append(letters);
  if (src) {
    const img = h('img', { alt: '', referrerpolicy: 'no-referrer', draggable: 'false' });
    img.addEventListener('error', () => img.remove());
    img.src = src;
    letters.append(img);
  }
  if (dot && isOnline(uid)) el.append(h('span', { class: 'dot' }));
  return el;
}

const avatarSig = (uid, dot) => `${nameOf(uid)}|${photoOf(uid).slice(-80)}|${S.people.get(uid)?.photoV || 0}|${dot && isOnline(uid)}`;

/** Remplace l'avatar d'un emplacement fixe seulement s'il a changé. */
function setAvatar(host, uid, size, opts) {
  const sig = `${uid}|${size}|${avatarSig(uid, opts?.dot)}`;
  if (host.vcSig === sig) return;
  host.vcSig = sig;
  host.replaceChildren(avatar(uid, size, opts));
}

// ── Onglets ──

function renderTabs() {
  for (const t of TABS) $(`view-${t}`).hidden = S.tab !== t;
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === S.tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  let unread = 0;
  for (const c of S.convs.values()) if (!S.blocks.has(c.other)) unread += c.unread;
  $('badge').hidden = unread === 0;
  $('badge').textContent = unread > 99 ? '99+' : String(unread);
  $('badge').setAttribute('aria-label', `${unread} ${plural(unread, 'message non lu', 'messages non lus')}`);
  document.title = unread ? `(${unread}) VibeChat` : 'VibeChat';
}

const skeleton = (n) => Array.from({ length: n }, (_, i) => ({
  key: `skeleton${i}`,
  sig: '',
  make: () => h('div', { class: 'row skeleton', 'aria-hidden': 'true' }, h('span', { class: 'av m' }), h('span', { class: 'bars' }, h('i'), h('i'))),
}));

function emptyItem(key, title, text, label, onclick) {
  return {
    key: `empty-${key}`,
    sig: `${title}|${text}`,
    make: () => h('div', { class: 'empty' },
      h('p', { class: 'empty-title', text: title }),
      h('p', { text }),
      label && h('button', { class: 'btn primary', type: 'button', text: label, onclick })),
  };
}

// ── Messages (liste des conversations) ──

function previewOf(c) {
  if (!c.last) return 'Nouveau contact : écris le premier message';
  const text = { image: 'Photo', deleted: 'Message supprimé' }[c.last.kind] || c.last.text;
  return c.last.from === S.uid ? `Toi : ${text}` : text;
}

function conversationItem(c) {
  const label = shortLabel(c.sortAt);
  const active = chat?.cid === c.cid;
  return {
    key: c.cid,
    sig: [avatarSig(c.other, true), previewOf(c), label, c.unread, active].join('|'),
    make: () => h('a', { class: `row${c.unread ? ' unread' : ''}${active ? ' active' : ''}`, href: `#c/${c.cid}` },
      avatar(c.other, 'm', { dot: true }),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-name', text: nameOf(c.other) }),
        h('span', { class: 'row-sub' },
          h('span', { class: 'row-preview', text: previewOf(c) }),
          h('span', { class: 'row-time', text: label }))),
      c.unread > 0 && h('b', { class: 'badge', 'aria-label': `${c.unread} ${plural(c.unread, 'non lu', 'non lus')}`, text: c.unread > 99 ? '99+' : String(c.unread) })),
  };
}

function renderConversations() {
  const box = $('conv-list');
  if (!S.ready.convs) { reconcile(box, skeleton(6)); return; }

  const q = norm($('search').value);
  const all = [...S.convs.values()].filter((c) => !S.blocks.has(c.other)).sort((a, b) => b.sortAt - a.sortAt);
  const found = q ? all.filter((c) => norm(nameOf(c.other)).includes(q) || norm(c.last?.text).includes(q)) : all;
  const items = found.map(conversationItem);

  if (q) {
    const listed = new Set(found.map((c) => c.other));
    items.push(...sortedFriends().filter((f) => !listed.has(f) && norm(nameOf(f)).includes(q)).map((f) => contactItem(f)));
    if (!items.length) items.push(emptyItem('search', 'Aucun résultat', `Aucune conversation ni aucun contact ne correspond à « ${$('search').value.trim()} ».`));
  } else if (!items.length) {
    items.push(emptyItem('convs', 'Aucune conversation', 'Demande son code ami à quelqu\'un, ou partage le tien depuis ton profil.', 'Ajouter un ami', () => openAdd()));
  }
  reconcile(box, items);
}

// ── Contacts ──

function sortedFriends() {
  return [...S.friends.keys()].sort((a, b) => (Number(isOnline(b)) - Number(isOnline(a)))
    || nameOf(a).localeCompare(nameOf(b), 'fr', { sensitivity: 'base' }));
}

function contactItem(fid, { options = false, onpick } = {}) {
  return {
    key: `f:${fid}`,
    sig: `${avatarSig(fid, true)}|${presenceLabel(fid)}`,
    make: () => h('div', { class: 'row-wrap' },
      h('a', { class: 'row', href: `#c/${pairId(S.uid, fid)}`, onclick: onpick },
        avatar(fid, 'm', { dot: true }),
        h('span', { class: 'row-main' },
          h('span', { class: 'row-name', text: nameOf(fid) }),
          h('span', { class: `row-sub${isOnline(fid) ? ' on' : ''}`, text: presenceLabel(fid) }))),
      options && h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Options pour ${nameOf(fid)}`, onclick: () => openPerson(fid) }, icon('dots'))),
  };
}

function renderContacts() {
  const box = $('contact-list');
  if (!S.ready.friends) { reconcile(box, skeleton(6)); return; }
  const items = sortedFriends().map((f) => contactItem(f, { options: true }));
  if (!items.length) {
    items.push(emptyItem('contacts', 'Aucun contact', 'Saisis le code ami de 15 caractères d\'une personne : vous serez ajoutés l\'un chez l\'autre.', 'Ajouter un ami', () => openAdd()));
  }
  reconcile(box, items);
}

// ── Profil ──

function renderProfile() {
  const me = S.people.get(S.uid);
  setAvatar($('me-avatar'), S.uid, 'xl');
  $('me-name').textContent = me ? me.name : '…';
  $('me-bio').textContent = me ? me.bio : '';
  $('me-bio').hidden = !me?.bio;
  $('me-count').textContent = String(S.friends.size);
  $('me-count-label').textContent = plural(S.friends.size, 'ami', 'amis');

  if ($('me-code').dataset.code !== S.code) {
    $('me-code').dataset.code = S.code;
    $('me-code').replaceChildren(
      h('span', { class: 'sr', text: S.code }),
      ...(S.code.match(/.{5}/g) || []).map((part) => h('span', { class: 'code-row', 'aria-hidden': 'true' }, [...part].map((c) => h('i', { text: c })))),
    );
  }
  for (const id of ['btn-copy', 'btn-share', 'btn-regen']) if (!$(id).classList.contains('busy')) $(id).disabled = !S.code;

  const items = sortedFriends().map((f) => contactItem(f));
  if (!items.length) items.push(emptyItem('profile', 'Aucun contact pour l\'instant', 'Partage ton code ami pour commencer.'));
  reconcile($('me-contacts'), items);

  $('btn-blocked').hidden = S.blocks.size === 0;
  $('btn-blocked').textContent = `${plural(S.blocks.size, 'Personne bloquée', 'Personnes bloquées')} (${S.blocks.size})`;
}

function openEditProfile() {
  const me = S.people.get(S.uid);
  if (!me) return;
  const s = sheet('Modifier le profil');
  const name = h('input', { id: 'f-name', type: 'text', maxlength: MAX.name, required: true, autocomplete: 'name', enterkeyhint: 'done' });
  const bio = h('textarea', { id: 'f-bio', rows: 3, maxlength: MAX.bio });
  const count = h('span', { class: 'fine' });
  const save = h('button', { class: 'btn primary wide', type: 'submit', text: 'Enregistrer' });
  name.value = me.name;
  bio.value = me.bio;
  const update = () => {
    count.textContent = `${bio.value.length} / ${MAX.bio}`;
    if (!save.classList.contains('busy')) save.disabled = !name.value.trim();
  };
  name.addEventListener('input', update);
  bio.addEventListener('input', update);
  update();
  s.body.append(h('form', {
    class: 'form',
    onsubmit: async (e) => {
      e.preventDefault();
      const ok = await busy(save, async () => {
        requireOnline();
        await updateDoc(ref.user(S.uid), { name: name.value.trim(), bio: bio.value.trim(), updatedAt: serverTimestamp() });
      });
      if (ok) { s.close(); toast('Profil enregistré'); }
    },
  },
  h('label', { for: 'f-name', text: 'Nom affiché' }), name,
  h('label', { for: 'f-bio', text: 'Bio' }), bio, count, save));
}

function openPhotoMenu() {
  const me = S.people.get(S.uid);
  if (!me) return;
  const s = sheet('Photo de profil', { cls: 'small' });
  s.body.append(h('div', { class: 'stack' },
    h('button', { class: 'btn primary wide', type: 'button', text: 'Choisir une photo', onclick: () => { s.close(); $('file-photo').click(); } }),
    me.photoV > 0 && h('button', {
      class: 'btn wide',
      type: 'button',
      text: 'Revenir à la photo Google',
      onclick: async (e) => {
        const ok = await busy(e.currentTarget, async () => {
          requireOnline();
          const batch = writeBatch(db);
          batch.update(ref.user(S.uid), { photoV: 0, updatedAt: serverTimestamp() });
          batch.delete(ref.photo(S.uid));
          await batch.commit();
        });
        if (ok) { s.close(); toast('Photo Google rétablie'); }
      },
    })));
}

async function shareCode() {
  const base = location.origin + location.pathname;
  const text = `Ajoute-moi sur VibeChat ! Mon code ami : ${S.code}`;
  const url = `${base}#ajout/${S.code}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'VibeChat', text, url });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // partage annulé volontairement
    }
  }
  await copyText(`${text}\n${url}`, 'Invitation copiée');
}

async function regenerateCode() {
  const sure = await ask({
    title: 'Changer de code ami ?',
    text: 'Ton code actuel cessera de fonctionner tout de suite. Tes contacts et tes conversations ne changent pas.',
    ok: 'Changer mon code',
  });
  if (!sure || !S) return;
  if (await busy($('btn-regen'), changeCode)) toast('Nouveau code créé');
}

function openBlocked() {
  const s = sheet('Personnes bloquées');
  const list = h('div', { class: 'list' });
  for (const uid of S.blocks) {
    const row = h('div', { class: 'row-wrap' },
      h('span', { class: 'row' }, avatar(uid, 'm'), h('span', { class: 'row-main' }, h('span', { class: 'row-name', text: nameOf(uid) }))),
      h('button', {
        class: 'btn',
        type: 'button',
        text: 'Débloquer',
        onclick: async (e) => {
          if (!await busy(e.currentTarget, () => unblock(uid))) return;
          row.remove();
          if (!list.children.length) s.close();
        },
      }));
    list.append(row);
  }
  s.body.append(list);
}

// ═════════════ Amis : ajout, retrait, blocage ═════════════

/** Accepte espaces, tirets, minuscules, et même un lien d'invitation entier. */
function cleanCode(raw) {
  const alone = String(raw).match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{15})(?![A-Za-z0-9])/);
  return (alone ? alone[1] : String(raw).replace(/[^A-Za-z0-9]/g, '')).toUpperCase().slice(0, 15);
}

function openAdd(prefill = '') {
  if (!S) return;
  let ticket = 0;
  let searched = '';
  const s = sheet('Ajouter un ami', { onClose: () => { ticket += 1; } });
  const input = h('input', {
    id: 'f-code',
    class: 'code-input',
    type: 'text',
    placeholder: 'Code de 15 caractères',
    autocomplete: 'off',
    autocapitalize: 'characters',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
  });
  const count = h('span', { class: 'fine', id: 'f-code-count' });
  const result = h('div', { class: 'found', 'aria-live': 'polite' });
  const say = (text, ...more) => result.replaceChildren(h('p', { class: 'notice', text }), ...more);

  const find = async (code) => {
    const mine = ++ticket;
    searched = code;
    if (code === S.code) { say('C\'est ton propre code. Donne-le à un ami pour qu\'il t\'ajoute.'); return; }
    result.replaceChildren(h('p', { class: 'fine', text: 'Recherche…' }));
    try {
      requireOnline();
      const owner = await getDoc(ref.code(code));
      if (mine !== ticket) return;
      if (!owner.exists()) { say('Aucun profil ne correspond à ce code. Vérifie les caractères, ou demande si le code a changé.'); return; }
      const fid = owner.data().uid;
      if (fid === S.uid) { say('C\'est ton propre code. Donne-le à un ami pour qu\'il t\'ajoute.'); return; }
      const snap = await getDoc(ref.user(fid));
      if (mine !== ticket) return;
      if (!snap.exists()) { say('Ce profil n\'existe plus.'); return; }
      S.people.set(fid, snap.data());
      if (snap.data().photoV > 0) await loadPhoto(fid, snap.data().photoV);
      if (mine !== ticket) return;
      showFound(fid, code);
    } catch (e) {
      if (mine !== ticket) return;
      searched = '';
      if (!(e instanceof UserError)) console.error(e);
      say(explain(e));
    }
  };

  const showFound = (fid, code) => {
    const profile = S.people.get(fid);
    const card = h('div', { class: 'person' }, avatar(fid, 'l'), h('p', { class: 'person-name', text: profile.name }), profile.bio && h('p', { text: profile.bio }));
    const go = () => { s.close(); openConversation(fid); };
    if (S.friends.has(fid)) {
      result.replaceChildren(card,
        h('p', { class: 'fine', text: 'Vous êtes déjà amis.' }),
        h('button', { class: 'btn primary wide', type: 'button', text: 'Ouvrir la conversation', onclick: go }));
      return;
    }
    if (S.blocks.has(fid)) {
      result.replaceChildren(card,
        h('p', { class: 'fine', text: 'Tu as bloqué cette personne.' }),
        h('button', {
          class: 'btn wide',
          type: 'button',
          text: 'Débloquer',
          onclick: async (e) => { if (await busy(e.currentTarget, () => unblock(fid))) { S.blocks.delete(fid); showFound(fid, code); } },
        }));
      return;
    }
    result.replaceChildren(card, h('button', {
      class: 'btn primary wide',
      type: 'button',
      text: 'Ajouter à mes contacts',
      onclick: async (e) => {
        if (!await busy(e.currentTarget, () => addFriend(fid, code))) return;
        toast(`${profile.name} est dans tes contacts`);
        go();
      },
    }));
  };

  const update = () => {
    const code = cleanCode(input.value);
    if (input.value !== code) {
      const caret = input.selectionStart;
      input.value = code;
      input.setSelectionRange(caret, caret);
    }
    count.textContent = `${code.length} / 15`;
    if (code.length === 15) {
      if (code !== searched) find(code);
    } else if (searched || ticket) {
      ticket += 1;
      searched = '';
      result.replaceChildren();
    }
  };
  input.addEventListener('input', update);

  s.body.append(h('form', {
    class: 'form',
    onsubmit: (e) => {
      e.preventDefault();
      const code = cleanCode(input.value);
      if (code.length < 15) say(`Il manque ${15 - code.length} ${plural(15 - code.length, 'caractère', 'caractères')} : un code ami en compte 15.`);
      else find(code);
    },
  },
  h('label', { for: 'f-code', text: 'Son code ami' }), input, count,
  h('button', { class: 'btn wide', type: 'submit', text: 'Rechercher' })), result);

  if (prefill) input.value = prefill;
  update();
  input.focus();
}

async function addFriend(fid, code) {
  requireOnline();
  const me = S.uid;
  const cid = pairId(me, fid);
  const members = [me, fid].sort();
  try {
    await runTransaction(db, async (tx) => {
      const owner = await tx.get(ref.code(code));
      const already = await tx.get(ref.friend(me, fid));
      const conv = await tx.get(ref.conv(cid));
      if (!owner.exists() || owner.data().uid !== fid) throw new UserError('Ce code vient de changer. Demande le nouveau code à ton ami.');
      if (already.exists()) return;
      const link = { by: me, code, since: serverTimestamp() };
      tx.set(ref.friend(me, fid), link);
      tx.set(ref.friend(fid, me), link);
      if (!conv.exists()) {
        tx.set(ref.conv(cid), {
          members,
          createdAt: serverTimestamp(),
          last: null,
          unread: { [members[0]]: 0, [members[1]]: 0 },
          readAt: { [members[0]]: serverTimestamp(), [members[1]]: serverTimestamp() },
        });
      }
    });
  } catch (e) {
    // Le serveur ne dit pas pourquoi : cette personne a pu te bloquer.
    if (e.code === 'permission-denied') throw new UserError('Impossible d\'ajouter cette personne.');
    throw e;
  }
}

async function removeFriend(fid) {
  requireOnline();
  const batch = writeBatch(db);
  batch.delete(ref.friend(S.uid, fid));
  batch.delete(ref.friend(fid, S.uid));
  await batch.commit();
}

async function block(uid) {
  requireOnline();
  const batch = writeBatch(db);
  batch.set(ref.block(S.uid, uid), { at: serverTimestamp() });
  batch.delete(ref.friend(S.uid, uid));
  batch.delete(ref.friend(uid, S.uid));
  await batch.commit();
}

async function unblock(uid) {
  requireOnline();
  const batch = writeBatch(db);
  batch.delete(ref.block(S.uid, uid));
  await batch.commit();
  toast(`Tu as débloqué ${nameOf(uid)}`);
}

/** Fiche d'une personne : ouverte depuis les contacts ou l'en-tête d'une conversation. */
function openPerson(uid) {
  const profile = S.people.get(uid);
  const friend = S.friends.has(uid);
  const blocked = S.blocks.has(uid);
  const s = sheet(blocked ? 'Personne bloquée' : friend ? 'Contact' : 'Profil');

  const remove = async (e) => {
    const button = e.currentTarget;
    const sure = await ask({
      title: `Retirer ${nameOf(uid)} ?`,
      text: 'Vous ne pourrez plus vous écrire. La conversation reste lisible, et tu pourras l\'ajouter de nouveau avec son code ami.',
      ok: 'Retirer de mes contacts',
      danger: true,
    });
    if (sure && await busy(button, () => removeFriend(uid))) { s.close(); toast('Contact retiré'); }
  };

  const blockIt = async (e) => {
    const button = e.currentTarget;
    const sure = await ask({
      title: `Bloquer ${nameOf(uid)} ?`,
      text: 'Cette personne sera retirée de tes contacts, ne pourra plus t\'écrire ni t\'ajouter, et votre conversation sera masquée. Elle ne sera pas prévenue.',
      ok: 'Bloquer',
      danger: true,
    });
    if (!sure || !await busy(button, () => block(uid))) return;
    s.close();
    toast('Personne bloquée');
    if (chat?.other === uid) leaveChat();
  };

  s.body.append(
    h('div', { class: 'person' },
      avatar(uid, 'l', { dot: friend }),
      h('p', { class: 'person-name', text: nameOf(uid) }),
      friend && h('p', { class: 'fine', text: presenceLabel(uid) }),
      profile?.bio && h('p', { text: profile.bio })),
    h('div', { class: 'stack' },
      chat?.other !== uid && h('button', { class: 'btn primary wide', type: 'button', text: friend ? 'Envoyer un message' : 'Voir la conversation', onclick: () => { s.close(); openConversation(uid); } }),
      friend && h('button', { class: 'btn wide danger', type: 'button', text: 'Retirer de mes contacts', onclick: remove }),
      blocked
        ? h('button', { class: 'btn wide', type: 'button', text: 'Débloquer', onclick: async (e) => { if (await busy(e.currentTarget, () => unblock(uid))) s.close(); } })
        : h('button', { class: 'btn wide danger', type: 'button', text: 'Bloquer', onclick: blockIt })));
}

function openNewMessage() {
  const s = sheet('Nouveau message');
  const input = h('input', { type: 'search', placeholder: 'Rechercher un contact', 'aria-label': 'Rechercher un contact', autocomplete: 'off', autocapitalize: 'off' });
  const list = h('div', { class: 'list' });
  const draw = () => {
    const q = norm(input.value);
    const items = sortedFriends().filter((f) => norm(nameOf(f)).includes(q)).map((f) => contactItem(f, { onpick: () => s.close() }));
    if (!items.length) {
      items.push(S.friends.size
        ? emptyItem('new-search', 'Aucun résultat', 'Aucun contact ne porte ce nom.')
        : emptyItem('new', 'Aucun contact', 'Ajoute d\'abord quelqu\'un avec son code ami.', 'Ajouter un ami', () => { s.close(); openAdd(); }));
    }
    reconcile(list, items);
  };
  input.addEventListener('input', draw);
  s.body.append(input, list);
  draw();
}

// ═════════════ Conversation ═════════════

function openChat(cid) {
  if (chat?.cid === cid) return;
  closeChat();
  const other = cid.split('_').find((u) => u !== S.uid);
  chat = {
    cid,
    other,
    windows: new Map(), // écouteur → (id → message)
    msgs: new Map(), // union des fenêtres : id → message
    cursor: null, // plus ancien document chargé
    anchor: null, // date que la fenêtre « live » doit couvrir
    pages: 0,
    limit: PAGE,
    loaded: false, // premier résultat reçu
    done: false, // début de la conversation atteint
    loadingMore: false,
    pinned: true, // collé en bas
    newBelow: false,
    typing: false,
    typingTimer: null,
    typingAt: 0,
    lastId: null,
    firstId: null,
    marking: false,
  };
  // Visible avant tout : mesurer ou activer le champ de saisie l'exige.
  $('app').classList.add('in-chat');
  $('chat-none').hidden = true;
  $('chat-box').hidden = false;
  $('msgs').replaceChildren();
  $('msgs').vcNodes = null;
  $('input').value = S.drafts.get(cid) || '';
  onInput({ silent: true });

  listenLive();
  listen('chat:typing', ref.typing(cid, other), (snap) => {
    const t = snap.data({ serverTimestamps: 'estimate' });
    setOtherTyping(Boolean(t && t.on && serverNow() - millis(t.at) < 8000));
  });
  // Adresse d'une conversation qui n'existe pas : on revient à la liste.
  chat.missing = setTimeout(() => {
    if (S?.ready.convs && !S.convs.has(cid) && !S.friends.has(other)) {
      toast('Cette conversation n\'existe pas', 'error');
      location.replace('#messages');
    }
  }, 5000);

  markRead();
  if (wide.matches) $('input').focus();
}

function closeChat() {
  if (!chat) return;
  const draft = $('input').value;
  if (draft.trim()) S.drafts.set(chat.cid, draft);
  else S.drafts.delete(chat.cid);
  stopTyping();
  clearTimeout(chat.typingTimer);
  clearTimeout(chat.missing);
  stopPrefix('chat:');
  mediaWatcher.disconnect();
  mediaCache.clear();
  $('input').blur();
  $('app').classList.remove('in-chat');
  $('chat-box').hidden = true;
  $('chat-none').hidden = false;
  chat = null;
}

const canWrite = () => Boolean(chat && S.friends.has(chat.other));

// ── Chargement des messages ──

// La conversation affichée est l'union de fenêtres de messages, chacune tenue à
// jour par son propre écouteur : « live » (les plus récents) puis des pages plus
// anciennes. « anchor » est le plus ancien message que « live » doit couvrir, pour
// qu'aucun trou n'apparaisse entre deux fenêtres.

function listenLive() {
  const { cid } = chat;
  listen('chat:live', query(ref.messages(cid), orderBy('at', 'desc'), limit(chat.limit)), (snap) => {
    const { docs } = snap;
    const synced = !snap.metadata.fromCache;
    if (synced && !coversAnchor(docs)) {
      const known = chat.windows.get('live') || new Map();
      if (docs.some((d) => known.has(d.id))) {
        // De nouveaux messages ont poussé les anciens : on élargit la fenêtre.
        chat.limit += PAGE;
        listenLive();
        return;
      }
      // Longue absence, plus rien en commun : on repart des derniers messages.
      stopPrefix('chat:page');
      chat.windows.clear();
      chat.pages = 0;
      chat.done = false;
      chat.loadingMore = false;
      chat.anchor = null;
      chat.limit = PAGE;
      chat.pinned = true;
      listenLive();
      return;
    }
    keepWindow('live', docs);
    if (synced || docs.length) chat.loaded = true;
    if (synced && chat.pages === 0) {
      const sent = docs.filter((d) => d.data().at !== null);
      chat.cursor = sent[sent.length - 1] || null;
      chat.anchor = chat.anchor || (chat.cursor && millis(chat.cursor.data().at));
      chat.done = docs.length < chat.limit;
    }
    render();
  }, {
    meta: true,
    onError: (e) => { chat.loaded = true; chat.done = true; toast(explain(e), 'error'); render(); },
  });
}

function coversAnchor(docs) {
  if (chat.anchor === null || docs.length < chat.limit) return true;
  return millis(docs[docs.length - 1].data({ serverTimestamps: 'estimate' }).at) <= chat.anchor;
}

function loadOlder() {
  if (!chat || !chat.loaded || chat.done || chat.loadingMore || !chat.cursor) return;
  chat.loadingMore = true;
  chat.pages += 1;
  const key = `page${chat.pages}`;
  listen(`chat:${key}`, query(ref.messages(chat.cid), orderBy('at', 'desc'), startAfter(chat.cursor), limit(PAGE)), (snap) => {
    keepWindow(key, snap.docs);
    if (!snap.metadata.fromCache && key === `page${chat.pages}`) {
      if (snap.docs.length) chat.cursor = snap.docs[snap.docs.length - 1];
      chat.done = snap.docs.length < PAGE;
      chat.loadingMore = false;
    }
    render();
  }, { meta: true, onError: (e) => { chat.loadingMore = false; toast(explain(e), 'error'); } });
}

function keepWindow(key, docs) {
  chat.windows.set(key, new Map(docs.map((d) => [d.id, readMessage(d)])));
  chat.msgs = new Map();
  // « live » en dernier : c'est la version la plus fraîche en cas de recouvrement.
  for (const [k, w] of chat.windows) if (k !== 'live') for (const [id, m] of w) chat.msgs.set(id, m);
  for (const [id, m] of chat.windows.get('live') || []) chat.msgs.set(id, m);
}

function readMessage(d) {
  const raw = d.data();
  return {
    id: d.id,
    from: raw.from,
    kind: raw.kind,
    text: raw.text,
    w: raw.w,
    h: raw.h,
    deleted: raw.deleted,
    likes: Object.keys(raw.likes),
    pending: raw.at === null, // pas encore daté par le serveur
    time: millis(d.data({ serverTimestamps: 'estimate' }).at),
  };
}

// ── Accusés de lecture ──

function markRead() {
  if (!chat || chat.marking || document.visibilityState !== 'visible') return;
  const conv = S.convs.get(chat.cid);
  if (!conv || conv.unread === 0) return;
  const current = chat;
  current.marking = true;
  updateDoc(ref.conv(conv.cid), { [`unread.${S.uid}`]: 0, [`readAt.${S.uid}`]: serverTimestamp() })
    .then(() => { current.marking = false; markRead(); })
    .catch((e) => {
      console.warn('Lecture non enregistrée :', e.code || e);
      setTimeout(() => { current.marking = false; }, 10_000);
    });
}

// ── « En train d'écrire… » ──

function setOtherTyping(on) {
  const current = chat;
  clearTimeout(current.typingTimer);
  if (on) {
    current.typingTimer = setTimeout(() => {
      current.typing = false;
      if (chat === current) render();
    }, 6500);
  }
  if (current.typing !== on) { current.typing = on; render(); }
}

function sendTyping(on) {
  if (!navigator.onLine || !canWrite()) return;
  setDoc(ref.typing(chat.cid, S.uid), { on, at: serverTimestamp() })
    .catch((e) => console.warn('Frappe non envoyée :', e.code || e));
}

function stopTyping() {
  if (!chat || !chat.typingAt) return;
  chat.typingAt = 0;
  sendTyping(false);
}

function onInput({ silent = false } = {}) {
  const input = $('input');
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  const filled = input.value.trim().length > 0;
  $('btn-send').disabled = !filled;
  const left = MAX.text - input.value.length;
  $('counter').hidden = left > 200;
  $('counter').textContent = String(left);
  if (silent || !chat) return;
  if (!filled) stopTyping();
  else if (Date.now() - chat.typingAt > 4000) { chat.typingAt = Date.now(); sendTyping(true); }
}

// ── Envoi ──

/** Écrit le message et l'aperçu de la conversation d'un seul bloc. */
function commitMessage(cid, other, message, preview, media) {
  const mref = doc(ref.messages(cid));
  const batch = writeBatch(db);
  batch.set(mref, { from: S.uid, text: '', w: 0, h: 0, ...message, likes: {}, deleted: false, at: serverTimestamp() });
  if (media) {
    mediaCache.set(mref.id, `data:image/jpeg;base64,${media}`);
    batch.set(ref.media(cid, mref.id), { from: S.uid, data: media, at: serverTimestamp() });
  }
  batch.update(ref.conv(cid), {
    last: { id: mref.id, from: S.uid, kind: message.kind, text: preview, at: serverTimestamp() },
    [`unread.${other}`]: increment(1),
  });
  if (chat?.cid === cid) chat.pinned = true;
  return batch.commit();
}

function sendText() {
  const input = $('input');
  const text = input.value.trim();
  if (!text || !chat) return;
  if (!canWrite()) { toast('Vous n\'êtes plus en contact.', 'error'); return; }
  const { cid, other } = chat;
  const preview = text.replace(/\s+/g, ' ').slice(0, 100).replace(/[\uD800-\uDBFF]$/, '');
  commitMessage(cid, other, { kind: 'text', text }, preview).catch((e) => {
    console.error(e);
    toast(`Message non envoyé. ${explain(e)}`, 'error');
    // On rend le texte pour ne rien perdre.
    if (chat?.cid === cid && !$('input').value) { $('input').value = text; onInput({ silent: true }); }
  });
  input.value = '';
  S.drafts.delete(cid);
  stopTyping();
  onInput({ silent: true });
}

async function pickImage(file) {
  if (!chat || !canWrite()) return;
  const { cid, other } = chat;
  const button = $('btn-image');
  let image = null;
  await busy(button, async () => { image = await compressImage(file, [1280, 1024, 800, 640], MAX.image); });
  if (!image || !S) return;
  const s = sheet('Envoyer cette photo ?');
  const send = h('button', {
    class: 'btn primary wide',
    type: 'button',
    text: 'Envoyer',
    onclick: () => {
      s.close();
      commitMessage(cid, other, { kind: 'image', w: image.w, h: image.h }, 'Photo', image.data).catch((e) => {
        console.error(e);
        toast(`Photo non envoyée. ${explain(e)}`, 'error');
      });
    },
  });
  s.body.append(
    h('img', { class: 'send-preview', src: `data:image/jpeg;base64,${image.data}`, alt: 'Aperçu de la photo à envoyer' }),
    h('p', { class: 'fine', text: `${image.w} × ${image.h}, ${Math.round(image.data.length * 0.75 / 1024)} Ko après compression` }),
    h('div', { class: 'stack' }, send, h('button', { class: 'btn wide', type: 'button', text: 'Annuler', onclick: s.close })));
}

// ── Réaction et suppression ──

function toggleLike(id) {
  const m = chat?.msgs.get(id);
  if (!m || m.deleted || m.pending) return;
  if (!canWrite()) { toast('Vous n\'êtes plus en contact.', 'error'); return; }
  const on = !m.likes.includes(S.uid);
  if (on) popHeart(id);
  updateDoc(ref.message(chat.cid, id), { [`likes.${S.uid}`]: on ? true : deleteField() }).catch((e) => {
    console.error(e);
    toast(`Réaction non envoyée. ${explain(e)}`, 'error');
  });
}

function popHeart(id) {
  const bubble = $('msgs').vcNodes?.get(id)?.querySelector('.bubble');
  if (!bubble) return;
  const heart = h('span', { class: 'pop', 'aria-hidden': 'true', text: '❤️' });
  heart.addEventListener('animationend', () => heart.remove());
  setTimeout(() => heart.remove(), 1200);
  bubble.append(heart);
}

async function deleteMessage(cid, id) {
  requireOnline();
  await runTransaction(db, async (tx) => {
    const conv = await tx.get(ref.conv(cid));
    const msg = await tx.get(ref.message(cid, id));
    if (!msg.exists() || msg.data().deleted) return;
    tx.update(ref.message(cid, id), { deleted: true, text: '', likes: {}, w: 0, h: 0 });
    if (msg.data().kind === 'image') tx.delete(ref.media(cid, id));
    if (conv.data().last?.id === id) tx.update(ref.conv(cid), { 'last.kind': 'deleted', 'last.text': '' });
  });
}

function openMessageMenu(id) {
  const m = chat?.msgs.get(id);
  if (!m || m.deleted) return;
  const { cid } = chat;
  const liked = m.likes.includes(S.uid);
  const s = sheet('Message', { cls: 'small' });
  s.body.append(
    h('p', { class: 'fine', text: m.pending ? 'En cours d\'envoi' : `Envoyé ${fFull.format(m.time)}` }),
    h('div', { class: 'stack' },
      canWrite() && !m.pending && h('button', { class: 'btn wide', type: 'button', text: liked ? 'Retirer mon ❤️' : 'Réagir avec ❤️', onclick: () => { s.close(); toggleLike(id); } }),
      m.kind === 'text' && h('button', { class: 'btn wide', type: 'button', text: 'Copier le texte', onclick: async () => { await copyText(m.text, 'Message copié'); s.close(); } }),
      m.kind === 'image' && h('button', { class: 'btn wide', type: 'button', text: 'Voir la photo', onclick: () => { s.close(); openViewer(id); } }),
      m.from === S.uid && !m.pending && h('button', {
        class: 'btn wide danger',
        type: 'button',
        text: 'Supprimer pour tout le monde',
        onclick: async (e) => {
          const button = e.currentTarget;
          const sure = await ask({ title: 'Supprimer ce message ?', text: 'Il sera effacé pour vous deux. Cette action est définitive.', ok: 'Supprimer', danger: true });
          if (sure && await busy(button, () => deleteMessage(cid, id))) s.close();
        },
      })));
}

// ── Images reçues : chargées quand elles approchent de l'écran ──

const mediaCache = new Map(); // id du message → adresse data:

const mediaWatcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    mediaWatcher.unobserve(e.target);
    showMedia(e.target);
  }
}, { root: $('msgs'), rootMargin: '800px 0px' });

async function loadMedia(cid, id) {
  if (mediaCache.has(id)) return mediaCache.get(id);
  let snap = await getDocFromCache(ref.media(cid, id)).catch(() => null);
  if (!snap || !snap.exists()) snap = await getDoc(ref.media(cid, id));
  if (!snap.exists()) return '';
  const src = `data:image/jpeg;base64,${snap.data().data}`;
  if (chat?.cid === cid) mediaCache.set(id, src);
  return src;
}

async function showMedia(frame) {
  const { cid, mid } = frame.dataset;
  try {
    const src = await loadMedia(cid, mid);
    if (!src) throw new UserError('Photo indisponible');
    frame.replaceChildren(h('img', { src, alt: 'Photo', draggable: 'false' }));
  } catch (e) {
    if (!(e instanceof UserError)) console.warn('Photo non chargée :', e.code || e);
    frame.replaceChildren(h('button', {
      class: 'retry',
      type: 'button',
      text: 'Photo non chargée. Réessayer',
      onclick: () => { frame.replaceChildren(); showMedia(frame); },
    }));
  }
}

async function openViewer(id) {
  if (!chat) return;
  const { cid } = chat;
  const s = sheet('Photo', { cls: 'viewer' });
  try {
    const src = await loadMedia(cid, id);
    s.body.append(src ? h('img', { src, alt: 'Photo en grand' }) : h('p', { text: 'Cette photo n\'est plus disponible.' }));
  } catch (e) {
    s.body.append(h('p', { text: explain(e) }));
  }
}

// ── Rendu de la conversation ──

function renderChat() {
  const { other } = chat;
  const friend = S.friends.has(other);

  setAvatar($('chat-avatar'), other, 's', { dot: true });
  $('chat-name').textContent = nameOf(other);
  const status = !friend ? '' : chat.typing ? 'en train d\'écrire…' : presenceLabel(other);
  if ($('chat-status').textContent !== status) $('chat-status').textContent = status;
  $('chat-status').classList.toggle('on', friend && (chat.typing || isOnline(other)));

  const closed = S.ready.friends && !friend;
  $('composer').hidden = closed;
  $('chat-closed').hidden = !closed;
  if (closed) {
    const blocked = S.blocks.has(other);
    $('chat-closed-text').textContent = blocked
      ? 'Tu as bloqué cette personne.'
      : 'Vous n\'êtes plus en contact. Son code ami permet de reprendre la conversation.';
    $('chat-closed-btn').textContent = blocked ? 'Débloquer' : 'Saisir son code ami';
    $('chat-closed-btn').onclick = (e) => (blocked ? busy(e.currentTarget, () => unblock(other)) : openAdd());
  }
  renderMessages();
}

function sortedMessages() {
  // Les messages en cours d'envoi restent en bas, même si l'horloge retarde.
  return [...chat.msgs.values()].sort((a, b) => (Number(a.pending) - Number(b.pending)) || (a.time - b.time) || (a.id < b.id ? -1 : 1));
}

function renderMessages() {
  const box = $('msgs');
  const list = sortedMessages();
  const items = [];

  if (!chat.loaded) {
    items.push({ key: '~loading', sig: '', make: () => h('p', { class: 'loading', text: 'Chargement des messages…' }) });
  } else if (chat.done) {
    const since = S.friends.get(chat.other)?.since;
    items.push({
      key: '~intro',
      sig: `${avatarSig(chat.other)}|${since}|${list.length === 0}`,
      make: () => h('div', { class: 'intro' },
        avatar(chat.other, 'xl'),
        h('p', { class: 'person-name', text: nameOf(chat.other) }),
        since > 0 && h('p', { class: 'fine', text: `Amis depuis le ${fDateYear.format(since)}` }),
        list.length === 0 && canWrite() && h('p', { text: 'Écris le premier message.' })),
    });
  } else {
    items.push({ key: '~more', sig: '', make: () => h('p', { class: 'loading', text: 'Messages plus anciens…' }) });
  }

  const apart = (a, b) => !a || !b || b.time - a.time > GAP || new Date(a.time).toDateString() !== new Date(b.time).toDateString();
  list.forEach((m, i) => {
    const prev = list[i - 1];
    const next = list[i + 1];
    if (apart(prev, m)) {
      const label = stampLabel(m.time);
      items.push({ key: `t:${m.id}`, sig: label, make: () => h('p', { class: 'stamp', text: label }) });
    }
    const first = apart(prev, m) || prev.from !== m.from;
    const last = apart(m, next) || next.from !== m.from;
    items.push({
      key: m.id,
      sig: `${m.kind}|${m.deleted}`,
      make: () => messageEl(m),
      patch: (el) => patchMessage(el, m, first, last),
    });
  });

  const latest = list[list.length - 1];
  if (latest && latest.from === S.uid && !latest.deleted) {
    const seen = !latest.pending && (S.convs.get(chat.cid)?.seenByOther || 0) >= latest.time;
    const label = latest.pending ? 'Envoi…' : seen ? 'Vu' : 'Envoyé';
    items.push({ key: '~status', sig: label, make: () => h('p', { class: 'receipt', text: label }) });
  }
  if (chat.typing && canWrite()) {
    items.push({
      key: '~typing',
      sig: avatarSig(chat.other),
      make: () => h('div', { class: 'msg them first last' }, avatar(chat.other, 'xs'), h('div', { class: 'bubble typing', role: 'img', 'aria-label': `${nameOf(chat.other)} est en train d'écrire` }, h('i'), h('i'), h('i'))),
    });
  }

  // Défilement : on reste en bas si on y était, sinon la lecture ne bouge pas.
  const before = { height: box.scrollHeight, top: box.scrollTop };
  const prepended = chat.firstId !== null && list.length > 0 && list[0].id !== chat.firstId;
  if (latest && latest.id !== chat.lastId) {
    if (chat.lastId !== null && !chat.pinned && latest.from !== S.uid) chat.newBelow = true;
    chat.lastId = latest.id;
  }
  chat.firstId = list.length ? list[0].id : null;

  reconcile(box, items);

  if (chat.pinned) box.scrollTop = box.scrollHeight;
  else if (prepended) box.scrollTop = before.top + (box.scrollHeight - before.height);
  updateToBottom();
  if (box.scrollTop < 240) loadOlder(); // écran pas encore rempli, ou déjà tout en haut
}

function messageEl(m) {
  const mine = m.from === S.uid;
  let bubble;
  if (m.deleted) {
    bubble = h('div', { class: 'bubble gone', text: 'Message supprimé' });
  } else if (m.kind === 'image') {
    const frame = h('div', { class: 'photo', 'data-cid': chat.cid, 'data-mid': m.id });
    frame.style.aspectRatio = `${m.w} / ${m.h}`;
    frame.style.width = `${Math.round(Math.min(260, 340 * (m.w / m.h)))}px`;
    if (mediaCache.has(m.id)) frame.append(h('img', { src: mediaCache.get(m.id), alt: 'Photo', draggable: 'false' }));
    else mediaWatcher.observe(frame);
    bubble = h('div', { class: 'bubble image' }, frame);
  } else {
    bubble = h('div', { class: 'bubble' }, ...withLinks(m.text));
  }
  return h('div', { class: `msg ${mine ? 'me' : 'them'}`, 'data-id': m.id },
    h('span', { class: 'sr', text: mine ? 'Toi : ' : `${nameOf(m.from)} : ` }),
    !mine && h('span', { class: 'msg-av' }),
    h('div', { class: 'bubble-box' }, bubble, h('button', { class: 'likes', type: 'button', hidden: true })),
    !m.deleted && h('button', { class: 'msg-more', type: 'button', 'aria-label': 'Options du message' }, icon('dots')));
}

function patchMessage(el, m, first, last) {
  el.classList.toggle('first', first);
  el.classList.toggle('last', last);
  el.classList.toggle('pending', m.pending);
  el.classList.toggle('liked', m.likes.length > 0);
  const slot = el.querySelector('.msg-av');
  if (slot) {
    if (last) setAvatar(slot, m.from, 'xs');
    else if (slot.vcSig) { slot.vcSig = ''; slot.replaceChildren(); }
  }
  const likes = el.querySelector('.likes');
  likes.hidden = m.likes.length === 0;
  likes.textContent = m.likes.length > 1 ? `❤️ ${m.likes.length}` : '❤️';
  likes.setAttribute('aria-label', m.likes.includes(S.uid) ? 'Retirer mon cœur' : 'Ajouter un cœur');
}

/** Rend les adresses web cliquables sans jamais interpréter de HTML. */
function withLinks(text) {
  // « ? » ou « ! » ne passe pas seul à la ligne.
  const plain = (part) => part.replace(/ (?=[?!:;»])/g, '\u00a0');
  const out = [];
  let at = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = match[0].replace(/[.,;:!?)\]}»]+$/, '');
    if (url.length < 11) continue;
    out.push(plain(text.slice(at, match.index)), h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
    at = match.index + url.length;
  }
  out.push(plain(text.slice(at)));
  return out;
}

function updateToBottom() {
  const button = $('to-bottom');
  button.hidden = !chat || chat.pinned;
  const label = chat?.newBelow ? 'Nouveau message' : 'Aller en bas';
  if (button.vcSig !== label) {
    button.vcSig = label;
    button.setAttribute('aria-label', label);
    button.replaceChildren(icon('down'), ...(chat?.newBelow ? [label] : []));
  }
}

function scrollToEnd() {
  if (!chat) return;
  chat.pinned = true;
  chat.newBelow = false;
  $('msgs').scrollTop = $('msgs').scrollHeight;
  updateToBottom();
}

// ── Gestes : double-appui = ❤️, appui long = options, appui sur une photo = agrandir ──

function setupGestures() {
  const box = $('msgs');
  let press = null;
  let tap = null;
  const messageAt = (target) => target.closest?.('.bubble')?.closest('.msg')?.dataset.id;
  const cancel = () => { if (press) clearTimeout(press.timer); press = null; };

  box.addEventListener('pointerdown', (e) => {
    cancel();
    const id = messageAt(e.target);
    if (!id || e.button !== 0 || e.target.closest('button')) return;
    press = { id, x: e.clientX, y: e.clientY, timer: null };
    if (e.pointerType !== 'mouse') {
      press.timer = setTimeout(() => { press = null; tap = null; openMessageMenu(id); }, 480);
    }
  });
  box.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancel();
  });
  box.addEventListener('pointercancel', cancel);
  box.addEventListener('scroll', cancel, { passive: true });
  box.addEventListener('pointerup', (e) => {
    if (!press) return;
    const { id } = press;
    cancel();
    const now = Date.now();
    if (tap && tap.id === id && now - tap.at < 320) {
      clearTimeout(tap.timer);
      tap = null;
      toggleLike(id);
      return;
    }
    const photo = e.target.closest('.photo') && !e.target.closest('button');
    tap = { id, at: now, timer: photo ? setTimeout(() => { tap = null; openViewer(id); }, 330) : null };
  });
  box.addEventListener('contextmenu', (e) => {
    const id = messageAt(e.target);
    if (!id || e.target.closest('a')) return;
    e.preventDefault();
    if (e.pointerType !== 'touch' && !openSheets.size) openMessageMenu(id);
  });
  box.addEventListener('click', (e) => {
    const id = e.target.closest('.msg')?.dataset.id;
    if (!id) return;
    if (e.target.closest('.msg-more')) openMessageMenu(id);
    else if (e.target.closest('.likes')) toggleLike(id);
  });
}

// ═════════════ Images : lecture, compression, recadrage ═════════════

async function readImage(file) {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name)) {
    throw new UserError('Ce fichier n\'est pas une image.');
  }
  if (file.size > MAX.file) throw new UserError('Cette image est trop lourde : 30 Mo au maximum.');
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new UserError('Ce format d\'image n\'est pas lisible ici. Essaie avec un JPEG ou un PNG.'));
      img.src = url;
    });
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { img, free: () => URL.revokeObjectURL(url) };
}

function toJpeg(img, area, w, hgt, quality) {
  const canvas = h('canvas', { width: w, height: hgt });
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff'; // fond des images transparentes
  g.fillRect(0, 0, w, hgt);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, area.x, area.y, area.w, area.h, 0, 0, w, hgt);
  const url = canvas.toDataURL('image/jpeg', quality);
  canvas.width = 0; // libère la mémoire tout de suite sur iPhone
  return url.slice(url.indexOf(',') + 1);
}

/** Réduit la taille puis la qualité jusqu'à passer sous la limite. */
async function compressImage(file, sizes, max) {
  const { img, free } = await readImage(file);
  try {
    const { naturalWidth: iw, naturalHeight: ih } = img;
    if (!iw || !ih) throw new UserError('Cette image est vide ou abîmée.');
    for (const size of sizes) {
      const k = Math.min(1, size / Math.max(iw, ih));
      const w = Math.max(1, Math.round(iw * k));
      const hgt = Math.max(1, Math.round(ih * k));
      for (const quality of [0.82, 0.7, 0.56]) {
        const data = toJpeg(img, { x: 0, y: 0, w: iw, h: ih }, w, hgt, quality);
        if (data.length <= max) return { data, w, h: hgt };
      }
    }
    throw new UserError('Cette image reste trop lourde même compressée. Choisis-en une autre ou recadre-la.');
  } finally {
    free();
  }
}

async function openCropper(file) {
  let source;
  try {
    source = await readImage(file);
  } catch (e) {
    toast(explain(e), 'error');
    return;
  }
  const { img, free } = source;
  const s = sheet('Recadrer la photo', { onClose: free });
  img.alt = '';
  img.draggable = false;
  const stage = h('div', { class: 'crop' }, img, h('div', { class: 'crop-ring' }));
  const zoom = h('input', { type: 'range', min: 1, max: 4, step: 0.01, value: 1, 'aria-label': 'Zoom' });
  const save = h('button', { class: 'btn primary wide', type: 'button', text: 'Utiliser cette photo' });
  s.body.append(stage, zoom, h('p', { class: 'fine', text: 'Glisse la photo pour la placer, écarte deux doigts pour zoomer.' }), save);

  const side = stage.clientWidth;
  const { naturalWidth: iw, naturalHeight: ih } = img;
  const base = side / Math.min(iw, ih);
  const view = { k: 1, x: (side - iw * base) / 2, y: (side - ih * base) / 2 };

  const draw = () => {
    const w = iw * base * view.k;
    const hgt = ih * base * view.k;
    view.x = Math.min(0, Math.max(side - w, view.x));
    view.y = Math.min(0, Math.max(side - hgt, view.y));
    img.style.width = `${w}px`;
    img.style.height = `${hgt}px`;
    img.style.transform = `translate(${view.x}px, ${view.y}px)`;
  };
  const zoomTo = (k, cx = side / 2, cy = side / 2) => {
    const next = Math.min(4, Math.max(1, k));
    const ratio = next / view.k;
    view.x = cx - (cx - view.x) * ratio;
    view.y = cy - (cy - view.y) * ratio;
    view.k = next;
    zoom.value = String(next);
    draw();
  };
  zoom.addEventListener('input', () => zoomTo(Number(zoom.value)));

  const fingers = new Map();
  let spread = 0;
  const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  stage.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) spread = gap();
  });
  stage.addEventListener('pointermove', (e) => {
    const last = fingers.get(e.pointerId);
    if (!last) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) {
      view.x += e.clientX - last.x;
      view.y += e.clientY - last.y;
      draw();
    } else if (fingers.size === 2 && spread > 0) {
      const [a, b] = [...fingers.values()];
      const box = stage.getBoundingClientRect();
      const now = gap();
      zoomTo(view.k * (now / spread), (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
      spread = now;
    }
  });
  const lift = (e) => { fingers.delete(e.pointerId); };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomTo(view.k * (e.deltaY < 0 ? 1.08 : 0.92)); }, { passive: false });
  draw();

  save.addEventListener('click', async () => {
    const ok = await busy(save, async () => {
      requireOnline();
      const scale = base * view.k;
      const area = { x: -view.x / scale, y: -view.y / scale, w: side / scale, h: side / scale };
      let data = '';
      for (const quality of [0.85, 0.75, 0.6, 0.45]) {
        data = toJpeg(img, area, 512, 512, quality);
        if (data.length <= MAX.photo) break;
      }
      if (data.length > MAX.photo) throw new UserError('Cette photo reste trop lourde. Choisis-en une autre.');
      const v = Math.max(Date.now(), (S.people.get(S.uid)?.photoV || 0) + 1);
      const batch = writeBatch(db);
      batch.set(ref.photo(S.uid), { data, v, updatedAt: serverTimestamp() });
      batch.update(ref.user(S.uid), { photoV: v, updatedAt: serverTimestamp() });
      await batch.commit();
    });
    if (ok) { s.close(); toast('Photo de profil enregistrée'); }
  });
}

// ═════════════ Interface fixe ═════════════

/** iPhone : le clavier recouvre la page sans la redimensionner. On suit la zone visible. */
function setupViewport() {
  const vv = window.visualViewport;
  const css = document.documentElement.style;
  const fit = () => {
    if (vv && vv.scale > 1.01) return; // zoom volontaire : on ne touche à rien
    const height = vv ? vv.height : window.innerHeight;
    if (height < 80) return; // onglet en arrière-plan : une hauteur nulle viderait l'écran
    const top = vv ? Math.max(0, vv.offsetTop) : 0;
    const keyboard = Math.max(0, window.innerHeight - height - top);
    css.setProperty('--vh', `${height}px`);
    css.setProperty('--top', `${top}px`);
    css.setProperty('--kb', `${keyboard}px`);
    document.documentElement.classList.toggle('kb', keyboard > 120);
  };
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }
  window.addEventListener('resize', fit);
  window.addEventListener('pageshow', fit);
  document.addEventListener('visibilitychange', fit);
  fit();
}

function setupStaticUi() {
  // Icônes
  $('btn-new').append(icon('compose'));
  $('btn-add').append(icon('addUser'));
  document.querySelector('.search-icon').append(icon('search'));
  document.querySelector('.photo-badge').append(icon('camera'));
  $('chat-back').append(icon('back'));
  $('chat-info').append(icon('dots'));
  $('btn-image').append(icon('image'));
  $('btn-send').append(icon('send'));
  for (const [id, name] of [['btn-copy', 'copy'], ['btn-share', 'share'], ['btn-regen', 'refresh']]) $(id).querySelector('span').append(icon(name));
  for (const a of document.querySelectorAll('.tabs a')) {
    a.querySelector('.tab-icon').append(icon({ messages: 'chat', contacts: 'people', profil: 'user' }[a.dataset.tab]));
    // Changer d'onglet n'empile pas d'historique : « retour » reste prévisible.
    a.addEventListener('click', (e) => { e.preventDefault(); location.replace(a.getAttribute('href')); });
  }

  $('btn-login').addEventListener('click', login);
  $('login-window').addEventListener('click', () => loginWithWindow($('login-window')));
  $('fatal-logout').addEventListener('click', leave);
  $('btn-logout').addEventListener('click', logout);
  $('btn-new').addEventListener('click', openNewMessage);
  $('btn-add').addEventListener('click', () => openAdd());
  $('search').addEventListener('input', render);
  $('btn-edit').addEventListener('click', openEditProfile);
  $('btn-photo').addEventListener('click', openPhotoMenu);
  $('btn-copy').addEventListener('click', () => copyText(S.code, 'Code copié'));
  $('btn-share').addEventListener('click', shareCode);
  $('btn-regen').addEventListener('click', regenerateCode);
  $('btn-blocked').addEventListener('click', openBlocked);

  $('file-photo').addEventListener('change', (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file && S) openCropper(file);
  });
  $('file-image').addEventListener('change', (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file && S) pickImage(file);
  });

  $('chat-back').addEventListener('click', leaveChat);
  $('chat-who').addEventListener('click', () => chat && openPerson(chat.other));
  $('chat-info').addEventListener('click', () => chat && openPerson(chat.other));
  $('btn-image').addEventListener('click', () => $('file-image').click());
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); sendText(); });
  // Garder le clavier ouvert quand on touche le bouton d'envoi.
  $('btn-send').addEventListener('pointerdown', (e) => e.preventDefault());
  $('input').addEventListener('input', () => onInput());
  $('input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    sendText();
  });

  const box = $('msgs');
  box.addEventListener('scroll', () => {
    if (!chat) return;
    chat.pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (chat.pinned) chat.newBelow = false;
    updateToBottom();
    if (box.scrollTop < 240) loadOlder();
  }, { passive: true });
  // Clavier qui s'ouvre, rotation : on garde le dernier message visible.
  new ResizeObserver(() => { if (chat?.pinned) box.scrollTop = box.scrollHeight; }).observe(box);
  $('to-bottom').addEventListener('click', scrollToEnd);
  setupGestures();

  $('offline').hidden = navigator.onLine;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch((e) => console.warn('Service worker non installé :', e));
}

try {
  start();
  window.vibeReady = true; // le filet de sécurité de index.html s'arrête ici
} catch (e) {
  console.error(e);
  window.vibeFail('VibeChat n\'a pas pu démarrer. Recharge la page. Si ça continue, vide les données de ce site dans les réglages de Safari.');
}
