# Kit serveur Discord

Ce kit construit un serveur Discord complet à partir d'un seul fichier, **`serveur.yaml`** :

- catégories et salons (texte, vocal, forum, annonces, conférence) ;
- rôles, avec couleurs, permissions et ordre ;
- qui voit quel salon, qui peut y écrire ;
- sujets des salons, mode lent, places dans les vocaux, tags des forums ;
- messages postés au départ (règles, modèle de présentation…) ;
- réglages du serveur (nom, icône, vérification, mode Communauté) ;
- modération automatique de Discord (liens d'invitation, spam, mentions, mots interdits) ;
- un **modèle réutilisable** : un lien `discord.new/...` qui recrée la même structure en un clic.

Tu modifies le fichier, tu relances, le serveur se met à jour. Rien n'est créé en double.

Le même bot anime ensuite le serveur au quotidien (`npm start`) : rôles par boutons, niveaux, watch parties, vocaux perso, tickets, news et leaks, modération. Voir « Le bot ».

---

## Installation (une seule fois, environ 5 minutes)

### 1. Créer le serveur

Dans Discord : bouton **+** à gauche → **Créer le mien** → **Pour moi et mes amis** → donne un nom → **Créer**.

C'est la seule étape à faire à la main. Depuis juillet 2025, Discord n'autorise plus les bots à créer un serveur.

### 2. Créer le bot

C'est lui qui va construire le serveur, puis l'animer.

1. Va sur <https://discord.com/developers/applications> → **New Application** → nomme-la (son nom de bot vient ensuite de `serveur.yaml`) → **Create**.
2. Onglet **Bot** → **Reset Token** → copie le token affiché.
3. Toujours dans **Bot**, désactive **Public Bot** : personne d'autre que toi ne pourra l'inviter.
4. Toujours dans **Bot**, section **Privileged Gateway Intents**, active **Server Members Intent** et **Message Content Intent**, puis **Enregistrer**. Sans ça, le bot ne peut ni compter les messages pour les niveaux ni voir les membres.

> ⚠️ Le token donne le contrôle total du bot. Ne le partage jamais. S'il fuite, clique de nouveau sur **Reset Token**.

### 3. Préparer le dossier

Ouvre un terminal dans ce dossier, puis :

```powershell
npm install
```

```powershell
Copy-Item .env.example .env
```

Ouvre le fichier `.env` et colle le token après `DISCORD_TOKEN=`.

### 4. Inviter le bot sur ton serveur

```powershell
npm run lien
```

Ouvre le lien affiché, choisis ton serveur et valide. Le bot demande la permission **Administrateur** : il en a besoin pour créer les rôles et les salons.

---

## Construire le serveur

D'abord, regarde ce qui va être fait (ça ne modifie rien) :

```powershell
npm run plan
```

Puis construis :

```powershell
npm run construire
```

La première fois, le script liste les salons que Discord a créés par défaut (« général »…). Il te demande s'il peut les supprimer : réponds `o`.

À la fin, il affiche le **lien d'invitation** du serveur et le **lien du modèle**.

---

## Modifier le serveur

Modifie `serveur.yaml`, vérifie avec `npm run plan`, puis relance `npm run construire`. Chaque option est expliquée en commentaire dans le fichier. Les plus utiles :

| Tu veux…                                         | Dans le salon ou la catégorie                     |
| ------------------------------------------------ | ------------------------------------------------- |
| le cacher sauf pour un rôle                      | `voir: [Élève]`                                    |
| le réserver à l'équipe                           | `voir: staff`                                      |
| que seuls le staff et certains rôles écrivent    | `lecture_seule: true` et `ecrire: [Coach]`         |
| limiter le flood                                 | `lent: 30` (secondes entre deux messages)          |
| limiter un vocal à 4 personnes                   | `limite: 4`                                        |
| le renommer sans perdre ses messages             | `nom: "nouveau"` et `ancien_nom: "ancien"`         |
| faire un lien vers un autre salon dans un texte  | `{#cle}` (la `cle` de ce salon)                    |
| garder les salons créés par le bot (vocaux perso, watch parties, tickets) | `garder_salons_ajoutes: true` sur la catégorie |

**À savoir :**

- **Le fichier fait foi.** À chaque relance, les permissions des salons sont remises comme dans le fichier. Si tu changes une permission à la main dans Discord, elle sera écrasée. Fais tes changements dans le fichier.
- **Pour renommer, utilise `ancien_nom`.** Si tu changes seulement `nom`, le script croit à un nouveau salon : il le crée et propose de supprimer l'ancien.
- **Les rôles ne sont jamais supprimés**, même si tu les retires du fichier. Supprime-les à la main si besoin.
- Discord limite les renommages à 2 par salon toutes les 10 minutes. Au-delà, le script attend tout seul.

---

## Le bot

Lance-le avec :

```powershell
npm start
```

Il prend tout seul le nom, la photo et le statut de la section `bot:` de `serveur.yaml` (aujourd'hui : J.A.R.V.I.S.). Il pose ses panneaux de boutons, enregistre ses commandes `/`, puis reste en ligne **tant que la fenêtre reste ouverte**. Après une modification de `serveur.yaml`, arrête-le (Ctrl+C) et relance-le.

| Fonction | Comment ça marche |
| --- | --- |
| 👥 Peuple et Staff | **@👥 Peuple** prévient tous les vérifiés, staff compris. **@Staff** prévient toute l'équipe : le bot donne ce rôle à ceux qui ont un grade (Fondateur, Modérateur, Animateur) et le retire quand ils n'en ont plus. Staff a « Gérer le serveur », donc peut ajouter et configurer des bots. |
| 🔐 Vérification | Un nouveau ne voit que 📜・règles. Sous les règles, le bouton « J'ai lu les règles : je me vérifie » lui montre (à lui seul) un code de 5 caractères en image à recopier. 3 erreurs = 5 min de pause. Code bon : il reçoit 👥 Peuple, tout le serveur s'ouvre, le bot l'accueille et le mentionne dans 🎭・choisis-tes-rôles, puis efface la mention au bout de 5 s (lui reçoit la notification, les autres ne voient rien). Les bots ajoutés par un admin passent sans code. Bot éteint = les nouveaux attendent devant les règles. Réglages : `role_verifie` (section `serveur`) et section `verification` du bot. |
| 👋 Arrivées | Chaque nouveau membre est accueilli (une fois vérifié) dans 👋・arrivées avec un GIF Marvel tiré au hasard (15 GIF officiels de Marvel Studios) et les liens vers les règles, les rôles et les présentations. Le message de Discord est masqué pour éviter le doublon. `/bienvenue` en montre un aperçu. |
| 🎭 Rôles | Boutons dans 🎭・choisis-tes-rôles : une équipe (une seule à la fois), les accès spoilers, le rôle Leaks (avec confirmation), les notifications. Recliquer retire le rôle. |
| 👑 Pseudos Doom | Un pseudo affiché qui contient « doom » ou « fatalis » passe en vert (rôle 👑 Doom), dès l'arrivée ou le changement de pseudo ; il le perd en changeant de pseudo. Le staff garde sa couleur. Réglages : `pseudos_doom`. |
| 🚀 Bump | Après un `/bump` réussi (bot DISBOARD, à inviter), le bot remercie puis mentionne 🔔 Bump dans 🚀・bump au bout de 2 h, une seule fois. Réglages : `bump`. |
| 🆙 Niveaux | De l'XP par message (une fois par minute au plus) et par minute de vocal à deux ou plus. Les paliers donnent un rôle : 🔰 Recrue (2), 🕶️ Agent du S.H.I.E.L.D. (5), 🦸 Héros (15), ⚡ Légende (30). Chaque niveau passé s'affiche dans 🆙・niveaux en image animée (le viseur tourne). `/niveau` répond par une carte avec la barre d'XP et le rang ; `/classement`. |
| 🍿 Watch parties | Dès le niveau 5, depuis le menu de 🍿・watch-party (ou `/watchparty créer`) : date et heure → le bot vérifie qu'aucune watch party n'occupe déjà le créneau → choix du film ou de la série dans la liste Marvel, mise à jour chaque jour depuis Wikipédia. « Autre titre » part au staff dans 🛡️・staff (boutons Valider / Refuser) et le membre reçoit la réponse en message privé. Une fois validée, le bot crée l'**événement Discord** du serveur et l'annonce qui ping 🔔 Watch party. 10 minutes avant, le vocal 🍿 Watch party devient « 🍿 Watch party · *titre* » et l'organisateur peut y déplacer et rendre muets les membres. Le bot prévient les intéressés au début ; à la fin, le vocal reprend son nom. |
| 📌 Galerie | 📌・pinterest (juste le nom : aucun lien avec le site) accueille fan arts, fonds d'écran et photos. Un message sans image ni lien y est retiré avec un rappel (le staff peut écrire). Le bot ajoute ⭐ sous chaque image ; le dimanche à 20 h, la plus étoilée des 7 derniers jours devient **l'image de la semaine** : annonce, image épinglée, +200 XP. Le vote de l'auteur sur sa propre image ne compte pas, et une image ne gagne qu'une fois. `/galerie classement`, `/galerie élire` (staff). Réglages : section `galerie` de `serveur.yaml`. |
| 🔊 Vocaux perso | Rejoindre ➕ Crée ton vocal ouvre un vocal à ton nom. Boutons dans son chat : privé, caché, renommer, nombre de places, inviter, bloquer, expulser, transférer, récupérer. Le vocal disparaît quand il est vide. |
| 🎫 Tickets | Menu dans 🎫・support → motif → description. Salon privé avec le staff, bouton « prendre en charge », fermeture avec raison. La transcription part dans 📋・logs et en message privé au membre. |
| 📰 News et leaks | Depuis **X**, gratuitement, toutes les 30 minutes : les comptes officiels (Marvel Studios, Marvel, Disney+…) et l'actu MCU → 📰・news-marvel, les insiders → 📡・fil-leaks. Un post qui spoile part dans 📰・news-spoilers, jamais dans un salon ouvert à tous. S'y ajoutent les bandes-annonces YouTube de Marvel. Si X est illisible, les rumeurs de The Direct prennent le relais (voir plus bas). |
| 📅 Événements | Toutes les 6 heures, le bot lit la programmation du Grand Rex (avant-premières, séances spéciales, films à l'affiche ou bientôt) et annonce ce qui parle de Marvel dans 📅・événements. Le staff en reçoit une copie avec un bouton « Créer l'événement Discord ». `/evenement créer` crée un événement à la main (en vocal ou dans un lieu réel) ; un événement créé directement dans Discord est annoncé aussi. `/evenement liste`. |
| 🛡️ Modération | `/avertir`, `/casier`, `/exclure`, `/expulser`, `/bannir` (définitif ou temporaire), `/debannir`, `/purge`, `/verrouiller`, `/lent`. Chaque sanction est gardée, notée dans 📋・logs et envoyée en privé au membre. |
| 📋 Journal | Messages supprimés ou modifiés, arrivées (⚠️ compte récent) et départs, dans 📋・logs. |
| 🧰 Outils | Staff : `/annonce` (formulaire, mention 🔔 Annonces, image), `/sondage` (sondage Discord), `/concours` (bouton Participer, tirage au sort automatique, `retirer` pour retirer au sort), `/role donner` et `/role retirer`. Tout le monde : `/infos membre`, `/infos serveur`, `/avatar`. |

`/aide` liste tout ça dans Discord. Les commandes de modération n'apparaissent qu'aux membres qui ont le droit de les utiliser.

### Les news de X, gratuitement

Rien à payer ni à configurer. L'API officielle de X est payante, alors le bot passe par **Nitter**, un site public qui republie les posts X sous forme de flux RSS. Il lit les comptes de `serveur.yaml` (section `news`, `comptes: [...]`) toutes les 30 minutes, sans les republications ni les réponses.

Les miroirs Nitter sont tenus par des bénévoles et ferment parfois. Le bot essaie d'abord ceux de `nitter: [...]`, puis ceux que la page de suivi <https://status.d420.de> donne en bonne santé. Si X reste illisible, les rumeurs de The Direct prennent le relais dans 📡・fil-leaks jusqu'au retour de X. `/news sources` montre l'état de chaque source et le miroir utilisé.

Un pseudo mal écrit ou un compte supprimé est signalé dans la fenêtre du bot.

### Le garder allumé 24 h/24

Le bot tourne sur Render, service gratuit `jarvis-marvel-bot` (Frankfurt). Le PC peut être éteint.

- **Ne lance pas `npm start` sur ton PC en même temps** : le bot répondrait en double. Suspends d'abord le service sur Render (Settings → Suspend).
- **Heures gratuites** : 750 h par mois pour tous les services gratuits du compte. Deux bots allumés en permanence en demandent environ 1 490 : une fois le quota épuisé, Render coupe les deux jusqu'au 1er du mois.
- **Données** : Render efface les fichiers à chaque redémarrage. Le bot poste donc une copie dans 💾・sauvegarde-bot (toutes les 5 min s'il y a du nouveau) et la relit au démarrage. Ne supprime pas ces messages.
- **Mise à jour** : chaque envoi sur GitHub (branche main) relance le bot tout seul avec la nouvelle version.
- **Autre machine Linux** : `installation/installer.sh` (pas encore testé en conditions réelles).

Le dossier `data/` contient la mémoire du bot : XP, casiers, tickets, watch parties. Garde-le si tu déplaces le bot.

---

## En cas de problème

| Message                          | Solution                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Token invalide`                 | Recopie le token dans `.env` (Developer Portal → Bot → Reset Token).                                           |
| `Le bot n'est sur aucun serveur` | Lance `npm run lien` et invite-le.                                                                             |
| `plusieurs serveurs`             | Mets l'identifiant du bon serveur dans `.env` (`GUILD_ID=`).                                                   |
| `Permission manquante`           | Dans Paramètres → Rôles, monte le rôle du bot tout en haut.                                       |
| `erreur(s) dans serveur.yaml`    | Le message indique la ligne fautive (rôle inconnu, clé introuvable, couleur invalide…). Corrige et relance.   |
| `disallowed intents` (npm start) | Developer Portal → Bot → active **Server Members Intent** et **Message Content Intent**, puis enregistre.      |
| Le bot n'a pas changé de nom     | Discord n'autorise que 2 changements de nom par heure. Relance le bot plus tard.                               |

---

## Contenu du dossier

| Fichier                  | Rôle                                              |
| ------------------------ | ------------------------------------------------- |
| `serveur.yaml`           | La description du serveur : c'est le seul fichier à modifier. |
| `.env`                   | Le token du bot (secret, à ne jamais partager).   |
| `src/construire.js`      | Le script qui construit le serveur.               |
| `src/config.js`          | La lecture et la vérification de `serveur.yaml`.  |
| `src/lien-invitation.js` | Affiche le lien pour inviter le bot.              |
| `src/bot/`               | Le bot (`npm start`) : un fichier par fonction dans `modules/`. |
| `assets/avatar.jpg`      | La photo de profil du bot.                        |
| `data/`                  | La mémoire du bot (créé au premier lancement).    |
