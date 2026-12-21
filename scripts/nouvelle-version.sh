#!/usr/bin/env bash
# Prépare une nouvelle version de l'application de bureau, sans rien construire
# ni envoyer d'autre qu'un commit et un tag :
#   - numéro dans frontend/package.json (et son verrou) et sur le site ;
#   - commit « Version X.Y.Z » et tag vX.Y.Z.
#
#   scripts/nouvelle-version.sh 1.1.0
#   git push origin main --follow-tags
#
# Le push du tag lance la construction sur GitHub
# (.github/workflows/release-desktop.yml) ; le serveur récupère ensuite la
# release tout seul (deploy/vps/publish-desktop.sh). Voir
# docs/publier-une-mise-a-jour.md.
set -euo pipefail

version="${1:-}"
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage : scripts/nouvelle-version.sh 1.1.0" >&2
  exit 1
fi

cd "$(git rev-parse --show-toplevel)"
if [ -n "$(git status --porcelain)" ]; then
  echo "Des modifications ne sont pas commitées : commitez-les d'abord." >&2
  exit 1
fi
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
  echo "Le tag v$version existe déjà." >&2
  exit 1
fi

current="$(node -p "require('./frontend/package.json').version")"
if [ "$(printf '%s\n%s\n' "$current" "$version" | sort -V | tail -1)" != "$version" ] || [ "$current" = "$version" ]; then
  echo "La version doit augmenter (actuelle : $current) : sinon les postes ne la proposent jamais." >&2
  exit 1
fi

(cd frontend && npm version "$version" --no-git-tag-version >/dev/null)
sed -i -E "s/^(  version: ')[0-9]+\.[0-9]+\.[0-9]+(',)$/\1$version\2/" site/src/lib/site.ts
if ! grep -q "^  version: '$version',$" site/src/lib/site.ts; then
  echo "Numéro du site non trouvé dans site/src/lib/site.ts : à corriger à la main." >&2
  exit 1
fi

git add frontend/package.json frontend/package-lock.json site/src/lib/site.ts
git commit -q -m "Version $version"
git tag -a "v$version" -m "Sekoliko $version"
echo "Version $version prête (commit + tag v$version)."
echo "Pour la publier : git push origin main --follow-tags"
