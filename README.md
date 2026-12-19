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

## GitHub Actions deployment

The workflow in `.github/workflows/deploy.yml` deploys on every push to `main`. Add these repository secrets in GitHub:

- `OCI_HOST`: `140.245.206.169` or a stable hostname
- `OCI_SSH_PRIVATE_KEY`: a dedicated deploy key, not your personal key

The repository must contain `Hello.java` at its root. Never commit private keys, passwords, or tokens. The workflow currently uses `ssh-keyscan` for first-connect host-key setup; pinning a known host key is recommended before using this for sensitive production deployments.
