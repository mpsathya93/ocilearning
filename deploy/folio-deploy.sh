#!/usr/bin/env bash
set -euo pipefail
host=${OCI_HOST:?Set OCI_HOST}
server="${OCI_USER:-ubuntu}@$host"
key=${OCI_SSH_KEY:?Set OCI_SSH_KEY}
revision=$(git rev-parse HEAD)
# Use only committed files, even if local development has untracked .env files.
git archive "$revision" workspace deploy/folio-runtime.sh deploy/folio-release.sh \
  deploy/folio-activate.sh deploy/folio.service deploy/folio.nginx |
  ssh -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes "$server" \
    "set -e
     dir=\$(mktemp -d /tmp/folio-build.XXXXXXXX)
     cd \"\$dir\"
     tar -xf -
     bash deploy/folio-release.sh $revision
     cd /tmp
     if [[ \$dir =~ ^/tmp/folio-build\.[[:alnum:]]{8}$ ]]; then
       find \"\$dir\" -depth -delete
     fi"
