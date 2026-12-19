# Folio

A standalone Node.js and React workspace for the existing notion_app MySQL database. The Java album, its admin console and its deployment workflow remain separate.

## Run with your existing schema

Use Node.js 22.14 or later and a MySQL account scoped to notion_app. The app needs SELECT, INSERT, UPDATE and DELETE. It does not need DDL or database administrator permissions. Use the configured VCN or a private tunnel. The application checks required columns on startup, uses UTC for each connection and never applies schema changes. Skip notion_schema.sql on an existing installation.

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

An operator can provision a verified user once. Use a password of at least 12 characters. This command never replaces an existing password. Provisioning the same email again returns its original personal workspace.

```sh
read -rs -p "New Folio password " WORKSPACE_PASSWORD
export WORKSPACE_PASSWORD
npm run setup -- "you@example.com" "Your name"
unset WORKSPACE_PASSWORD
npm start
```

Open http://127.0.0.1:3100 and sign in with the provisioned account. For a separate server use a private SSH forward or configure an HTTPS reverse proxy to loopback. For production set NODE_ENV=production and PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash. Preserve Host, Origin, cookies and X-Folio. Restarting the process ends the in-memory sessions. PORT defaults to 3100.

## Work with databases

- Choose New database, pick a host page or create a new one, then choose Projects or Blank table. Projects creates a table and a board with a shared Status field, Budget, Due and Parts.
- Choose New to create a row. Click a title to edit the document, or a cell to set or clear a value. Select the plus at the right of the table to add a property. Click a property header to rename it, label options, or configure currency or time zone.
- Enter dates in the browser's local time. The API stores UTC and displays dates in the field's selected zone.
- Add a view using the plus beside the tabs. Boards require a select property. Move a card by dragging or by choosing Move to. Unassigned clears the value. Sort, filters and visible columns are saved to that view for everyone who can access the database.
- Use the plus next to an editor line or type / on an empty line to insert a checklist, code or heading. Markdown-style emphasis, inline code and HTTP(S) links render on blur. Wait for Saved before closing.
- Trash retains content. A trashed ancestor hides its descendants. Database rows remain attached to their host.

## Development checks

Use a fresh disposable MySQL database with the baseline schema for tests. The tests create accounts and data. Never point tests or demo.js at the deployed installation.

```sh
npm run build
DISPOSABLE_MYSQL=yes npm test
```

For a temporary local demo with sample records, set DB_SOCKET to the disposable instance and run DISPOSABLE_MYSQL=yes node demo.js. This uses port 3100 and prints the freshly generated demo login in your terminal.

The UI test exercises the compiled React application with jsdom and the live local API. It does not verify layout, touch or real browser drag events. The personal and database workflows are implemented. Named sharing, attachments, version history and production performance certification remain outside this database-focused build. PROJECTS=0 hides the collection tools. Keep SHARING unset. Large workspaces should be benchmarked before rollout because the service currently evaluates the workspace page tree per request and loads the accessible collection for client-side filtering.
