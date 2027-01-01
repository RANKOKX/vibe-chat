# Mettre en ligne VibeChat 2.0.0

Compte environ 30 à 45 minutes la première fois. **Suis l'ordre** : les étapes 1 à 4 ne changent rien pour les utilisateurs, la bascule a lieu aux étapes 5 et 6.

Utilise le compte propriétaire du projet Firebase `vibechat-f235e`.

## 1. Google Cloud : API et autorisation

Ouvre [console.cloud.google.com](https://console.cloud.google.com/?project=vibechat-f235e) et vérifie en haut que le projet est **vibechat-f235e**.

**a. Activer l'API.** API et services, Bibliothèque, cherche **Google Drive API**, puis **Activer**.

**b. Écran de consentement** (rubrique **Google Auth Platform**, ou « Écran de consentement OAuth ») :

- **Branding** : nom `VibeChat`, ton adresse d'assistance, et ton adresse de contact en bas de page.
- **Audience** : type **Externe**, puis **Publier l'application**. L'état doit être **En production**. En mode « Test », Google annule chaque autorisation au bout de 7 jours et limite l'app à 100 personnes inscrites à la main.
- **Accès aux données** : ajoute le niveau d'accès `https://www.googleapis.com/auth/drive.file`. Il doit apparaître dans les niveaux **non sensibles**. N'en ajoute pas d'autre : tout accès plus large demanderait un audit.

**c. Client OAuth du serveur.** API et services, Identifiants, **Créer des identifiants**, **ID client OAuth** :

| Champ | Valeur |
|---|---|
| Type | Application Web |
| Nom | `VibeChat Drive` |
| Origines JavaScript autorisées | laisse vide, c'est le serveur qui parle à Google |
| URI de redirection autorisés | `https://vibe-chat-relais.vercel.app/api/oauth` |

Garde l'**ID client** et le **code secret** pour l'étape 3.

Ne touche pas à l'autre client, « Web client (auto created by Google Service) » : il sert à la connexion à VibeChat, avec ses redirections `https://rankokx.github.io/vibe-chat/` et `https://vibechat-f235e.firebaseapp.com/__/auth/handler`.

## 2. Compte de service du serveur

Il permet au serveur Vercel de ranger les autorisations chiffrées dans Firestore.

1. Google Cloud, **IAM et administration**, **Comptes de service**, **Créer un compte de service**. Nom : `vibechat-serveur`.
2. Rôle : **Utilisateur Cloud Datastore** (`roles/datastore.user`), et rien d'autre.
3. Ouvre le compte créé, onglet **Clés**, **Ajouter une clé**, **Créer une clé**, **JSON**. Un fichier se télécharge.

Ce fichier donne accès à toute la base. Ne l'envoie à personne, ne le mets pas sur GitHub, et supprime-le de ton ordinateur après l'étape 3.

## 3. Vercel : variables d'environnement

Sur [vercel.com](https://vercel.com), projet **vibe-chat-relais**, **Settings**, **Environment Variables**. Crée ces cinq variables pour l'environnement **Production**, en cochant **Sensitive** :

| Nom | Valeur |
|---|---|
| `GOOGLE_CLIENT_ID` | l'ID client de l'étape 1c |
| `GOOGLE_CLIENT_SECRET` | le code secret de l'étape 1c |
| `DRIVE_SECRET` | 32 octets au hasard. Dans le Terminal du Mac : `openssl rand -base64 32`, puis copie le résultat |
| `FIREBASE_SERVICE_ACCOUNT` | tout le contenu du fichier JSON de l'étape 2, accolades comprises |
| `ADMIN_EMAIL` | l'adresse du compte administrateur, la même que dans `firestore.rules` |

Garde une copie de `DRIVE_SECRET` dans un gestionnaire de mots de passe : si elle change, tout le monde devra reconnecter son Drive.

Vérifie aussi **Settings**, **Build and Deployment** : **Root Directory** doit valoir `relais`.

## 4. GitHub : le serveur d'abord

1. Décompresse le zip. Dans le dépôt `vibe-chat`, **Add file**, **Upload files**.
2. Glisse **seulement le dossier `relais`**, puis **Commit changes**.
3. Vercel se met à jour tout seul en une minute. S'il ne le fait pas : onglet **Deployments**, menu **…** du dernier, **Redeploy**.

**Vérifie avant de continuer :**

- `https://vibe-chat-relais.vercel.app/api/drive` affiche `{"error":"methode"}` ;
- `https://vibe-chat-relais.vercel.app/api/oauth` te renvoie sur VibeChat ;
- une notification arrive encore (le relais existant n'a pas changé).

Une page « 404 » veut dire que le dossier n'est pas au bon endroit, ou que **Root Directory** n'est pas `relais`.

## 5. Firebase : les règles

À partir d'ici, la version 1.5.0 ne fonctionne plus : enchaîne avec l'étape 6.

1. [Console Firebase](https://console.firebase.google.com/project/vibechat-f235e/firestore/rules), **Firestore Database**, **Règles**.
2. Efface tout, colle le contenu entier de `firestore.rules`, puis **Publier**.

Si la console signale une erreur, ne publie pas et note le message : les anciennes règles restent actives.

À contrôler, rien à changer normalement :

- **Authentication**, **Paramètres**, **Domaines autorisés** : `rankokx.github.io` y est déjà. N'ajoute pas l'adresse Vercel, elle ne sert pas à se connecter.
- **Collections** : elles se créent toutes seules (`drives`, `driveSecrets`, `settings`, `adminLog`).
- **Index** : aucun à créer.

## 6. GitHub : le site

1. **Add file**, **Upload files**, glisse tous les autres fichiers du zip à la racine du dépôt, puis **Commit changes**.
2. Attends deux minutes, puis ouvre `https://rankokx.github.io/vibe-chat/`.
3. Connecte ton Drive, puis vérifie que **Profil** affiche **VibeChat 2.0.0**.
4. **Profil**, **Administration**, **Réglages**, **Tester le serveur Drive** doit répondre « Le serveur répond et il est bien réglé ».

## Revenir en arrière

Remets **les deux** : les règles précédentes (Firebase, onglet **Règles**, historique à gauche) et les fichiers du commit « VibeChat 1.5.0 » sur GitHub. Les médias envoyés avec la 2.0 ne s'ouvriront pas dans la 1.5.0.

## Si ça bloque

| Message | Cause probable |
|---|---|
| « Erreur 400 : redirect_uri_mismatch » chez Google | l'URI de l'étape 1c n'est pas exactement la bonne, ou Google ne l'a pas encore appliquée (jusqu'à quelques heures) |
| « Le serveur de VibeChat n'est pas encore bien réglé » | une variable Vercel manque ou est fausse, l'API Drive n'est pas activée, ou le compte de service n'a pas son rôle. Le détail est dans Vercel, **Logs** |
| « Le serveur de VibeChat ne répond pas » | le dossier `relais` n'est pas déployé |
| « La case Google Drive n'était pas cochée » | la personne a décoché l'accès sur la page de Google |
| Reconnexion demandée chaque semaine | l'écran de consentement est resté en mode « Test » (étape 1b) |
| « Accès refusé par Firestore » | les règles de l'étape 5 ne sont pas publiées |

Une variable changée dans Vercel ne prend effet qu'après un **Redeploy**.

## Liste de vérification

Avec deux comptes réels : `gabrielpezzoli03@gmail.com` et un autre.

**Google Drive**

- [ ] Premier accès : seul « Connectez votre Drive » s'affiche. Recharger, revenir en arrière ou ouvrir `…/vibe-chat/#profil` n'y change rien.
- [ ] Refuser sur la page de Google : l'app l'explique et propose de recommencer.
- [ ] Accepter : l'app s'ouvre, et un dossier « VibeChat » apparaît dans ton Drive.
- [ ] iPhone, app installée sur l'écran d'accueil : fermer complètement, rouvrir. Aucune reconnexion. À refaire le lendemain, puis après 8 jours.
- [ ] Retirer VibeChat dans [myaccount.google.com/connections](https://myaccount.google.com/connections) : l'app revient à l'écran bloquant avec une explication.

**Médias, dans les deux sens, et depuis l'iPhone**

- [ ] Photo, vocal, PDF : reçus, affichés, écoutés, téléchargés.
- [ ] Le fichier `.vibe` correspondant, téléchargé depuis Drive, est illisible.
- [ ] Photo à voir une fois : vue, puis disparue du Drive de l'expéditeur.
- [ ] Mode avion pendant un envoi, puis retour du réseau : l'envoi repart.
- [ ] Un média d'avant la mise à jour s'ouvre encore.
- [ ] Durée de vie à 1 h dans une conversation de test : une heure plus tard, messages et fichiers Drive ont disparu.
- [ ] Supprimer un fichier du dossier Drive : l'autre voit « Photo plus disponible ».

**Administration**

- [ ] `gabrielpezzoli03@gmail.com` : bouton dans Profil, rubriques Comptes, Réglages et Journal.
- [ ] L'autre compte : aucun bouton.
- [ ] Changer la durée par défaut, puis créer un groupe : il la reprend.
- [ ] Bannir l'autre compte pendant qu'il a l'app ouverte : il sort aussitôt. L'autoriser de nouveau : il rentre.

**Le reste** : texte, groupe, appel audio et vidéo, passage du téléphone à l'ordinateur, notifications app fermée.
