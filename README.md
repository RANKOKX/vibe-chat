# VibeChat

Messagerie privée en temps réel, en français, pensée d'abord pour l'iPhone : à deux ou en petit groupe, avec textes, photos, vocaux, fichiers, réponses, réactions, thèmes, notes, chat éphémère, appels et notifications.
HTML, CSS et JavaScript sans build, reliés à Firebase Auth et Firestore (plan Spark gratuit).
Le site est prévu pour `https://rankokx.github.io/vibe-chat/`. Il demande iOS 15.4 ou plus récent, ou un navigateur récent sur ordinateur et Android.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Structure des écrans |
| `style.css` | Apparence, modes clair et sombre |
| `app.js` | L'application |
| `calls.js` | Appels audio et vidéo, chargés à part : s'ils échouent, le reste continue |
| `extras.js` | Emojis, visionneuse, photos partagées, transfert, recherche, thèmes, surnoms et notes, chargés à part |
| `push.js` | Notifications, chargées à part. Contient l'adresse du relais (`RELAY`) |
| `admin.js` | Panneau d'administration, chargé seulement pour l'administrateur |
| `relais/api/notify.mjs` | Relais de notifications, à installer hors de GitHub Pages (étape 7) |
| `firebase.js` | Configuration et initialisation de Firebase |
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

### 7. Notifications, app fermée (relais gratuit)

Apple, Google et Mozilla n'acceptent une notification que d'un serveur, et le plan Spark n'en fournit pas. Le dossier `relais` contient ce serveur : un seul petit fichier, qui transmet des notifications déjà chiffrées. Il ne peut pas les lire, n'a aucun mot de passe et n'accède pas à Firebase.

1. Sur [vercel.com](https://vercel.com), connecte-toi avec GitHub (offre gratuite Hobby), puis **Add New**, **Project**, et importe `vibe-chat`.
2. Dans **Root Directory**, choisis `relais`. Laisse le reste, puis **Deploy**.
3. Copie l'adresse obtenue. Dans `push.js`, écris-la suivie de `/api/notify`, par exemple `const RELAY = 'https://vibe-chat-relais.vercel.app/api/notify';`, puis publie `push.js`.

Sans relais, tout le reste de l'app fonctionne, mais une notification n'arrive que si VibeChat est encore ouverte en arrière-plan (ordinateur, Android). Sur iPhone, elle n'arrive pas. Si le site change d'adresse, modifie `SITES` dans `relais/api/notify.mjs`.

Sur iPhone (iOS 16.4 ou plus récent), chacun ajoute VibeChat à l'écran d'accueil, l'ouvre depuis son icône, puis coche **Notifications** dans **Profil**. L'app l'explique aussi.

### Publier une mise à jour

Envoie les fichiers modifiés et augmente `VERSION` en haut de `sw.js` (et de `app.js` pour l'affichage). En ligne, l'app charge toujours les fichiers du site : la nouvelle version apparaît au prochain chargement. Si `firestore.rules` change, republie-le dans la console **avant** d'envoyer les fichiers : GitHub ne le fait pas. Les règles 1.5.0 acceptent aussi l'app 1.3.0. Ne publie jamais l'app 1.5.0 avant ses règles.

**Attention en passant à la 1.5.0 :** tout message de plus de 7 jours est supprimé définitivement à la première ouverture de l'app.

## Gestes et raccourcis

| Où | Geste | Effet |
|---|---|---|
| Message | appui long (clic droit sur ordinateur) | réagir, répondre, transférer, copier, modifier, supprimer |
| Message | double appui | ❤️ |
| Message | glisser vers la droite | répondre |
| Conversation | glisser vers la gauche | voir l'heure de chaque message |
| Appel | flèche en haut à gauche, Échap ou retour | réduire l'appel dans une petite fenêtre, qui se déplace et s'agrandit d'un appui |
| Appel vidéo | toucher sa petite image | échanger les deux images ; la glisser la change de coin |
| Photo | toucher, puis pincer ou double appui | plein écran et zoom ; glisser sur le côté pour la suivante, vers le bas pour fermer |
| Liste | appui long (clic droit) | épingler, mettre en sourdine, marquer comme non lu |
| Nom en haut de la conversation | toucher | paramètres : recherche, sourdine, épingle, thème, surnoms, photos partagées, durée de vie des messages, chat éphémère |

## Administration

Le compte Google administrateur est écrit une seule fois, dans la fonction `isAdmin()` de `firestore.rules`. Pour en changer, modifie cette adresse et republie les règles. L'app ne la contient pas : elle demande au serveur si le compte connecté est administrateur.

Dans **Profil**, **Administration** permet de :

- voir tous les comptes, du plus récent au plus ancien, avec leur date d'inscription et leur dernière visite ;
- **bannir** un compte : il est déconnecté aussitôt et le serveur lui refuse toute lecture et tout envoi, même avec une app modifiée. Ses amis gardent la conversation et ses anciens messages ;
- **autoriser** de nouveau un compte banni : il retrouve tout ;
- **valider les nouveaux comptes** : une fois ce réglage activé, un nouvel arrivant attend un accord avant d'entrer. Les comptes existants ne sont pas concernés.

L'administrateur ne voit ni les messages, ni les codes amis, ni les adresses e-mail dans l'app. Pour retrouver une adresse, touche un compte, copie son identifiant et cherche-le dans la console Firebase, **Authentication**.

Une personne bannie peut revenir avec un autre compte Google : si le lien a fuité, active la validation des nouveaux comptes.

## Modèle de données

Les heures sont toujours celles du serveur.

| Chemin | Contenu | Lecture | Écriture |
|---|---|---|---|
| `users/{uid}` | `name`, `bio`, `photoURL`, `photoV`, `createdAt`, `updatedAt`, et selon l'usage `note`, `noteAt` | connecté, un profil à la fois ; l'administrateur les liste | son propriétaire |
| `users/{uid}/private/account` | `code`, `updatedAt` | soi seul | soi, avec `codes/` dans la même opération |
| `users/{uid}/private/prefs` | `pins` (3 au plus), `marks` (non lus à la main), `online`, `read`, `updatedAt` | soi seul | soi |
| `users/{uid}/friends/{ami}` | `by`, `code`, `since` | soi seul | l'un des deux amis, toujours des deux côtés |
| `users/{uid}/blocks/{bloqué}` | `at` | soi seul | soi |
| `codes/{CODE}` | `uid`, `createdAt` | connecté, un code à la fois | son propriétaire |
| `photos/{uid}` | `data` (JPEG base64), `v`, `updatedAt` | connecté | son propriétaire, 200 000 caractères au plus |
| `presence/{uid}` | `online`, `lastSeen` | ses amis et l'administrateur | soi, qui peut aussi la retirer |
| `barred/{uid}` | `state` (`banned` ou `waiting`), `at`. Présent : compte sans accès | soi et l'administrateur | l'administrateur ; un nouveau compte peut se mettre en attente |
| `settings/approval` | `at`. Présent : les nouveaux comptes sont validés un par un | connecté | l'administrateur |
| `users/{uid}/push/{appareil}` | adresse et clés de notification d'un appareil, `at` | soi et ses amis | soi |
| `conversations/{uidA_uidB}` | `members`, `createdAt`, `last`, `unread`, `readAt`, et selon l'usage `eph`, `inside`, `call`, `theme`, `nick`, `mute`, `ttl` | les deux membres | les deux membres, selon l'action |
| `conversations/…/messages/{id}` | `from`, `kind`, `text`, `w`, `h`, `likes`, `deleted`, `at`, et selon l'usage `reply`, `dur`, `wave`, `edited`, `fwd`, `once`, `size`, `n` | les deux membres | l'auteur ; chacun gère sa réaction ; le destinataire ouvre une photo à vue unique |
| `conversations/…/media/{id}` | `from`, `data` (base64), `at`, `mime` pour un vocal | les deux membres | l'auteur, 500 000 caractères pour une image, 900 000 pour un vocal |
| `conversations/…/chunks/{message}_{0 à 5}` | morceau d'un fichier joint : `from`, `data` (900 000 octets au plus), `at` | les deux membres | l'auteur ; effacé par l'auteur, ou par chacun une fois expiré |
| `conversations/…/typing/{uid}` | `on`, `at` | les deux membres | soi |
| `conversations/…/calls/{id}` | `from`, `kind`, `offer`, `answer`, `at`, `link` (liaison refaite en cours d'appel), effacé à la fin de l'appel | les deux membres | l'appelant, puis la réponse de l'autre |
| `groups/{id}` | `name`, `members` (9 au plus), `admin`, `createdAt`, `last`, `readAt`, et selon l'usage `theme`, `mute`, `ttl` | ses membres | ses membres, selon l'action |
| `groups/…/messages`, `media`, `chunks`, `typing`, `push` | comme ci-dessus | ses membres | ses membres |

Choix à connaître :

- **Code ami.** Le code est l'identifiant du document dans `codes/`, donc unique par construction, et une transaction le réserve. Il fait 15 caractères parmi A–Z et 2–9, sans I, O, 0 ni 1 pour éviter les erreurs de recopie. Le changer supprime l'ancien dans la même opération.
- **Amitié.** Elle existe des deux côtés ou d'aucun. Pour la créer, il faut fournir le code actuel de l'autre personne : les règles le vérifient.
- **Blocage.** Il supprime l'amitié et empêche de la recréer. Comme écrire, réagir ou voir la présence exige d'être amis, tout est coupé d'un coup.
- **Suppression.** Le texte et l'image sont vraiment effacés de la base ; il reste la mention « Message supprimé ».
- **Durée de vie des messages.** Réglée par conversation : 1, 5, 10, 16, 20 ou 24 heures, ou 7 jours (le réglage de départ et le maximum). Dans un groupe, seul l'administrateur la change. Un message expiré disparaît de l'écran, puis l'app le supprime de Firestore avec sa photo, son vocal ou son fichier, même non lu. Le plan gratuit n'a pas de tâche de fond : la suppression a lieu quand un membre a l'app ouverte. Si personne ne l'ouvre, elle attend la prochaine ouverture.
- **Fichiers joints.** Tous formats, 5 Mo au plus, 5 à la fois. Un document Firestore étant limité à 1 Mio, un fichier est rangé en 6 morceaux au plus.
- **Chat éphémère.** Quand les deux ont lu puis quitté la conversation, messages, photos et vocaux sont effacés de la base, y compris ceux d'avant l'activation. Un message pas encore lu est gardé jusqu'à sa lecture. Sans serveur, c'est l'app du dernier parti qui efface ; si les deux apps sont fermées d'un coup, l'effacement a lieu à la prochaine ouverture de l'une d'elles. Une personne sans nouvelles depuis 2 min 30 est considérée comme partie. Chacun des deux peut activer ou couper ce mode.
- **Réponses.** Seul l'identifiant du message cité est enregistré : si le message est supprimé, la citation l'est aussi.
- **Réactions.** Une par personne et par message, dans `likes`. Le cœur garde la valeur `true` des versions précédentes ; les autres sont l'emoji lui-même.
- **Modification.** Texte seulement, par son auteur, dans les 15 minutes. Les règles vérifient le délai avec l'heure du serveur, et la mention « Modifié » est obligatoire.
- **Photo à voir une seule fois.** À deux seulement. Quand le destinataire l'ouvre, l'image est effacée de la base dans la même opération. L'expéditeur ne peut pas la rouvrir. Rien n'empêche une capture d'écran, et un ami resté sur l'app 1.2.0 la voit comme une photo normale.
- **Thème et surnoms.** Ils sont communs à la conversation : les deux voient le changement.
- **Sourdine, épingles, non lu à la main.** Ils ne concernent que soi. La sourdine coupe les notifications, pas les messages ; l'autre membre pourrait techniquement la lire dans la base.
- **Notes.** 60 caractères, visibles 24 heures dans la liste des amis. Une note expirée n'est plus affichée ; elle est remplacée ou retirée à la suivante.
- **Statut d'activité et confirmations de lecture.** Réglables dans **Profil**, et réciproques : qui les masque ne voit plus ceux des autres. Les groupes gardent « Vu par… ».
- **Brouillons.** Ils restent sur l'appareil, et sont effacés à la déconnexion.
- **Groupes.** L'administrateur invite ses propres amis, retire des membres et renomme. S'il part, le plus ancien membre le remplace. Le dernier parti efface tout.
- **Notifications.** Elles disent qui écrit, jamais ce qui est écrit. L'app de l'expéditeur les chiffre pour l'appareil du destinataire. L'adresse change dès qu'un ami est retiré ou bloqué.
- **Images et vocaux.** Ils sont rangés à part et chargés seulement quand ils approchent de l'écran.

## Limites connues

**Connexion Google.** La méthode standard de Firebase passe par une page de `firebaseapp.com`. Safari sur iPhone sépare ce site de VibeChat, et la page peut rester blanche. L'app utilise donc deux voies :

- **iPhone et iPad :** retour direct de Google sur VibeChat (étape 2 bis). La fenêtre Google reste proposée en secours si cette voie échoue.
- **Ordinateur et Android :** fenêtre Google. Si le navigateur la bloque, l'app tente une redirection, que les navigateurs récents empêchent souvent d'aboutir hors de l'hébergement Firebase ; elle l'explique alors et demande d'autoriser les pop-up.

Détails : [documentation Firebase](https://firebase.google.com/docs/auth/web/redirect-best-practices).

**Quotas gratuits par jour** : 50 000 lectures, 20 000 écritures, 20 000 suppressions ; 1 Gio stocké et 10 Gio de trafic par mois.

- Un message coûte 2 écritures, 1 de plus quand il est lu, et environ 2 pour « en train d'écrire ». Cela fait autour de 4 000 messages par jour pour tout le projet.
- Chaque demande au serveur vérifie que le compte n'est pas banni, ce qui compte 1 lecture de plus.
- La présence coûte 1 écriture par minute et par personne ayant l'app ouverte, et 1 lecture pour chaque ami connecté.
- Les images et fichiers prennent la place, pour toute l'app : environ 2 000 images à la taille maximale, ou 200 fichiers de 5 Mo, remplissent la base. La durée de vie des messages la vide au fur et à mesure.

Quand un quota est atteint, l'app le dit. Les compteurs repartent à zéro chaque jour vers 9 h, heure de Paris (minuit en Californie).

**Présence.** Si l'app est fermée brutalement ou perd le réseau, l'ami apparaît encore « En ligne » jusqu'à 2 min 30.

**Notifications.** App fermée, elles demandent le relais (étape 7). Au plus une toutes les 10 secondes par conversation. Si le destinataire semble encore en ligne, l'app de l'expéditeur attend 20 secondes et ne prévient que si le message n'est toujours pas lu.

**Vocaux.** 2 minutes au plus. Un vocal d'une minute pèse environ 0,3 Mo ; certains navigateurs enregistrent plus lourd, et l'app s'arrête alors à la taille maximale.

**Appels.** À deux seulement. Le son et l'image passent directement d'un appareil à l'autre. Sans serveur relais d'appel (payant), certains réseaux 4G, 5G ou d'entreprise ne peuvent pas se joindre : l'app le dit et conseille le Wi-Fi. L'autre doit avoir l'app ouverte pour que ça sonne ; avec le relais de notifications, il est prévenu et peut l'ouvrir pendant les 40 secondes de sonnerie.

- **Arrière-plan.** Passer à une autre app ne raccroche pas. Sur iPhone, c'est Apple qui décide : quitter l'app ou verrouiller l'écran peut couper le micro et la caméra d'une app web, et mettre l'appel en pause. L'autre personne reste en ligne jusqu'à 3 minutes et l'appel reprend au retour dans l'app.
- **Changer d'appareil.** Pendant un appel, ouvrir VibeChat sur un autre appareil avec le même compte affiche « Appel en cours, Continuer ici ». L'autre personne n'a rien à faire et rien ne sonne.
- **Page fermée ou rechargée.** L'appel peut être repris pendant 45 secondes.

**Groupes.** 9 personnes au plus, sans appel ni chat éphémère. Les non-lus sont signalés par un point, sans compte.

**Confidentialité.** Les échanges sont chiffrés pendant le transport, mais pas de bout en bout : le propriétaire du projet Firebase peut lire la base. Une personne connectée qui connaît déjà ton identifiant interne (un ancien ami, par exemple) peut encore voir ton nom, ta bio et ta photo.

**Suppression de compte.** Elle n'est pas dans l'app : elle se fait dans la console Firebase.

**Photos partagées.** 300 photos au plus dans la galerie d'une conversation.

**Recherche.** Dans une conversation, elle parcourt les messages en remontant : une très longue conversation coûte 1 lecture par message parcouru.

**Hors périmètre.** Pas de lecteur vidéo (une vidéo de 5 Mo au plus part en fichier joint), de GIF ni d'autocollants, pas d'aperçu des liens, pas de photo de groupe, de stories ni d'appels de groupe.

## À tester avec deux comptes réels

1. Première connexion Google sur iPhone, dans Safari puis dans l'app installée.
2. Fermeture et réouverture : la session doit rester ouverte.
3. Ajout par code depuis un téléphone : l'autre voit le contact et la conversation apparaître sans recharger.
4. Textes et photo dans les deux sens : badge, « Envoyé » puis « Vu », « en train d'écrire… », présence.
5. Double appui (❤️), appui long (réactions et options), suppression d'un message et d'une photo.
6. Clavier de l'iPhone : le champ et le dernier message doivent rester visibles.
7. Photo de profil prise avec l'iPhone (HEIC), recadrage à deux doigts, retour à la photo Google.
8. Changement de code : l'ancien doit être refusé.
9. Retrait puis réajout, blocage puis déblocage, en regardant les deux écrans.
10. Mode avion : écrire un message, puis rétablir le réseau.
11. Vocal dans les deux sens : autoriser le micro, écouter, mettre en pause, supprimer.
12. Répondre à un message : appui long ou glissement vers la droite, puis toucher la citation.
13. Chat éphémère : l'activer, lire à deux, quitter à deux, vérifier que tout a disparu.
14. Appel audio puis vidéo, d'abord en Wi-Fi, puis avec un téléphone en 4G ou 5G.
15. Groupe à trois : messages, « Vu par… », retrait d'un membre, départ.
16. Administration : bannir un compte de test pendant qu'il a l'app ouverte, vérifier qu'il est déconnecté, puis l'autoriser de nouveau.
17. Notifications : app sur l'écran d'accueil, case cochée, app fermée, message envoyé par l'autre.
18. Modifier un message juste après l'envoi, et vérifier « Modifié » chez l'autre.
19. Plusieurs photos d'un coup, puis plein écran : pincer, passer à la suivante, enregistrer.
20. Photo à voir une seule fois : l'autre l'ouvre, la ferme, et ne peut plus la rouvrir.
21. Thème, surnom, recherche et photos partagées depuis les paramètres de la conversation.
22. Liste : épingler, mettre en sourdine, marquer comme non lu, filtres, note visible chez l'autre.
23. Profil : couper le statut d'activité et les confirmations de lecture, et regarder l'écran de l'autre.
24. Appel vidéo : réduire, écrire un message, agrandir, retourner la caméra, couper puis rallumer la caméra.
25. Appel depuis l'iPhone : passer sur une autre app 30 secondes, revenir.
26. Appel depuis le téléphone, puis ouvrir VibeChat sur l'ordinateur et choisir « Continuer ici ».
27. Fichier PDF et Word dans les deux sens, glisser-déposer sur ordinateur, fichier de plus de 5 Mo.
28. Durée de vie à 1 heure dans une conversation de test.
