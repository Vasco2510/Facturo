#!/usr/bin/env bash
# Para sesiones en la nube que trabajan sobre la carpeta compartida /mnt/project-files/pos-app.
# Esa carpeta no admite symlinks y es lenta con miles de archivos, así que node_modules NO vive ahí:
# se trabaja en una copia local y al final se copian de vuelta solo los fuentes.
#
#   bash /mnt/project-files/pos-app/scripts/cloud-session.sh start   # copia a ~/pos-work y restaura node_modules
#   bash ~/pos-work/scripts/cloud-session.sh sync                     # copia los cambios de vuelta (sin node_modules/dist/.cache)
#
# BACKLOG.md y PROGRESS.md: editarlos SIEMPRE en la carpeta compartida, nunca en la copia.
# "sync" no borra archivos en la carpeta compartida: si eliminas un archivo, bórralo también allá a mano.
set -euo pipefail
SHARED=/mnt/project-files/pos-app
WORK="$HOME/pos-work"

case "${1:-}" in
  start)
    mkdir -p "$WORK"
    (cd "$SHARED" && tar cf - --exclude=./node_modules --exclude=./.cache --exclude=./dist .) | (cd "$WORK" && tar xf -)
    if [ ! -d "$WORK/node_modules" ]; then
      if [ -f "$SHARED/.cache/node_modules.tgz" ]; then
        (cd "$WORK" && tar xzf "$SHARED/.cache/node_modules.tgz")
      else
        echo "Falta .cache/node_modules.tgz: hace falta 'npm install' (pídeselo a V45C0)." >&2
        exit 1
      fi
    fi
    echo "Listo: trabaja en $WORK"
    ;;
  sync)
    # BACKLOG.md y PROGRESS.md se editan directo en la carpeta compartida, por eso no se copian.
    (cd "$WORK" && tar cf - --exclude=./node_modules --exclude=./.cache --exclude=./dist --exclude=./BACKLOG.md --exclude=./PROGRESS.md .) | (cd "$SHARED" && tar xf -)
    echo "Cambios copiados a $SHARED"
    ;;
  *)
    echo "Uso: $0 start|sync" >&2
    exit 2
    ;;
esac
