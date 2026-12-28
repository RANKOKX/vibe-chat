// VibeChat : configuration et initialisation de Firebase.
// C'est le SEUL fichier à modifier : remplace les six valeurs ci-dessous par
// celles de la console Firebase (Paramètres du projet, « Vos applications »).
// Ces valeurs ne sont pas secrètes : la protection vient de firestore.rules.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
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

export let auth = null;
export let db = null;

if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app); // session conservée entre les visites
  auth.languageCode = 'fr';
  // Cache local : ouverture rapide, et les messages écrits hors connexion
  // partent au retour du réseau.
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
}

export {
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';

export {
  collection, doc, getDoc, getDocFromCache, getDocFromServer, setDoc, updateDoc,
  onSnapshot, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  serverTimestamp, increment, deleteField, terminate, clearIndexedDbPersistence,
  waitForPendingWrites,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
