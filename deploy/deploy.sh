#!/usr/bin/env bash
set -euo pipefail

SERVER_HOST="${OCI_HOST:?Set OCI_HOST to the server IP or hostname}"
SERVER_USER="${OCI_USER:-ubuntu}"
SSH_KEY="${OCI_SSH_KEY:?Set OCI_SSH_KEY to the private-key path}"
SERVER="${SERVER_USER}@${SERVER_HOST}"

test -f "Hello.java"
test -r "$SSH_KEY"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new)
scp "${SSH_OPTS[@]}" Hello.java "$SERVER:/tmp/Hello.java"
ssh "${SSH_OPTS[@]}" "$SERVER" <<'REMOTE'
set -euo pipefail
sudo install -o album -g album -m 640 /tmp/Hello.java /opt/talking-photo-album/Hello.java
sudo -u album javac -d /opt/talking-photo-album /opt/talking-photo-album/Hello.java
sudo systemctl restart talking-photo-album.service
sudo systemctl is-active --quiet talking-photo-album.service
REMOTE

echo "Deployed $(git rev-parse --short HEAD) to $SERVER"
