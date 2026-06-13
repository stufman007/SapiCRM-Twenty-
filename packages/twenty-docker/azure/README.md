# Deploying Twenty (SapiCRM) on Azure Container Apps

This directory contains Bicep infrastructure-as-code to run Twenty in production
on Azure, plus the integration gateway for landing-page lead capture and support
history sync.

## What gets provisioned

| Component | Azure resource | Notes |
|---|---|---|
| App runtime | Azure Container Apps (server + worker) | `server` has public ingress on `:3000`, runs migrations + cron; `worker` runs background jobs |
| Database | Azure Database for PostgreSQL Flexible Server 16 | `default` database, SSL required |
| Cache / queues | Azure Cache for Redis (Basic C0) | TLS on `:6380` (`rediss://`) |
| Object storage | Storage Account + Blob container | Exposed to Twenty via an S3-compatible `s3proxy` container app |
| Logs | Log Analytics workspace | Container Apps log destination |

Azure Blob is **not** natively S3-compatible, and Twenty speaks S3. We therefore
run [`s3proxy`](https://github.com/gaul/s3proxy) as an internal-only container
app that translates S3 calls into Azure Blob operations. Twenty's
`STORAGE_S3_ENDPOINT` points at it.

## Prerequisites

- Azure CLI (`az`) logged in: `az login`
- Container Apps extension: `az extension add --name containerapp --upgrade`
- `openssl` (used to generate secrets)

## Deploy

```bash
cd packages/twenty-docker/azure
RESOURCE_GROUP=sapicrm-rg LOCATION=westeurope ./deploy.sh
```

The script creates the resource group, generates the required secrets (Postgres
password, `ENCRYPTION_KEY`, s3proxy credentials) if you don't supply them, and
deploys `main.bicep`. First deploy takes ~10–15 minutes (Postgres + Redis are
the slow parts). It prints the server URL and the generated `ENCRYPTION_KEY` —
**store the `ENCRYPTION_KEY` safely**; rotating it makes existing encrypted data
unreadable.

To pin overrides, pass them as env vars:

```bash
POSTGRES_ADMIN_PASSWORD='...' ENCRYPTION_KEY='...' \
S3_PROXY_IDENTITY='...' S3_PROXY_CREDENTIAL='...' \
RESOURCE_GROUP=sapicrm-rg LOCATION=westeurope ./deploy.sh
```

### Using your own image

By default the apps run `twentycrm/twenty:latest` from Docker Hub. To deploy
your fork, build and push the image (e.g. to Azure Container Registry) and set
`twentyImage` in `main.parameters.json` (or via `--parameters twentyImage=...`).
The GitHub Actions workflow at `.github/workflows/azure-deploy.yml` automates
build → push → deploy.

## After deploy

1. Open the printed server URL and complete onboarding ("Continue with Email").
2. Configure a custom domain on the `server` container app and set `serverUrl`
   accordingly (re-run the deploy, or `az containerapp update`).
3. Enable the integration gateway by setting these on the `server` app:

   ```bash
   az containerapp update -g sapicrm-rg -n sapicrm-server \
     --set-env-vars \
       INTEGRATIONS_API_ENABLED=true \
       INTEGRATIONS_TWENTY_API_KEY=secretref:twenty-api-key \
       LEADS_CAPTURE_TOKEN=secretref:leads-token \
       SUPPORT_INGEST_TOKEN=secretref:support-token \
       LEADS_ALLOWED_ORIGINS='https://your-landing.com'
   ```

   See `packages/twenty-server/src/engine/core-modules/integrations/README.md`
   for the full API reference and the env variable table.

## Configuration reference

`main.bicep` parameters:

| Parameter | Default | Description |
|---|---|---|
| `namePrefix` | `sapicrm` | Prefix for all resource names |
| `location` | resource group location | Azure region |
| `twentyImage` | `twentycrm/twenty:latest` | Server + worker image |
| `postgresAdminLogin` | `twentyadmin` | Postgres admin user |
| `postgresAdminPassword` | — (secure) | Postgres admin password |
| `encryptionKey` | — (secure) | Twenty `ENCRYPTION_KEY` |
| `serverUrl` | generated FQDN | Public URL Twenty is served from |
| `s3ProxyIdentity` / `s3ProxyCredential` | — (secure) | Internal S3 credentials between Twenty and s3proxy |

## Cost / sizing

Defaults use the cheapest viable tiers (Postgres `Standard_B1ms`, Redis Basic
C0, single-replica apps) suitable for a small production / staging instance.
Scale up by editing the `sku`/`scale` blocks in `main.bicep`. For high
availability, switch Postgres `highAvailability.mode` to `ZoneRedundant` and
raise `minReplicas`.

## Teardown

```bash
az group delete --name sapicrm-rg --yes --no-wait
```
