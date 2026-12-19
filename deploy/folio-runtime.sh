#!/usr/bin/env bash
# Run as root on this Ubuntu x86_64 VM. Keep the system Node installation intact.
set -euo pipefail
test "$(uname -m)" = x86_64
if ! id folio >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /opt/folio --shell /usr/sbin/nologin folio
fi
install -d -o root -g root -m 755 /opt/folio /opt/folio/releases
install -d -o root -g folio -m 750 /etc/folio
version=v24.24.0
runtime="/opt/folio/node-$version"
if ! test -x "$runtime/bin/node"; then
  tmp=$(mktemp -d /opt/folio/runtime.XXXXXX)
  curl --proto '=https' -fsSL --retry 3 --max-time 180 \
    "https://nodejs.org/dist/$version/node-$version-linux-x64.tar.xz" -o "$tmp/node.tar.xz"
  echo "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  $tmp/node.tar.xz" | sha256sum -c -
  tar --no-same-owner -xJf "$tmp/node.tar.xz" -C "$tmp"
  mv "$tmp/node-$version-linux-x64" "$runtime"
  unlink "$tmp/node.tar.xz"
  rmdir "$tmp"
fi
"$runtime/bin/node" --version
ln -sfn "$runtime" /opt/folio/runtime
