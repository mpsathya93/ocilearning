# OCI Learning / Talking Photo Album

This repository is the source of the Talking Photo Album running on the OCI hobby server.

## Local deployment

From the repository root, deploy the current Git checkout with:

```bash
OCI_HOST=140.245.206.169 \
OCI_SSH_KEY=/Users/sathya-7630/Downloads/ssh-key-2026-11-09.key \
./deploy/deploy.sh
```

The script uploads `Hello.java`, compiles it with Java 21 on the server, and restarts the systemd service. It deploys only the current checked-out commit.

## SQL admin console

The Java application includes a protected SQL console at `/admin/sql`. It is disabled unless both database credentials and `ADMIN_USER`/`ADMIN_PASSWORD` are configured. The console runs one SQL statement at a time using the permissions of `DB_USER`, so a user with database-admin permissions can create schemas and tables from the page.

This is intentionally a powerful hobby-admin tool: put it behind HTTPS and restrict access at the OCI security-list/Nginx layer. The page executes the SQL you submit; it does not sandbox or rewrite statements.

The deployment downloads MySQL Connector/J 8.4.0 to the server. Before starting the service, create `/etc/talking-photo-album/db.env` on the OCI VM from `deploy/db.env.example`. Store the real password in OCI Vault or another secret manager, and make the environment file readable only by root and the `album` group. Do not commit it.

Because the database uses a private IP, the VM running this service must be attached to `hobby-vcn` and allowed to reach `10.0.0.245:3306`. Use `DB_NAME=` when the SQL console must be able to run `CREATE DATABASE`; set `DB_NAME` to a schema when you want unqualified table statements to use it.

## GitHub Actions deployment

The workflow in `.github/workflows/deploy.yml` deploys on every push to `main`. Add these repository secrets in GitHub:

- `OCI_HOST`: `140.245.206.169` or a stable hostname
- `OCI_SSH_PRIVATE_KEY`: a dedicated deploy key, not your personal key

The repository must contain `Hello.java` at its root. Never commit private keys, passwords, or tokens. The workflow currently uses `ssh-keyscan` for first-connect host-key setup; pinning a known host key is recommended before using this for sensitive production deployments.
