# Kashi 歌詞 — le site

Kashi suit le titre en cours sur ton compte Spotify, sur n'importe quel appareil (appli de bureau, téléphone, lecteur web, enceinte), et affiche ses **paroles Genius** en grand, **synchronisées avec la musique** : la ligne chantée se remplit au rythme de la voix, la page défile toute seule, et le fond prend les couleurs de la pochette et bouge avec la chanson.

C'est la version site de l'extension Kashi : même page, mêmes animations, sans rien installer dans le navigateur.

## Ce qu'il y a dedans

- **Vue Scène** (par défaut) : la pochette en grand et nette, l'heure en grand comme sur un écran verrouillé, et les paroles qui apparaissent **mot par mot en constellation** : le mot chanté en grand, les précédents en petit, reliés par des traits fins et des étoiles. Un **liseré lumineux** aux couleurs de la pochette fait le tour de l'écran et s'illumine à chaque mot. Une pilule vitrée pilote Spotify (précédent, lecture/pause, suivant), et un panneau règle le liseré (épaisseur, lueur, couleurs, animation), l'horloge et la mise en veille.
- **Trois styles pour la scène** : constellation, ligne (la ligne en grand, chaque mot sort du flou) ou pluie (les mots tombent du ciel), plus le mode Cinéma sur le clip.
- **Sous-titres** : la traduction française Genius (ou les romaji) sous les paroles, la ligne suivante en filigrane, et le nom de la partie (Refrain, Couplet, Pont…) quand elle commence.
- **Liseré au son** : il peut battre au rythme de ce que capte le micro.
- **Partager la ligne** : image ou clip vertical 1080 × 1920, dans le style de ta scène, pour une story ou un réel Instagram.
- **Vue Liste** (touche `L`) : toutes les paroles, qui défilent et se remplissent au rythme de la voix.
- **Lecteur Spotify intégré** (haut-parleur) : la musique joue dans Kashi et les paroles tombent pile, au millième.
- **Synchro précise même sur un réseau instable**, et **latence réglable par appareil** (casque Bluetooth, enceinte, télé).
- **Le clip en arrière-plan** (touche `V`) : Kashi trouve le clip du titre sur YouTube et le joue sans le son derrière les paroles, **calé passage par passage** grâce à YouTube Music (même si le clip a une intro ou des scènes en plus).
- **Mode Cinéma** : sur le clip, les paroles deviennent des sous-titres karaoké qui se remplissent mot par mot, avec la traduction dessous.
- **Appli installable** sur ordinateur, Android et iPhone, qui s'ouvre hors ligne et garde les paroles déjà vues.
- **Page Diagnostic** : ce qui marche vraiment, depuis le serveur et depuis ton navigateur, avec un rapport à copier.
- **Paroles Genius** du titre en cours, avec ses traductions (onglets, ou original et traduction côte à côte).
- **Karaoké avec de vrais timecodes** : LRCLIB et NetEase Cloud Music, ligne par ligne ou mot à mot, alignés sur le texte Genius. Sans timecodes, tu peux synchroniser le titre toi-même une fois (touche `R`, puis `Espace` à chaque ligne).
- **Fond animé** : pochette vivante, formes à ses couleurs, une onde à chaque ligne chantée, grain et lumière.
- **Plein écran** (`P`) : les boutons s'effacent quand la souris ne bouge plus.
- **Toujours des paroles** : si Genius refuse le serveur du site, le site les lit avec le lecteur intégrable officiel de Genius, depuis ton navigateur. Si Genius répond « trop de requêtes », la version synchronisée de LRCLIB ou NetEase s'affiche tout de suite et Kashi réessaie Genius tout seul ; ses paroles remplacent celles de secours dès qu'il répond.

## 1. Mettre le site en ligne sur Netlify

Le site a besoin de sa petite fonction serveur (le relais, voir plus bas). Le **glisser-déposer de Netlify (Netlify Drop) ne publie pas les fonctions** : utilise l'une de ces deux méthodes.

**Avec GitHub (le plus simple à mettre à jour)**

1. Mets ce dossier dans un dépôt GitHub.
2. Sur Netlify : **Add new site**, **Import an existing project**, choisis le dépôt. Si le site est dans un sous-dossier du dépôt, indique ce sous-dossier dans **Base directory**.
3. Netlify lit `netlify.toml` tout seul : dossier publié `public`, fonctions dans `netlify/functions`, aucune commande de build. Clique sur **Deploy**.
4. Note l'adresse du site, par exemple `https://kashi-orlan.netlify.app`.

**Avec la ligne de commande**

```bash
cd kashi-site
npx netlify-cli login
npx netlify-cli deploy --prod
```

Il faut Node.js 20 ou plus récent.

### Indispensable en pratique : le jeton Genius

Le site de Genius bloque souvent les serveurs de Netlify (la page Diagnostic affiche alors « Genius refuse le serveur (403) ») : sans jeton, aucun titre n'est trouvé sur Genius et les paroles viennent seulement de LRCLIB ou NetEase. Avec un **jeton gratuit de l'API officielle de Genius**, la recherche et la fiche des titres passent par `api.genius.com`, qui compte les requêtes par jeton et non par serveur ; les paroles elles-mêmes sont alors lues par le lecteur Genius de ton navigateur.

1. Va sur [genius.com/api-clients](https://genius.com/api-clients) (crée un compte Genius si besoin), clique sur **New API Client**. Nom libre ; dans **App Website URL**, l'adresse de ton site.
2. Sur la fiche du client, clique sur **Generate Access Token** et copie le jeton.
3. Sur Netlify : **Site configuration**, **Environment variables**, **Add a variable** : nom `GENIUS_ACCESS_TOKEN`, valeur le jeton. Puis **Deploys**, **Trigger deploy**.

Le jeton reste sur le serveur (il n'est jamais envoyé au navigateur). La page Diagnostic indique s'il est accepté. Les pages de paroles, elles, viennent toujours du site de Genius (l'API officielle ne donne pas les paroles).

## 2. Créer l'app Spotify (une fois)

Spotify ne laisse lire le titre en cours qu'à une « app » déclarée. Elle est gratuite.

1. Ouvre le [tableau de bord développeur Spotify](https://developer.spotify.com/dashboard), clique sur **Create app**. Nom et description libres, coche **Web API**.
2. Dans **Redirect URIs**, ajoute l'adresse de ton site **avec la barre finale** : `https://kashi-orlan.netlify.app/`. Le site l'affiche aussi à la première visite, avec un bouton pour la copier.
3. Enregistre, puis ouvre le site : colle le **Client ID** de l'app et clique sur **Connecter Spotify**.

À savoir :

- Spotify exige que le **propriétaire de l'app ait Spotify Premium**.
- Pour un autre compte que le tien, ajoute son adresse e-mail dans **Users and access** de l'app (les apps en mode développement sont limitées à quelques comptes).
- Pour ne pas recopier le Client ID sur chaque appareil, mets-le dans `public/config.js`. Ce n'est pas un secret : la connexion utilise PKCE, sans « Client Secret ». Ne mets **jamais** le Client Secret dans le site.

## 3. Vérifier que tout marche : la page Diagnostic

Ouvre **`/diagnostic.html`** sur ton site (lien aussi dans les réglages). Elle teste en direct :

- **depuis le serveur Netlify** : la recherche Genius, la fiche d'un titre, la page des paroles, LRCLIB et NetEase, avec un titre connu ;
- **depuis ton navigateur** : le lecteur Genius de secours, le stockage, l'appli installable, l'écran toujours allumé, la lecture protégée (nécessaire au lecteur intégré) et le script du lecteur Spotify ;
- **ton compte Spotify** : app, connexion, titre en cours, droits accordés et abonnement (Premium ou non).

Chaque ligne dit ce qui va, ce qui coince et ce qui prendra le relais. **Copier le rapport** met le résultat dans le presse-papiers, pour l'envoyer si quelque chose cloche.

## 4. Tester sur ton ordi (facultatif)

```bash
cd kashi-site
node server/dev.mjs
```

Ouvre **http://127.0.0.1:8888** (et pas `localhost` : Spotify refuse `localhost` comme adresse de retour). Ajoute `http://127.0.0.1:8888/` dans les Redirect URIs de ton app Spotify. Aucune dépendance à installer.

## Raccourcis

| Touche | Action |
| --- | --- |
| `L` | Vue scène ou liste |
| `Espace` | Lecture ou pause (vue scène) |
| `F` | Suivre Spotify / épingler le titre affiché |
| `S` | Défilement automatique |
| `A` | Fond animé |
| `P` | Plein écran |
| `[` `]` | Décaler l'animation de ±0,25 s (mémorisé par titre) |
| `V` | Clip en arrière-plan (quand le titre en a un) |
| `Maj` + `V` | Choisir le clip (autre clip, lien YouTube, aucun) |
| `R` | Synchroniser le titre toi-même (`Espace` à chaque ligne, `⌫` annuler, `Échap` terminer) |
| `/` | Choisir une autre page Genius |
| `-` `+` | Taille du texte |

## Le lecteur Spotify intégré (synchro exacte)

Clique sur le **haut-parleur** (dans la pilule de la scène ou la barre de la liste) : Kashi devient un appareil Spotify nommé « Kashi » et la musique y est transférée. Elle joue alors dans l'onglet de Kashi, et la page connaît la position **au millième** au lieu de l'estimer à partir des relevés de l'API. Les mots tombent pile, les commandes (lecture, pause, suivant, précédent, volume dans le panneau) sont instantanées.

- Une fois activé, Kashi reste dans la liste des appareils de l'appli Spotify : tu peux aussi choisir « Kashi » depuis ton téléphone.
- Si tu repasses la musique sur un autre appareil, Kashi revient tout seul au suivi par l'API.
- Un second clic sur le haut-parleur arrête la lecture ici et retire l'appareil.
- Il faut **Spotify Premium** et un navigateur avec la lecture protégée (Chrome, Edge, Firefox, Safari récents ; la page Diagnostic le vérifie). Si ton compte était connecté avant cette version, clique sur **Reconnecter** dans les réglages : le lecteur demande de nouveaux droits.

## Installer Kashi comme une appli

- **Ordinateur (Chrome, Edge)** : bouton **Installer l'appli** dans les réglages, ou icône d'installation dans la barre d'adresse.
- **Android** : menu de Chrome, **Installer l'appli**.
- **iPhone, iPad** : bouton Partager de Safari, **Sur l'écran d'accueil**.

L'appli s'ouvre dans sa propre fenêtre, sans barre de navigateur. Elle garde les fichiers du site et **les paroles déjà affichées** : si Genius ou le réseau lâchent, un titre déjà vu revient quand même, et l'appli s'ouvre même hors ligne. Quand une nouvelle version est publiée, un bouton **Nouvelle version · Recharger** apparaît (jamais de rechargement surprise pendant la musique).

## La synchro

Sans le lecteur intégré, Kashi demande à Spotify où en est la musique toutes les 2,5 s (toutes les secondes juste après un changement de titre ou un saut, pour se caler vite). Chaque réponse met plus ou moins de temps à arriver : Kashi garde les derniers relevés, se fie surtout aux plus rapides (les plus précis), écarte les relevés aberrants et rattrape l'écart en douceur, sans à-coup. Sur un réseau mobile instable, la position reste à quelques dizaines de millisecondes près.

Deux réglages, dans le panneau de la scène (rubrique **Synchro des paroles**) ou dans le panneau de synchro de la vue liste :

- **Ce titre** (`[` `]`) : décalage propre au titre, quand ses timecodes sont un peu en avance ou en retard.
- **Latence de l'appareil** : un casque Bluetooth, une enceinte connectée ou une télé jouent le son un peu après que Spotify l'annonce. Si les paroles arrivent avant le son sur un appareil, appuie sur **+** : le réglage est retenu pour cet appareil (Kashi le reconnaît par son nom dans Spotify) et vaut pour tous ses titres.

## Le clip en arrière-plan

Pour chaque titre, Kashi cherche son clip sur **YouTube** : il demande à YouTube Music la version « titre » de la chanson (la même que sur Spotify) et le clip officiel qui lui est relié, puis complète avec une recherche de vidéos et le clip indiqué par Genius. Quand un clip est trouvé, un bouton **clip** apparaît dans la pilule de la scène (et **Clip** dans la barre de la liste). Touche `V` pour l'allumer ou l'éteindre ; le choix vaut pour tous les titres qui ont un clip.

- **Calage passage par passage.** YouTube Music sait où chaque passage de la chanson se trouve dans son clip : c'est ce qui lui permet de passer du titre au clip sans perdre la position. Kashi lit cette carte : le clip reste calé même s'il commence par une intro jouée, coupe un couplet ou ajoute une scène au milieu. Le panneau affiche alors **Calage exact**.
- Sans carte, un clip de **même durée** que le titre démarre avec lui ; celui de Genius part de l'instant qu'indique Genius ; sinon le calage est **approximatif** et **Calage du clip** (panneau de la scène) l'avance ou le recule par pas de 0,25 s, mémorisé pour ce titre.
- Les vidéos de paroles, lives, reprises, versions accélérées et autres chansons sont écartées. Les clips que leur maison de disques interdit hors de YouTube sont écartés d'avance ; si l'un passe quand même, **le suivant prend sa place tout seul**.
- **Choisir un autre clip** : carte du clip dans le panneau de la scène, **Clips…** dans la vue liste, ou `Maj` + `V`. Tu y vois tous les clips trouvés (officiel, calage), tu peux **coller un lien YouTube** ou dire **Pas de clip pour ce titre**. Retenu titre par titre ; **Choix automatique** revient au meilleur.
- **Mode Cinéma** (par défaut sur le clip) : le clip presque sans voile, l'horloge s'efface, et les paroles deviennent des **sous-titres karaoké** en bas de l'écran : la ligne entière s'affiche, puis chaque mot se remplit d'une couleur tirée du clip au moment où il est chanté. La traduction (ou les romaji) et la ligne suivante sont dessous. « Paroles pendant le clip : Style de la scène » garde la constellation, la ligne ou la pluie par-dessus le clip.
- En attendant que la vidéo soit calée, et pendant une pause, l'image du clip floutée tient lieu de fond. Le liseré prend les couleurs du clip.
- Le clip joue **sans le son**. Le lecteur vient de `youtube-nocookie.com` et n'est chargé que si tu allumes le clip.

**Facultatif : une clé YouTube.** Si un jour YouTube Music ne répond plus au relais, une clé gratuite de l'API YouTube (`YOUTUBE_API_KEY`, à créer sur console.cloud.google.com : projet, « YouTube Data API v3 », Identifiants, Clé API) sert de secours pour la recherche (100 recherches par jour, les résultats sont gardés une semaine). Ajoute-la dans Netlify comme le jeton Genius.

## La vue Scène

- **Le placement des mots** est calculé à chaque ligne : chaque mot part de l'étoile du précédent, sans recouvrir les autres, en évitant la ligne qui s'efface et les zones claires de la pochette (pour que le texte reste lisible).
- **Le minutage mot à mot** vient de NetEase ou du LRC enrichi de LRCLIB quand ils l'ont ; sinon les mots d'une ligne sont répartis sur sa durée. Sans aucun timecode, la scène propose de synchroniser le titre toi-même ou de passer à la liste.
- **La pilule** s'efface quand la souris ne bouge plus ; bouge-la pour la retrouver. Les commandes de lecture demandent **Spotify Premium**. Si ton compte était connecté avant cette version, clique sur **Reconnecter** dans les réglages pour les autoriser.
- **Écran toujours allumé** : pendant la lecture, le site empêche l'écran de se mettre en veille (navigateurs récents ; désactivable dans le panneau).
- La pochette s'affiche dans la meilleure définition que Spotify propose.

## Sous-titres, ligne suivante, partie

- **Auto** : la traduction française Genius si le titre en a une (ou anglaise pour un titre dans une autre langue), sinon les romaji. **Traduction** et **Romaji** forcent l'un ou l'autre ; **Aucun** les retire.
- Une traduction n'est affichée que si elle suit les lignes de l'original (même nombre de lignes) : pas de sous-titre décalé.
- Les romaji viennent d'une page « Romanization » de Genius, ou de NetEase, qui les minute pour beaucoup de titres japonais et coréens.
- Les noms de parties en anglais sont traduits : Chorus devient Refrain, Verse 2 devient Couplet 2, Bridge devient Pont…

## Le liseré au son (micro)

Dans le panneau, **Animation du liseré : Son**. Le navigateur demande l'accès au micro ; le liseré bat alors sur les temps forts (la grosse caisse) et s'allume avec le volume. Spotify ne donne pas accès au son qu'il joue : le micro est la seule oreille possible, donc il faut que la musique sorte d'enceintes (pas d'un casque). Le son est analysé sur place : rien n'est enregistré ni envoyé.

## Partager la ligne (Instagram)

Bouton **Partager** de la pilule : **Image** (PNG) ou **Clip vidéo** (la ligne et la suivante si elle s'enchaîne, rejouées comme dans la scène, 12 s au plus). Format vertical 1080 × 1920. Sur téléphone, **Partager** ouvre directement Instagram ou tes autres applis ; sinon **Télécharger**.

- Le clip est en MP4 quand le navigateur sait l'enregistrer (Chrome, Edge, Safari récents), sinon en WebM.
- Le son de Spotify n'est pas inclus (il est protégé) : ajoute la musique dans Instagram, avec le sticker Musique.
- Pendant l'enregistrement du clip, garde l'onglet affiché.

## Comment ça marche

**Le relais (`/api/…`).** Un site n'a pas le droit de lire genius.com, LRCLIB ou NetEase depuis le navigateur : ces services refusent les requêtes venant d'un autre site. La fonction Netlify `netlify/functions/api.mjs` (code dans `server/api.mjs`) fait la requête à la place du navigateur :

- uniquement vers une **liste fermée** d'adresses (recherche et pages de paroles Genius, LRCLIB, paroles NetEase, recherche de clips YouTube Music, pochettes Spotify et Genius, vignettes YouTube), en lecture seule ;
- seuls les paramètres connus passent, et les appels venant d'un autre site sont refusés ;
- les pages Genius sont allégées avant l'envoi (scripts, styles et images retirés) ;
- les réponses sont **mises en cache par Netlify** : un titre déjà affiché ne repart pas vers Genius.

**La synchro.** Voir « La synchro » plus haut : relevés pondérés par leur temps de réponse, rattrapage en douceur, latence par appareil. Pour une synchro au millième, le lecteur intégré reste la meilleure option.

**Quand Genius bloque.** Genius protège son site contre les robots, et les serveurs de Netlify peuvent en faire les frais. Dans ce cas :

1. le site charge le **lecteur intégrable officiel de Genius** (celui que les blogs utilisent) depuis ton navigateur, dans un cadre isolé qui n'a accès à rien d'autre ;
2. si ça ne passe pas non plus, il affiche la **version synchronisée** de LRCLIB ou NetEase, avec un bouton « Réessayer Genius ».

**Quand Genius répond « trop de requêtes » (429).**

- Le relais réessaie une fois si Genius demande d'attendre peu, puis laisse Genius souffler quelques secondes au lieu d'insister (insister prolonge le blocage).
- Le site affiche aussitôt les paroles synchronisées de LRCLIB ou NetEase, et réessaie Genius tout seul de plus en plus espacé (4 s, 10 s, 25 s, 1 min, 2 min), avec un compte à rebours. Dès que Genius répond, ses paroles remplacent celles de secours sans interrompre la synchro.
- Sans paroles de secours, un message « Genius est saturé » remplace l'erreur, avec le même compte à rebours.
- Les paroles et fiches Genius déjà lues sont gardées une semaine par l'appli : un titre réécouté ne redemande rien à Genius. **Recharger les paroles** force une nouvelle lecture.
- Les traductions pour les sous-titres ne sont demandées que dans la vue scène.
- Avec le jeton `GENIUS_ACCESS_TOKEN` (voir plus haut), la recherche ne passe plus par le site de Genius.

## Limites connues

- Le relais a été testé avec des imitations fidèles de Genius, LRCLIB et NetEase, pas contre les vrais services depuis les serveurs de Netlify. Le plus incertain est Genius, qui peut refuser ces serveurs : les deux solutions de secours sont là pour ça.
- Le clip a été testé avec des imitations de YouTube Music et du lecteur YouTube, construites d'après leur fonctionnement connu, pas avec les vrais services (inaccessibles depuis l'environnement de test). YouTube Music est un service non officiel pour ce genre d'usage : sa forme peut changer, et il peut ne pas donner la carte des passages sans compte connecté. Dans ce cas Kashi se rabat sur la durée, le départ indiqué par Genius ou le calage manuel. La page Diagnostic dit si la recherche de clips marche depuis Netlify.
- L'API Spotify ne dit pas si Spotify a déjà les paroles d'un titre : le site les affiche pour tous les titres.
- Le lecteur intégré a été testé avec une imitation du lecteur officiel de Spotify (même fonctionnement que celui décrit dans la documentation), pas avec le vrai. La page Diagnostic dira tout de suite s'il se charge chez toi.
- Sur iPhone, l'appli installée et Safari ne partagent pas leur stockage : connecte Spotify depuis l'appli elle-même.
- Les épisodes de podcast et les publicités n'ont pas de paroles.
- NetEase est un accès non officiel : il peut cesser de marcher sans prévenir (désactivable dans les réglages).
- Les paroles restent la propriété de leurs ayants droit ; Kashi les affiche pour ta lecture personnelle, avec un lien vers Genius.

## Confidentialité

- La connexion Spotify, tes réglages, tes synchros et tes choix de pages Genius restent **dans ton navigateur** (stockage local du site). Rien n'est envoyé ailleurs.
- Le relais ne garde rien et ne voit jamais ton compte Spotify : il ne reçoit que le titre et l'artiste à chercher.
- Le micro (liseré au son) n'est ouvert que si tu choisis ce mode ; le son est analysé sur place, jamais enregistré ni envoyé.
- Les images et clips partagés sont fabriqués dans ton navigateur ; rien ne passe par un serveur.
- Le lecteur YouTube (clip en arrière-plan) n'est chargé que si tu allumes le clip, depuis `youtube-nocookie.com`.
- Aucune statistique, aucun traceur.

## Structure

```
kashi-site/
├── netlify.toml               publication : dossier public/ + fonction /api/*
├── netlify/functions/api.mjs  fonction Netlify (appelle server/api.mjs)
├── server/
│   ├── api.mjs                relais : liste fermée, cache, détection anti-robot, diagnostic
│   ├── clips.mjs              recherche des clips sur YouTube Music, carte titre → clip
│   └── dev.mjs                serveur local (site + relais), sans dépendance
└── public/                    le site
    ├── index.html, app.js, app.css     page des paroles (vue liste)
    ├── scene.css                       vue scène et liseré lumineux
    ├── reglages.html, .js, .css        réglages
    ├── diagnostic.html, .js, .css      page de diagnostic
    ├── manifest.webmanifest, sw.js     appli installable, hors ligne, paroles gardées
    ├── config.js                       Client ID Spotify (facultatif)
    ├── genius-embed.html, .js          lecteur intégrable Genius isolé (secours)
    ├── lib/
    │   ├── spotify-api.js     connexion PKCE par redirection, titre en cours (et appareil), commandes, profil
    │   ├── clock.js           horloge de lecture : relevés pondérés, rattrapage en douceur
    │   ├── clip.js            clip en arrière-plan (lecteur YouTube muet, calé sur la musique)
    │   ├── clips.js           clips d'un titre, calage passage par passage
    │   ├── player.js          lecteur Spotify intégré (Web Playback SDK)
    │   ├── genius.js          recherche, correspondance, extraction, secours intégrable
    │   ├── lrclib.js, netease.js, timing.js   timecodes
    │   ├── sync.js            alignement, mot à mot, synchro estimée
    │   ├── scene.js           vue scène : pochette, horloge, constellation, clip, pluie, sous-titres
    │   ├── share.js           export Instagram (image et clip 1080 × 1920)
    │   ├── sound.js           écoute du micro pour le liseré
    │   ├── parts.js           noms des parties en français
    │   ├── edge.js            liseré lumineux
    │   ├── backdrop.js        fond animé de la vue liste (WebGL)
    │   ├── color.js, theme.js couleurs de la pochette
    │   ├── settings.js, store.js, kv.js       réglages et mémoire (localStorage)
    └── assets/                thème, grain, police Schibsted Grotesk (OFL)
```
