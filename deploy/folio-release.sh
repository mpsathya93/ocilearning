#!/usr/bin/env bash
# Run from the extracted archive as the Ubuntu deploy user.
set -euo pipefail
revision=${1:?Git revision required}
[[ $revision =~ ^[a-f0-9]{40}$ ]]
sudo bash deploy/folio-runtime.sh
sudo test -s /etc/folio/folio.env
export PATH="/opt/folio/runtime/bin:$PATH"
(
  cd workspace
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  npm prune --omit=dev --ignore-scripts --no-audit --no-fund
)
# Only install runtime files. Keep the last working release for rollback.
release=$(sudo mktemp -d "/opt/folio/releases/$revision.XXXXXX")
sudo chmod 755 "$release"
sudo cp -R workspace/{access,accounts,admin,collections,db,pages,provision,server}.js \
  workspace/{public,node_modules,package.json,notion_schema.sql,account_access.sql} "$release/"
echo "FOLIO_RELEASE=$revision" | sudo tee "$release/release.env" >/dev/null
sudo systemd-run --quiet --wait --pipe -p User=folio -p "WorkingDirectory=$release" \
  -p EnvironmentFile=/etc/folio/folio.env /opt/folio/runtime/bin/node --input-type=module \
  -e 'import {inspect,pool} from "./db.js"; await inspect(); await pool.end()'
sudo bash deploy/folio-activate.sh "$release" "$revision"
