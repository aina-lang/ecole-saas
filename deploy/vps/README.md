# Déploiement de l'API sur le VPS

L'API NestJS tourne sur le VPS sous pm2 (`ecole-api`, port 3000). **Chaque push sur `main`** qui touche `server/` redéploie automatiquement via GitHub Actions (`.github/workflows/deploy-api.yml`), qui se connecte en SSH et exécute `deploy/vps/deploy-api.sh`.

## Mise en place (une fois)
1. Sur le VPS, le fichier `~/ecole-saas.env` contient la configuration de production (copie de `server/.env` avec `NODE_ENV=production`, `PORT=3000`, `CORS_ORIGIN`, `DATABASE_URL`, `JWT_*`, `COUCHDB_*`, `SMTP_*`).
2. Une clé SSH dédiée est autorisée sur le VPS (`~/.ssh/authorized_keys`) : `~/.ssh/ecole_deploy.pub` du poste de développement.
3. Dans GitHub → *Settings › Secrets and variables › Actions*, créer :
   - `VPS_HOST` = `51.178.50.63`
   - `VPS_USER` = `ubuntu`
   - `VPS_SSH_KEY` = contenu de la clé **privée** `~/.ssh/ecole_deploy` (`cat ~/.ssh/ecole_deploy`)
4. Ouvrir le port : `sudo ufw allow 3000/tcp`.

## Mises à jour de l'application de bureau (une fois)
Le serveur récupère lui-même chaque nouvelle version construite par GitHub et la propose aux postes (`server/updates/`, servi sous `/updates`). Toutes les 10 minutes :
```bash
( crontab -l 2>/dev/null | grep -v publish-desktop.sh
  echo '*/10 * * * * bash $HOME/ecole-saas/deploy/vps/publish-desktop.sh >> $HOME/publish-desktop.log 2>&1' ) | crontab -
```
Sans nouvelle release, une vérification coûte quelques octets et n'écrit rien. Publier une version : `docs/publier-une-mise-a-jour.md`.

## À la main
```bash
ssh ubuntu@51.178.50.63 'bash ~/ecole-saas/deploy/vps/deploy-api.sh'
ssh ubuntu@51.178.50.63 'pm2 logs ecole-api'      # journaux
ssh ubuntu@51.178.50.63 'bash ~/ecole-saas/deploy/vps/publish-desktop.sh v1.1.0'   # publier une release précise
ssh ubuntu@51.178.50.63 'tail ~/publish-desktop.log'                               # historique des publications
```
