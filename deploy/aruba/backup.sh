#!/usr/bin/env bash
# Backup dei dati di MÖVAT! (contenuti, immagini e audio caricati, credenziali e chiave segreta; video esclusi).
# Tiene gli ultimi 14 giorni in /var/backups/movat.
set -euo pipefail
DEST=/var/backups/movat
mkdir -p "$DEST"
chmod 700 "$DEST"
# I video tutorial sono esclusi (sono grandi e ne tenete gli originali): così i backup non riempiono il disco.
tar -czf "$DEST/movat-$(date +%Y-%m-%d).tar.gz" --exclude='movat/uploads/video-*' -C /var/lib movat
find "$DEST" -name 'movat-*.tar.gz' -mtime +14 -delete
