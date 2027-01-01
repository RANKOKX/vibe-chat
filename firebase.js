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
export let db = null;

// Identifiant public du client Google de ce projet Firebase (Google Cloud, API et
// services, Identifiants, « Web client (auto created by Google Service) »). Il sert
// à la connexion directe sur iPhone, voir le README.
export const googleClientId = '387282293396-kjbfhpobpgu6cfq40fgqmka7n5rd3tcm.apps.googleusercontent.com';

if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  // Deux instances, et c'est voulu. Sur iPhone, une instance capable d'ouvrir la
  // fenêtre Google attend le cadre de Google (jusqu'à une minute si le réseau est
  // lent) avant de dire si quelqu'un est connecté : la page restait blanche.
  // « auth » lit donc la session sans attendre Google, et googleWindow() prépare
  // la fenêtre à part, seulement si on s'en sert.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
  });
  auth.languageCode = 'fr';
  // Cache local : ouverture rapide, et les messages écrits hors connexion
  // partent au retour du réseau.
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
}

let popupAuth = null;

export function googleWindow() {
  if (!popupAuth) {
    popupAuth = initializeAuth(initializeApp(firebaseConfig, 'google'), {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    popupAuth.languageCode = 'fr';
  }
  return popupAuth;
}

export {
  GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, updateCurrentUser,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';

export {
  collection, doc, getDoc, getDocs, getDocFromCache, getDocFromServer, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  serverTimestamp, increment, deleteField, terminate, clearIndexedDbPersistence,
  waitForPendingWrites, Bytes,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
