#!/usr/bin/env bash
# Run as root. Nginx already terminates TLS for the album.
set -euo pipefail
release=$1
revision=$2
site=/etc/nginx/sites-available/talking-photo-album
snippet=/etc/nginx/snippets/folio.conf
unit=/etc/systemd/system/folio.service
link=/opt/folio/current
test -f "$site"
grep -Fq 'server_name album.backendlab.org;' "$site"
test "$(readlink -f /etc/nginx/sites-enabled/talking-photo-album)" = "$site"
test "$(grep -c 'listen 443 ssl' "$site")" = 1
backup=$(mktemp -d /opt/folio/rollback.XXXXXX)
cp -p "$site" "$backup/site"
if test -f "$snippet"; then cp -p "$snippet" "$backup/snippet"; fi
if test -f "$unit"; then cp -p "$unit" "$backup/unit"; fi
last=$(readlink "$link" || true)
activate() {
  ln -s "$1" "$backup/next"
  mv -Tf "$backup/next" "$link"
}
rollback() {
  trap - ERR
  set +e
  echo "Restoring previous Folio release and Nginx configuration" >&2
  cp -p "$backup/site" "$site"
  if test -f "$backup/snippet"; then cp -p "$backup/snippet" "$snippet"; else unlink "$snippet"; fi
  if test -f "$backup/unit"; then cp -p "$backup/unit" "$unit"; fi
  systemctl daemon-reload
  if test -n "$last"; then
    activate "$last"
    systemctl restart folio
  else
    systemctl disable --now folio
    unlink "$link"
    if ! test -f "$backup/unit"; then unlink "$unit"; fi
    systemctl daemon-reload
  fi
  nginx -t && systemctl reload nginx
  exit 1
}
trap rollback ERR
install -m 644 deploy/folio.nginx "$snippet"
if ! grep -Fq "include $snippet;" "$site"; then
  sed -i "/listen 443 ssl/i\    include $snippet;" "$site"
fi
nginx -t
install -m 644 deploy/folio.service "$unit"
activate "$release"
systemctl daemon-reload
systemctl enable folio.service
systemctl restart folio.service
health=/folio/healthz
curl -fsS --retry 6 --retry-connrefused --retry-delay 2 --max-time 10 "http://127.0.0.1:3100$health" | grep -F "$revision"
systemctl reload nginx
curl -fsS --retry 3 --retry-all-errors --retry-delay 1 --resolve album.backendlab.org:443:127.0.0.1 \
  --max-time 10 "https://album.backendlab.org$health" | grep -F "$revision"
echo "Folio $revision active"
