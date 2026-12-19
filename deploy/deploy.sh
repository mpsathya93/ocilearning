#!/usr/bin/env bash
set -euo pipefail

SERVER_HOST="${OCI_HOST:?Set OCI_HOST to the server IP or hostname}"
SERVER_USER="${OCI_USER:-ubuntu}"
SSH_KEY="${OCI_SSH_KEY:?Set OCI_SSH_KEY to the private-key path}"
SERVER="${SERVER_USER}@${SERVER_HOST}"

test -f "Hello.java"
test -r "$SSH_KEY"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new)
scp "${SSH_OPTS[@]}" Hello.java deploy/talking-photo-album.service "$SERVER:/tmp/"
ssh "${SSH_OPTS[@]}" "$SERVER" <<'REMOTE'
set -euo pipefail
CONNECTOR_VERSION="8.4.0"
CONNECTOR="/opt/talking-photo-album/lib/mysql-connector-j-${CONNECTOR_VERSION}.jar"
sudo install -d -o album -g album -m 750 /opt/talking-photo-album/lib
if ! sudo test -s "$CONNECTOR"; then
  sudo curl --fail --location --silent --show-error \
    --output "$CONNECTOR" \
    "https://repo1.maven.org/maven2/com/mysql/mysql-connector-j/${CONNECTOR_VERSION}/mysql-connector-j-${CONNECTOR_VERSION}.jar"
  sudo chown album:album "$CONNECTOR"
  sudo chmod 640 "$CONNECTOR"
fi
sudo install -o album -g album -m 640 /tmp/Hello.java /opt/talking-photo-album/Hello.java
sudo install -o root -g root -m 644 /tmp/talking-photo-album.service /etc/systemd/system/talking-photo-album.service
sudo -u album javac -cp "$CONNECTOR" -d /opt/talking-photo-album /opt/talking-photo-album/Hello.java
sudo systemctl daemon-reload
sudo systemctl restart talking-photo-album.service
sudo systemctl is-active --quiet talking-photo-album.service
REMOTE

echo "Deployed $(git rev-parse --short HEAD) to $SERVER"
