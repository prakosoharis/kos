#!/usr/bin/env bash
# /usr/local/sbin/kos-deploy: satu-satunya perintah yang boleh dijalankan user kos-deploy (via sudo,
# dipicu forced command di authorized_keys). Sumber: repo prakosoharis/kos, deploy/kos-deploy.sh.
#
# Perintah (lewat SSH_ORIGINAL_COMMAND, atau argumen kalau dijalankan root langsung):
#   deploy <sha40>        tarik ghcr.io/prakosoharis/kos:<sha40> (token GHCR dibaca dari stdin), backup DB,
#                         migrasi, ganti container app, cek /readyz; rollback otomatis kalau gagal
#   rollback              kembali ke image sebelumnya
#   status                tampilkan versi yang sedang jalan
#   deploy-local <image>  (root saja) sama seperti deploy tetapi image sudah ada di server
set -euo pipefail
umask 077

APP_DIR=/var/www/kos
REPO=ghcr.io/prakosoharis/kos
BACKUP_DIR=$APP_DIR/backups
READY_URL=http://127.0.0.1:3300/readyz
KEEP_BACKUPS=5
KEEP_IMAGES=3

log() { printf '%s kos-deploy: %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() { log "GAGAL: $*"; exit 1; }
compose() { docker compose --project-directory "$APP_DIR" -f "$APP_DIR/compose.yml" "$@"; }

exec 9>/run/kos-deploy.lock
flock -n 9 || die "deploy lain sedang berjalan"

if [[ -n "${SSH_ORIGINAL_COMMAND:-}" ]]; then
  read -r -a ARGS <<<"$SSH_ORIGINAL_COMMAND"
else
  ARGS=("$@")
fi
CMD=${ARGS[0]:-}

current_id() { docker image inspect -f '{{.Id}}' "$REPO:current" 2>/dev/null || true; }

wait_ready() {
  # App normal siap dalam ~2 detik; 30 detik cukup dan membatasi gangguan kalau versi baru rusak.
  for _ in $(seq 1 15); do
    if curl -fsS -m 3 "$READY_URL" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

switch_to() { # $1 = image ref yang akan menjadi :current
  docker tag "$1" "$REPO:current"
  compose up -d --no-deps app
}

backup_db() { # $1 = label
  mkdir -p "$BACKUP_DIR"
  local f
  f="$BACKUP_DIR/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)-$1.dump"
  compose exec -T db pg_dump -U kos -d kos -Fc >"$f"
  log "backup DB: $f ($(du -h "$f" | cut -f1))"
  # Nama file hanya berisi tanggal dan SHA, jadi urutan nama = urutan waktu.
  find "$BACKUP_DIR" -maxdepth 1 -name 'pre-deploy-*.dump' -printf '%f\n' | sort -r |
    tail -n +$((KEEP_BACKUPS + 1)) | while read -r old; do rm -f "$BACKUP_DIR/$old"; done
}

prune_images() {
  # Simpan beberapa image terakhir supaya rollback tidak butuh registry.
  docker image ls "$REPO" --format '{{.Tag}} {{.ID}}' | grep -E '^[0-9a-f]{40} ' |
    tail -n +$((KEEP_IMAGES + 1)) | awk '{print $1}' |
    while read -r tag; do
      if [[ "$(docker image inspect -f '{{.Id}}' "$REPO:$tag")" != "$(current_id)" ]]; then
        docker image rm "$REPO:$tag" >/dev/null || true
      fi
    done
}

do_deploy() { # $1 = image ref (sudah ada lokal), $2 = label
  local image=$1 label=$2
  local prev_id
  prev_id=$(current_id)
  if [[ -n "$prev_id" ]]; then docker tag "$prev_id" "$REPO:previous"; fi

  # Pastikan DB hidup dan sehat sebelum backup dan migrasi (idempotent kalau sudah jalan).
  compose up -d --wait db >/dev/null
  backup_db "$label"

  log "migrasi dengan $image"
  KOS_IMAGE=$image compose run --rm --no-deps -T app node src/server/cli.ts migrate ||
    die "migrasi gagal; versi lama tetap jalan"

  log "mengaktifkan $image"
  switch_to "$image"
  if wait_ready; then
    echo "$label" >"$APP_DIR/CURRENT"
    log "sukses: $label aktif"
    prune_images
    return 0
  fi

  log "readyz gagal untuk $label"
  compose logs --no-color --tail 50 app || true
  if [[ -n "$prev_id" ]]; then
    log "rollback otomatis ke image sebelumnya"
    switch_to "$REPO:previous"
    if wait_ready; then
      log "rollback sukses, versi lama aktif lagi"
    else
      log "PERINGATAN: versi lama juga tidak sehat"
    fi
  fi
  exit 1
}

case "$CMD" in
  deploy)
    SHA=${ARGS[1]:-}
    [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "SHA tidak valid"
    [[ ${#ARGS[@]} -eq 2 ]] || die "argumen berlebih"
    IFS= read -r TOKEN || die "token GHCR tidak ada di stdin"
    CFG=$(mktemp -d)
    trap 'rm -rf "$CFG"' EXIT
    printf '%s' "$TOKEN" | DOCKER_CONFIG=$CFG docker login ghcr.io -u kos-deploy --password-stdin >/dev/null
    unset TOKEN
    DOCKER_CONFIG=$CFG docker pull -q "$REPO:$SHA" >/dev/null
    DOCKER_CONFIG=$CFG docker logout ghcr.io >/dev/null 2>&1 || true
    do_deploy "$REPO:$SHA" "$SHA"
    ;;
  deploy-local)
    [[ -z "${SSH_ORIGINAL_COMMAND:-}" ]] || die "deploy-local hanya untuk root"
    [[ -n "${ARGS[1]:-}" ]] || die "pakai: deploy-local <image>"
    docker image inspect "${ARGS[1]}" >/dev/null || die "image tidak ada"
    do_deploy "${ARGS[1]}" "${ARGS[1]##*:}"
    ;;
  rollback)
    docker image inspect "$REPO:previous" >/dev/null 2>&1 || die "tidak ada versi sebelumnya"
    prev_id=$(current_id)
    switch_to "$REPO:previous"
    wait_ready || die "versi sebelumnya tidak sehat"
    docker tag "$prev_id" "$REPO:previous"
    log "rollback sukses"
    ;;
  status)
    echo "aktif: $(cat "$APP_DIR/CURRENT" 2>/dev/null || echo '-')"
    compose ps --format 'table {{.Name}}\t{{.Status}}'
    ;;
  *)
    die "perintah tidak dikenal (deploy <sha> | rollback | status)"
    ;;
esac
