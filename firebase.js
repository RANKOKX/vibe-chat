// VibeChat : configuration et initialisation de Firebase.
// C'est le SEUL fichier à modifier : remplace les six valeurs ci-dessous par
// celles de la console Firebase (Paramètres du projet, « Vos applications »).
// Ces valeurs ne sont pas secrètes : la protection vient de firestore.rules.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence,
  inMemoryPersistence, browserPopupRedirectResolver,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyA3-Qsh3l6LKtURmMfBbIaWQREBV_qZTjk',
  authDomain: 'vibechat-f235e.firebaseapp.com',
  projectId: 'vibechat-f235e',
  storageBucket: 'vibechat-f235e.firebasestorage.app',
  messagingSenderId: '387282293396',
  appId: '1:387282293396:web:4f3e11bbe60b3cbbee1a81',
};

// Tant que la configuration n'est pas remplie, l'app affiche un écran explicite.
export const isConfigured = ['apiKey', 'authDomain', 'projectId', 'appId']
  .every((k) => firebaseConfig[k] && !firebaseConfig[k].startsWith('REMPL'));

export let auth = null; // la session de l'utilisateur
export let google = null; // sert uniquement à ouvrir la fenêtre Google
export let db = null;

if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  // Deux instances, et c'est voulu. Sur iPhone, une instance capable d'ouvrir la
  // fenêtre Google attend le cadre de Google (jusqu'à une minute si le réseau est
  // lent) avant de dire si quelqu'un est connecté : la page restait blanche.
  // « auth » lit donc la session sans attendre Google, et « google » prépare la
  // fenêtre à part.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
  });
  google = initializeAuth(initializeApp(firebaseConfig, 'google'), {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  auth.languageCode = 'fr';
  google.languageCode = 'fr';
  // Cache local : ouverture rapide, et les messages écrits hors connexion
  // partent au retour du réseau.
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
}

export {
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, updateCurrentUser,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';

export {
  collection, doc, getDoc, getDocFromCache, getDocFromServer, setDoc, updateDoc,
  onSnapshot, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  serverTimestamp, increment, deleteField, terminate, clearIndexedDbPersistence,
  waitForPendingWrites,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
