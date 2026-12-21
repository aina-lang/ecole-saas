#!/usr/bin/env bash
# Met à disposition des postes la dernière version de l'application de bureau,
# construite par GitHub (.github/workflows/release-desktop.yml).
#
# Les postes installés lisent http://<serveur>:3000/updates/latest.yml (voir
# frontend/electron-builder.yml). Ce script recopie depuis la release GitHub
# l'installateur, son .blockmap, la version portable et latest.yml dans ce
# dossier : c'est le serveur qui télécharge, pas un poste de développement.
#
#   bash publish-desktop.sh           # dernière release, si elle n'est pas déjà publiée
#   bash publish-desktop.sh v1.1.0    # une release précise, même déjà publiée
#
# Lancé toutes les 10 minutes par cron (voir README.md). Sans nouvelle release,
# il ne fait qu'une requête de quelques octets et n'écrit rien.
set -euo pipefail

REPO="${REPO:-aina-lang/ecole-saas}"
RELEASES_URL="${RELEASES_URL:-https://github.com/$REPO/releases}"
UPDATES_DIR="${UPDATES_DIR:-$HOME/ecole-saas/server/updates}"
KEEP="${KEEP:-3}" # versions gardées : un poste peut reprendre un téléchargement entamé

log() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }

# Une seule publication à la fois (un téléchargement lent chevauchant le cron suivant).
exec 9>"${LOCK_FILE:-/tmp/sekoliko-publish-desktop.lock}"
flock -n 9 || exit 0

tag="${1:-}"
if [ -z "$tag" ]; then
  # /releases/latest redirige vers /releases/tag/vX.Y.Z (vers /releases s'il n'y en a aucune).
  url="$(curl -fsSIL -o /dev/null -w '%{url_effective}' "$RELEASES_URL/latest" 2>/dev/null || true)"
  tag="${url##*/}"
  case "$tag" in v[0-9]*) ;; *) exit 0 ;; esac
fi
version="${tag#v}"

mkdir -p "$UPDATES_DIR"
current="$(sed -n 's/^version: *//p' "$UPDATES_DIR/latest.yml" 2>/dev/null | head -1 || true)"
if [ -z "${1:-}" ] && [ "$version" = "$current" ]; then
  exit 0
fi

log "Publication de Sekoliko $version (release $tag)"
base="$RELEASES_URL/download/$tag"
# Dossier caché dans /updates : express.static ne sert pas les fichiers commençant
# par un point, et le renommage final reste atomique (même disque).
tmp="$(mktemp -d "$UPDATES_DIR/.telechargement.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

curl -fsSL --retry 3 "$base/latest.yml" -o "$tmp/latest.yml"
announced="$(sed -n 's/^version: *//p' "$tmp/latest.yml" | head -1)"
installer="$(sed -n 's/^path: *//p' "$tmp/latest.yml" | head -1)"
sha512="$(sed -n 's/^sha512: *//p' "$tmp/latest.yml" | head -1)"
if [ "$announced" != "$version" ] || [ -z "$installer" ] || [ -z "$sha512" ]; then
  log "✖ latest.yml de $tag incohérent (version « $announced ») : rien n'est publié"
  exit 1
fi

files=("$installer" "$installer.blockmap" "Sekoliko-$version-portable.exe")
for f in "${files[@]}"; do
  curl -fsSL --retry 3 "$base/$f" -o "$tmp/$f"
done

# Même contrôle que l'application avant d'installer : l'empreinte annoncée.
if [ "$(openssl dgst -sha512 -binary "$tmp/$installer" | base64 -w0)" != "$sha512" ]; then
  log "✖ Empreinte de $installer différente de celle de latest.yml : rien n'est publié"
  exit 1
fi

# Les fichiers de la version d'abord, latest.yml en dernier : c'est lui qui
# déclenche les mises à jour, l'installateur doit déjà être là.
chmod 644 "$tmp"/*
for f in "${files[@]}"; do
  mv -f "$tmp/$f" "$UPDATES_DIR/$f"
done
mv -f "$tmp/latest.yml" "$UPDATES_DIR/latest.yml"
log "✔ Sekoliko $version proposée aux postes"

# Ménage : les $KEEP versions les plus récentes restent.
mapfile -t versions < <(find "$UPDATES_DIR" -maxdepth 1 -name 'Sekoliko-*-installateur.exe' -printf '%f\n' |
  sed -n 's/^Sekoliko-\(.*\)-installateur\.exe$/\1/p' | sort -V)
count=${#versions[@]}
if [ "$count" -gt "$KEEP" ]; then
  for old in "${versions[@]:0:$((count - KEEP))}"; do
    [ "$old" = "$version" ] && continue
    rm -f "$UPDATES_DIR/Sekoliko-$old-installateur.exe" "$UPDATES_DIR/Sekoliko-$old-installateur.exe.blockmap" \
      "$UPDATES_DIR/Sekoliko-$old-portable.exe"
    log "Version $old retirée du serveur"
  done
fi
