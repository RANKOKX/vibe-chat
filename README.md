# VibeChat

Messagerie privée 1-à-1 en temps réel, en français, pensée d'abord pour l'iPhone.
HTML, CSS et JavaScript sans build, reliés à Firebase Auth et Firestore (plan Spark gratuit).
Le site est prévu pour `https://rankokx.github.io/vibe-chat/`. Il demande iOS 15.4 ou plus récent, ou un navigateur récent sur ordinateur et Android.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Structure des écrans |
| `style.css` | Apparence, modes clair et sombre |
| `app.js` | Toute l'application |
| `firebase.js` | Configuration et initialisation de Firebase, **seul fichier à modifier** |
| `firestore.rules` | Règles de sécurité, à publier dans la console Firebase |
| `sw.js`, `manifest.webmanifest` | Installation sur l'écran d'accueil et ouverture hors connexion |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` | Icônes |

## Mise en service

### 1. Créer le projet Firebase

1. Va sur [console.firebase.google.com](https://console.firebase.google.com) et crée un projet. Il démarre sur le plan **Spark** (gratuit) : n'active pas Blaze.
2. Dans **Paramètres du projet**, section **Vos applications**, ajoute une application **Web** (`</>`). Ne coche pas Firebase Hosting.
3. La console affiche un bloc `firebaseConfig`. Garde-le pour l'étape 5.

### 2. Activer la connexion Google

1. Ouvre **Authentication**, puis **Commencer**.
2. Onglet **Méthode de connexion** : choisis **Google**, active-le, indique une adresse d'assistance et enregistre.
3. Onglet **Paramètres**, **Domaines autorisés** : ajoute `rankokx.github.io` (sans `https://` ni `/vibe-chat`).

### 2 bis. Autoriser le retour de Google sur iPhone (obligatoire)

Sur iPhone et iPad, Google revient directement sur VibeChat dans le même onglet. Google n'accepte ce retour que si l'adresse est déclarée :

1. Ouvre [Google Cloud, Identifiants](https://console.cloud.google.com/apis/credentials?project=vibechat-f235e) avec le compte propriétaire du projet Firebase.
2. Dans **ID clients OAuth 2.0**, ouvre **Web client (auto created by Google Service)**.
3. Dans **URI de redirection autorisés**, clique sur **Ajouter un URI** et colle exactement `https://rankokx.github.io/vibe-chat/` (avec la barre oblique finale). Ne supprime pas l'adresse `firebaseapp.com` déjà présente.
4. **Enregistre**. Google peut mettre de quelques minutes à quelques heures à l'appliquer.

Sans cette étape, l'iPhone affiche une page Google « Erreur 400 : redirect_uri_mismatch ».

L'identifiant de ce client est dans `googleClientId` (`firebase.js`). Il est public, et à changer seulement si tu changes de projet Firebase.

### 3. Créer la base Firestore

1. Ouvre **Firestore Database**, puis **Créer une base de données**.
2. Garde l'édition **Standard** et le nom `(default)`, choisis une région européenne (elle ne pourra plus changer) et le **mode production**.

Aucun index n'est à créer.

### 4. Publier les règles

1. Dans **Firestore Database**, onglet **Règles**, efface tout.
2. Colle le contenu entier de `firestore.rules`, puis clique sur **Publier**.

Sans cette étape, l'app affiche « Accès refusé par Firestore » après la connexion.

### 5. Relier l'app

Dans `firebase.js`, remplace les six valeurs de `firebaseConfig` par celles de l'étape 1. Ces valeurs ne sont pas des secrets : elles sont visibles dans tout site Firebase, et ce sont les règles qui protègent les données.

### 6. Publier sur GitHub Pages

1. Crée le dépôt `vibe-chat` sur le compte `rankokx` et envoie les fichiers **à la racine**.
2. Dans **Settings**, **Pages** : source **Deploy from a branch**, branche `main`, dossier `/ (root)`, puis **Save**.
3. Ouvre `https://rankokx.github.io/vibe-chat/` au bout d'une ou deux minutes.

Sur iPhone : ouvre l'adresse dans Safari, **Partager**, **Sur l'écran d'accueil**, puis connecte-toi **depuis l'app installée** (elle ne partage pas la session de Safari).

### Publier une mise à jour

Envoie les fichiers modifiés et augmente `VERSION` en haut de `sw.js` (et de `app.js` pour l'affichage). En ligne, l'app charge toujours les fichiers du site : la nouvelle version apparaît au prochain chargement. Si `firestore.rules` change, republie-le dans la console : GitHub ne le fait pas.

## Modèle de données

Les heures sont toujours celles du serveur.

| Chemin | Contenu | Lecture | Écriture |
|---|---|---|---|
| `users/{uid}` | `name`, `bio`, `photoURL`, `photoV`, `createdAt`, `updatedAt` | connecté, un profil à la fois | son propriétaire |
| `users/{uid}/private/account` | `code`, `updatedAt` | soi seul | soi, avec `codes/` dans la même opération |
| `users/{uid}/friends/{ami}` | `by`, `code`, `since` | soi seul | l'un des deux amis, toujours des deux côtés |
| `users/{uid}/blocks/{bloqué}` | `at` | soi seul | soi |
| `codes/{CODE}` | `uid`, `createdAt` | connecté, un code à la fois | son propriétaire |
| `photos/{uid}` | `data` (JPEG base64), `v`, `updatedAt` | connecté | son propriétaire, 200 000 caractères au plus |
| `presence/{uid}` | `online`, `lastSeen` | ses amis | soi |
| `conversations/{uidA_uidB}` | `members`, `createdAt`, `last`, `unread`, `readAt` | les deux membres | les deux membres, selon l'action |
| `conversations/…/messages/{id}` | `from`, `kind`, `text`, `w`, `h`, `likes`, `deleted`, `at` | les deux membres | l'auteur ; chacun gère sa réaction |
| `conversations/…/media/{id}` | `from`, `data` (JPEG base64), `at` | les deux membres | l'auteur, 500 000 caractères au plus |
| `conversations/…/typing/{uid}` | `on`, `at` | les deux membres | soi |

Choix à connaître :

- **Code ami.** Le code est l'identifiant du document dans `codes/`, donc unique par construction, et une transaction le réserve. Il fait 15 caractères parmi A–Z et 2–9, sans I, O, 0 ni 1 pour éviter les erreurs de recopie. Le changer supprime l'ancien dans la même opération.
- **Amitié.** Elle existe des deux côtés ou d'aucun. Pour la créer, il faut fournir le code actuel de l'autre personne : les règles le vérifient.
- **Blocage.** Il supprime l'amitié et empêche de la recréer. Comme écrire, réagir ou voir la présence exige d'être amis, tout est coupé d'un coup.
- **Suppression.** Le texte et l'image sont vraiment effacés de la base ; il reste la mention « Message supprimé ».
- **Images.** Elles sont rangées à part et chargées seulement quand elles approchent de l'écran.

## Limites connues

**Connexion Google.** La méthode standard de Firebase passe par une page de `firebaseapp.com`. Safari sur iPhone sépare ce site de VibeChat, et la page peut rester blanche. L'app utilise donc deux voies :

- **iPhone et iPad :** retour direct de Google sur VibeChat (étape 2 bis). La fenêtre Google reste proposée en secours si cette voie échoue.
- **Ordinateur et Android :** fenêtre Google. Si le navigateur la bloque, l'app tente une redirection, que les navigateurs récents empêchent souvent d'aboutir hors de l'hébergement Firebase ; elle l'explique alors et demande d'autoriser les pop-up.

Détails : [documentation Firebase](https://firebase.google.com/docs/auth/web/redirect-best-practices).

**Quotas gratuits par jour** : 50 000 lectures, 20 000 écritures, 20 000 suppressions ; 1 Gio stocké et 10 Gio de trafic par mois.

- Un message coûte 2 écritures, 1 de plus quand il est lu, et environ 2 pour « en train d'écrire ». Cela fait autour de 4 000 messages par jour pour tout le projet.
- La présence coûte 1 écriture par minute et par personne ayant l'app ouverte, et 1 lecture pour chaque ami connecté.
- Les images prennent la place : à la taille maximale, environ 2 000 remplissent la base.

Quand un quota est atteint, l'app le dit. Les compteurs repartent à zéro chaque jour vers 9 h, heure de Paris (minuit en Californie).

**Présence.** Si l'app est fermée brutalement ou perd le réseau, l'ami apparaît encore « En ligne » jusqu'à 2 min 30.

**Notifications.** Pas de notification push quand l'app est fermée : il faudrait un serveur, donc le plan Blaze. Le badge de non-lus se met à jour quand l'app est ouverte.

**Confidentialité.** Les échanges sont chiffrés pendant le transport, mais pas de bout en bout : le propriétaire du projet Firebase peut lire la base. Une personne connectée qui connaît déjà ton identifiant interne (un ancien ami, par exemple) peut encore voir ton nom, ta bio et ta photo.

**Suppression de compte.** Elle n'est pas dans l'app : elle se fait dans la console Firebase.

**Hors périmètre.** Pas de groupes, de vidéos, de messages vocaux ni d'appels.

## À tester avec deux comptes réels

1. Première connexion Google sur iPhone, dans Safari puis dans l'app installée.
2. Fermeture et réouverture : la session doit rester ouverte.
3. Ajout par code depuis un téléphone : l'autre voit le contact et la conversation apparaître sans recharger.
4. Textes et photo dans les deux sens : badge, « Envoyé » puis « Vu », « en train d'écrire… », présence.
5. Double-appui (❤️), appui long (options), suppression d'un message et d'une photo.
6. Clavier de l'iPhone : le champ et le dernier message doivent rester visibles.
7. Photo de profil prise avec l'iPhone (HEIC), recadrage à deux doigts, retour à la photo Google.
8. Changement de code : l'ancien doit être refusé.
9. Retrait puis réajout, blocage puis déblocage, en regardant les deux écrans.
10. Mode avion : écrire un message, puis rétablir le réseau.
