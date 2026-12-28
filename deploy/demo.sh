#!/usr/bin/env sh
# Demo server helper. Run from anywhere on the server:
#   deploy/demo.sh up            build and start (or update) everything
#   deploy/demo.sh reset [MIN]   reset the demo data: new random passwords (printed once) and a
#                                draw on sale now, cut-off in MIN minutes (default 240)
#   deploy/demo.sh backup        dump the database to backups/lottery-<UTC time>.dump
#   deploy/demo.sh restore FILE  restore a dump made by `backup` (replaces all data)
#   deploy/demo.sh check         verify invariants 1-7 on the demo database
#   deploy/demo.sh status | logs
set -eu
cd "$(dirname "$0")/.."
compose() { docker compose -f deploy/compose.yml "$@"; }

case "${1:-}" in
  up)
    compose up -d --build
    compose ps
    ;;
  reset)
    compose exec api pnpm demo:reset ${2:-}
    ;;
  backup)
    mkdir -p backups
    file="backups/lottery-$(date -u +%Y%m%d-%H%M%S).dump"
    compose exec -T db pg_dump -U lottery -d lottery --format=custom > "$file"
    echo "Backup written: $file ($(du -h "$file" | cut -f1))"
    ;;
  restore)
    file="${2:?usage: deploy/demo.sh restore backups/<file>.dump}"
    compose exec -T db pg_restore -U lottery -d lottery --clean --if-exists --no-owner < "$file"
    echo "Restored $file"
    ;;
  check)
    compose exec api pnpm db:check
    ;;
  status)
    compose ps
    ;;
  logs)
    compose logs -f --tail=100
    ;;
  *)
    sed -n '2,10p' "$0"
    exit 1
    ;;
esac
