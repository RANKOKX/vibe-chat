// VibeChat : application. Aucune donnée locale inventée : tout vient de
// Firebase Auth et de Firestore, en temps réel. Le contenu des utilisateurs est
// toujours inséré avec textContent, jamais avec innerHTML.

import {
  auth, db, isConfigured, googleClientId, googleWindow,
  GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, updateCurrentUser,
  collection, doc, getDoc, getDocs, getDocFromCache, getDocFromServer, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  serverTimestamp, increment, deleteField, terminate, clearIndexedDbPersistence,
  waitForPendingWrites,
} from './firebase.js';
import { createDrive } from './drive.js';

const VERSION = '2.0.1';

const MAX = {
  name: 40,
  bio: 150,
  text: 2000,
  photo: 200_000, // caractères base64 d'une photo de profil (même limite dans les règles)
  image: 500_000, // caractères base64 d'une image envoyée (même limite dans les règles)
  file: 30 * 1024 * 1024, // fichier choisi, avant compression
  voiceBytes: 9_000_000, // poids d'un vocal
  group: 9, // personnes dans un groupe, moi compris (même limite dans les règles)
  photos: 10, // photos envoyées d'un coup
  docs: 5, // fichiers joints envoyés d'un coup
  pins: 3, // conversations épinglées (même limite dans les règles)
};
const PAGE = 40; // messages chargés à la fois
const HEARTBEAT = 60_000; // battement de présence
const ONLINE_FOR = 150_000; // au-delà, l'ami est considéré comme parti
const INSIDE_FOR = 150_000; // chat éphémère : sans nouvelles depuis ce délai, la personne est partie
const GAP = 20 * 60_000; // écart qui fait apparaître un horodatage
const EDIT_FOR = 15 * 60_000; // délai pour modifier un message (même limite dans les règles)
const DAY = 86_400_000;
const HOUR = 3_600_000;
const LIVES = [1, 5, 10, 16, 20, 24, 168]; // durée de vie des messages, en heures : jamais sans fin (mêmes valeurs dans les règles)
const LIFE_MAX = 168;
// Réglages de l'administrateur (settings/app). Sans réglage, ces valeurs : les mêmes que dans les règles.
const DEFAULT_CONF = {
  ttl: LIFE_MAX,
  ttls: LIVES,
  fileMax: 5, // Mo par fichier joint
  voiceMax: 120, // secondes par vocal
  blocked: ['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'vbs', 'ps1', 'jar', 'apk', 'app', 'dmg', 'pkg'],
  files: true,
  calls: true,
  groups: true,
  signups: true,
  notice: '',
};
const QUICK = ['❤️', '😂', '😮', '😢', '😡', '👍']; // réactions proposées d'abord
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
  mic: 'M12 3.500a3 3 0 0 0-3 3V11a3 3 0 0 0 6 0V6.500a3 3 0 0 0-3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21',
  micOff: 'M9 9.500V11a3 3 0 0 0 4.800 2.400M15 10.500v-4a3 3 0 0 0-5.700-1.300M5.500 11a6.500 6.500 0 0 0 10.300 5.300M18.500 11c0 .9-.2 1.800-.5 2.600M12 17.500V21M4 3.500l16 17',
  trash: 'M4.500 6.500h15M9.500 6V4.500A1.500 1.500 0 0 1 11 3h2a1.500 1.500 0 0 1 1.500 1.500V6M6.500 6.500l.8 12A2 2 0 0 0 9.300 20.500h5.400a2 2 0 0 0 2-2l.8-12M10 10.500v6M14 10.500v6',
  play: 'M8 5.500v13l10.500-6.500z',
  pause: 'M8.500 5.500v13M15.500 5.500v13',
  reply: 'M9.500 6L4 11.500 9.500 17M4.500 11.500H14a6 6 0 0 1 6 6v1',
  phone: 'M6.500 3.500h2.600l1.500 4.300-2 1.500a12 12 0 0 0 6.100 6.100l1.500-2 4.300 1.500v2.600a2.500 2.500 0 0 1-2.700 2.500A16 16 0 0 1 4 6.200a2.500 2.500 0 0 1 2.500-2.700z',
  video: 'M5.500 6.500h8A2.500 2.500 0 0 1 16 9v6a2.500 2.500 0 0 1-2.500 2.500h-8A2.500 2.500 0 0 1 3 15V9a2.500 2.500 0 0 1 2.500-2.500zM16 10.700l5-3v8.600l-5-3',
  videoOff: 'M10 6.500h3.500A2.500 2.500 0 0 1 16 9v3.500M16 10.700l5-3v8.600l-3-1.800M15.400 16.600a2.500 2.500 0 0 1-1.900.9h-8A2.500 2.500 0 0 1 3 15V9a2.500 2.500 0 0 1 2.300-2.500M4 3.500l16 17',
  pin: 'M12 16v5M8 3.500h8M9 3.500v5.500l-3 4v2.500h12V13l-3-4V3.500',
  bell: 'M12 4a5.500 5.500 0 0 0-5.500 5.500c0 5-2 6.500-2 6.500h15s-2-1.500-2-6.500A5.500 5.500 0 0 0 12 4zM10 19.500a2.200 2.200 0 0 0 4 0',
  bellOff: 'M8.200 5.500A5.500 5.500 0 0 1 17.500 9.500c0 1.800.300 3.200.700 4.200M6.500 9.500c0 5-2 6.500-2 6.500H16M10 19.500a2.200 2.200 0 0 0 4 0M4 3.500l16 17',
  pencil: 'M4 20l.900-4L15.700 5.200a2 2 0 0 1 2.900 0l.200.200a2 2 0 0 1 0 2.900L8 19.100 4 20zM13.700 7.300l3 3',
  forward: 'M14.500 6l5.500 5.500-5.500 5.500M19.500 11.500H10a6 6 0 0 0-6 6v1',
  heart: 'M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7.200a4.300 4.300 0 0 1 7.500 2.600C19.500 15.400 12 20 12 20z',
  smile: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM8.500 14s1.200 2 3.500 2 3.500-2 3.500-2M9.200 9.800v.400M14.800 9.800v.400',
  save: 'M12 4v11M7.500 10.500L12 15l4.500-4.500M5 19.500h14',
  once: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM10.500 9.600l1.900-1.200v7.200',
  palette: 'M12 3.500a8.500 8.500 0 0 0 0 17c1.500 0 2-1 1.600-2-.600-1.600.400-2.500 1.900-2.500H17a3.500 3.500 0 0 0 3.500-3.600C20.300 7 16.600 3.500 12 3.500zM8 11.500v.200M11 7.700v.200M15.500 8.700v.200',
  plus: 'M12 5v14M5 12h14',
  clip: 'M19.500 11.500l-7.400 7.400a4.600 4.600 0 0 1-6.500-6.500l7.800-7.800a3.100 3.100 0 0 1 4.400 4.400l-7.700 7.700a1.500 1.500 0 0 1-2.200-2.200l6.900-6.900',
  file: 'M13.500 3.500H7.500A2 2 0 0 0 5.500 5.500v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.500zM13.500 3.500v5h5M9 13h6M9 16.500h4',
  shrink: 'M6 9.500l6 6 6-6',
  flip: 'M4 9.500A2.500 2.500 0 0 1 6.500 7h1.300l1.400-2h5.600l1.400 2h1.300A2.500 2.500 0 0 1 20 9.500v7a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 16.500zM15.200 12.500a3.300 3.300 0 0 0-6-1M8.800 13.500a3.300 3.300 0 0 0 6 1M9 9.700v1.900h1.900M15 16.300v-1.900h-1.900',
  pip: 'M10.500 18.500H6A2.500 2.500 0 0 1 3.500 16V8A2.500 2.500 0 0 1 6 5.500h12A2.500 2.500 0 0 1 20.500 8v2.500M14 13.500h5.500a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H14a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z',
  fit: 'M4 9V5.500A1.500 1.500 0 0 1 5.500 4H9M15 4h3.500A1.500 1.500 0 0 1 20 5.500V9M20 15v3.500a1.500 1.500 0 0 1-1.500 1.500H15M9 20H5.500A1.500 1.500 0 0 1 4 18.500V15',
  screen: 'M5.500 5h13A1.500 1.500 0 0 1 20 6.500v8a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 14.500v-8A1.500 1.500 0 0 1 5.500 5zM8.500 19.500h7M12 13.500V8M9.700 10L12 7.700l2.300 2.300',
  timer: 'M12 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 10.500V14l2.200 1.500M9.500 3h5M12 3v4',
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

/** « Vu », puis « Vu il y a 5 min », puis « Vu à 14:32 ». */
function seenLabel(ms) {
  const min = Math.floor((serverNow() - ms) / 60_000);
  if (min < 1) return 'Vu';
  if (min < 60) return `Vu il y a ${min} min`;
  const d = dayDiff(ms);
  if (d <= 0) return `Vu à ${fTime.format(ms)}`;
  return d === 1 ? 'Vu hier' : `Vu le ${dateLabel(ms)}`;
}

/** Heure courte dans la liste des conversations. */
function shortLabel(ms) {
  const d = dayDiff(ms);
  if (d <= 0) return fTime.format(ms);
  if (d === 1) return 'Hier';
  if (d < 7) return fmt({ weekday: 'short' }).format(ms);
  return dateLabel(ms);
}

/** Vide si l'un des deux masque son statut d'activité. */
function presenceLabel(uid) {
  const p = S.presence.get(uid);
  if (!p || !p.lastSeen || !S.prefs.online) return '';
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
  return Boolean(p && S.prefs.online && p.online && serverNow() - p.lastSeen < ONLINE_FOR);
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
  const dialogs = document.querySelectorAll('dialog[open]:not(.mini)');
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

/** Affiche un <dialog> modal : fermeture par Échap ou en touchant le fond. */
function modal(el, onClose) {
  const api = { el, close: () => { if (el.open) el.close(); } };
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

/** Feuille modale : glisse depuis le bas sur mobile, centrée sur grand écran. */
function sheet(title, { cls = '', onClose } = {}) {
  const body = h('div', { class: 'sheet-body' });
  const el = h('dialog', { class: `sheet ${cls}`, 'aria-label': title });
  const shut = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close'));
  el.append(h('div', { class: 'sheet-in' }, h('div', { class: 'sheet-head' }, h('h2', { text: title }), shut), body));
  const api = modal(el, onClose);
  shut.addEventListener('click', api.close);
  return { ...api, body };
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
    const host = document.querySelector('dialog[open]:not(.mini)') || document.body;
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
let calls = null; // module d'appels, chargé à part
let push = null; // module de notifications, chargé à part
let admin = null; // panneau d'administration, chargé pour l'administrateur seulement
let extras = null; // visionneuse, emojis, transfert, thèmes… chargés à part
let sessionId = 0;
let splashTimer = null;

function showScreen(name) {
  if (name !== 'splash') clearTimeout(splashTimer);
  for (const id of ['splash', 'login', 'drive', 'fatal', 'app']) $(id).hidden = id !== name;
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

// ── Google Drive obligatoire ──
// Rien de VibeChat ne s'ouvre tant que le serveur n'a pas vérifié le Drive auprès de
// Google : ni conversation, ni profil, ni appel. Ce n'est pas qu'un écran : sans cette
// vérification, firestore.rules refuse aussi toute lecture et toute écriture.

const drive = createDrive({ UserError, idToken: () => auth.currentUser.getIdToken(), me: () => auth?.currentUser?.uid });
let driveUser = null; // compte pour lequel l'écran Drive est affiché
let driveBusy = false;
let driveAway = false; // parti chez Google

/** « error » vide : vérification en cours. */
function showDrive(user, error = null) {
  driveUser = user;
  driveBusy = !error;
  const act = Boolean(error?.needsUser);
  $('drive-wait').hidden = Boolean(error);
  $('drive-wait-text').textContent = 'Vérification de ton Google Drive…';
  $('drive-why').hidden = !act;
  $('drive-error').hidden = !error || error.code === 'connect';
  $('drive-error').textContent = error && error.code !== 'connect' ? explain(error) : '';
  $('drive-connect').hidden = !act;
  $('drive-retry').hidden = !error || act;
  $('drive-who').textContent = user.email ? `Compte : ${user.email}` : '';
  showScreen('drive');
}

async function connectDrive() {
  if (driveBusy) return;
  const user = driveUser;
  showDrive(user);
  $('drive-wait-text').textContent = 'Ouverture de Google…';
  try {
    driveAway = true;
    await drive.begin();
  } catch (e) {
    driveAway = false;
    if (e.code === 'banned' || e.code === 'waiting') closeDoor(user, e.code);
    else showDrive(user, asDriveError(e));
  }
}

const asDriveError = (e) => {
  if (e instanceof drive.DriveError) return e;
  console.error(e);
  return new drive.DriveError('serveur');
};

/** Le Drive n'est plus valable en cours de route : tout se ferme, sauf l'écran Drive. */
function dropSession(error) {
  const user = auth.currentUser;
  if (!S || !user) return;
  if (calls) calls.hangUp();
  endSession();
  showDrive(user, error);
}

/** Renouvelle l'accès avant qu'il expire. Une panne passagère ne ferme rien tant qu'il est valable. */
async function keepDrive() {
  if (!S || drive.left() > 600_000) return;
  const id = sessionId;
  try { await drive.verify(); } catch (e) {
    if (id !== sessionId) return;
    if (e.code === 'banned' || e.code === 'waiting') return; // suivi par watchBar
    const error = asDriveError(e);
    if (!error.passing) dropSession(error);
    else if (drive.left() <= 0 && !calls?.active()) dropSession(error);
  }
}
setInterval(keepDrive, 60_000);
// Revenu de Google sans rechargement (bouton retour, feuille fermée sur iPhone).
function backFromGoogle() {
  if (S || !driveUser || $('drive').hidden || !driveAway || document.visibilityState !== 'visible') return;
  driveAway = false;
  startSession(driveUser);
}
document.addEventListener('visibilitychange', () => setTimeout(backFromGoogle, 400));
window.addEventListener('pageshow', (e) => { if (e.persisted) backFromGoogle(); });
// Réseau revenu : on repart tout seul.
window.addEventListener('online', () => { if (!$('drive').hidden && !$('drive-retry').hidden) startSession(driveUser); });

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

/** « notice » : message à afficher sur l'écran de connexion, après rechargement. */
async function leave(notice = '') {
  if (calls) calls.hangUp();
  if (S) closeChat(); // un chat éphémère doit savoir que je suis parti
  showSplash('Déconnexion…');
  if (S) await Promise.race([beat(false), wait(1500)]);
  // Le compte suivant sur cet appareil ne doit pas recevoir mes notifications.
  if (push) await Promise.race([push.suspend().catch((e) => console.warn('Désabonnement :', e.code || e)), wait(3000)]);
  setBadge(0);
  await Promise.race([waitForPendingWrites(db).catch(() => {}), wait(2500)]);
  endSession();
  await drive.forget();
  outbox.clear();
  for (const key of [DRAFTS, 'vibechat-emojis']) try { localStorage.removeItem(key); } catch { /* stockage bloqué */ }
  rememberSession(false);
  try {
    await signOut(auth);
    // On efface aussi la copie locale des messages (utile sur un appareil partagé).
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (e) {
    console.warn('Nettoyage après déconnexion :', e.code || e);
  }
  if (notice) try { sessionStorage.setItem(NOTICE, notice); } catch { /* stockage bloqué */ }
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
      const notice = takeNotice();
      if (notice) loginError(notice);
      else if (isIos) reportInterrupted();
      else reportRedirect(redirect);
    }
  });
  loadCalls();
  loadPush();
  loadExtras();
  if (window.vibeReturn) {
    finishDirect(window.vibeReturn);
    window.vibeReturn = null;
  }
}

// ═════════════ Session ═════════════

// Une conversation à deux s'appelle « uidA_uidB », un groupe « g-{identifiant} ».
const isGroup = (cid) => cid.startsWith('g-');
const root = (cid) => (isGroup(cid) ? ['groups', cid.slice(2)] : ['conversations', cid]);
const otherOf = (cid) => (isGroup(cid) ? null : cid.split('_').find((u) => u !== S.uid));

const ref = {
  user: (uid) => doc(db, 'users', uid),
  account: (uid) => doc(db, 'users', uid, 'private', 'account'),
  prefs: (uid) => doc(db, 'users', uid, 'private', 'prefs'),
  friend: (uid, fid) => doc(db, 'users', uid, 'friends', fid),
  block: (uid, bid) => doc(db, 'users', uid, 'blocks', bid),
  photo: (uid) => doc(db, 'photos', uid),
  code: (code) => doc(db, 'codes', code),
  presence: (uid) => doc(db, 'presence', uid),
  conv: (cid) => doc(db, ...root(cid)),
  messages: (cid) => collection(db, ...root(cid), 'messages'),
  message: (cid, mid) => doc(db, ...root(cid), 'messages', mid),
  photosOf: (cid) => query(collection(db, ...root(cid), 'messages'), where('kind', '==', 'image'), limit(300)),
  media: (cid, mid) => doc(db, ...root(cid), 'media', mid),
  chunk: (cid, mid, i) => doc(db, ...root(cid), 'chunks', `${mid}_${i}`),
  typing: (cid, uid) => doc(db, ...root(cid), 'typing', uid),
  typers: (cid) => collection(db, ...root(cid), 'typing'),
  call: (cid, id) => doc(db, ...root(cid), 'calls', id),
  pushes: (uid) => query(collection(db, 'users', uid, 'push'), limit(10)),
  push: (uid, dev) => doc(db, 'users', uid, 'push', dev),
  groupPushes: (cid) => collection(db, ...root(cid), 'push'),
  groupPush: (cid, id) => doc(db, ...root(cid), 'push', id),
  // Administration (voir admin.js et firestore.rules)
  bar: (uid) => doc(db, 'barred', uid),
  bars: () => collection(db, 'barred'),
  approval: () => doc(db, 'settings', 'approval'),
  adminProof: () => doc(db, 'settings', 'admin'),
  conf: () => doc(db, 'settings', 'app'),
  drive: (uid) => doc(db, 'drives', uid),
  drives: () => collection(db, 'drives'),
  log: (id) => (id ? doc(db, 'adminLog', id) : doc(collection(db, 'adminLog'))),
  logs: (n) => query(collection(db, 'adminLog'), orderBy('at', 'desc'), limit(n)),
  accounts: (n) => query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(n)),
  presences: () => collection(db, 'presence'),
};

async function startSession(user) {
  if (S && S.uid === user.uid) return;
  endSession();
  const id = ++sessionId;
  showDrive(user);
  // Retour de Google : s'il y a eu un refus, on l'explique avant de redemander.
  const back = window.vibeDrive;
  window.vibeDrive = '';
  if (back && back !== 'ok') { showDrive(user, new drive.DriveError(back)); return; }
  try {
    await drive.verify();
  } catch (e) {
    if (id !== sessionId) return;
    if (e.code === 'banned' || e.code === 'waiting') closeDoor(user, e.code);
    else showDrive(user, asDriveError(e));
    return;
  }
  if (id !== sessionId) return;
  showSplash('Chargement…');

  let bar = '';
  try {
    const profile = ensureProfile(user);
    profile.catch(() => {}); // relu juste après
    // Le serveur refuse tout à un compte banni : ici, on évite surtout un écran d'erreur obscur.
    bar = await Promise.race([barOf(user.uid), wait(4000).then(() => '')]);
    if (!bar) bar = await within(20_000, profile);
  } catch (e) {
    if (id !== sessionId) return;
    bar = e.code === 'permission-denied' ? await barOf(user.uid) : '';
    if (id !== sessionId) return;
    if (bar) { closeDoor(user, bar); return; }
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
  if (bar) { closeDoor(user, bar); return; }
  try {
    openSession(user);
  } catch (e) {
    console.error(e);
    showFatal('L\'app n\'a pas pu s\'ouvrir', 'Ta connexion a réussi, mais l\'affichage a échoué. Recharge la page.',
      { retry: () => location.reload(), canLogout: true });
  }
}

// ── Accès : compte banni, ou nouveau compte en attente ──

/** 'banned', 'waiting', ou '' si l'accès est libre. */
async function barOf(uid) {
  if (!navigator.onLine) return '';
  try {
    const d = await getDocFromServer(ref.bar(uid));
    return d.exists() ? d.data().state : '';
  } catch { return ''; } // réseau coupé, ou règles d'une version précédente
}

/** Suit l'état du compte : une décision de l'administrateur s'applique aussitôt. */
function watchBar(uid, onChange) {
  listen('bar', ref.bar(uid), (snap) => {
    if (snap.metadata.fromCache) return; // une copie locale peut être périmée
    onChange(snap.exists() ? snap.data().state : '');
  }, { meta: true, onError: () => {} });
}

function closeDoor(user, bar) {
  if (bar === 'closed') {
    showFatal('Inscriptions fermées', 'L\'administrateur de VibeChat n\'accepte pas de nouveau compte pour le moment.', { retry: () => startSession(user), canLogout: true });
    return;
  }
  if (bar !== 'waiting') { expel(); return; }
  showFatal('Compte en attente', 'Ton inscription est bien reçue. L\'administrateur de VibeChat doit encore l\'accepter : cette page s\'ouvrira toute seule.', { canLogout: true });
  watchBar(user.uid, (state) => {
    if (state === 'waiting') return;
    if (state) expel();
    else startSession(user);
  });
}

const NOTICE = 'vibechat-notice';

let expelling = false;

/** Compte banni : on ferme tout, on efface la copie locale, et on l'explique. */
async function expel() {
  if (expelling) return;
  expelling = true;
  await leave('Ce compte a été bloqué par l\'administrateur de VibeChat.');
}

function takeNotice() {
  try {
    const text = sessionStorage.getItem(NOTICE) || '';
    sessionStorage.removeItem(NOTICE);
    return text;
  } catch { return ''; }
}

function openSession(user) {
  S = {
    uid: user.uid,
    code: '',
    tab: 'messages',
    friends: new Map(), // uid → { since }
    blocks: new Set(),
    pairs: new Map(), // conversations à deux
    groups: new Map(), // groupes
    convs: new Map(), // les deux réunis : cid → conversation
    people: new Map(), // uid → profil public (null si le compte n'existe plus)
    presence: new Map(), // uid → { online, lastSeen }
    drafts: readDrafts(user.uid), // cid → texte commencé
    typing: new Map(), // cid → quelqu'un écrit, jusqu'à cette heure
    filter: 'all', // liste des messages : tous, non lus ou groupes
    prefs: { pins: [], marks: [], online: true, read: true },
    ready: { friends: false, convs: false, groups: false, prefs: false },
    conf: { ...DEFAULT_CONF }, // réglages de l'administrateur
    oldRules: false, // vrai si les règles Firestore publiées sont d'une version précédente
  };

  lives.clear();
  clearUploads();

  const failed = (e) => toast(explain(e), 'error');

  watchBar(S.uid, (state) => { if (state) expel(); });
  // Le serveur a constaté que Google ne reconnaît plus l'autorisation : on ferme aussitôt.
  listen('drive', ref.drive(S.uid), (snap) => {
    if (!snap.metadata.fromCache && snap.data()?.ok !== true) dropSession(new drive.DriveError('revoked'));
  }, { meta: true, onError: () => {} });
  drive.tidy().catch((e) => console.warn('Ménage du Drive remis à plus tard :', e.code || e));
  listen('conf', ref.conf(), (snap) => {
    S.conf = { ...DEFAULT_CONF, ...snap.data() };
    $('notice').hidden = !S.conf.notice;
    $('notice').textContent = S.conf.notice;
    render();
  }, { onError: (e) => console.warn('Réglages généraux illisibles :', e.code || e) });
  loadAdmin(S.uid);

  listen('account', ref.account(S.uid), (snap) => {
    S.code = snap.exists() ? snap.data().code : '';
    render();
  }, { onError: failed });

  // La présence attend les préférences : un statut masqué ne doit pas s'afficher un instant.
  const begin = () => { if (!S.ready.prefs) { S.ready.prefs = true; startPresence(); } };
  listen('prefs', ref.prefs(S.uid), (snap) => {
    S.prefs = { pins: [], marks: [], online: true, read: true, ...snap.data() };
    begin();
    render();
  }, { onError: begin });

  listen('friends', collection(db, 'users', S.uid, 'friends'), (snap) => {
    const before = S.friends;
    S.friends = new Map(snap.docs.map((d) => [d.id, { since: millis(d.data({ serverTimestamps: 'estimate' }).since) }]));
    // Quelqu'un n'est plus mon ami : il ne doit plus connaître mon adresse de notification.
    if (push && [...before.keys()].some((f) => !S.friends.has(f))) push.renew();
    S.ready.friends = true;
    if (calls) calls.sync(S.pairs); // arrivés après les conversations : un appel peut déjà sonner
    syncPeople();
    syncTyping();
    render();
  }, { onError: failed });

  listen('blocks', collection(db, 'users', S.uid, 'blocks'), (snap) => {
    S.blocks = new Set(snap.docs.map((d) => d.id));
    syncPeople();
    render();
  }, { onError: failed });

  // Tri fait ici plutôt que dans la requête : aucun index composite à créer.
  const merge = () => {
    S.convs = new Map([...S.pairs, ...S.groups]);
    syncPeople();
    syncTyping();
    markRead();
    stayInside();
    sweepEphemeral();
    sweepExpired();
    if (calls) calls.sync(S.pairs);
    if (push && S.ready.convs) push.watch(S.convs);
    render();
  };

  listen('convs', query(collection(db, 'conversations'), where('members', 'array-contains', S.uid)), (snap) => {
    S.pairs = new Map(snap.docs.map((d) => [d.id, readConv(d)]));
    S.ready.convs = true;
    merge();
  }, { onError: failed });

  listen('groups', query(collection(db, 'groups'), where('members', 'array-contains', S.uid)), (snap) => {
    S.groups = new Map(snap.docs.map((d) => [`g-${d.id}`, readGroup(d)]));
    const gone = chat?.group && !snap.metadata.fromCache && !S.groups.has(chat.cid) && chat.wasIn;
    if (chat?.group && S.groups.has(chat.cid)) chat.wasIn = true;
    if (!snap.metadata.fromCache) S.ready.groups = true;
    merge();
    if (push && S.ready.groups) push.syncGroups([...S.groups.keys()]);
    if (gone) { toast('Tu ne fais plus partie de ce groupe'); leaveChat(); }
  }, {
    // Anciennes règles encore en ligne : tout le reste de l'app fonctionne.
    onError: (e) => { S.oldRules = e.code === 'permission-denied'; },
  });

  syncPeople();
  if (push) push.resume();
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
  $('notice').hidden = true;
  $('call-bar').hidden = true;
  admin = null;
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
    otherUnread: c.unread[other] || 0,
    seenByOther: millis(c.readAt[other]),
    // Conversation vidée : elle garde à peu près sa place dans la liste.
    sortAt: last ? last.at : Math.max(millis(c.createdAt), millis(c.readAt[S.uid])),
    ttl: c.ttl || LIFE_MAX,
    eph: c.eph?.on ? { by: c.eph.by, at: millis(c.eph.at) } : null,
    inside: Object.fromEntries(Object.entries(c.inside || {}).map(([u, t]) => [u, millis(t)])),
    call: c.call ? { ...c.call, at: millis(c.call.at), beat: millis(c.call.beat) } : null,
    theme: c.theme || '',
    nick: c.nick || {},
    mute: c.mute || {},
  };
}

function readGroup(d) {
  const g = d.data({ serverTimestamps: 'estimate' });
  const last = g.last ? { ...g.last, at: millis(g.last.at) } : null;
  const readAt = Object.fromEntries(Object.entries(g.readAt).map(([u, t]) => [u, millis(t)]));
  // Lecture en cours d'envoi : l'heure locale peut retarder sur celle du serveur, on ne compare pas.
  if (d.data().readAt[S.uid] === null) readAt[S.uid] = Infinity;
  return {
    cid: `g-${d.id}`,
    group: true,
    other: null,
    name: g.name,
    members: g.members,
    admin: g.admin,
    last,
    readAt,
    unread: last && last.from !== S.uid && last.at > (readAt[S.uid] || 0) ? 1 : 0,
    ttl: g.ttl || LIFE_MAX,
    theme: g.theme || '',
    nick: {},
    mute: g.mute || {},
    sortAt: last ? last.at : millis(g.createdAt),
  };
}

/** Suit le profil des personnes utiles, et la présence des amis seulement. */
function syncPeople() {
  const wanted = new Set([S.uid, ...S.friends.keys(), ...S.blocks, ...[...S.convs.values()].flatMap((c) => (c.group ? c.members : c.other))]);
  for (const uid of wanted) {
    if (!subs.has(`user:${uid}`)) {
      listen(`user:${uid}`, ref.user(uid), (snap) => {
        S.people.set(uid, snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : null);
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

/** « écrit… » dans la liste : suivi des 8 conversations les plus récentes seulement. */
function syncTyping() {
  const top = [...S.pairs.values()].filter((c) => c.last && S.friends.has(c.other)).sort((a, b) => b.sortAt - a.sortAt).slice(0, 8);
  for (const { cid, other } of top) {
    if (subs.has(`typ:${cid}`)) continue;
    listen(`typ:${cid}`, ref.typing(cid, other), (d) => {
      const on = isWriting(d);
      if (on === S.typing.has(cid)) return;
      if (on) {
        S.typing.set(cid, true);
        setTimeout(() => { if (S?.typing.delete(cid)) render(); }, 6500);
      } else S.typing.delete(cid);
      render();
    });
  }
  const kept = new Set(top.map((c) => `typ:${c.cid}`));
  for (const key of [...subs.keys()]) if (key.startsWith('typ:') && !kept.has(key)) stop(key);
}

// ── Préférences : épingles, non-lus gardés, confidentialité ──

const NEED_RULES = 'Cette fonction attend la publication des nouvelles règles Firestore dans la console Firebase.';

/** Une fonction récente refusée par le serveur : les règles publiées sont plus anciennes. */
const newRules = (promise) => promise.catch((e) => { throw e.code === 'permission-denied' ? new UserError(NEED_RULES) : e; });

/** Enregistre sans attendre : l'écran change tout de suite, et revient en cas de refus. */
function savePrefs(change) {
  const before = S.prefs;
  const { pins, marks, online, read } = { ...before, ...change };
  S.prefs = { pins, marks, online, read };
  render();
  newRules(setDoc(ref.prefs(S.uid), { pins, marks, online, read, updatedAt: serverTimestamp() })).catch((e) => {
    if (!S) return;
    S.prefs = before;
    render();
    toast(explain(e), 'error');
  });
}

const DRAFTS = 'vibechat-drafts';

function readDrafts(uid) {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFTS) || 'null');
    return new Map(d?.uid === uid ? d.items : []);
  } catch { return new Map(); }
}

function keepDrafts() {
  try { localStorage.setItem(DRAFTS, JSON.stringify({ uid: S.uid, items: [...S.drafts] })); } catch { /* stockage bloqué */ }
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
    return createProfile(user);
  }
  // La photo Google a pu changer depuis la dernière visite.
  const profile = await getDoc(ref.user(user.uid));
  const photoURL = googlePhoto(user);
  if (profile.exists() && photoURL && profile.data().photoURL !== photoURL && navigator.onLine) {
    updateDoc(ref.user(user.uid), { photoURL, updatedAt: serverTimestamp() })
      .catch((e) => console.warn('Photo Google non actualisée :', e.code || e));
  }
  return '';
}

/** Renvoie 'waiting' si le compte créé doit attendre un accord, 'closed' si les inscriptions sont fermées. */
async function createProfile(user) {
  const approval = await getDoc(ref.approval()).then((d) => d.exists(), () => false);
  const isAdmin = await provesAdmin();
  const waits = approval && !isAdmin;
  const open = await getDoc(ref.conf()).then((d) => d.data()?.signups !== false, () => true);
  if (!open && !isAdmin) return 'closed';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newCode();
    const done = await runTransaction(db, async (tx) => {
      const mine = await tx.get(ref.account(user.uid));
      if (mine.exists()) return 'known'; // déjà créé dans un autre onglet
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
      if (waits) {
        tx.set(ref.bar(user.uid), { state: 'waiting', at: serverTimestamp() });
        tx.update(ref.drive(user.uid), { barred: true });
      }
      return 'new';
    });
    if (done) return waits && done === 'new' ? 'waiting' : '';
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
let wantOnline = false;
let clockKnown = false;

async function beat(online) {
  wantOnline = online;
  if (!S || !navigator.onLine || (beating && online)) return;
  const mine = ref.presence(S.uid);
  if (!S.prefs.online) {
    // Statut masqué : le document est retiré une fois, puis plus rien n'est écrit.
    if (!S.hidden) { S.hidden = true; deleteDoc(mine).catch((e) => { console.warn('Présence non retirée :', e.code || e); }); }
    return;
  }
  S.hidden = false;
  beating = true;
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
    // Revenue pendant l'envoi de « hors ligne » : on le signale aussitôt.
    if (wantOnline && !online) beat(true);
  }
}

function startPresence() {
  stopPresence();
  if (document.visibilityState !== 'visible' || !S.ready.prefs) return;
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
    keepDrive();
    markRead();
    stayInside(true);
    render();
  } else {
    stopPresence();
    stopTyping();
    pauseVoice();
    beat(false);
  }
});
window.addEventListener('pagehide', () => {
  if (!S) return;
  if (chat) leaveInside(chat.cid);
  beat(false);
});
window.addEventListener('offline', () => { $('offline').hidden = false; });
window.addEventListener('online', () => {
  $('offline').hidden = true;
  if (S && document.visibilityState === 'visible') startPresence();
});
// « Vu il y a 5 min » vieillit même quand rien ne change en base.
setInterval(() => {
  if (!S || document.visibilityState !== 'visible') return;
  sweepEphemeral();
  sweepExpired();
  if (calls) calls.sync(S.pairs); // un appel en cours ailleurs peut s'être éteint
  render();
}, 30_000);

// ═════════════ Navigation (adresse #…) ═════════════

function route() {
  if (!S) return;
  let hash = location.hash.slice(1);
  try { hash = decodeURIComponent(hash); } catch { hash = ''; }
  const slash = hash.indexOf('/');
  const page = slash < 0 ? hash : hash.slice(0, slash);
  const arg = slash < 0 ? '' : hash.slice(slash + 1);
  const pair = arg.split('_');

  if (page === 'c' && (/^g-[A-Za-z0-9]{1,40}$/.test(arg)
    || (pair.length === 2 && pair.includes(S.uid) && pair[0] < pair[1]))) {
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
  const going = S.pairs.get($('call-bar').dataset.cid);
  if (going) $('call-bar-text').textContent = `Appel en cours avec ${titleOf(going)}`;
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
  for (const c of S.convs.values()) if (!S.blocks.has(c.other) && !c.mute[S.uid]) unread += c.unread || Number(isMarked(c));
  $('badge').hidden = unread === 0;
  $('badge').textContent = unread > 99 ? '99+' : String(unread);
  $('badge').setAttribute('aria-label', `${unread} ${plural(unread, 'message non lu', 'messages non lus')}`);
  document.title = unread ? `(${unread}) VibeChat` : 'VibeChat';
  setBadge(unread);
  const waiting = admin ? admin.waiting() : 0;
  $('badge-admin').hidden = waiting === 0;
  $('badge-admin').textContent = String(waiting);
  $('badge-admin').setAttribute('aria-label', `${waiting} ${plural(waiting, 'compte en attente', 'comptes en attente')}`);
}

/** Pastille sur l'icône de l'app installée. */
let badgeShown = -1;
function setBadge(n) {
  if (n === badgeShown || !navigator.setAppBadge) return;
  badgeShown = n;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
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

const titleOf = (c) => (c.group ? c.name : c.nick[c.other] || nameOf(c.other));
const isMarked = (c) => S.prefs.marks.includes(c.cid);
const isPinned = (c) => S.prefs.pins.includes(c.cid);
/** Nom d'une personne dans la conversation ouverte : son surnom s'il y en a un. */
const nameHere = (uid) => S.convs.get(chat?.cid)?.nick[uid] || nameOf(uid);
const firstName = (uid) => nameOf(uid).split(/\s+/)[0];

/** Avatar d'une conversation : la personne, ou deux membres pour un groupe. */
function convAvatar(c, size, opts) {
  if (!c.group) return avatar(c.other, size, opts);
  const two = c.members.filter((u) => u !== S.uid).slice(0, 2);
  return h('span', { class: `av ${size} duo`, 'aria-hidden': 'true' }, two.map((u) => avatar(u, 'duo-in')));
}

const convAvatarSig = (c, dot) => (c.group ? c.members.slice(0, 3).map((u) => avatarSig(u)).join('+') : avatarSig(c.other, dot));

function previewOf(c) {
  if (!c.last || isOver(c.last.at, c)) return c.eph ? 'Chat éphémère : aucun message' : 'Aucun message : écris le premier';
  const text = { image: 'Photo', audio: 'Message vocal', file: `Fichier : ${c.last.text}`, deleted: 'Message supprimé' }[c.last.kind] || c.last.text;
  if (c.last.from === S.uid) return `Toi : ${text}`;
  return c.group ? `${firstName(c.last.from)} : ${text}` : text;
}

/** Deuxième ligne d'une conversation : frappe en cours, brouillon, ou dernier message. */
function lineOf(c) {
  if (S.typing.has(c.cid)) return { cls: 'now', text: 'écrit…' };
  const draft = chat?.cid !== c.cid && S.drafts.get(c.cid);
  if (draft) return { cls: 'draft', text: draft.replace(/\s+/g, ' ').slice(0, 100) };
  return { cls: '', text: previewOf(c) };
}

function conversationItem(c) {
  const label = shortLabel(c.sortAt);
  const active = chat?.cid === c.cid;
  const line = lineOf(c);
  const muted = Boolean(c.mute[S.uid]);
  const fresh = c.unread > 0 || isMarked(c);
  return {
    key: c.cid,
    sig: [convAvatarSig(c, true), titleOf(c), line.cls, line.text, label, c.unread, fresh, active, Boolean(c.eph), muted, isPinned(c)].join('|'),
    make: () => h('a', { class: `row${fresh ? ' unread' : ''}${active ? ' active' : ''}`, href: `#c/${c.cid}`, draggable: 'false' },
      convAvatar(c, 'm', { dot: true }),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-name' }, titleOf(c), isPinned(c) && icon('pin'), muted && icon('bellOff'), c.eph && icon('timer')),
        h('span', { class: 'row-sub' },
          h('span', { class: `row-preview ${line.cls}` }, line.cls === 'draft' && h('b', { text: 'Brouillon : ' }), line.text),
          h('span', { class: 'row-time', text: label }))),
      fresh && (c.group || !c.unread
        ? h('b', { class: `badge point${muted ? ' quiet' : ''}`, 'aria-label': 'Messages non lus' })
        : h('b', { class: `badge${muted ? ' quiet' : ''}`, 'aria-label': `${c.unread} ${plural(c.unread, 'non lu', 'non lus')}`, text: c.unread > 99 ? '99+' : String(c.unread) }))),
  };
}

// ── Notes : une phrase en haut des messages, pendant 24 heures ──

function noteOf(uid) {
  const p = S.people.get(uid);
  const at = millis(p?.noteAt);
  return p?.note && serverNow() - at < DAY ? { text: p.note, at } : null;
}

function renderNotes(show) {
  const box = $('notes');
  box.hidden = !show || !extras || S.friends.size === 0;
  if (box.hidden) return;
  const friends = [...S.friends.keys()].map((uid) => ({ uid, note: noteOf(uid) })).filter((x) => x.note).sort((a, b) => b.note.at - a.note.at);
  const mine = noteOf(S.uid);
  const item = (uid, text, name, onclick) => ({
    key: uid,
    sig: `${avatarSig(uid, true)}|${text}|${name}`,
    make: () => h('button', { class: `note${text ? '' : ' add'}`, type: 'button', onclick }, h('span', { class: 'note-text', text: text || 'Ta note…' }), avatar(uid, 'n', { dot: uid !== S.uid }), h('span', { class: 'note-name', text: name })),
  });
  reconcile(box, [
    item(S.uid, mine?.text || '', 'Ta note', () => extras.openMyNote(noteOf(S.uid)?.text || '')),
    ...friends.map(({ uid, note }) => item(uid, note.text, firstName(uid), () => { const now = noteOf(uid); if (now) extras.openFriendNote(uid, now); })),
  ]);
}

// ── Options d'une conversation (appui long, ou clic droit) ──

function togglePin(cid) {
  const { pins } = S.prefs;
  if (pins.includes(cid)) { savePrefs({ pins: pins.filter((x) => x !== cid) }); return; }
  const alive = pins.filter((x) => S.convs.has(x));
  if (alive.length >= MAX.pins) { toast(`${MAX.pins} conversations épinglées au plus`, 'error'); return; }
  savePrefs({ pins: [cid, ...alive] });
}

async function toggleMute(button, cid) {
  const muted = Boolean(S.convs.get(cid)?.mute[S.uid]);
  const ok = await busy(button, () => { requireOnline(); return newRules(updateDoc(ref.conv(cid), { [`mute.${S.uid}`]: muted ? deleteField() : true })); });
  if (ok) toast(muted ? 'Notifications réactivées' : 'Conversation en sourdine');
  return ok;
}

function openRowMenu(cid) {
  const c = S.convs.get(cid);
  if (!c) return;
  if (navigator.vibrate) navigator.vibrate(10);
  const s = sheet(titleOf(c), { cls: 'small' });
  const muted = Boolean(c.mute[S.uid]);
  const fresh = c.unread > 0 || isMarked(c);
  s.body.append(h('div', { class: 'menu-list' },
    menuRow('pin', isPinned(c) ? 'Désépingler' : 'Épingler', () => { s.close(); togglePin(cid); }),
    menuRow(muted ? 'bell' : 'bellOff', muted ? 'Réactiver les notifications' : 'Mettre en sourdine', async (e) => { if (await toggleMute(e.currentTarget, cid)) s.close(); }),
    !c.unread && menuRow('chat', fresh ? 'Marquer comme lu' : 'Marquer comme non lu', () => {
      s.close();
      const { marks } = S.prefs;
      savePrefs({ marks: fresh ? marks.filter((x) => x !== cid) : [...marks.filter((x) => S.convs.has(x)), cid].slice(-100) });
    })));
}

function menuRow(name, label, onclick, { value = '', danger = false } = {}) {
  return h('button', { class: danger ? 'danger' : '', type: 'button', onclick }, icon(name), h('span', { text: label }), value && h('span', { class: 'fine', text: value }));
}

function setupRows() {
  const box = $('conv-list');
  let hold = null;
  let skip = false; // le relâchement d'un appui long n'ouvre pas la conversation
  const cidAt = (t) => t.closest?.('a.row')?.getAttribute('href')?.match(/^#c\/(.+)$/)?.[1];
  const drop = () => { if (hold) clearTimeout(hold.timer); hold = null; };
  box.addEventListener('pointerdown', (e) => {
    drop();
    skip = false;
    const cid = cidAt(e.target);
    if (!cid || e.pointerType === 'mouse' || !S?.convs.has(cid)) return;
    hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { hold = null; skip = true; openRowMenu(cid); }, 480) };
  });
  box.addEventListener('pointermove', (e) => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) drop(); });
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, drop);
  $('view-messages').addEventListener('scroll', drop, { passive: true });
  box.addEventListener('click', (e) => { if (skip) { skip = false; e.preventDefault(); e.stopPropagation(); } }, true);
  box.addEventListener('contextmenu', (e) => {
    const cid = cidAt(e.target);
    if (!cid || !S?.convs.has(cid)) return;
    e.preventDefault();
    if (e.pointerType !== 'touch' && !openSheets.size) openRowMenu(cid);
  });
}

function renderConversations() {
  const box = $('conv-list');
  if (!S.ready.convs) { reconcile(box, skeleton(6)); return; }

  const q = norm($('search').value);
  const all = [...S.convs.values()].filter((c) => !S.blocks.has(c.other))
    .sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || b.sortAt - a.sortAt);
  const kept = { all: () => true, unread: (c) => c.unread > 0 || isMarked(c), groups: (c) => c.group };
  const found = all.filter(q ? (c) => norm(titleOf(c)).includes(q) || norm(c.last?.text).includes(q) : kept[S.filter]);
  const items = found.map(conversationItem);
  $('filters').hidden = Boolean(q) || all.length < 2;
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.filter === S.filter));
  renderNotes(!q);

  if (q) {
    const listed = new Set(found.map((c) => c.other));
    items.push(...sortedFriends().filter((f) => !listed.has(f) && norm(nameOf(f)).includes(q)).map((f) => contactItem(f)));
    if (!items.length) items.push(emptyItem('search', 'Aucun résultat', `Aucune conversation ni aucun contact ne correspond à « ${$('search').value.trim()} ».`));
  } else if (!items.length && all.length) {
    items.push(S.filter === 'unread' ? emptyItem('unread', 'Tout est lu', 'Aucun message ne t\'attend.') : emptyItem('groups', 'Aucun groupe', 'Rassemble plusieurs contacts dans une même conversation.', 'Nouveau groupe', openNewGroup));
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

  const waiting = admin ? admin.waiting() : 0;
  $('btn-admin').hidden = !admin;
  $('btn-admin').textContent = waiting ? `Administration (${waiting} en attente)` : 'Administration';

  for (const [id, key] of [['f-online', 'online'], ['f-read', 'read']]) $(id).checked = S.prefs[key];

  const notif = push?.state();
  $('notif').hidden = !notif;
  if (notif) {
    $('notif-text').textContent = notif.text;
    if (!$('f-notif').classList.contains('busy')) { $('f-notif').checked = notif.on; $('f-notif').disabled = notif.locked; }
  }

  const space = drive.space();
  const used = space && (space.limit ? `${gigas(space.usage)} utilisés sur ${gigas(space.limit)} (Drive, Gmail et Photos réunis).` : `${gigas(space.usage)} utilisés.`);
  $('drive-text').textContent = `Connecté. Tes photos, vocaux et fichiers y sont rangés, chiffrés. ${used || ''}`;

  $('btn-blocked').hidden = S.blocks.size === 0;
  $('btn-blocked').textContent = `${plural(S.blocks.size, 'Personne bloquée', 'Personnes bloquées')} (${S.blocks.size})`;
}

const gigas = (bytes) => `${(bytes / 1_073_741_824).toFixed(1).replace('.', ',')} Go`;

async function unlinkDrive(button) {
  const sure = await ask({
    title: 'Déconnecter ton Google Drive ?',
    text: 'VibeChat se fermera jusqu\'à ce que tu le reconnectes, et les médias que tu as envoyés ne pourront plus être ouverts par les autres. Les fichiers chiffrés restent dans le dossier « VibeChat » de ton Drive : tu peux l\'effacer toi-même.',
    ok: 'Déconnecter',
    danger: true,
  });
  if (sure && await busy(button, () => drive.disconnect()) && S) dropSession(new drive.DriveError('connect'));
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
      const conf = await tx.get(ref.conf());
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
          ttl: conf.data()?.ttl || LIFE_MAX,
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
  const s = sheet(S.blocks.has(uid) ? 'Personne bloquée' : friend ? 'Contact' : 'Profil');
  s.body.append(
    h('div', { class: 'person' },
      avatar(uid, 'l', { dot: friend }),
      h('p', { class: 'person-name', text: nameOf(uid) }),
      friend && h('p', { class: 'fine', text: presenceLabel(uid) }),
      profile?.bio && h('p', { text: profile.bio })),
    h('div', { class: 'stack' },
      chat?.other !== uid && h('button', { class: 'btn primary wide', type: 'button', text: friend ? 'Envoyer un message' : 'Voir la conversation', onclick: () => { s.close(); openConversation(uid); } }),
      personActions(uid, s)));
}

/** Retirer, bloquer ou débloquer : dans la fiche et dans les paramètres. */
function personActions(uid, s) {
  const friend = S.friends.has(uid);
  const blocked = S.blocks.has(uid);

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

  return [
    friend && h('button', { class: 'btn wide danger', type: 'button', text: 'Retirer de mes contacts', onclick: remove }),
    blocked
      ? h('button', { class: 'btn wide', type: 'button', text: 'Débloquer', onclick: async (e) => { if (await busy(e.currentTarget, () => unblock(uid))) s.close(); } })
      : h('button', { class: 'btn wide danger', type: 'button', text: 'Bloquer', onclick: blockIt }),
  ];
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
  s.body.append(
    S.friends.size > 0 && S.conf.groups && h('button', { class: 'btn wide', type: 'button', onclick: () => { s.close(); openNewGroup(); } }, icon('people'), 'Nouveau groupe'),
    input,
    list,
  );
  draw();
}

/** Une fonction récente a besoin des règles Firestore de la même version. */
function requireNewRules() {
  if (S.oldRules) throw new UserError(NEED_RULES);
}

// ═════════════ Paramètres de la conversation ═════════════

/** Boutons ronds et réglages communs aux conversations à deux et aux groupes. */
function settingsTools(cid, s) {
  const c = S.convs.get(cid);
  if (!c) return [];
  const quick = (name, label, onclick) => h('button', { type: 'button', onclick }, h('span', {}, icon(name)), h('b', { text: label }));
  const paint = (button, name, label) => { button.firstChild.replaceChildren(icon(name)); button.lastChild.textContent = label; };
  const muted = () => Boolean(S.convs.get(cid)?.mute[S.uid]);
  const bell = (m) => (m ? ['bellOff', 'Réactiver'] : ['bell', 'Sourdine']);
  const pin = () => (isPinned(c) ? 'Désépingler' : 'Épingler');
  return [
    h('div', { class: 'quick' },
      extras && quick('search', 'Rechercher', () => { s.close(); extras.openSearch(); }),
      quick(...bell(muted()), async (e) => { const b = e.currentTarget; const was = muted(); if (await toggleMute(b, cid)) paint(b, ...bell(!was)); }),
      quick('pin', pin(), (e) => { const b = e.currentTarget; togglePin(cid); paint(b, 'pin', pin()); })),
    extras && h('div', { class: 'menu-list' },
      menuRow('palette', 'Thème', () => { s.close(); extras.openThemes(cid); }, { value: extras.themeName(c.theme) }),
      !c.group && menuRow('pencil', 'Surnoms', () => { s.close(); extras.openNicknames(cid); }),
      menuRow('image', 'Photos partagées', () => { s.close(); extras.openGallery(cid); })),
  ];
}

function openSettings() {
  if (!chat) return;
  if (chat.group) { openGroupSettings(chat.cid); return; }
  const { cid, other } = chat;
  const s = sheet('Paramètres de la conversation');
  const on = Boolean(S.convs.get(cid)?.eph);
  const box = h('input', { type: 'checkbox', role: 'switch', id: 'f-eph', disabled: !S.friends.has(other) });
  box.checked = on;
  box.addEventListener('change', async () => {
    const wanted = box.checked;
    if (wanted && !await ask({
      title: 'Activer le chat éphémère ?',
      text: 'Dès que vous aurez tous les deux lu puis quitté la conversation, tous les messages, photos, vocaux et fichiers seront supprimés pour vous deux, y compris ceux déjà envoyés. C\'est définitif.',
      ok: 'Activer',
      danger: true,
    })) { box.checked = false; return; }
    const ok = await busy(box, async () => {
      requireOnline();
      requireNewRules();
      await updateDoc(ref.conv(cid), { eph: { on: wanted, by: S.uid, at: serverTimestamp() } });
    });
    if (!ok) box.checked = !wanted;
    else toast(wanted ? 'Chat éphémère activé' : 'Chat éphémère désactivé');
  });
  const bio = S.people.get(other)?.bio;
  s.body.append(
    h('div', { class: 'person' },
      avatar(other, 'l', { dot: true }),
      h('p', { class: 'person-name', text: nameHere(other) }),
      nameHere(other) !== nameOf(other) && h('p', { class: 'fine', text: nameOf(other) }),
      S.friends.has(other) && h('p', { class: 'fine', text: presenceLabel(other) }),
      bio && h('p', { text: bio })),
    ...settingsTools(cid, s).filter(Boolean),
    lifeSetting(cid, S.friends.has(other)),
    h('label', { class: 'switch', for: 'f-eph' },
      h('span', {},
        h('strong', { text: 'Chat éphémère' }),
        h('span', { class: 'fine', text: 'Tout s\'efface quand vous avez tous les deux quitté la conversation. Un message pas encore lu est gardé jusqu\'à sa lecture.' })),
      box),
    h('div', { class: 'stack' }, personActions(other, s)));
}

// ── Durée de vie des messages ──
// Chaque conversation a la sienne, de 1 heure à 7 jours, jamais sans fin. Un message
// expiré disparaît aussitôt de l'écran. Le plan gratuit n'a pas de serveur : c'est la
// première app ouverte par un membre qui l'efface vraiment de la base.

const lifeLabel = (hours) => (hours === LIFE_MAX ? '7 jours' : `${hours} h`);

/** Un contenu daté de « at » a-t-il dépassé la durée de vie de la conversation ? */
const isOver = (at, c) => at > 0 && serverNow() >= at + (c?.ttl || LIFE_MAX) * HOUR;

/** Curseur à crans : enregistré quand on le relâche. */
function lifeSetting(cid, allowed) {
  const now = () => S.convs.get(cid)?.ttl || LIFE_MAX;
  // Seulement les durées permises par l'administrateur, plus celle en cours.
  const steps = LIVES.filter((x) => S.conf.ttls.includes(x) || x === now());
  const range = h('input', { type: 'range', id: 'f-life', min: 0, max: Math.max(1, steps.length - 1), step: 1, disabled: !allowed || steps.length < 2 });
  const value = h('output', { for: 'f-life' });
  const show = () => {
    const label = lifeLabel(steps[range.value] || steps[0]);
    value.textContent = label;
    range.setAttribute('aria-valuetext', label);
  };
  const reset = () => { range.value = String(Math.max(0, steps.indexOf(now()))); show(); };
  reset();
  range.addEventListener('input', show);
  range.addEventListener('change', async () => {
    const wanted = steps[range.value];
    if (!wanted || wanted === now()) return;
    if (wanted < now() && !await ask({
      title: `Garder les messages ${lifeLabel(wanted)} ?`,
      text: `Tout ce qui a plus de ${lifeLabel(wanted)} dans cette conversation sera supprimé maintenant, pour tout le monde : messages, photos, vocaux et fichiers, même non lus. C'est définitif.`,
      ok: 'Supprimer et appliquer',
      danger: true,
    })) { reset(); return; }
    const ok = await busy(range, async () => {
      requireOnline();
      await newRules(updateDoc(ref.conv(cid), { ttl: wanted }));
    });
    if (ok) toast(`Les messages sont gardés ${lifeLabel(wanted)}`);
    else reset();
  });
  return h('div', { class: 'life' },
    h('div', { class: 'life-head' }, h('label', { for: 'f-life', text: 'Durée de vie des messages' }), value),
    range,
    h('div', { class: 'life-steps', 'aria-hidden': 'true' }, steps.map((x) => h('span', { text: x === LIFE_MAX ? '7 j' : `${x} h` }))),
    h('p', { class: 'fine', text: `${allowed ? '' : isGroup(cid) ? 'Seul l\'administrateur du groupe peut la changer. ' : ''}Passé ce délai, messages, photos, vocaux et fichiers sont supprimés pour tout le monde, même non lus. ${lifeLabel(Math.max(...steps))} au maximum.` }));
}

const lives = new Map(); // cid → { ttl, next } : prochain message à expirer
let expiring = false;

async function sweepExpired() {
  if (!S || expiring || !navigator.onLine) return;
  expiring = true;
  const session = sessionId;
  try {
    for (const { cid } of [...S.convs.values()]) {
      const c = S?.convs.get(cid);
      if (!c || session !== sessionId) return;
      const known = lives.get(cid);
      if (known?.ttl === c.ttl) {
        if (known.next === Infinity && c.last) known.next = c.last.at + c.ttl * HOUR;
        if (serverNow() < known.next) continue;
      }
      try {
        lives.set(cid, { ttl: c.ttl, next: await eraseExpired(c) });
      } catch (e) {
        console.warn('Messages expirés non effacés :', e.code || e);
        lives.set(cid, { ttl: c.ttl, next: serverNow() + 300_000 }); // réessayé dans 5 minutes
      }
    }
  } finally {
    expiring = false;
  }
}

/** Efface tout ce qui a expiré, et renvoie l'heure de la prochaine expiration. */
async function eraseExpired(c) {
  const { cid } = c;
  const life = c.ttl * HOUR;
  const read = async (...rules) => {
    const snap = await getDocs(query(ref.messages(cid), ...rules));
    if (snap.metadata.fromCache) throw new UserError('hors connexion');
    return snap.docs;
  };
  for (;;) {
    const docs = await read(where('at', '<=', new Date(serverNow() - life - 1000)), orderBy('at'), limit(100));
    if (!docs.length) break;
    await eraseDocs(cid, docs);
  }
  await runTransaction(db, async (tx) => {
    const now = (await tx.get(ref.conv(cid))).data();
    if (!now?.last || millis(now.last.at) + (now.ttl || LIFE_MAX) * HOUR > serverNow() - 1000) return;
    tx.update(ref.conv(cid), c.group ? { last: null } : { last: null, unread: Object.fromEntries(now.members.map((u) => [u, 0])) });
  });
  const [oldest] = await read(orderBy('at'), limit(1));
  return oldest ? millis(oldest.data().at) + life + 1000 : Infinity;
}

// ── Chat éphémère ──
// Chacun note sa présence dans la conversation (« inside »). Quand plus personne
// n'y est et que tout est lu, l'app d'un des deux efface tout. Sans serveur, c'est
// forcément l'une des deux apps qui s'en charge : au départ du dernier, ou à la
// prochaine ouverture si les deux ont été fermées d'un coup.

function stayInside(refresh = false) {
  if (!chat || chat.group || document.visibilityState !== 'visible') return;
  const c = S.convs.get(chat.cid);
  if (!c?.eph) return;
  if (!chat.insideTimer) chat.insideTimer = setInterval(() => stayInside(true), 90_000);
  if (c.inside[S.uid] && !refresh) return;
  updateDoc(ref.conv(c.cid), { [`inside.${S.uid}`]: serverTimestamp() })
    .catch((e) => console.warn('Présence dans le chat éphémère non notée :', e.code || e));
}

function leaveInside(cid) {
  const c = S.convs.get(cid);
  if (!c || c.group || !c.inside[S.uid]) return;
  updateDoc(ref.conv(cid), { [`inside.${S.uid}`]: deleteField() })
    .catch((e) => console.warn('Départ du chat éphémère non noté :', e.code || e));
}

const wiping = new Set();

function sweepEphemeral() {
  if (!S || !navigator.onLine) return;
  for (const c of S.pairs.values()) {
    if (!c.eph || !c.last || c.unread || c.otherUnread) continue;
    if (chat?.cid === c.cid || wiping.has(c.cid)) continue;
    // Juste après l'activation, on laisse à l'autre app le temps de se signaler.
    if (serverNow() - c.eph.at < 6000) continue;
    const seen = c.inside[c.other];
    if (seen && serverNow() - seen < INSIDE_FOR) continue;
    wipeConversation(c.cid);
  }
}

async function wipeConversation(cid) {
  wiping.add(cid);
  try {
    await wipeMessages(cid);
    await runTransaction(db, async (tx) => {
      const c = (await tx.get(ref.conv(cid))).data();
      if (c.eph?.on && c.last && Object.values(c.unread).every((n) => n === 0)) tx.update(ref.conv(cid), { last: null });
    });
  } catch (e) {
    // L'autre vient de revenir ou d'écrire : le serveur refuse, on réessaiera.
    console.warn('Effacement éphémère interrompu :', e.code || e);
  } finally {
    wiping.delete(cid);
  }
}

/** Supprime messages, photos, vocaux et fichiers, par petits lots (limites des règles Firestore). */
async function wipeMessages(cid) {
  for (;;) {
    const snap = await getDocs(query(ref.messages(cid), limit(200)));
    if (!snap.docs.length) return;
    await eraseDocs(cid, snap.docs);
  }
}

/** Médias d'avant la version 2.0, rangés dans Firestore. Les nouveaux sont sur Google Drive. */
function mediaOf(cid, id, m) {
  if (m.deleted || m.file) return [];
  if (hasMedia(m)) return [ref.media(cid, id)];
  return m.kind === 'file' ? Array.from({ length: m.n || 0 }, (_, i) => ref.chunk(cid, id, i)) : [];
}

async function eraseDocs(cid, docs) {
  // Sur les Drive d'abord : après, plus rien ne dirait au serveur quoi supprimer. S'il
  // n'y arrive pas, le fichier reste illisible (sa clé part avec le message) et l'app
  // de son auteur l'enlève au plus tard 7 jours après l'envoi.
  const remote = docs.filter((d) => d.data().file).map((d) => d.id);
  if (remote.length) await drive.purge(cid, remote).catch((e) => console.warn('Médias laissés sur Drive pour l\'instant :', e.code || e));
  // Le contenu, puis le message : rien ne reste orphelin si l'app se ferme.
  for (const targets of [docs.flatMap((d) => mediaOf(cid, d.id, d.data())), docs.map((d) => ref.message(cid, d.id))]) {
    const lots = [];
    for (let i = 0; i < targets.length; i += 5) lots.push(targets.slice(i, i + 5));
    for (let i = 0; i < lots.length; i += 6) {
      await Promise.all(lots.slice(i, i + 6).map((lot) => {
        const batch = writeBatch(db);
        lot.forEach((r) => batch.delete(r));
        return batch.commit();
      }));
    }
  }
}

const hasMedia = (m) => !m.deleted && (m.kind === 'image' || m.kind === 'audio');

// ═════════════ Groupes ═════════════

function friendChecklist(uids, max, onchange) {
  const chosen = new Set();
  const list = h('div', { class: 'list checks' }, uids.map((uid) => {
    const box = h('input', { type: 'checkbox', 'aria-label': nameOf(uid) });
    box.addEventListener('change', () => {
      if (box.checked && chosen.size >= max) {
        box.checked = false;
        toast(`Un groupe compte ${MAX.group} personnes au plus.`, 'error');
        return;
      }
      if (box.checked) chosen.add(uid);
      else chosen.delete(uid);
      onchange(chosen);
    });
    return h('label', { class: 'row' }, avatar(uid, 'm'), h('span', { class: 'row-main' }, h('span', { class: 'row-name', text: nameOf(uid) })), box);
  }));
  return { list, chosen };
}

function openNewGroup() {
  const s = sheet('Nouveau groupe');
  const name = h('input', { id: 'f-group', type: 'text', maxlength: MAX.name, placeholder: 'Nom du groupe', autocomplete: 'off', enterkeyhint: 'done' });
  const create = h('button', { class: 'btn primary wide', type: 'button', text: 'Créer le groupe', disabled: true });
  const update = () => { if (!create.classList.contains('busy')) create.disabled = !name.value.trim() || pick.chosen.size === 0; };
  const pick = friendChecklist(sortedFriends(), MAX.group - 1, update);
  name.addEventListener('input', update);
  create.addEventListener('click', async () => {
    let gid = '';
    const ok = await busy(create, async () => {
      requireOnline();
      requireNewRules();
      if (!S.conf.groups) throw new UserError('La création de groupes est coupée par l\'administrateur.');
      const g = doc(collection(db, 'groups'));
      gid = g.id;
      await setDoc(g, {
        name: name.value.trim(),
        members: [S.uid, ...pick.chosen],
        admin: S.uid,
        createdAt: serverTimestamp(),
        last: null,
        readAt: { [S.uid]: serverTimestamp() },
        ttl: S.conf.ttl,
      });
    });
    if (ok) { s.close(); location.hash = `c/g-${gid}`; }
  });
  s.body.append(h('div', { class: 'form' }, h('label', { for: 'f-group', text: 'Nom du groupe' }), name),
    h('p', { class: 'fine', text: `Choisis jusqu'à ${MAX.group - 1} contacts.` }), pick.list, create);
}

function openGroupSettings(cid) {
  const g = S.convs.get(cid);
  if (!g) return;
  const admin = g.admin === S.uid;
  const s = sheet('Paramètres du groupe');
  const again = () => { s.close(); setTimeout(() => { if (S?.convs.has(cid)) openGroupSettings(cid); }, 250); };

  const rename = async (e) => {
    const value = nameBox.value.trim();
    if (!value || value === g.name) return;
    if (await busy(e.currentTarget, async () => { requireOnline(); await updateDoc(ref.conv(cid), { name: value }); })) toast('Groupe renommé');
  };
  const nameBox = h('input', { id: 'f-gname', type: 'text', maxlength: MAX.name, autocomplete: 'off' });
  nameBox.value = g.name;

  const kick = async (e, uid) => {
    const button = e.currentTarget;
    const sure = await ask({ title: `Retirer ${nameOf(uid)} ?`, text: 'Cette personne ne verra plus le groupe ni ses messages.', ok: 'Retirer du groupe', danger: true });
    if (sure && await busy(button, () => changeMembers(cid, (m) => m.filter((u) => u !== uid)))) again();
  };

  const quit = async (e) => {
    const button = e.currentTarget;
    const alone = g.members.length === 1;
    const sure = await ask({
      title: 'Quitter le groupe ?',
      text: alone ? 'Tu es la dernière personne : le groupe et tous ses messages seront supprimés.' : 'Tu ne verras plus ses messages. L\'administrateur pourra t\'ajouter de nouveau.',
      ok: 'Quitter le groupe',
      danger: true,
    });
    if (!sure) return;
    const here = chat?.cid === cid;
    if (here) { chat.wasIn = false; stopTyping(); stopPrefix('chat:'); } // départ voulu : on n'écoute plus ce groupe
    const ok = await busy(button, () => quitGroup(cid));
    s.close();
    if (ok) toast('Tu as quitté le groupe');
    if (here) leaveChat();
  };

  s.body.append(
    h('div', { class: 'person' }, convAvatar(g, 'l')),
    ...settingsTools(cid, s).filter(Boolean),
    admin
      ? h('div', { class: 'form' }, h('label', { for: 'f-gname', text: 'Nom du groupe' }), nameBox, h('button', { class: 'btn wide', type: 'button', text: 'Renommer', onclick: rename }))
      : h('p', { class: 'person-name', text: g.name }),
    lifeSetting(cid, admin),
    h('h3', { text: `${g.members.length} ${plural(g.members.length, 'membre', 'membres')}` }),
    h('div', { class: 'list' }, g.members.map((uid) => h('div', { class: 'row-wrap' },
      h('button', { class: 'row', type: 'button', disabled: uid === S.uid, onclick: () => { s.close(); openPerson(uid); } },
        avatar(uid, 'm'),
        h('span', { class: 'row-main' },
          h('span', { class: 'row-name', text: uid === S.uid ? 'Toi' : nameOf(uid) }),
          uid === g.admin && h('span', { class: 'row-sub', text: 'Administrateur' }))),
      admin && uid !== S.uid && h('button', { class: 'btn danger', type: 'button', text: 'Retirer', onclick: (e) => kick(e, uid) })))),
    h('div', { class: 'stack' },
      admin && g.members.length < MAX.group && h('button', { class: 'btn wide', type: 'button', text: 'Ajouter des contacts', onclick: () => { s.close(); openAddMembers(cid); } }),
      h('button', { class: 'btn wide danger', type: 'button', text: 'Quitter le groupe', onclick: quit })));
}

function openAddMembers(cid) {
  const g = S.convs.get(cid);
  if (!g) return;
  const others = sortedFriends().filter((u) => !g.members.includes(u));
  const s = sheet('Ajouter au groupe');
  if (!others.length) { s.body.append(h('p', { text: 'Tous tes contacts sont déjà dans ce groupe.' })); return; }
  const add = h('button', { class: 'btn primary wide', type: 'button', text: 'Ajouter', disabled: true });
  const pick = friendChecklist(others, MAX.group - g.members.length, (chosen) => { add.disabled = chosen.size === 0; });
  add.addEventListener('click', async () => {
    const ok = await busy(add, async () => {
      // Une personne à la fois : c'est ce que les règles savent vérifier.
      for (const uid of pick.chosen) await changeMembers(cid, (m) => (m.includes(uid) ? m : [...m, uid]));
    });
    if (ok) { s.close(); toast('Groupe complété'); }
  });
  s.body.append(pick.list, add);
}

async function changeMembers(cid, change) {
  requireOnline();
  await runTransaction(db, async (tx) => {
    const g = (await tx.get(ref.conv(cid))).data();
    const members = change(g.members);
    if (members.length === g.members.length) return;
    const admin = members.includes(g.admin) ? g.admin : members[0];
    tx.update(ref.conv(cid), admin === g.admin ? { members } : { members, admin });
  });
}

async function quitGroup(cid) {
  requireOnline();
  const g = S.convs.get(cid);
  if (g && g.members.length === 1) {
    await wipeMessages(cid);
    const [typers, pushes] = await Promise.all([getDocs(ref.typers(cid)), getDocs(ref.groupPushes(cid))]);
    const batch = writeBatch(db);
    typers.docs.forEach((d) => batch.delete(ref.typing(cid, d.id)));
    pushes.docs.forEach((d) => batch.delete(ref.groupPush(cid, d.id)));
    batch.delete(ref.conv(cid));
    await batch.commit();
    return;
  }
  const pushes = await getDocs(ref.groupPushes(cid));
  await changeMembers(cid, (m) => m.filter((u) => u !== S.uid));
  const trace = writeBatch(db);
  trace.delete(ref.typing(cid, S.uid));
  pushes.docs.filter((d) => d.data().uid === S.uid).forEach((d) => trace.delete(ref.groupPush(cid, d.id)));
  trace.commit().catch((e) => console.warn('Trace « écrit… » non effacée :', e.code || e));
}

// ═════════════ Conversation ═════════════

function openChat(cid) {
  if (chat?.cid === cid) return;
  closeChat();
  const other = otherOf(cid);
  chat = {
    cid,
    other, // null pour un groupe
    group: isGroup(cid),
    wasIn: S.convs.has(cid),
    reply: '', // message auquel je réponds
    edit: '', // message que je modifie
    since: serverNow(), // les messages plus récents arrivent avec une animation
    quoted: new Map(), // messages cités mais pas encore chargés
    insideTimer: null,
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
    typers: [], // qui est en train d'écrire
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
  $('chat-closed').hidden = true;
  $('composer').hidden = false;
  $('recorder').hidden = true;
  $('msgs').replaceChildren();
  $('msgs').vcNodes = null;
  $('input').value = S.drafts.get(cid) || '';
  onInput({ silent: true });
  if (S.prefs.marks.includes(cid)) savePrefs({ marks: S.prefs.marks.filter((x) => x !== cid) });

  listenLive();
  if (chat.group) {
    listen('chat:typing', ref.typers(cid), (snap) => {
      setTypers(snap.docs.filter((d) => d.id !== S.uid && isWriting(d)).map((d) => d.id));
    });
  } else {
    listen('chat:typing', ref.typing(cid, other), (snap) => setTypers(isWriting(snap) ? [other] : []));
  }
  // Adresse d'une conversation qui n'existe pas : on revient à la liste.
  chat.missing = setTimeout(() => {
    if (S?.ready.convs && !S.convs.has(cid) && !S.friends.has(other)) {
      toast('Cette conversation n\'existe pas', 'error');
      location.replace('#messages');
    }
  }, 5000);

  setReply('');
  markRead();
  stayInside();
  if (wide.matches) $('input').focus();
}

/** Un message « en train d'écrire » de moins de 8 secondes. */
function isWriting(d) {
  const t = d.data({ serverTimestamps: 'estimate' });
  return Boolean(t && t.on && serverNow() - millis(t.at) < 8000);
}

function closeChat() {
  if (!chat) return;
  const draft = chat.edit ? chat.draft : $('input').value; // un texte en cours de modification n'est pas un brouillon
  if (draft.trim()) S.drafts.set(chat.cid, draft);
  else S.drafts.delete(chat.cid);
  keepDrafts();
  if (extras) extras.closeSearch();
  stopTyping();
  cancelVoice();
  stopPlayer();
  leaveInside(chat.cid);
  clearTimeout(chat.typingTimer);
  clearTimeout(chat.missing);
  clearInterval(chat.insideTimer);
  stopPrefix('chat:');
  mediaWatcher.disconnect();
  forgetMedia();
  $('input').blur();
  $('app').classList.remove('in-chat');
  $('chat-box').hidden = true;
  $('chat-none').hidden = false;
  chat = null;
}

const canWrite = () => Boolean(chat && (chat.group ? S.convs.has(chat.cid) : S.friends.has(chat.other)));
const CLOSED = 'Tu ne peux plus écrire ici.';

// ── Chargement des messages ──

// La conversation affichée est l'union de fenêtres de messages, chacune tenue à
// jour par son propre écouteur : « live » (les plus récents) puis des pages plus
// anciennes. « anchor » est le plus ancien message que « live » doit couvrir, pour
// qu'aucun trou n'apparaisse entre deux fenêtres.

function listenLive() {
  const { cid } = chat;
  listen('chat:live', query(ref.messages(cid), orderBy('at', 'desc'), limit(chat.limit)), (snap) => {
    const synced = !snap.metadata.fromCache;
    // Conversation effacée ailleurs : la copie locale périmée ne réapparaît pas.
    const conv = S.convs.get(cid);
    const emptied = !synced && conv && !conv.last;
    const docs = emptied ? snap.docs.filter((d) => d.metadata.hasPendingWrites) : snap.docs;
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
    onError: (e) => { chat.loaded = true; chat.done = true; if (!chat.group) toast(explain(e), 'error'); render(); },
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

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3]|\s)+$/u;
const isEmoji = (v) => typeof v === 'string' && v.length <= 16 && EMOJI_ONLY.test(v) && v.trim() !== '';

/** Un à trois emojis seuls s'affichent en grand. */
function isJumbo(text) {
  if (text.length > 40 || !EMOJI_ONLY.test(text)) return false;
  const bare = text.replace(/\s/g, '');
  const n = window.Intl?.Segmenter ? [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(bare)].length : [...bare.matchAll(/\p{Extended_Pictographic}/gu)].length;
  return n >= 1 && n <= 3;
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
    reactions: new Map(Object.entries(raw.likes).map(([u, v]) => [u, isEmoji(v) ? v : '❤️'])), // true : ancien format du cœur
    edited: raw.edited === true,
    fwd: raw.fwd === true,
    once: raw.once || '', // photo à voir une fois : 'new' puis 'seen'
    reply: raw.reply || '',
    dur: raw.dur || 0,
    wave: raw.wave || '',
    size: raw.size || 0,
    n: raw.n || 0, // morceaux, avant la version 2.0
    file: raw.file || '', // sur le Drive de l'auteur
    key: raw.key || '',
    mime: raw.mime || '',
    pending: raw.at === null, // pas encore daté par le serveur
    time: millis(d.data({ serverTimestamps: 'estimate' }).at),
  };
}

// ── Accusés de lecture ──

function markRead() {
  if (!chat || chat.marking || document.visibilityState !== 'visible') return;
  const conv = S.convs.get(chat.cid);
  if (push) push.clear(chat.cid).catch(() => {});
  if (!conv || conv.unread === 0) return;
  const current = chat;
  current.marking = true;
  // Sans confirmation de lecture, l'heure n'est pas écrite. Un groupe en a besoin pour ses non-lus.
  const read = conv.group || S.prefs.read ? { [`readAt.${S.uid}`]: serverTimestamp() } : {};
  if (!conv.group) read[`unread.${S.uid}`] = 0;
  // Lire et « être là » d'un seul coup : l'autre app ne doit pas croire que je suis déjà parti.
  if (conv.eph) read[`inside.${S.uid}`] = serverTimestamp();
  updateDoc(ref.conv(conv.cid), read)
    .then(() => { current.marking = false; markRead(); })
    .catch((e) => {
      console.warn('Lecture non enregistrée :', e.code || e);
      setTimeout(() => { current.marking = false; }, 10_000);
    });
}

// ── « En train d'écrire… » ──

function setTypers(uids) {
  const current = chat;
  clearTimeout(current.typingTimer);
  if (uids.length) {
    current.typingTimer = setTimeout(() => {
      current.typers = [];
      if (chat === current) render();
    }, 6500);
  }
  if (current.typers.join() !== uids.join()) { current.typers = uids; render(); }
}

function typingLabel() {
  if (!chat.group) return 'en train d\'écrire…';
  return chat.typers.length > 1 ? `${chat.typers.length} personnes écrivent…` : `${firstName(chat.typers[0])} écrit…`;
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
  $('btn-send').hidden = !filled;
  $('btn-mic').hidden = filled || Boolean(chat?.edit);
  $('btn-file').hidden = filled || Boolean(chat?.edit) || S?.conf.files === false;
  $('btn-heart').hidden = filled || Boolean(chat?.edit);
  const left = MAX.text - input.value.length;
  $('counter').hidden = left > 200;
  $('counter').textContent = String(left);
  if (silent || !chat) return;
  if (!filled) stopTyping();
  else if (Date.now() - chat.typingAt > 4000) { chat.typingAt = Date.now(); sendTyping(true); }
}

// ── Envoi ──

/** Écrit le message et l'aperçu de la conversation d'un seul bloc. */
function commitMessage(cid, message, preview, mref = doc(ref.messages(cid))) {
  const batch = writeBatch(db);
  batch.set(mref, { from: S.uid, text: '', w: 0, h: 0, ...message, likes: {}, deleted: false, at: serverTimestamp() });
  batch.update(ref.conv(cid), {
    last: { id: mref.id, from: S.uid, kind: message.kind, text: preview, at: serverTimestamp() },
    ...(!isGroup(cid) && { [`unread.${otherOf(cid)}`]: increment(1) }),
  });
  if (chat?.cid === cid) chat.pinned = true;
  const sent = batch.commit();
  sent.then(() => notify(cid, message)).catch(() => {}); // l'échec d'envoi est signalé par l'appelant
  return sent;
}

/** Prévient les personnes absentes. Le contenu du message n'est jamais transmis. */
function notify(cid, message, ringing = false) {
  if (!push || !S) return;
  const conv = S.convs.get(cid);
  if (!conv || (message.kind === 'call' && message.dur)) return;
  const call = message.text === 'video' ? 'Appel vidéo' : 'Appel audio';
  const what = {
    text: 'Nouveau message', image: 'Nouvelle photo', audio: 'Nouveau message vocal', file: 'Nouveau fichier', call: `${call} ${ringing ? 'entrant' : 'manqué'}`,
  }[message.kind];
  const me = nameOf(S.uid);
  push.send({
    cid,
    // En sourdine : pas de notification pour un message, mais un appel sonne quand même.
    to: (conv.group ? conv.members.filter((u) => u !== S.uid) : [conv.other]).filter((u) => ringing || !conv.mute[u]),
    title: conv.group ? conv.name : me,
    body: conv.group ? `${me} : ${what.toLowerCase()}` : what,
    urgent: message.kind === 'call',
    ringing,
  });
}

/** Le message cité part avec l'envoi suivant, une seule fois. */
function takeReply() {
  const reply = chat?.reply;
  setReply('');
  return reply ? { reply } : {};
}

const previewText = (text) => text.replace(/\s+/g, ' ').slice(0, 100).replace(/[\uD800-\uDBFF]$/, '');

function sendHeart() {
  if (!chat) return;
  if (!canWrite()) { toast(CLOSED, 'error'); return; }
  commitMessage(chat.cid, { kind: 'text', text: '❤️', ...takeReply() }, '❤️').catch((e) => {
    console.error(e);
    toast(`Message non envoyé. ${explain(e)}`, 'error');
  });
}

/** Insère un emoji à la position du curseur. */
function insertText(text) {
  const input = $('input');
  if (input.value.length + text.length > MAX.text) return;
  input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
  onInput();
}

// ── Modifier un message (15 minutes) ──

const canEdit = (m) => m.from === S.uid && m.kind === 'text' && !m.deleted && !m.pending && serverNow() - m.time < EDIT_FOR - 5000;

function startEdit(id) {
  const m = chat?.msgs.get(id);
  if (!m || !canEdit(m) || !canWrite()) { toast('Un message se modifie pendant 15 minutes', 'error'); return; }
  setReply('');
  chat.draft = $('input').value;
  chat.edit = id;
  $('reply-bar').hidden = false;
  $('reply-name').textContent = 'Modifier le message';
  $('reply-text').textContent = excerptOf(m);
  const input = $('input');
  input.value = m.text;
  onInput({ silent: true });
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function stopEdit() {
  if (!chat?.edit) return;
  chat.edit = '';
  $('reply-bar').hidden = true;
  $('input').value = chat.draft || '';
  onInput({ silent: true });
}

function sendEdit(text) {
  const { cid, edit: id } = chat;
  const m = chat.msgs.get(id);
  stopEdit();
  stopTyping();
  if (!m || m.text === text) return;
  const batch = writeBatch(db);
  batch.update(ref.message(cid, id), { text, edited: true });
  if (S.convs.get(cid)?.last?.id === id) batch.update(ref.conv(cid), { 'last.text': previewText(text) });
  newRules(batch.commit()).catch((e) => { console.error(e); toast(`Message non modifié. ${explain(e)}`, 'error'); });
}

// ── Transférer un message ──

async function forward(cid, m, targets) {
  requireOnline();
  if (m.kind === 'file') {
    checkFile(m.text, m.size);
    const bytes = await loadFile(cid, m);
    await Promise.all(targets.map((to) => sendMedia(to, { kind: 'file', text: m.text, fwd: true }, m.text, bytes)));
    return;
  }
  const copy = { kind: m.kind, text: m.text, w: m.w, h: m.h, fwd: true, ...(m.kind === 'audio' && { dur: m.dur, wave: m.wave }) };
  if (!hasMedia(m)) {
    await newRules(Promise.all(targets.map((to) => commitMessage(to, copy, previewText(m.text)))));
    return;
  }
  const { bytes, mime } = await contentOf(cid, m);
  const label = { image: 'Photo', audio: 'Message vocal' }[m.kind];
  await Promise.all(targets.map((to) => sendMedia(to, copy, label, bytes, mime)));
}

/** Conversations où je peux écrire, de la plus récente à la plus ancienne. */
function destinations() {
  const pairs = [...S.friends.keys()].map((uid) => {
    const cid = pairId(S.uid, uid);
    const c = S.convs.get(cid);
    return { cid, title: c ? titleOf(c) : nameOf(uid), at: c?.sortAt || 0, avatar: () => avatar(uid, 's') };
  });
  const groups = [...S.groups.values()].map((c) => ({ cid: c.cid, title: titleOf(c), at: c.sortAt, avatar: () => convAvatar(c, 's') }));
  return [...pairs, ...groups].sort((a, b) => b.at - a.at);
}

function sendText() {
  const input = $('input');
  const text = input.value.trim();
  if (!text || !chat) return;
  if (!canWrite()) { toast(CLOSED, 'error'); return; }
  if (chat.edit) { sendEdit(text); return; }
  const { cid } = chat;
  const preview = previewText(text);
  commitMessage(cid, { kind: 'text', text, ...takeReply() }, preview).catch((e) => {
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

// ── Envoi des médias ──
// Le média part d'abord, chiffré, sur mon Google Drive (drive.js), puis le message qui
// contient sa clé. En attendant, la bulle est déjà là avec son avancement. Un échec
// la garde, avec « Réessayer » : l'envoi reprend où il s'était arrêté.

const outbox = new Map(); // id du futur message → envoi en cours ou en échec
let sending = Promise.resolve(); // un envoi à la fois : les photos arrivent dans l'ordre

function sendMedia(cid, message, preview, bytes, mime = '') {
  const id = doc(ref.messages(cid)).id;
  const job = { id, cid, uid: S.uid, message, preview, bytes, mime, size: bytes.length, state: 'wait', done: 0, error: '', time: serverNow() };
  outbox.set(id, job);
  if (message.kind !== 'file') mediaCache.set(id, blobUrl(bytes, mime));
  if (chat?.cid === cid) chat.pinned = true;
  render();
  return queueJob(job);
}

function queueJob(job) {
  job.state = 'wait';
  job.stopped = false;
  render();
  const run = sending.then(() => runJob(job));
  sending = run.catch(() => {});
  return run;
}

async function runJob(job) {
  if (outbox.get(job.id) !== job) return; // annulé avant son tour
  const same = () => S?.uid === job.uid;
  try {
    if (!same()) throw new UserError('VibeChat s\'est fermé pendant l\'envoi.');
    requireOnline();
    job.state = 'sending';
    render();
    const { file, key } = await drive.send(job, (x) => { job.done = x; paintJob(job); });
    if (job.stopped || !same()) throw new drive.DriveError('stopped');
    const message = { ...job.message, file, key, size: job.size, ...(job.mime && job.message.kind === 'audio' && { mime: job.mime }) };
    await within(20_000, commitMessage(job.cid, message, job.preview, ref.message(job.cid, job.id)));
    outbox.delete(job.id);
    render();
  } catch (e) {
    if (job.stopped) { discardJob(job); return; }
    // Réponse perdue en route, mais message bien arrivé : il ne faut pas l'envoyer deux fois.
    if (job.file && same() && await getDocFromServer(ref.message(job.cid, job.id)).then((d) => d.exists(), () => false)) {
      outbox.delete(job.id);
      render();
      return;
    }
    job.state = 'failed';
    job.passing = e.passing === true;
    job.error = e.code === 'permission-denied' ? 'Refusé par le serveur : vous n\'êtes plus en contact, ou ce type d\'envoi n\'est pas permis.' : explain(e);
    if (!(e instanceof UserError)) console.error(e);
    if (e.needsUser && same()) dropSession(e);
    else if (S) { render(); if (chat?.cid !== job.cid) toast(`Un envoi a échoué. ${job.error}`, 'error'); }
  }
}

/** Retire un envoi, et ce qui en est déjà parti. */
function discardJob(job) {
  job.stopped = true;
  if (job.abort) job.abort();
  outbox.delete(job.id);
  if (job.file) drive.remove(job.file).catch((e) => console.warn('Envoi annulé non retiré du Drive :', e.code || e));
  render();
}

function paintJob(job) {
  const bar = $('msgs').querySelector(`[data-id="${job.id}"] progress`);
  if (bar) bar.value = job.done;
}

/** Les envois d'une conversation, sous la forme de messages à afficher. */
function pendingMedia(cid) {
  return [...outbox.values()].filter((j) => j.cid === cid && j.uid === S.uid && !chat.msgs.has(j.id)).map((j) => ({
    id: j.id, from: S.uid, kind: j.message.kind, text: j.message.text || '', w: j.message.w || 0, h: j.message.h || 0, deleted: false, likes: [], reactions: new Map(),
    edited: false, fwd: j.message.fwd === true, once: j.message.once || '', reply: j.message.reply || '', dur: j.message.dur || 0, wave: j.message.wave || '',
    size: j.size, n: 0, file: '', key: '', mime: j.mime, pending: true, time: j.time, job: j,
  }));
}

// Réseau revenu : ce qui a échoué à cause de lui repart.
window.addEventListener('online', () => { if (S) for (const j of outbox.values()) if (j.state === 'failed' && j.passing) queueJob(j); });
window.addEventListener('beforeunload', (e) => { if ([...outbox.values()].some((j) => j.state !== 'failed')) e.preventDefault(); });

// ── Fichiers joints ──

const sizeLabel = (bytes) => (bytes >= 1_048_576
  ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} Mo`
  : `${Math.max(1, Math.round(bytes / 1024))} Ko`);

/** Nom affichable : sans caractère caché qui ferait passer un fichier pour un autre. */
function cleanName(name) {
  const safe = String(name || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069/\\]/g, '').trim() || 'fichier';
  if (safe.length <= 100) return safe;
  const ext = /\.[^.]{1,10}$/.exec(safe)?.[0] || '';
  return [...safe].slice(0, 95 - ext.length).join('') + ext;
}

const UPLOADS = 'vibechat-uploads';
const readUploads = () => { try { return JSON.parse(localStorage.getItem(UPLOADS) || '[]'); } catch { return []; } };
const keepUploads = (list) => { try { localStorage.setItem(UPLOADS, JSON.stringify(list.slice(-20))); } catch { /* stockage bloqué */ } };

/** Envoi coupé net par la version 1.5 : ses morceaux sont retirés de la base. */
async function clearUploads() {
  const { uid } = S;
  for (const u of readUploads()) {
    if (u.uid !== uid || Date.now() - u.at < 600_000) continue;
    try {
      const sent = await getDocFromServer(ref.message(u.cid, u.id));
      if (!sent.exists()) await dropChunks(u.cid, u.id, u.n);
      keepUploads(readUploads().filter((x) => x.id !== u.id));
    } catch (e) { console.warn('Envoi interrompu non nettoyé :', e.code || e); }
  }
}

const dropChunks = (cid, id, n) => Promise.all(Array.from({ length: n }, (_, i) => deleteDoc(ref.chunk(cid, id, i))));

/** Mêmes limites que dans les règles, avec une explication. */
function fileProblem(name, size) {
  const { files, fileMax, blocked } = S.conf;
  const ext = name.toLowerCase().split('.').pop();
  if (!files) return 'L\'envoi de fichiers est coupé par l\'administrateur.';
  if (!size) return `« ${name} » est vide, ou c'est un dossier.`;
  if (size > fileMax * 1_048_576) return `« ${name} » pèse ${sizeLabel(size)}. La limite est de ${fileMax} Mo par fichier.`;
  if (blocked.includes(ext)) return `Les fichiers .${ext} ne sont pas acceptés.`;
  return '';
}

function checkFile(name, size) {
  const problem = fileProblem(name, size);
  if (problem) throw new UserError(problem);
}

/** Fichiers choisis, collés ou déposés : on vérifie, on confirme, on envoie. */
function pickFiles(files) {
  if (!chat || !files.length) return;
  if (!canWrite()) { toast(CLOSED, 'error'); return; }
  const { cid } = chat;
  const problems = files.map((f) => fileProblem(cleanName(f.name), f.size)).filter(Boolean);
  const good = files.filter((f) => !fileProblem(cleanName(f.name), f.size)).slice(0, MAX.docs);
  if (!good.length) { toast(problems[0], 'error'); return; }
  const s = sheet(good.length > 1 ? 'Envoyer ces fichiers ?' : 'Envoyer ce fichier ?');
  const send = async () => {
    s.close();
    for (const [i, file] of good.entries()) {
      const name = cleanName(file.name);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!S) return;
        sendMedia(cid, { kind: 'file', text: name, ...(i === 0 && chat?.cid === cid ? takeReply() : {}) }, name, bytes);
      } catch (e) {
        console.error(e);
        toast(`« ${name} » n'a pas pu être lu.`, 'error');
      }
    }
  };
  s.body.append(
    h('div', { class: 'files' }, good.map((f) => h('div', { class: 'file' }, h('span', { class: 'file-type' }, icon('file')), h('span', {}, h('b', { text: cleanName(f.name) }), h('span', { class: 'fine', text: sizeLabel(f.size) }))))),
    problems.length ? h('p', { class: 'notice error', text: problems.length > 1 ? `${problems.length} fichiers ne partiront pas. ${problems[0]}` : problems[0] }) : '',
    h('p', { class: 'fine', text: `${S.conf.fileMax} Mo au plus par fichier. Rangé chiffré sur ton Google Drive, et supprimé au bout de ${lifeLabel(S.convs.get(cid)?.ttl || LIFE_MAX)}, comme les messages.` }),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary wide', type: 'button', text: good.length > 1 ? `Envoyer ${good.length} fichiers` : 'Envoyer', onclick: send }),
      h('button', { class: 'btn wide', type: 'button', text: 'Annuler', onclick: s.close })));
}

/** Contenu d'un fichier reçu. */
async function loadFile(cid, m, onProgress) {
  if (m.file) return drive.read(cid, m, onProgress);
  // Avant la version 2.0 : en morceaux dans Firestore.
  const parts = [];
  for (let i = 0; i < m.n; i += 1) {
    let snap = await getDocFromCache(ref.chunk(cid, m.id, i)).catch(() => null);
    if (!snap?.exists()) snap = await getDoc(ref.chunk(cid, m.id, i));
    if (!snap.exists()) throw new UserError('Ce fichier n\'est plus disponible.');
    parts.push(snap.data().data.toUint8Array());
    if (onProgress) onProgress((i + 1) / m.n);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

function openFile(id) {
  const m = chat?.msgs.get(id);
  if (!m || m.kind !== 'file' || m.deleted || m.job) return;
  const { cid } = chat;
  let url = '';
  const s = sheet('Fichier', { onClose: () => { if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000); } });
  const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Téléchargement' });
  const actions = h('div', { class: 'stack' }, bar);
  s.body.append(
    h('div', { class: 'file big' }, h('span', { class: 'file-type' }, icon('file')), h('span', {}, h('b', { text: cleanName(m.text) }), h('span', { class: 'fine', text: sizeLabel(m.size) }))),
    actions,
    h('p', { class: 'fine', text: 'N\'ouvre que les fichiers que tu attendais.' }));
  loadFile(cid, m, (x) => { bar.value = x; }).then((bytes) => {
    const name = cleanName(m.text);
    const pdf = /\.pdf$/i.test(name);
    // Jamais un type que le navigateur exécuterait sur le site (HTML, SVG).
    const type = pdf ? 'application/pdf' : 'application/octet-stream';
    const blob = new Blob([bytes], { type });
    url = URL.createObjectURL(blob);
    const shared = new File([blob], name, { type });
    const canShare = isIos && navigator.canShare?.({ files: [shared] });
    actions.replaceChildren(...[
      canShare && h('button', { class: 'btn primary wide', type: 'button', text: 'Enregistrer ou ouvrir dans une app', onclick: () => navigator.share({ files: [shared] }).catch((e) => { if (e.name !== 'AbortError') toast('Le partage a échoué. Essaie « Télécharger ».', 'error'); }) }),
      h('a', { class: `btn wide${canShare ? '' : ' primary'}`, href: url, download: name, text: 'Télécharger' }),
      pdf && !isIos && h('a', { class: 'btn wide', href: url, target: '_blank', rel: 'noopener', text: 'Ouvrir le PDF' }),
    ].filter(Boolean));
  }).catch((e) => {
    if (!(e instanceof UserError)) console.error(e);
    actions.replaceChildren(h('p', { class: 'notice error', text: explain(e) }));
  });
}

/** Ce qu'on dépose ou colle : les photos en photos, le reste en fichiers. */
function takeFiles(files) {
  const images = files.filter((f) => f.type.startsWith('image/'));
  const others = files.filter((f) => !f.type.startsWith('image/'));
  if (others.length) pickFiles(others);
  else pickImages(images);
  if (others.length && images.length) toast('Envoie d\'abord les fichiers, puis dépose les photos.');
}

async function pickImages(files) {
  if (!chat || !canWrite() || !files.length) return;
  const { cid, group } = chat;
  if (files.length > MAX.photos) toast(`${MAX.photos} photos à la fois au plus : les premières sont gardées.`);
  let images = [];
  await busy($('btn-image'), async () => {
    let failure = null;
    for (const file of files.slice(0, MAX.photos)) {
      try { images.push(await compressImage(file, [1280, 1024, 800, 640], MAX.image)); } catch (e) { failure = e; }
    }
    if (!images.length) throw failure;
    if (failure) toast('Une photo n\'a pas pu être lue, elle est laissée de côté.', 'error');
  });
  if (!images.length || !S) return;
  const s = sheet(images.length > 1 ? 'Envoyer ces photos ?' : 'Envoyer cette photo ?');
  const once = h('input', { type: 'checkbox', role: 'switch', id: 'f-once' });
  const send = h('button', {
    class: 'btn primary wide',
    type: 'button',
    onclick: () => {
      s.close();
      images.forEach((image, i) => {
        const reply = i === 0 && chat?.cid === cid ? takeReply() : {};
        const message = { kind: 'image', w: image.w, h: image.h, ...reply, ...(once.checked && { once: 'new' }) };
        sendMedia(cid, message, 'Photo', Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0)), 'image/jpeg');
      });
    },
  });
  const strip = h('div', {});
  const draw = () => {
    send.textContent = images.length > 1 ? `Envoyer ${images.length} photos` : 'Envoyer';
    strip.className = images.length > 1 ? 'strip' : '';
    strip.replaceChildren(...images.map((image) => {
      const img = h('img', { class: 'send-preview', src: `data:image/jpeg;base64,${image.data}`, alt: 'Aperçu de la photo à envoyer' });
      if (images.length === 1) return img;
      return h('div', {}, img, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retirer cette photo', onclick: () => { images = images.filter((x) => x !== image); draw(); } }, icon('close')));
    }));
  };
  draw();
  s.body.append(
    strip,
    !group && extras ? h('label', { class: 'switch', for: 'f-once' },
      h('span', {}, h('strong', { text: 'Voir une seule fois' }), h('span', { class: 'fine', text: 'La photo disparaît dès que l\'autre personne l\'a ouverte.' })),
      once) : '',
    h('div', { class: 'stack' }, send, h('button', { class: 'btn wide', type: 'button', text: 'Annuler', onclick: s.close })));
}

// ── Répondre à un message ──// ── Répondre à un message ──

function durationLabel(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function callLabel(m) {
  const what = m.text === 'video' ? 'Appel vidéo' : 'Appel audio';
  if (m.dur) return `${what}, ${durationLabel(m.dur)}`;
  return m.from === S.uid ? `${what} sans réponse` : `${what} manqué`;
}

function excerptOf(m) {
  if (!m || m.deleted) return 'Message supprimé';
  if (m.kind === 'image') return 'Photo';
  if (m.kind === 'audio') return `Message vocal (${durationLabel(m.dur)})`;
  if (m.kind === 'call') return callLabel(m);
  if (m.kind === 'file') return `Fichier : ${cleanName(m.text)}`;
  return m.text.replace(/\s+/g, ' ').slice(0, 140);
}

const authorOf = (m) => (m.from === S.uid ? 'Toi' : nameHere(m.from));

function setReply(id) {
  if (!chat) return;
  if (id && S.oldRules) { toast('Répondre attend la publication des nouvelles règles Firestore.', 'error'); return; }
  const m = id && chat.msgs.get(id);
  if (m && (m.deleted || m.pending || !canWrite())) return;
  stopEdit();
  chat.reply = m ? id : '';
  $('reply-bar').hidden = !m;
  if (!m) return;
  $('reply-name').textContent = m.from === S.uid ? 'Réponse à toi-même' : `Réponse à ${nameHere(m.from)}`;
  $('reply-text').textContent = excerptOf(m);
  if (!rec) $('input').focus();
}

/** Message cité : déjà affiché, ou relu une fois en base. */
function quotedMessage(id) {
  const m = chat.msgs.get(id) || chat.quoted.get(id);
  if (m !== undefined) return m;
  const current = chat;
  current.quoted.set(id, false); // demande en cours
  getDoc(ref.message(current.cid, id))
    .then((d) => { const m = d.exists() ? readMessage(d) : null; current.quoted.set(id, m && !isOver(m.time, S?.convs.get(current.cid)) ? m : null); })
    .catch((e) => { console.warn('Message cité illisible :', e.code || e); current.quoted.set(id, null); })
    .finally(() => { if (chat === current) render(); });
  return false;
}

/** Remonte jusqu'au message cité, en chargeant l'historique si besoin. */
async function jumpTo(id) {
  const current = chat;
  for (let i = 0; i < 40 && chat === current; i += 1) {
    const el = $('msgs').vcNodes?.get(id);
    if (el) {
      current.pinned = false;
      el.scrollIntoView({ block: 'center' });
      el.classList.remove('found-it');
      void el.offsetWidth; // relance l'animation
      el.classList.add('found-it');
      return;
    }
    if (current.done) break;
    current.pinned = false;
    loadOlder();
    await wait(200);
  }
  if (chat === current) toast('Ce message n\'est plus dans la conversation');
}

// ── Messages vocaux : enregistrement ──

let rec = null;

// AAC en MP4 d'abord : lisible par Safari, Chrome et Firefox.
const VOICE_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
const VOICE_MIMES = ['audio/mp4', 'audio/webm', 'audio/ogg'];

/** Traduit un refus de micro ou de caméra. */
function explainDevice(e, what) {
  if (e.name === 'NotAllowedError' || e.name === 'SecurityError') {
    return `L'accès ${what} est refusé. Autorise-le dans les réglages de ce site (iPhone : menu de la page dans la barre d'adresse, « Réglages du site web »), puis réessaie.`;
  }
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'Aucun micro ou aucune caméra trouvés sur cet appareil.';
  if (e.name === 'NotReadableError') return 'Le micro ou la caméra sont déjà utilisés par une autre application.';
  return explain(e);
}

async function startVoice() {
  if (!chat || rec) return;
  if (!canWrite()) { toast(CLOSED, 'error'); return; }
  if (calls?.active()) { toast('Termine l\'appel avant d\'enregistrer un vocal.', 'error'); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    toast('Ton navigateur ne sait pas enregistrer de vocal. Mets-le à jour, puis réessaie.', 'error');
    return;
  }
  stopPlayer();
  const mine = { cid: chat.cid, state: 'asking', stream: null, recorder: null, chunks: [], size: 0, levels: [], from: 0, dur: 0, timer: null, audio: null };
  rec = mine;
  paintRecorder();
  try {
    mine.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (rec !== mine) { mine.stream.getTracks().forEach((t) => t.stop()); return; }
    const type = VOICE_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    mine.recorder = new MediaRecorder(mine.stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 });
    mine.recorder.addEventListener('dataavailable', (e) => {
      if (!e.data.size) return;
      mine.chunks.push(e.data);
      mine.size += e.data.size;
      if (mine.size > MAX.voiceBytes) holdVoice('Taille maximale atteinte. Tu peux envoyer ce vocal.');
    });
    mine.recorder.addEventListener('error', () => { if (rec === mine) { cancelVoice(); toast('L\'enregistrement s\'est interrompu. Réessaie.', 'error'); } });
    mine.stream.getAudioTracks()[0].addEventListener('ended', () => holdVoice('Le micro a été coupé. Tu peux envoyer ce qui est enregistré.'));
    mine.recorder.start(1000);
    mine.from = Date.now();
    mine.state = 'on';
    const level = levelMeter(mine);
    mine.timer = setInterval(() => {
      mine.dur = Date.now() - mine.from;
      mine.levels.push(level());
      if (mine.dur >= S.conf.voiceMax * 1000) holdVoice(`${durationLabel(S.conf.voiceMax * 1000)} au plus. Tu peux envoyer ce vocal.`);
      paintRecorder();
    }, 100);
    paintRecorder();
  } catch (e) {
    console.warn('Micro :', e.name || e);
    if (rec !== mine) return;
    cancelVoice();
    toast(explainDevice(e, 'au micro'), 'error');
  }
}

/** Volume du micro, de 0 à 1, pour dessiner l'onde. */
function levelMeter(r) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    r.audio = new Ctx();
    if (r.audio.state === 'suspended') r.audio.resume().catch(() => {});
    const probe = r.audio.createAnalyser();
    probe.fftSize = 512;
    r.audio.createMediaStreamSource(r.stream).connect(probe);
    const data = new Uint8Array(probe.fftSize);
    return () => {
      probe.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / data.length) * 4);
    };
  } catch { return () => 0.3; }
}

/** Arrête le micro mais garde le vocal, prêt à partir. */
function holdVoice(message) {
  if (!rec || rec.state !== 'on') return;
  rec.state = 'held';
  releaseVoice(rec);
  if (message) toast(message);
  paintRecorder();
}

const pauseVoice = () => holdVoice('');

function releaseVoice(r) {
  clearInterval(r.timer);
  if (r.recorder && r.recorder.state !== 'inactive') {
    r.stopped = new Promise((done) => { r.recorder.addEventListener('stop', done, { once: true }); });
    r.recorder.stop();
  }
  r.stream?.getTracks().forEach((t) => t.stop());
  if (r.audio && r.audio.state !== 'closed') r.audio.close().catch(() => {});
}

function cancelVoice() {
  if (!rec) return;
  const r = rec;
  rec = null;
  releaseVoice(r);
  paintRecorder();
}

async function sendVoice() {
  if (!rec || rec.state === 'asking' || rec.state === 'sending') return;
  const r = rec;
  if (r.dur < 700) { cancelVoice(); toast('Vocal trop court : parle au moins une seconde.', 'error'); return; }
  if (r.state === 'on') releaseVoice(r);
  r.state = 'sending';
  paintRecorder();
  try {
    await within(5000, r.stopped);
    const mime = VOICE_MIMES.find((m) => (r.recorder.mimeType || r.chunks[0]?.type || '').startsWith(m)) || 'audio/mp4';
    const bytes = new Uint8Array(await new Blob(r.chunks).arrayBuffer());
    if (!bytes.length) throw new UserError('Le vocal est vide. Vérifie le micro, puis réessaie.');
    if (rec !== r || !S) return;
    rec = null;
    const reply = chat?.cid === r.cid ? takeReply() : {};
    sendMedia(r.cid, { kind: 'audio', dur: Math.min(S.conf.voiceMax * 1000, Math.round(r.dur)), wave: waveOf(r.levels), ...reply }, 'Message vocal', bytes, mime);
  } catch (e) {
    if (rec === r) rec = null;
    toast(explain(e), 'error');
  }
  paintRecorder();
}

/** 40 hauteurs de barre, de 0 à 9. */
function waveOf(levels) {
  const bars = 40;
  if (!levels.length) return '';
  const top = Math.max(0.08, ...levels);
  return Array.from({ length: bars }, (_, i) => {
    const a = Math.floor((i * levels.length) / bars);
    const b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / bars));
    return Math.round((Math.max(...levels.slice(a, b)) / top) * 9);
  }).join('');
}

function paintRecorder() {
  const on = Boolean(rec && chat && rec.cid === chat.cid);
  $('recorder').hidden = !on;
  if (chat) $('composer').hidden = on || $('chat-closed').hidden === false;
  if (!on) return;
  $('rec-time').textContent = rec.state === 'asking' ? 'Micro…' : durationLabel(rec.dur - (rec.dur % 1000)); // secondes entières écoulées
  $('recorder').classList.toggle('live', rec.state === 'on');
  $('rec-send').disabled = rec.state === 'asking' || rec.state === 'sending';
  const bars = $('rec-levels');
  const shown = rec.levels.slice(-48);
  while (bars.children.length < shown.length) bars.append(h('i'));
  while (bars.children.length > shown.length) bars.lastChild.remove();
  shown.forEach((v, i) => { bars.children[i].style.height = `${Math.round(4 + v * 24)}px`; });
}

// ── Messages vocaux : lecture ──

const player = new Audio();
player.preload = 'auto';
let playing = { id: '', ready: false };
// Silence très court : sur iPhone, le premier son doit partir pendant l'appui,
// même si le vocal n'est pas encore téléchargé.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

async function toggleVoice(id) {
  if (!chat || rec) return;
  const { cid } = chat;
  if (playing.id === id && playing.ready) {
    if (player.paused) player.play().catch(voiceFailed);
    else player.pause();
    return;
  }
  const mine = { id, ready: false };
  stopPlayer();
  playing = mine;
  if (!mediaCache.has(id)) { player.src = SILENCE; player.play().catch(() => {}); }
  paintVoice(id);
  try {
    const src = await loadMedia(cid, id);
    if (playing !== mine) return;
    if (!src) throw new UserError('Ce vocal n\'est plus disponible.');
    player.src = src;
    player.defaultPlaybackRate = speed;
    player.playbackRate = speed;
    mine.ready = true;
    await player.play();
  } catch (e) {
    if (playing === mine) voiceFailed(e);
  }
}

const SPEEDS = [1, 1.5, 2];
let speed = 1;

function changeSpeed() {
  speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  player.playbackRate = speed;
  paintVoice(playing.id);
}

function voiceFailed(e) {
  if (e?.name === 'AbortError') return; // remplacé par un autre vocal
  const blocked = e?.name === 'NotAllowedError';
  console.warn('Lecture du vocal :', e?.name || e);
  if (!blocked) stopPlayer();
  toast(blocked ? 'Appuie encore une fois pour écouter.' : e instanceof UserError ? e.message : 'Ce vocal ne peut pas être lu sur cet appareil.', blocked ? '' : 'error');
}

function stopPlayer() {
  const { id } = playing;
  playing = { id: '', ready: false };
  player.pause();
  if (id) paintVoice(id);
}

for (const type of ['play', 'pause', 'timeupdate']) player.addEventListener(type, () => { if (playing.ready) paintVoice(playing.id); });
player.addEventListener('ended', () => { if (playing.ready) stopPlayer(); });

/** Met à jour bouton, barres et durée d'un vocal affiché. */
function paintVoice(id) {
  const el = $('msgs').vcNodes?.get(id)?.querySelector('.voice');
  if (!el) return;
  const total = Number(el.dataset.dur);
  const mine = playing.id === id;
  const on = mine && playing.ready && !player.paused;
  const at = mine && playing.ready ? player.currentTime * 1000 : 0;
  const button = el.querySelector('button');
  const state = mine && !playing.ready ? 'load' : on ? 'pause' : 'play';
  if (button.dataset.state !== state) {
    button.dataset.state = state;
    button.replaceChildren(icon(state === 'pause' ? 'pause' : 'play'));
    button.setAttribute('aria-label', on ? 'Mettre en pause' : `Écouter le vocal de ${durationLabel(total)}`);
  }
  const bars = el.querySelectorAll('.wave i');
  const done = total ? (at / total) * bars.length : 0;
  bars.forEach((b, i) => b.classList.toggle('done', i < done));
  el.querySelector('time').textContent = durationLabel(at > 0 ? at : total);
  const fast = el.querySelector('.speed');
  fast.hidden = !(mine && playing.ready);
  fast.textContent = `${String(speed).replace('.', ',')}×`;
}

// ── Réaction et suppression ──

/** Pose, change ou retire ma réaction. Le cœur garde la forme « true » des versions précédentes. */
function react(id, emoji) {
  const m = chat?.msgs.get(id);
  if (!m || m.deleted || m.pending) return;
  if (!canWrite()) { toast(CLOSED, 'error'); return; }
  const { cid } = chat;
  const off = m.reactions.get(S.uid) === emoji;
  if (!off) popEmoji(id, emoji);
  const sent = updateDoc(ref.message(cid, id), { [`likes.${S.uid}`]: off ? deleteField() : emoji === '❤️' ? true : emoji });
  (emoji === '❤️' ? sent : newRules(sent)).then(() => {
    const conv = S?.convs.get(cid);
    if (off || !push || !conv || m.from === S.uid || conv.mute[m.from]) return;
    const me = nameOf(S.uid);
    push.send({ cid, to: [m.from], title: conv.group ? conv.name : me, body: `${conv.group ? `${me} a` : 'A'} réagi ${emoji} à ton message` });
  }).catch((e) => {
    console.error(e);
    toast(`Réaction non envoyée. ${explain(e)}`, 'error');
  });
}

const toggleLike = (id) => react(id, chat?.msgs.get(id)?.reactions.get(S.uid) || '❤️');

function popEmoji(id, emoji) {
  const bubble = $('msgs').vcNodes?.get(id)?.querySelector('.bubble');
  if (!bubble) return;
  const heart = h('span', { class: 'pop', 'aria-hidden': 'true', text: emoji });
  heart.addEventListener('animationend', () => heart.remove());
  setTimeout(() => heart.remove(), 1200);
  bubble.append(heart);
}

/** Toucher les réactions : qui a mis quoi. Seul mon emoji : il se retire directement. */
function openReactions(id) {
  const m = chat?.msgs.get(id);
  if (!m || !m.reactions.size) return;
  if (!extras || (m.reactions.size === 1 && m.reactions.has(S.uid))) { toggleLike(id); return; }
  extras.openReactions(m, () => toggleLike(id));
}

async function deleteMessage(cid, id) {
  requireOnline();
  let file = '';
  await runTransaction(db, async (tx) => {
    const conv = await tx.get(ref.conv(cid));
    const msg = await tx.get(ref.message(cid, id));
    if (!msg.exists() || msg.data().deleted) return;
    const old = msg.data();
    const gone = { deleted: true, text: '', likes: {}, w: 0, h: 0 };
    if ('reply' in old) gone.reply = '';
    if ('dur' in old) gone.dur = 0;
    if ('wave' in old) gone.wave = '';
    if ('size' in old) gone.size = 0;
    if ('n' in old) gone.n = 0;
    if (old.file) { gone.file = ''; gone.key = ''; file = old.file; }
    tx.update(ref.message(cid, id), gone);
    for (const part of mediaOf(cid, id, old)) tx.delete(part);
    if (conv.data().last?.id === id) tx.update(ref.conv(cid), { 'last.kind': 'deleted', 'last.text': '' });
  });
  // La clé est effacée : le fichier est déjà illisible. S'il reste, le ménage quotidien l'enlève.
  if (file) drive.remove(file).catch((e) => console.warn('Média pas encore retiré du Drive :', e.code || e));
}

/** Appui long : la bulle reste en place, réactions au-dessus, actions en dessous. */
function openMessageMenu(id) {
  const m = chat?.msgs.get(id);
  const live = $('msgs').vcNodes?.get(id)?.querySelector('.bubble-in');
  if (!m || m.deleted || !live) return;
  if (navigator.vibrate) navigator.vibrate(10);
  const { cid, group } = chat;
  const spot = live.getBoundingClientRect();
  const el = h('dialog', { class: `menu ${m.from === S.uid ? 'me' : 'them'}`, 'aria-label': 'Message', 'data-theme': $('chat-box').dataset.theme || '' });
  el.style.setProperty('--h', $('msgs').style.getPropertyValue('--h'));
  const api = modal(el);
  const then = (run) => () => { api.close(); run(); };
  const usable = canWrite() && !m.pending;

  const erase = async () => {
    const sure = await ask({ title: 'Supprimer ce message ?', text: `Il sera effacé pour ${group ? 'tout le groupe' : 'vous deux'}. Cette action est définitive.`, ok: 'Supprimer', danger: true });
    if (sure) await deleteMessage(cid, id).catch((e) => { console.error(e); toast(explain(e), 'error'); });
  };

  const ghost = live.cloneNode(true);
  ghost.querySelector('.likes').remove();
  const mine = m.reactions.get(S.uid);
  const bar = h('div', { class: 'react-bar' },
    [...new Set([...QUICK, ...(mine ? [mine] : [])])].map((emoji) => h('button', { type: 'button', text: emoji, 'aria-label': `Réagir avec ${emoji}`, 'aria-pressed': String(mine === emoji), onclick: then(() => react(id, emoji)) })),
    extras && h('button', { class: 'more', type: 'button', 'aria-label': 'Autres emojis', onclick: then(() => extras.openEmojis('Réagir', (emoji) => react(id, emoji))) }, icon('plus')));
  const stack = h('div', { class: 'menu-stack' },
    usable && bar,
    ghost,
    h('div', { class: 'menu-list' },
      h('p', { class: 'fine', text: m.pending ? 'En cours d\'envoi' : stampLabel(m.time) }),
      usable && menuRow('reply', 'Répondre', then(() => setReply(id))),
      extras && !m.pending && !m.once && m.kind !== 'call' && menuRow('forward', 'Transférer', then(() => extras.openForward(cid, m))),
      m.kind === 'text' && menuRow('copy', 'Copier le texte', then(() => copyText(m.text, 'Message copié'))),
      usable && canEdit(m) && menuRow('pencil', 'Modifier', then(() => startEdit(id))),
      m.kind === 'file' && !m.pending && menuRow('save', 'Enregistrer le fichier', then(() => openFile(id))),
      m.kind === 'image' && (!m.once || (m.once === 'new' && m.from !== S.uid)) && menuRow('image', 'Voir la photo', then(() => openViewer(id))),
      m.from === S.uid && !m.pending && menuRow('trash', 'Supprimer pour tout le monde', then(erase), { danger: true })));
  el.append(stack);

  // La bulle garde sa place à l'écran, sauf si le menu dépasserait en haut ou en bas.
  const room = window.innerHeight - 16;
  const others = stack.offsetHeight - ghost.offsetHeight;
  if (stack.offsetHeight > room) ghost.style.maxHeight = `${Math.max(60, room - others)}px`;
  const top = Math.max(8, Math.min(spot.top - ghost.offsetTop, window.innerHeight - stack.offsetHeight - 8));
  stack.style.top = `${top}px`;
  if (m.from === S.uid) stack.style.right = `${Math.max(8, document.documentElement.clientWidth - spot.right)}px`;
  else stack.style.left = `${Math.max(8, spot.left)}px`;
  stack.style.setProperty('--w', `${spot.width}px`);
}

// ── Images reçues : chargées quand elles approchent de l'écran ──// ── Images reçues : chargées quand elles approchent de l'écran ──

const mediaCache = new Map(); // id du message → adresse blob: (ou data: pour une ancienne image)

const blobUrl = (bytes, mime) => URL.createObjectURL(new Blob([bytes], { type: mime === 'image/jpeg' || VOICE_MIMES.includes(mime) ? mime : 'audio/mp4' }));

/** Contenu en clair d'une photo ou d'un vocal, d'où qu'il vienne. */
async function contentOf(cid, m) {
  if (m.job) return { bytes: m.job.bytes, mime: m.job.mime };
  const mime = m.kind === 'image' ? 'image/jpeg' : m.mime || 'audio/mp4';
  if (m.file) return { bytes: await drive.read(cid, m), mime };
  // Avant la version 2.0 : dans Firestore, jusqu'à expiration.
  let snap = await getDocFromCache(ref.media(cid, m.id)).catch(() => null);
  if (!snap || !snap.exists()) snap = await getDoc(ref.media(cid, m.id));
  if (!snap.exists()) throw new UserError('Ce média n\'est plus disponible.');
  const old = snap.data();
  return { bytes: Uint8Array.from(atob(old.data), (c) => c.charCodeAt(0)), mime: old.mime || mime };
}

function forgetMedia() {
  for (const src of mediaCache.values()) if (src.startsWith('blob:')) URL.revokeObjectURL(src);
  mediaCache.clear();
}

const mediaWatcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    mediaWatcher.unobserve(e.target);
    if (e.target.classList.contains('voice')) loadMedia(e.target.dataset.cid, e.target.dataset.mid).catch(() => {}); // réessayé à l'appui
    else showMedia(e.target);
  }
}, { root: $('msgs'), rootMargin: '800px 0px' });

async function messageOf(cid, id) {
  const known = chat?.cid === cid && (chat.msgs.get(id) || pendingMedia(cid).find((m) => m.id === id));
  if (known) return known;
  let d = await getDocFromCache(ref.message(cid, id)).catch(() => null);
  if (!d?.exists()) d = await getDoc(ref.message(cid, id));
  if (!d.exists()) throw new UserError('Ce message n\'est plus disponible.');
  return readMessage(d);
}

const loading = new Map(); // id → chargement en cours, partagé

async function loadMedia(cid, id) {
  if (mediaCache.has(id)) return mediaCache.get(id);
  if (!loading.has(id)) {
    loading.set(id, messageOf(cid, id).then((m) => contentOf(cid, m)).then(({ bytes, mime }) => {
      if (mediaCache.has(id)) return mediaCache.get(id); // chargé entre-temps
      const src = blobUrl(bytes, mime);
      if (chat?.cid === cid) mediaCache.set(id, src);
      return src;
    }).finally(() => loading.delete(id)));
  }
  return loading.get(id);
}

async function showMedia(frame) {
  const { cid, mid } = frame.dataset;
  try {
    const src = await loadMedia(cid, mid);
    if (!src) throw new UserError('Photo indisponible');
    if (!frame.isConnected) return;
    frame.replaceChildren(h('img', { src, alt: 'Photo', draggable: 'false' }));
  } catch (e) {
    if (!(e instanceof UserError)) console.warn('Photo non chargée :', e.code || e);
    // Disparue pour de bon, ou simple panne : ce n'est pas la même chose à lire.
    const lost = ['gone', 'corrupt'].includes(e.code);
    frame.replaceChildren(h('button', {
      class: 'retry',
      type: 'button',
      text: lost ? 'Photo plus disponible' : e.code === 'owner' ? 'Drive de l\'expéditeur déconnecté. Réessayer' : 'Photo non chargée. Réessayer',
      onclick: () => { frame.replaceChildren(); showMedia(frame); },
    }));
  }
}

async function openViewer(id) {
  if (!chat) return;
  const { cid } = chat;
  const m = chat.msgs.get(id);
  if (m?.once) { openOnce(m); return; }
  if (extras) {
    const photos = sortedMessages().filter((x) => x.kind === 'image' && !x.deleted && !x.once);
    extras.openViewer(cid, photos.map((x) => ({ id: x.id, from: x.from, time: x.time })), id);
    return;
  }
  const s = sheet('Photo');
  try {
    const src = await loadMedia(cid, id);
    s.body.append(src ? h('img', { src, alt: 'Photo en grand' }) : h('p', { text: 'Cette photo n\'est plus disponible.' }));
  } catch (e) {
    s.body.append(h('p', { text: explain(e) }));
  }
}

/** Photo à voir une fois : affichée, puis aussitôt effacée du serveur. */
async function openOnce(m) {
  if (m.from === S.uid) { toast(m.once === 'new' ? 'Seule l\'autre personne peut l\'ouvrir, une fois' : 'Cette photo a été ouverte'); return; }
  if (m.once !== 'new') { toast('Cette photo a déjà été vue'); return; }
  if (!extras) return;
  const { cid } = chat;
  try {
    requireOnline();
    const src = await loadMedia(cid, m.id);
    if (!src) throw new UserError('Cette photo n\'est plus disponible.');
    extras.openViewer(cid, [{ id: m.id, from: m.from, time: m.time }], m.id, { once: true });
    const batch = writeBatch(db);
    batch.update(ref.message(cid, m.id), { once: 'seen', ...(m.file && { key: '' }) });
    if (!m.file) batch.delete(ref.media(cid, m.id));
    await batch.commit();
    mediaCache.delete(m.id);
    if (m.file) drive.purge(cid, [m.id]).catch((e) => console.warn('Photo vue pas encore retirée du Drive :', e.code || e));
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    toast(explain(e), 'error');
  }
}

// ── Rendu de la conversation ──// ── Rendu de la conversation ──

function renderChat() {
  const { other, group, cid } = chat;
  const conv = S.convs.get(cid);
  const friend = group ? Boolean(conv) : S.friends.has(other);

  if (group) {
    const sig = conv ? `g|${convAvatarSig(conv)}` : 'g';
    if (conv && $('chat-avatar').vcSig !== sig) { $('chat-avatar').vcSig = sig; $('chat-avatar').replaceChildren(convAvatar(conv, 's')); }
  } else {
    setAvatar($('chat-avatar'), other, 's', { dot: true });
  }
  $('chat-name').textContent = group ? conv?.name || '…' : nameHere(other);
  const theme = /^[a-z]{1,12}$/.test(conv?.theme || '') ? conv.theme : '';
  if ($('chat-box').dataset.theme !== theme) $('chat-box').dataset.theme = theme;
  const typing = chat.typers.length > 0;
  const idle = group ? `${conv?.members.length || 0} ${plural(conv?.members.length || 0, 'membre', 'membres')}` : presenceLabel(other);
  const status = !friend ? '' : typing ? typingLabel() : idle;
  if ($('chat-status').textContent !== status) $('chat-status').textContent = status;
  $('chat-status').classList.toggle('on', friend && (typing || (!group && isOnline(other))));
  for (const id of ['btn-call', 'btn-video']) $(id).hidden = group || !friend || !calls || !S.conf.calls;
  if (!S.conf.files) $('btn-file').hidden = true;
  else if (!$('input').value.trim() && !chat.edit) $('btn-file').hidden = false;
  const short = conv && conv.ttl < LIFE_MAX;
  $('eph-bar').hidden = !conv?.eph && !short;
  $('eph-text').textContent = conv?.eph
    ? 'Chat éphémère : tout s\'efface quand vous êtes partis tous les deux.'
    : `Les messages s'effacent au bout de ${lifeLabel(conv?.ttl || LIFE_MAX)}.`;

  const closed = group ? S.ready.convs && !conv && chat.wasIn : S.ready.friends && !friend;
  $('chat-closed').hidden = !closed;
  if (closed) {
    if (rec) cancelVoice();
    const blocked = S.blocks.has(other);
    $('chat-closed-text').textContent = group
      ? 'Tu ne fais plus partie de ce groupe.'
      : blocked
        ? 'Tu as bloqué cette personne.'
        : 'Vous n\'êtes plus en contact. Son code ami permet de reprendre la conversation.';
    $('chat-closed-btn').hidden = group;
    $('chat-closed-btn').textContent = blocked ? 'Débloquer' : 'Saisir son code ami';
    $('chat-closed-btn').onclick = (e) => (blocked ? busy(e.currentTarget, () => unblock(other)) : openAdd());
  }
  paintRecorder();
  renderMessages();
}

function sortedMessages() {
  // Les messages en cours d'envoi restent en bas, même si l'horloge retarde.
  const conv = S.convs.get(chat.cid);
  return [...chat.msgs.values(), ...pendingMedia(chat.cid)].filter((m) => m.pending || !isOver(m.time, conv)).sort((a, b) => (Number(a.pending) - Number(b.pending)) || (a.time - b.time) || (a.id < b.id ? -1 : 1));
}

function renderMessages() {
  const box = $('msgs');
  const list = sortedMessages();
  const items = [];

  if (!chat.loaded) {
    items.push({ key: '~loading', sig: '', make: () => h('p', { class: 'loading', text: 'Chargement des messages…' }) });
  } else if (chat.done) {
    const conv = S.convs.get(chat.cid);
    const since = chat.group ? 0 : S.friends.get(chat.other)?.since;
    const empty = list.length === 0;
    items.push({
      key: '~intro',
      sig: `${conv ? convAvatarSig(conv) : avatarSig(chat.other)}|${conv?.name}|${since}|${empty}|${conv?.ttl}`,
      make: () => h('div', { class: 'intro' },
        conv ? convAvatar(conv, 'xl') : !chat.group && avatar(chat.other, 'xl'),
        h('p', { class: 'person-name', text: conv ? titleOf(conv) : nameOf(chat.other) }),
        since > 0 && h('p', { class: 'fine', text: `Amis depuis le ${fDateYear.format(since)}` }),
        conv?.group && h('p', { class: 'fine', text: conv.members.map((u) => (u === S.uid ? 'Toi' : firstName(u))).join(', ') }),
        h('p', { class: 'fine', text: `Les messages sont gardés ${lifeLabel(conv?.ttl || LIFE_MAX)}.` }),
        empty && canWrite() && h('p', { text: 'Écris un message.' })),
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
      sig: `${m.kind}|${m.deleted}|${m.reply}|${m.once}|${m.edited ? m.text : ''}|${m.job ? `${m.job.state}${m.job.error}` : ''}`,
      make: () => messageEl(m),
      patch: (el) => patchMessage(el, m, first, last),
    });
  });

  const latest = list[list.length - 1];
  if (latest && latest.from === S.uid && !latest.deleted) {
    const label = latest.job?.state === 'failed' ? 'Non envoyé' : latest.pending ? 'Envoi…' : receiptOf(latest);
    items.push({ key: '~status', sig: label, make: () => h('p', { class: 'receipt', text: label }) });
  }
  if (chat.typers.length && canWrite()) {
    const [who] = chat.typers;
    items.push({
      key: '~typing',
      sig: avatarSig(who),
      make: () => h('div', { class: 'msg them first last' }, avatar(who, 'xs'), h('div', { class: 'bubble typing', role: 'img', 'aria-label': `${nameOf(who)} est en train d'écrire` }, h('i'), h('i'), h('i'))),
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
  tint();
  if (box.scrollTop < 240) loadOlder(); // écran pas encore rempli, ou déjà tout en haut
}

/** Un seul dégradé pour tout l'écran : chaque bulle en montre la part où elle se trouve. */
let tinting = false;
function tint() {
  if (tinting) return;
  tinting = true;
  requestAnimationFrame(() => {
    tinting = false;
    const box = $('msgs');
    const area = box.getBoundingClientRect();
    if (!area.height) return;
    const spots = [];
    for (const el of box.querySelectorAll('.me .bubble')) {
      const at = el.getBoundingClientRect();
      if (at.bottom > area.top - 60 && at.top < area.bottom + 60) spots.push([el, Math.round(area.top - at.top)]);
    }
    box.style.setProperty('--h', `${Math.round(area.height)}px`);
    for (const [el, y] of spots) el.style.setProperty('--y', `${y}px`);
  });
}

function receiptOf(m) {
  const conv = S.convs.get(chat.cid);
  // Réciproque : qui masque ses confirmations ne voit pas celles des autres.
  if (!conv?.group) return S.prefs.read && (conv?.seenByOther || 0) >= m.time ? seenLabel(conv.seenByOther) : 'Envoyé';
  const others = conv.members.filter((u) => u !== S.uid);
  const seen = others.filter((u) => (conv.readAt[u] || 0) >= m.time);
  if (!seen.length) return 'Envoyé';
  return seen.length === others.length && others.length > 1 ? 'Vu par tous' : `Vu par ${seen.map(firstName).join(', ')}`;
}

function messageEl(m) {
  const mine = m.from === S.uid;
  let bubble;
  if (m.deleted) {
    bubble = h('div', { class: 'bubble gone', text: 'Message supprimé' });
  } else if (m.once) {
    const seen = m.once === 'seen';
    bubble = h('div', { class: `bubble once${seen ? ' seen' : ''}` }, icon('once'), mine ? (seen ? 'Photo ouverte' : 'Photo à voir une fois') : (seen ? 'Photo vue' : 'Voir la photo'));
  } else if (m.kind === 'image') {
    const frame = h('div', { class: 'photo', 'data-cid': chat.cid, 'data-mid': m.id });
    frame.style.aspectRatio = `${m.w} / ${m.h}`;
    frame.style.width = `${Math.round(Math.min(260, 340 * (m.w / m.h)))}px`;
    if (mediaCache.has(m.id)) frame.append(h('img', { src: mediaCache.get(m.id), alt: 'Photo', draggable: 'false' }));
    else mediaWatcher.observe(frame);
    bubble = h('div', { class: 'bubble image' }, frame);
  } else if (m.kind === 'audio') {
    const voice = h('div', { class: 'voice', 'data-cid': chat.cid, 'data-mid': m.id, 'data-dur': m.dur },
      h('button', { type: 'button' }),
      h('span', { class: 'wave', 'aria-hidden': 'true' }, [...(m.wave || '3'.repeat(40))].map((v) => { const b = h('i'); b.style.height = `${4 + Number(v) * 2.4}px`; return b; })),
      h('time'),
      h('button', { class: 'speed', type: 'button', 'aria-label': 'Vitesse de lecture', hidden: true }));
    if (!mediaCache.has(m.id)) mediaWatcher.observe(voice);
    bubble = h('div', { class: 'bubble' }, voice);
  } else if (m.kind === 'call') {
    bubble = h('div', { class: 'bubble call-log' }, icon(m.text === 'video' ? 'video' : 'phone'), h('span', {}, callLabel(m), h('button', { class: 'again', type: 'button', text: 'Rappeler' })));
  } else if (m.kind === 'file') {
    const name = cleanName(m.text);
    const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toUpperCase();
    bubble = h('div', { class: 'bubble' }, h('button', { class: 'file', type: 'button', 'aria-label': `Ouvrir le fichier ${name}` },
      h('span', { class: 'file-type' }, ext || icon('file')), h('span', {}, h('b', { text: name }), h('span', { text: sizeLabel(m.size) }))));
  } else {
    bubble = h('div', { class: `bubble${isJumbo(m.text) ? ' jumbo' : ''}` }, ...withLinks(m.text));
  }
  const fresh = chat.loaded && (m.pending || m.time > chat.since) && !m.edited;
  const tag = m.deleted ? '' : [m.fwd && 'Transféré', m.edited && 'Modifié'].filter(Boolean).join(', ');
  return h('div', { class: `msg ${mine ? 'me' : 'them'}${fresh ? ' new' : ''}`, 'data-id': m.id },
    h('span', { class: 'sr', text: mine ? 'Toi : ' : `${nameOf(m.from)} : ` }),
    !mine && h('span', { class: 'msg-av' }),
    h('div', { class: 'bubble-box' },
      chat.group && !mine && h('span', { class: 'msg-name' }),
      tag && h('span', { class: 'msg-tag', text: tag }),
      !m.deleted && m.reply && h('button', { class: 'quote', type: 'button', 'aria-label': 'Aller au message cité' }, h('b'), h('span')),
      h('div', { class: 'bubble-in' }, bubble, h('button', { class: 'likes', type: 'button', hidden: true })),
      m.job && jobEl(m.job)),
    !m.deleted && !m.job && h('button', { class: 'msg-more', type: 'button', 'aria-label': 'Options du message' }, icon('dots')),
    h('time', { class: 'msg-at', 'aria-hidden': 'true' }));
}

/** Avancement d'un envoi, ou raison de son échec. */
function jobEl(job) {
  const drop = h('button', { type: 'button', text: job.state === 'failed' ? 'Supprimer' : 'Annuler', onclick: () => discardJob(job) });
  if (job.state !== 'failed') return h('div', { class: 'job' }, h('progress', { max: 1, value: job.done, 'aria-label': 'Envoi' }), drop);
  return h('div', { class: 'job failed' }, h('span', { text: job.error }), h('button', { type: 'button', text: 'Réessayer', onclick: () => { queueJob(job); } }), drop);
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
  const name = el.querySelector('.msg-name');
  if (name) { name.hidden = !first; name.textContent = nameHere(m.from); }
  const at = el.querySelector('.msg-at');
  const hour = m.pending ? '' : fTime.format(m.time);
  if (at.textContent !== hour) { at.textContent = hour; el.querySelector('.bubble').title = m.pending ? '' : fFull.format(m.time); }
  const quote = el.querySelector('.quote');
  if (quote) {
    const cited = quotedMessage(m.reply); // false : en cours de lecture
    quote.firstChild.textContent = cited ? authorOf(cited) : '';
    quote.lastChild.textContent = cited === false ? '…' : excerptOf(cited);
  }
  if (m.kind === 'audio' && !m.deleted) requestAnimationFrame(() => paintVoice(m.id));
  const likes = el.querySelector('.likes');
  likes.hidden = m.likes.length === 0;
  const kinds = [...new Set(m.reactions.values())].slice(0, 3).join('');
  likes.textContent = m.likes.length > 1 ? `${kinds} ${m.likes.length}` : kinds;
  likes.setAttribute('aria-label', `Réactions : ${[...m.reactions.values()].join(' ')}`);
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

// ── Gestes : double-appui = ❤️, appui long = options, glisser à droite = répondre,
// glisser à gauche = voir l'heure des messages, appui sur une photo = agrandir ──

function setupGestures() {
  const box = $('msgs');
  let press = null;
  let tap = null;
  let hiding = 0; // les heures disparaissent une fois les bulles revenues
  const messageAt = (target) => target.closest?.('.bubble')?.closest('.msg')?.dataset.id;
  const cancel = () => {
    if (!press) return;
    clearTimeout(press.timer);
    if (press.row) { press.row.style.transform = ''; press.hint.remove(); }
    if (press.mode === 'times') {
      box.classList.remove('sliding');
      box.style.setProperty('--slide', '0px');
      hiding = setTimeout(() => { box.classList.remove('timed'); box.scrollLeft = 0; }, 220);
    }
    press = null;
  };

  box.addEventListener('pointerdown', (e) => {
    cancel();
    const id = messageAt(e.target);
    const touch = e.pointerType !== 'mouse';
    if (e.button !== 0 || (!id && !touch)) return;
    const button = Boolean(e.target.closest('button')); // « écouter » : on peut glisser depuis le bouton
    press = { id, button, touch, x: e.clientX, y: e.clientY, timer: null, mode: '' };
    if (touch && id && !button) {
      press.timer = setTimeout(() => { press = null; tap = null; openMessageMenu(id); }, 480);
    }
  });
  box.addEventListener('pointermove', (e) => {
    if (!press) return;
    const dx = e.clientX - press.x;
    const dy = Math.abs(e.clientY - press.y);
    if (!press.mode) {
      if (dy <= 10 && Math.abs(dx) <= 10) return;
      clearTimeout(press.timer);
      const sideways = press.touch && Math.abs(dx) > dy * 2;
      // Vers la droite, sauf depuis le bord gauche (retour de Safari).
      if (sideways && dx > 0 && press.id && press.x > 28) {
        const el = $('msgs').vcNodes?.get(press.id);
        press.mode = 'reply';
        press.row = el.querySelector('.bubble-box');
        press.hint = h('span', { class: 'pull', 'aria-hidden': 'true' }, icon('reply'));
        el.append(press.hint);
      } else if (sideways && dx < 0) {
        press.mode = 'times';
        clearTimeout(hiding);
        box.classList.add('timed', 'sliding');
      } else { cancel(); return; }
    }
    if (press.mode === 'reply') {
      press.pull = Math.max(0, Math.min(72, dx));
      press.row.style.transform = `translateX(${press.pull}px)`;
      press.hint.style.opacity = String(Math.min(1, press.pull / 52));
      press.hint.classList.toggle('ready', press.pull > 52);
    } else {
      box.style.setProperty('--slide', `${Math.max(-60, Math.min(0, dx + 10))}px`);
    }
  });
  box.addEventListener('pointercancel', cancel);
  box.addEventListener('scroll', () => { if (!press?.mode) cancel(); }, { passive: true });
  box.addEventListener('pointerup', (e) => {
    if (!press) return;
    const { id, mode, pull, button } = press;
    cancel();
    if (mode) { if (mode === 'reply' && pull > 52) setReply(id); return; }
    if (button || !id) return; // l'appui simple sur un bouton est traité par « click »
    const now = Date.now();
    if (tap && tap.id === id && now - tap.at < 320) {
      clearTimeout(tap.timer);
      tap = null;
      toggleLike(id);
      return;
    }
    const photo = e.target.closest('.photo, .once') && !e.target.closest('button');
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
    else if (e.target.closest('.likes')) openReactions(id);
    else if (e.target.closest('.quote')) jumpTo(chat.msgs.get(id)?.reply);
    else if (e.target.closest('.file')) openFile(id);
    else if (e.target.closest('.again')) startCall(chat.msgs.get(id)?.text === 'video' ? 'video' : 'audio');
    else if (e.target.closest('.voice .speed')) changeSpeed();
    else if (e.target.closest('.voice button')) toggleVoice(id);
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
  $('btn-image').append(icon('camera'));
  $('btn-file').append(icon('clip'));

  $('btn-heart').append(icon('heart'));
  $('btn-emoji').append(icon('smile'));
  for (const [id, name] of [['chat-search-close', 'close'], ['chat-search-up', 'back'], ['chat-search-down', 'back']]) $(id).append(icon(name));
  $('btn-send').append(icon('send'));
  $('btn-mic').append(icon('mic'));
  $('btn-call').append(icon('phone'));
  $('btn-video').append(icon('video'));
  $('rec-cancel').append(icon('trash'));
  $('rec-send').append(icon('send'));
  $('reply-close').append(icon('close'));
  $('eph-bar').prepend(icon('timer'));
  for (const [id, name] of [['btn-copy', 'copy'], ['btn-share', 'share'], ['btn-regen', 'refresh']]) $(id).querySelector('span').append(icon(name));
  for (const a of document.querySelectorAll('.tabs a')) {
    a.querySelector('.tab-icon').append(icon({ messages: 'chat', contacts: 'people', profil: 'user' }[a.dataset.tab]));
    // Changer d'onglet n'empile pas d'historique : « retour » reste prévisible.
    a.addEventListener('click', (e) => { e.preventDefault(); location.replace(a.getAttribute('href')); });
  }

  $('btn-login').addEventListener('click', login);
  $('login-window').addEventListener('click', () => loginWithWindow($('login-window')));
  $('fatal-logout').addEventListener('click', () => leave());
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
  $('drive-connect').addEventListener('click', connectDrive);
  $('drive-retry').addEventListener('click', () => startSession(driveUser));
  $('drive-logout').addEventListener('click', logout);
  $('btn-drive').addEventListener('click', (e) => unlinkDrive(e.currentTarget));
  $('btn-admin').addEventListener('click', () => { if (admin) admin.open(); });
  $('f-notif').addEventListener('change', toggleNotifications);

  $('file-photo').addEventListener('change', (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file && S) openCropper(file);
  });
  $('file-image').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length && S) pickImages(files);
  });
  $('file-doc').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length && S) pickFiles(files);
  });
  // Coller ou déposer des photos et des fichiers.
  $('input').addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    // Un texte copié depuis Word arrive aussi en image : le texte passe avant.
    if (!files.length || e.clipboardData.getData('text/plain')) return;
    e.preventDefault();
    takeFiles(files);
  });
  const carries = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  $('chat-box').addEventListener('dragover', (e) => { if (carries(e) && canWrite()) { e.preventDefault(); $('chat-box').classList.add('drop'); } });
  $('chat-box').addEventListener('dragleave', (e) => { if (!$('chat-box').contains(e.relatedTarget)) $('chat-box').classList.remove('drop'); });
  $('chat-box').addEventListener('drop', (e) => {
    if (!carries(e)) return;
    e.preventDefault();
    $('chat-box').classList.remove('drop');
    if (!canWrite()) { toast(CLOSED, 'error'); return; }
    takeFiles([...e.dataTransfer.files]);
  });
  // Lâché à côté : le navigateur ne doit pas quitter l'app pour ouvrir le fichier.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => { if (carries(e)) e.preventDefault(); });

  $('chat-back').addEventListener('click', leaveChat);
  $('chat-who').addEventListener('click', openSettings);
  $('chat-info').addEventListener('click', openSettings);
  $('btn-mic').addEventListener('click', startVoice);
  $('rec-cancel').addEventListener('click', cancelVoice);
  $('rec-send').addEventListener('click', sendVoice);
  $('reply-close').addEventListener('click', () => (chat?.edit ? stopEdit() : setReply('')));
  $('btn-heart').addEventListener('click', sendHeart);
  $('btn-emoji').addEventListener('click', () => { if (extras) extras.openEmojis('Emojis', insertText, { keep: true }); });
  $('chat-search-close').addEventListener('click', () => extras.closeSearch());
  $('chat-search-up').addEventListener('click', (e) => extras.searchUp(e.currentTarget));
  $('chat-search-down').addEventListener('click', () => extras.searchDown());
  $('chat-search-input').addEventListener('input', () => extras.search());
  $('chat-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); extras.searchUp($('chat-search-up')); }
    if (e.key === 'Escape') extras.closeSearch();
  });
  $('filters').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && S) { S.filter = b.dataset.filter; render(); }
  });
  $('f-online').addEventListener('change', (e) => {
    savePrefs({ online: e.target.checked });
    if (e.target.checked) startPresence(); else beat(true); // retire ma présence tout de suite
  });
  $('f-read').addEventListener('change', (e) => savePrefs({ read: e.target.checked }));
  $('btn-call').addEventListener('click', () => startCall('audio'));
  $('btn-video').addEventListener('click', () => startCall('video'));
  $('btn-image').addEventListener('click', () => $('file-image').click());
  $('btn-file').addEventListener('click', () => $('file-doc').click());
  $('call-bar').addEventListener('click', () => { if (calls) calls.takeOver(); });
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); sendText(); });
  // Garder le clavier ouvert quand on touche le bouton d'envoi.
  $('btn-send').addEventListener('pointerdown', (e) => e.preventDefault());
  $('input').addEventListener('input', () => onInput());
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chat?.edit) { stopEdit(); return; }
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
    tint();
    if (box.scrollTop < 240) loadOlder();
  }, { passive: true });
  // Clavier qui s'ouvre, rotation : on garde le dernier message visible.
  new ResizeObserver(() => { if (chat?.pinned) box.scrollTop = box.scrollHeight; tint(); }).observe(box);
  $('to-bottom').addEventListener('click', scrollToEnd);
  setupGestures();
  setupRows();

  $('offline').hidden = navigator.onLine;
}

// ═════════════ Appels (calls.js) ═════════════
// Chargés à part : si ce fichier manque ou échoue, le reste de l'app continue.

function loadCalls() {
  if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) return;
  import('./calls.js').then((module) => {
    calls = module.createCalls({
      db, ref, doc, collection, writeBatch, onSnapshot, getDoc, getDocFromServer, updateDoc, runTransaction, serverTimestamp,
      randomId, isIos, h, icon, toast, explain: explainDevice, avatar, nameOf, durationLabel, serverNow, millis,
      me: () => S?.uid,
      isFriend: (uid) => Boolean(S?.friends.has(uid)),
      onStart: () => { cancelVoice(); stopPlayer(); },
      // Appel en cours sur un autre de mes appareils (ou avant un rechargement).
      onElsewhere: (conv) => {
        $('call-bar').hidden = !conv;
        $('call-bar').dataset.cid = conv?.cid || '';
        render();
      },
      onRing: (cid, kind) => notify(cid, { kind: 'call', text: kind }, true),
      log: (cid, kind, dur) => {
        if (!S?.friends.has(otherOf(cid))) return;
        commitMessage(cid, { kind: 'call', text: kind, dur }, kind === 'video' ? 'Appel vidéo' : 'Appel audio')
          .catch((e) => console.warn('Trace d\'appel non enregistrée :', e.code || e));
      },
    });
    if (S) calls.sync(S.pairs);
    render();
  }).catch((e) => console.warn('Appels indisponibles :', e));
}

// ═════════════ Administration (admin.js) ═════════════

/** Le serveur accepte cette lecture pour l'administrateur seulement. */
const provesAdmin = () => getDocFromServer(ref.adminProof()).then(() => true, () => false);

async function loadAdmin(uid) {
  if (!await provesAdmin()) return;
  try {
    const module = await import('./admin.js');
    if (S?.uid !== uid) return;
    admin = module.createAdmin({
      h, ref, toast, busy, ask, sheet, explain, norm, reconcile, skeleton, emptyItem, avatar, avatarSig, copyText,
      listen, stop, render, writeBatch: () => writeBatch(db), getDoc, getDocs, serverTimestamp, UserError, lifeLabel, LIVES,
      server: drive.admin, conf: () => S?.conf || DEFAULT_CONF,
       serverNow, millis, requireOnline,
      fDate: fDateYear,
      me: () => S?.uid,
      learn: (id, profile) => { if (S && !subs.has(`user:${id}`)) S.people.set(id, profile); },
    });
    render();
  } catch (e) {
    console.warn('Panneau d\'administration indisponible :', e);
  }
}

// ═════════════ Panneaux secondaires (extras.js) ═════════════

function loadExtras() {
  import('./extras.js').then((module) => {
    extras = module.createExtras({
      $, h, icon, ref, sheet, modal, toast, busy, norm, reconcile, emptyItem, explain, millis, stampLabel, avatar, nameOf, openConversation,
      getDocs, updateDoc, deleteField, serverTimestamp, newRules, loadMedia, isOver, destinations, forward, jumpTo,
      me: () => S?.uid,
      chat: () => chat,
      conv: (cid) => S?.convs.get(cid),
      authorName: (uid) => (uid === S?.uid ? 'Toi' : nameHere(uid)),
      messages: () => (chat ? sortedMessages() : []),
      loadMore: async () => {
        if (!chat) return;
        chat.pinned = false;
        loadOlder();
        for (let i = 0; i < 50 && chat?.loadingMore; i += 1) await wait(100);
      },
    });
    $('btn-emoji').hidden = false;
    if (S) render();
  }).catch((e) => console.warn('Panneaux secondaires indisponibles :', e));
}

// ═════════════ Notifications (push.js) ═════════════

function loadPush() {
  import('./push.js').then((module) => {
    push = module.createPush({
      ref, setDoc, deleteDoc, getDocs, serverTimestamp, UserError,
      within, randomId, serverNow, millis, isIos, isGroup, titleOf, nameOf, requireNewRules,
      installed: () => navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches,
      me: () => S?.uid,
      groups: () => (S?.ready.groups ? [...S.groups.keys()] : null),
      isBlocked: (uid) => Boolean(S?.blocks.has(uid)),
      hasNotRead: (cid, uid) => {
        const c = S?.convs.get(cid);
        return Boolean(c?.last && c.last.from === S.uid && (c.group ? (c.readAt[uid] || 0) < c.last.at : c.otherUnread));
      },
      lastSeen: (uid) => {
        const p = S?.presence.get(uid);
        if (p) return p.online ? p.lastSeen : null;
        return S?.pairs.get(pairId(S.uid, uid))?.seenByOther || null; // statut masqué : dernière lecture connue
      },
    });
    if (S) { push.resume(); render(); }
  }).catch((e) => console.warn('Notifications indisponibles :', e));
}

/** iPhone : seule une app posée sur l'écran d'accueil a le droit de notifier. */
function openInstallHelp() {
  const s = sheet('Activer les notifications');
  s.body.append(
    h('p', { text: 'Apple n\'autorise les notifications qu\'aux apps ajoutées à l\'écran d\'accueil.' }),
    h('ol', { class: 'steps' },
      h('li', { text: 'Dans Safari, touche Partager : le carré avec une flèche vers le haut. S\'il n\'est pas visible, touche d\'abord « ••• ».' }),
      h('li', { text: 'Fais défiler la liste, choisis « Sur l\'écran d\'accueil », puis « Ajouter ».' }),
      h('li', { text: 'Ouvre VibeChat depuis sa nouvelle icône et reconnecte-toi avec Google.' }),
      h('li', { text: 'Dans Profil, coche « Notifications », puis touche « Autoriser ».' })),
    h('button', { class: 'btn primary wide', type: 'button', text: 'J\'ai compris', onclick: () => s.close() }));
}

async function toggleNotifications() {
  const box = $('f-notif');
  const wanted = box.checked;
  if (push.state()?.install) { box.checked = false; openInstallHelp(); return; }
  const ok = await busy(box, () => (wanted ? push.enable() : push.disable()));
  if (ok) toast(wanted ? 'Notifications activées' : 'Notifications désactivées');
  render();
}

function startCall(kind) {
  if (!chat || chat.group || !calls) return;
  try {
    requireOnline();
    requireNewRules();
    if (!S.conf.calls) throw new UserError('Les appels sont coupés par l\'administrateur.');
    calls.start(chat.cid, chat.other, kind, S.convs.get(chat.cid));
  } catch (e) {
    toast(explain(e), 'error');
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch((e) => console.warn('Service worker non installé :', e));
  // Notification touchée : on ouvre la conversation.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && typeof e.data.open === 'string' && e.data.open) location.hash = `c/${e.data.open}`;
  });
}

try {
  start();
  window.vibeReady = true; // le filet de sécurité de index.html s'arrête ici
} catch (e) {
  console.error(e);
  window.vibeFail('VibeChat n\'a pas pu démarrer. Recharge la page. Si ça continue, vide les données de ce site dans les réglages de Safari.');
}
