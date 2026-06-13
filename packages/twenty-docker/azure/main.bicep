// Azure infrastructure for deploying Twenty (SapiCRM) on Azure Container Apps.
//
// Provisions everything needed to run Twenty in production:
//   - Log Analytics workspace (container logs)
//   - Container Apps managed environment
//   - PostgreSQL Flexible Server (v16) + "default" database
//   - Azure Cache for Redis
//   - Storage Account + Blob container (object storage for uploads)
//   - s3proxy container app (exposes the Blob container through an S3-compatible
//     API, since Twenty talks S3 and Azure Blob is not natively S3-compatible)
//   - "server" container app (public ingress, runs migrations + cron)
//   - "worker" container app (no ingress, background jobs)
//
// Deploy with packages/twenty-docker/azure/deploy.sh (see README.md).

@description('Location for all resources.')
param location string = resourceGroup().location

@description('Prefix used to name all resources. Lowercase letters and numbers only.')
@minLength(3)
@maxLength(11)
param namePrefix string = 'sapicrm'

@description('Container image for the Twenty server and worker.')
param twentyImage string = 'twentycrm/twenty:latest'

@description('PostgreSQL administrator login.')
param postgresAdminLogin string = 'twentyadmin'

@description('PostgreSQL administrator password.')
@secure()
param postgresAdminPassword string

@description('Twenty ENCRYPTION_KEY. Generate with: openssl rand -base64 32')
@secure()
param encryptionKey string

@description('Public URL the server is served from (e.g. https://crm.yourdomain.com). Leave empty to use the generated Container App FQDN.')
param serverUrl string = ''

@description('S3 identity/credential used between Twenty and s3proxy (internal only).')
@secure()
param s3ProxyIdentity string

@description('S3 credential used between Twenty and s3proxy (internal only).')
@secure()
param s3ProxyCredential string

var tags = {
  application: 'twenty-sapicrm'
  managedBy: 'bicep'
}

var blobContainerName = 'twenty'

// ---------------------------------------------------------------------------
// Observability
// ---------------------------------------------------------------------------
resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

// ---------------------------------------------------------------------------
// Container Apps environment
// ---------------------------------------------------------------------------
resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${namePrefix}-env'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL Flexible Server (v16)
// ---------------------------------------------------------------------------
resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: '${namePrefix}-pg'
  location: location
  tags: tags
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    storage: {
      storageSizeGB: 32
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
  }
}

// Twenty relies on a few extensions; allowlist them at the server level.
resource postgresExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'azure.extensions'
  properties: {
    value: 'UUID-OSSP,PGCRYPTO,VECTOR'
    source: 'user-override'
  }
}

resource postgresDatabase 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: 'default'
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

// Allow other Azure services (the Container Apps) to reach Postgres.
resource postgresFirewallAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: postgres
  name: 'AllowAllAzureServices'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

// ---------------------------------------------------------------------------
// Azure Cache for Redis
// ---------------------------------------------------------------------------
resource redis 'Microsoft.Cache/redis@2024-03-01' = {
  name: '${namePrefix}-redis'
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'Basic'
      family: 'C'
      capacity: 0
    }
    enableNonSslPort: false
    minimumTlsVersion: '1.2'
    redisConfiguration: {
      'maxmemory-policy': 'noeviction'
    }
  }
}

// ---------------------------------------------------------------------------
// Storage Account + Blob container (object storage)
// ---------------------------------------------------------------------------
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: '${namePrefix}stg${uniqueString(resourceGroup().id)}'
  location: location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource blobContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: blobContainerName
  properties: {
    publicAccess: 'None'
  }
}

// ---------------------------------------------------------------------------
// Connection strings / shared values
// ---------------------------------------------------------------------------
var pgConnectionString = 'postgres://${postgresAdminLogin}:${postgresAdminPassword}@${postgres.properties.fullyQualifiedDomainName}:5432/default?sslmode=require'
var redisConnectionString = 'rediss://:${redis.listKeys().primaryKey}@${redis.properties.hostName}:6380'
var storageKey = storage.listKeys().keys[0].value
var s3ProxyEndpoint = 'http://${namePrefix}-s3proxy'
var computedServerUrl = empty(serverUrl) ? 'https://${namePrefix}-server.${containerEnv.properties.defaultDomain}' : serverUrl

// ---------------------------------------------------------------------------
// s3proxy: S3-compatible gateway in front of Azure Blob
// ---------------------------------------------------------------------------
resource s3proxy 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-s3proxy'
  location: location
  tags: tags
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      ingress: {
        external: false
        targetPort: 80
        transport: 'http'
      }
      secrets: [
        { name: 's3-identity', value: s3ProxyIdentity }
        { name: 's3-credential', value: s3ProxyCredential }
        { name: 'storage-key', value: storageKey }
      ]
    }
    template: {
      containers: [
        {
          name: 's3proxy'
          image: 'andrewgaul/s3proxy:latest'
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            { name: 'S3PROXY_AUTHORIZATION', value: 'aws-v2-or-v4' }
            { name: 'S3PROXY_IDENTITY', secretRef: 's3-identity' }
            { name: 'S3PROXY_CREDENTIAL', secretRef: 's3-credential' }
            { name: 'S3PROXY_CORS_ALLOW_ALL', value: 'true' }
            { name: 'JCLOUDS_PROVIDER', value: 'azureblob' }
            { name: 'JCLOUDS_IDENTITY', value: storage.name }
            { name: 'JCLOUDS_CREDENTIAL', secretRef: 'storage-key' }
            { name: 'JCLOUDS_ENDPOINT', value: 'https://${storage.name}.blob.${environment().suffixes.storage}' }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 1
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Twenty server (public ingress, runs DB migrations + cron registration)
// ---------------------------------------------------------------------------
var sharedEnv = [
  { name: 'PG_DATABASE_URL', secretRef: 'pg-url' }
  { name: 'REDIS_URL', secretRef: 'redis-url' }
  { name: 'ENCRYPTION_KEY', secretRef: 'encryption-key' }
  { name: 'SERVER_URL', value: computedServerUrl }
  { name: 'STORAGE_TYPE', value: 's3' }
  { name: 'STORAGE_S3_NAME', value: blobContainerName }
  { name: 'STORAGE_S3_REGION', value: 'us-east-1' }
  { name: 'STORAGE_S3_ENDPOINT', value: s3ProxyEndpoint }
  { name: 'STORAGE_S3_ACCESS_KEY_ID', secretRef: 's3-identity' }
  { name: 'STORAGE_S3_SECRET_ACCESS_KEY', secretRef: 's3-credential' }
]

var sharedSecrets = [
  { name: 'pg-url', value: pgConnectionString }
  { name: 'redis-url', value: redisConnectionString }
  { name: 'encryption-key', value: encryptionKey }
  { name: 's3-identity', value: s3ProxyIdentity }
  { name: 's3-credential', value: s3ProxyCredential }
]

resource server 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-server'
  location: location
  tags: tags
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      ingress: {
        external: true
        targetPort: 3000
        transport: 'auto'
      }
      secrets: sharedSecrets
    }
    template: {
      containers: [
        {
          name: 'server'
          image: twentyImage
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          env: sharedEnv
          probes: [
            {
              type: 'Liveness'
              httpGet: { path: '/healthz', port: 3000 }
              initialDelaySeconds: 30
              periodSeconds: 15
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
        rules: [
          {
            name: 'http-scaling'
            http: { metadata: { concurrentRequests: '100' } }
          }
        ]
      }
    }
  }
  dependsOn: [
    postgresDatabase
    postgresFirewallAzure
    s3proxy
  ]
}

// ---------------------------------------------------------------------------
// Twenty worker (no ingress, background job processing)
// ---------------------------------------------------------------------------
resource worker 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-worker'
  location: location
  tags: tags
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      secrets: sharedSecrets
    }
    template: {
      containers: [
        {
          name: 'worker'
          image: twentyImage
          // args overrides the image CMD while keeping entrypoint.sh, matching
          // the docker-compose `command: ["yarn", "worker:prod"]` behaviour.
          args: [ 'yarn', 'worker:prod' ]
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          // Migrations and cron registration run on the server only.
          env: concat(sharedEnv, [
            { name: 'DISABLE_DB_MIGRATIONS', value: 'true' }
            { name: 'DISABLE_CRON_JOBS_REGISTRATION', value: 'true' }
          ])
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 2
      }
    }
  }
  dependsOn: [
    server
  ]
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------
output serverFqdn string = server.properties.configuration.ingress.fqdn
output serverUrlOut string = computedServerUrl
output postgresHost string = postgres.properties.fullyQualifiedDomainName
output storageAccountName string = storage.name
