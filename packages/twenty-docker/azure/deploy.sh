#!/usr/bin/env bash
#
# Deploy Twenty (SapiCRM) to Azure Container Apps.
#
# Prerequisites:
#   - Azure CLI logged in (az login)
#   - The containerapp extension (az extension add --name containerapp)
#
# Usage:
#   RESOURCE_GROUP=sapicrm-rg LOCATION=westeurope ./deploy.sh
#
# Secrets are generated automatically on first run if not provided via env vars:
#   POSTGRES_ADMIN_PASSWORD, ENCRYPTION_KEY, S3_PROXY_IDENTITY, S3_PROXY_CREDENTIAL

set -euo pipefail

RESOURCE_GROUP="${RESOURCE_GROUP:-sapicrm-rg}"
LOCATION="${LOCATION:-westeurope}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

gen_secret() { openssl rand -base64 32 | tr -d '\n'; }

POSTGRES_ADMIN_PASSWORD="${POSTGRES_ADMIN_PASSWORD:-$(gen_secret | tr -dc 'A-Za-z0-9' | head -c 24)}"
ENCRYPTION_KEY="${ENCRYPTION_KEY:-$(gen_secret)}"
S3_PROXY_IDENTITY="${S3_PROXY_IDENTITY:-$(gen_secret | tr -dc 'A-Za-z0-9' | head -c 20)}"
S3_PROXY_CREDENTIAL="${S3_PROXY_CREDENTIAL:-$(gen_secret)}"

echo "==> Ensuring resource group '${RESOURCE_GROUP}' in '${LOCATION}'"
az group create --name "${RESOURCE_GROUP}" --location "${LOCATION}" --output none

echo "==> Deploying infrastructure (this can take ~10-15 minutes)"
az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --template-file "${SCRIPT_DIR}/main.bicep" \
  --parameters "${SCRIPT_DIR}/main.parameters.json" \
  --parameters \
    location="${LOCATION}" \
    postgresAdminPassword="${POSTGRES_ADMIN_PASSWORD}" \
    encryptionKey="${ENCRYPTION_KEY}" \
    s3ProxyIdentity="${S3_PROXY_IDENTITY}" \
    s3ProxyCredential="${S3_PROXY_CREDENTIAL}" \
  --output table

echo ""
echo "==> Deployment complete."
echo "    Server URL:"
az deployment group show \
  --resource-group "${RESOURCE_GROUP}" \
  --name main \
  --query properties.outputs.serverUrlOut.value -o tsv 2>/dev/null || true

echo ""
echo "IMPORTANT: store these generated secrets somewhere safe."
echo "  ENCRYPTION_KEY (rotating this makes existing encrypted data unreadable):"
echo "    ${ENCRYPTION_KEY}"
