# Publier une mise à jour de l'application desktop

L'application vérifie toute seule s'il existe une version plus récente
(30 s après le démarrage, puis toutes les 6 heures). Elle interroge pour cela
`http://51.178.50.63:3000/updates/latest.yml`.

**Rien n'est construit ni envoyé depuis un poste de développement** : GitHub
construit l'installateur Windows, le serveur le récupère, le site pointe vers
la dernière version. Le poste n'envoie qu'un commit et un tag (quelques Ko).

## Publier une version

```bash
scripts/nouvelle-version.sh 1.1.0
git push origin main --follow-tags
```

Le script inscrit le numéro dans `frontend/package.json` (seule source du
numéro : il nomme l'installateur, remplit `latest.yml` et s'affiche dans
Paramètres › Général › Mises à jour) et sur le site (`site/src/lib/site.ts`),
puis crée le commit « Version 1.1.0 » et le tag `v1.1.0`. Il refuse un numéro
qui n'augmente pas : une telle version ne serait jamais proposée aux postes.

Ensuite, tout se fait sans ce poste :

1. **GitHub construit** (environ 15 minutes, `.github/workflows/release-desktop.yml`)
   et crée la release `v1.1.0` : <https://github.com/aina-lang/ecole-saas/releases>.

   | Fichier | Rôle |
   |---|---|
   | `Sekoliko-1.1.0-installateur.exe` (+ `.blockmap`) | téléchargé par les postes pour se mettre à jour |
   | `latest.yml` | manifeste lu par l'app (version, taille, empreinte sha512) |
   | `Sekoliko-1.1.0-portable.exe` | version clé USB — **non concernée** par la mise à jour auto |
   | `Sekoliko-installateur.exe`, `Sekoliko-portable.exe` | mêmes fichiers sous un nom fixe, pour les boutons du site |

2. **Le serveur la récupère** dans les 10 minutes (cron
   `deploy/vps/publish-desktop.sh`, installé une fois : voir
   `deploy/vps/README.md`). Il vérifie l'empreinte de l'installateur, le dépose
   dans `updates/` **avant** `latest.yml` (c'est le manifeste qui déclenche les
   téléchargements) et garde les trois dernières versions, pour qu'un poste
   puisse reprendre un téléchargement entamé.

3. **Le site** (Netlify, reconstruit à chaque push) affiche le nouveau numéro.
   Ses boutons pointent vers `…/releases/latest/download/…` : ils servent
   l'ancienne version jusqu'à la fin de la construction, puis la nouvelle,
   sans jamais tomber sur un fichier absent.

## Vérifier

```bash
gh run list -R aina-lang/ecole-saas -w "Publier l'application de bureau" -L 3   # construction
curl -s http://51.178.50.63:3000/updates/latest.yml                              # version proposée aux postes
```

La clé `version:` doit afficher le nouveau numéro. Côté poste, la bannière
« La version 1.1.0 de Sekoliko est disponible » apparaît en haut de l'écran
dans les 6 heures, ou immédiatement via Paramètres › Général › Mises à jour ›
« Vérifier maintenant ».

## En cas de problème

- **Construction en échec** : corriger et publier la version suivante
  (`1.1.1`). Pour reconstruire un tag existant : onglet *Actions* de GitHub ›
  « Publier l'application de bureau » › *Run workflow*, tag `v1.1.0`.
- **Publier tout de suite sur le serveur**, sans attendre le cron :
  `ssh ubuntu@51.178.50.63 'bash ~/ecole-saas/deploy/vps/publish-desktop.sh v1.1.0'`.
- **Revenir en arrière** n'existe pas pour les postes déjà à jour (ils ne
  redescendent jamais de version) : publier une version supérieure corrigée.

## Ce que voit l'utilisateur

1. Bannière d'annonce, avec **Télécharger** et **Plus tard**. Rien n'est
   téléchargé sans son accord — c'est délibéré, les connexions sur le terrain
   sont lentes et souvent facturées au volume.
2. Barre de progression pendant le téléchargement.
3. Bannière verte « prête à être installée », avec **Redémarrer maintenant**.
   S'il ne clique pas, l'installation se fait à la prochaine fermeture de
   l'application.

Une vérification qui échoue faute de réseau n'affiche rien : l'application est
conçue pour tourner hors ligne, une alerte à chaque tentative serait du bruit.
L'erreur n'est montrée que si l'utilisateur a lui-même cliqué « Vérifier
maintenant ».

## Limites connues

- **La version portable ne se met pas à jour** : c'est un exe autonome, il n'y
  a pas d'installation à remplacer. L'app l'indique dans les réglages.
- **Le flux de mise à jour est en HTTP, et les binaires ne sont pas signés.**
  Un réseau hostile peut donc servir un faux installateur aux postes. Les
  téléchargements du site, eux, passent par GitHub en HTTPS. À corriger avant
  toute diffusion large : passer `/updates` en HTTPS (domaine + certificat) et
  signer l'exe — electron-updater vérifie alors que la mise à jour porte la
  même signature d'éditeur que l'application installée.
