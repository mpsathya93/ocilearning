# Folio

A standalone Node.js and React workspace for the existing notion_app MySQL database. The Java album and its SQL console remain separate.

## OCI release

The shared GitHub Actions workflow deploys Folio changes on pushes to main. The album keeps its own service and release script. Nginx serves Folio at https://album.backendlab.org/folio/ and forwards that prefix intact to loopback port 3100. Check /folio/healthz for the deployed revision and MySQL connectivity.

The VM needs the existing album HTTPS site, Ubuntu x86_64, and a root-only /etc/folio/folio.env containing DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, DB_TLS_NAME and DB_CA. DB_TLS_NAME is the certificate name for the private endpoint. DB_CA points to a CA file readable by the folio service. Use a separate schema-scoped login restricted to the VM. The release does not run database migrations or provision users.

Each release validates the schema, checks Nginx configuration, switches /opt/folio/current and tests local and HTTPS health. Failed activation restores the previous release. Use `sudo journalctl -u folio.service` for diagnostics. Retained releases and rollback configs are under /opt/folio. During CLI recovery, set FOLIO_PATH=/folio and PUBLIC_ORIGIN=https://album.backendlab.org.

## Run with your existing schema

Use Node.js 22.14 or later and a MySQL account scoped to notion_app. The app needs SELECT, INSERT, UPDATE and DELETE. It does not need DDL or database administrator permissions. Use the configured VCN or a private tunnel. The application checks required columns on startup, uses UTC for each connection and never applies schema changes. Skip notion_schema.sql on an existing installation.

Before the first start of this release, apply [account_access.sql](account_access.sql) once inside the existing Folio database with a migration account. It creates one additional table, `folio_accounts`. The original 18 tables are unchanged. Existing active users keep access. New registrations require approval. Stop any older Folio processes before enabling this release.

```sh
mysql --ssl-mode=VERIFY_IDENTITY --ssl-ca=/absolute/path/to/trusted-ca.pem -h DB_HOSTNAME -u MIGRATION_USER -p notion_app < account_access.sql
```

From workspace/ run

```sh
npm ci
npm run build
export DB_HOST=10.0.0.245 DB_PORT=3306 DB_NAME=notion_app
export DB_USER=workspace_app
export DB_CA=/absolute/path/to/trusted-ca.pem
read -rs -p "MySQL password " DB_PASSWORD
export DB_PASSWORD
```

TCP uses TLS with certificate verification. Set DB_HOST to the name or IP covered by the server certificate. DB_CA may be omitted if the CA is trusted by Node. For a local MySQL Unix socket set DB_SOCKET instead.

## Set up the first administrator

Run the following in a trusted terminal before inviting users. Choose an address you control and a password of at least 12 characters. For an existing active user, enter their current password to grant administrator access. The command refuses pending, suspended or rejected accounts and does not replace a password.

```sh
export FOLIO_ADMIN_EMAIL="you@example.com" FOLIO_ADMIN_NAME="Your name"
read -rs -p "Folio administrator password " FOLIO_ADMIN_PASSWORD
export FOLIO_ADMIN_PASSWORD
npm run setup:admin
unset FOLIO_ADMIN_PASSWORD
npm start
```

Open http://127.0.0.1:3100 and sign in with the provisioned account. For a separate server use a private SSH forward or configure an HTTPS reverse proxy to loopback. For production set NODE_ENV=production and PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash. Preserve Host, Origin, cookies and X-Folio. Restarting the process ends the in-memory sessions. PORT defaults to 3100.

## Account workflows

- Use `/signup` to request access. The applicant sees `/pending`. At `/login`, valid credentials show the current decision. Repeating signup never replaces credentials or reopens a rejected request.
- Administrators open **Administration** in the sidebar or visit `/admin/approvals`. Verify the applicant out of band before approving. There is no automatic email verification or delivery. Approval creates a private workspace with owner membership in one transaction. Rejection keeps the account closed.
- At `/admin/users`, search by email or name and filter by status. Suspending a regular user revokes their sessions on the next request. Reactivating preserves the workspace and requires a fresh login. Administrators are protected from these actions. Site administration grants no direct access to someone else's pages.
- At `/forgot-password`, an active regular user requests a reset. Verify the person through a trusted channel before generating the link in Approvals. Send the link privately to the verified account owner. Anyone holding it can change that password. The link works once for 20 minutes. A replacement invalidates the previous link. Successful resets revoke all previous sessions.
- For an administrator who cannot sign in, an operator can set `FOLIO_ADMIN_EMAIL` and run `npm run recover:admin` from a trusted terminal with the database configuration and public origin. The command prints a sensitive link. Keep it out of logs. The setup and recovery commands require trusted database access.

## Work with databases

- Choose New database, pick a host page or create a new one, then choose Projects or Blank table. Projects creates a table and a board with a shared Status field, Budget, Due and Parts.
- Choose New to create a row. Click a title to edit the document, or a cell to set or clear a value. Select the plus at the right of the table to add a property. Click a property header to rename it, label options, or configure currency or time zone.
- Enter dates in the browser's local time. The API stores UTC and displays dates in the field's selected zone.
- Add a view using the plus beside the tabs. Boards require a select property. Move a card by dragging or by choosing Move to. Unassigned clears the value. Sort, filters and visible columns are saved to that view for everyone who can access the database.
- Use the plus next to an editor line or type / on an empty line to insert a checklist, code or heading. Markdown-style emphasis, inline code and HTTP(S) links render on blur. Wait for Saved before closing.
- Trash retains content. A trashed ancestor hides its descendants. Database rows remain attached to their host.

## Development checks

Use a fresh disposable MySQL database with the baseline schema followed by account_access.sql for tests. The tests create accounts and data. Never point tests or demo.js at the deployed installation.

```sh
npm run build
DISPOSABLE_MYSQL=yes npm test
```

For a temporary local demo with sample records, set DB_SOCKET to the disposable instance and run DISPOSABLE_MYSQL=yes node demo.js. This uses port 3100 and prints the freshly generated demo administrator login in your terminal.

The UI test exercises the compiled React application with jsdom and the live local API. It does not verify layout, touch or real browser drag events. The personal and database workflows are implemented. Named sharing, attachments, version history and production performance certification remain outside this database-focused build. PROJECTS=0 hides the collection tools. Keep SHARING unset. Large workspaces should be benchmarked before rollout because the service currently evaluates the workspace page tree per request and loads the accessible collection for client-side filtering.
