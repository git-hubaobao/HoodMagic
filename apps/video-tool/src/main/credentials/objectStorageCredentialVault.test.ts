import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  LEGACY_OBJECT_STORAGE_STS_HEADERS_CREDENTIAL_ID,
  OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
  ObjectStorageCredentialVault,
} from './objectStorageCredentialVault'

const config = (credentials: Partial<ObjectStorageConfig> = {}): ObjectStorageConfig => ({
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'sts',
  credentialRefreshBeforeExpireSeconds: 300,
  region: 'oss-cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: 'assets',
  generatePublicUrl: true,
  autoCreateSeedanceAsset: true,
  autoPollAssetActive: true,
  stsRequestHeaders: '',
  ...credentials,
})

const credentialDocument = (credentials: Partial<ObjectStorageConfig> = {}): string =>
  JSON.stringify({
    version: 1,
    ...(credentials.accessKeyId ? { accessKeyId: credentials.accessKeyId } : {}),
    ...(credentials.accessKeySecret ? { accessKeySecret: credentials.accessKeySecret } : {}),
    ...(credentials.secretId ? { secretId: credentials.secretId } : {}),
    ...(credentials.secretKey ? { secretKey: credentials.secretKey } : {}),
    ...(credentials.securityToken ? { securityToken: credentials.securityToken } : {}),
    ...(credentials.stsToken ? { stsToken: credentials.stsToken } : {}),
    ...(credentials.stsRequestHeaders ? { stsRequestHeaders: credentials.stsRequestHeaders } : {}),
  })

const createCredentialStore = (initial: Readonly<Record<string, string>> = {}) => {
  const values = new Map(Object.entries(initial))
  return {
    values,
    delete: vi.fn(async (credentialId: string) => {
      values.delete(credentialId)
    }),
    get: vi.fn(async (credentialId: string) => values.get(credentialId)),
    set: vi.fn(async (credentialId: string, next: string) => {
      values.set(credentialId, next)
    }),
  }
}

describe('ObjectStorageCredentialVault', () => {
  it('moves every persisted credential into one secure document and scrubs the JSON projection', async () => {
    const credentialStore = createCredentialStore()
    const vault = new ObjectStorageCredentialVault(credentialStore)
    const credentials = {
      accessKeyId: 'legacy-access-key-id',
      accessKeySecret: 'legacy-access-key-secret',
      secretId: 'legacy-secret-id',
      secretKey: 'legacy-secret-key',
      securityToken: 'legacy-security-token',
      stsToken: 'legacy-sts-token',
      stsRequestHeaders: '{"Authorization":"Bearer legacy-secret","X-Request-Id":"request-1"}',
    }

    const result = await vault.securePersistedConfig(config(credentials))

    expect(credentialStore.set).toHaveBeenCalledWith(
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      credentialDocument(credentials),
    )
    expect(result.runtime).toEqual(config(credentials))
    expect(result.migratedPlaintext).toBe(true)
    expect(result.persisted).not.toHaveProperty('accessKeyId')
    expect(result.persisted).not.toHaveProperty('accessKeySecret')
    expect(result.persisted).not.toHaveProperty('secretId')
    expect(result.persisted).not.toHaveProperty('secretKey')
    expect(result.persisted).not.toHaveProperty('securityToken')
    expect(result.persisted).not.toHaveProperty('stsToken')
    expect(result.persisted.stsRequestHeaders).toBe('')
    expect(JSON.stringify(result.persisted)).not.toContain('legacy-secret')
  })

  it('hydrates runtime settings without copying encrypted values into the persistence projection', async () => {
    const credentials = {
      accessKeyId: 'secured-access-key-id',
      accessKeySecret: 'secured-access-key-secret',
      securityToken: 'secured-token',
      stsRequestHeaders: '{"Authorization":"Bearer secured-secret"}',
    }
    const credentialStore = createCredentialStore({
      [OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID]: credentialDocument(credentials),
    })
    const vault = new ObjectStorageCredentialVault(credentialStore)

    const result = await vault.securePersistedConfig(config())

    expect(credentialStore.get).toHaveBeenCalledWith(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)
    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(result.runtime).toEqual(config(credentials))
    expect(result.persisted.stsRequestHeaders).toBe('')
    expect(result.persisted).not.toHaveProperty('accessKeySecret')
  })

  it('hydrates the legacy encrypted STS header entry until a credential mutation replaces it', async () => {
    const headers = '{"Authorization":"Bearer legacy-secured-secret"}'
    const credentialStore = createCredentialStore({
      [LEGACY_OBJECT_STORAGE_STS_HEADERS_CREDENTIAL_ID]: headers,
    })
    const vault = new ObjectStorageCredentialVault(credentialStore)

    const hydrated = await vault.securePersistedConfig(config())
    expect(hydrated.runtime.stsRequestHeaders).toBe(headers)

    const cleared = await vault.prepareMutation(hydrated.runtime, config())
    expect(credentialStore.values.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(credentialDocument())
    await cleared.rollback()
    expect(credentialStore.values.has(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(false)
    expect(credentialStore.values.get(LEGACY_OBJECT_STORAGE_STS_HEADERS_CREDENTIAL_ID)).toBe(headers)
  })

  it('updates and clears the encrypted document only when runtime credentials change', async () => {
    const previous = {
      accessKeyId: 'old-id',
      accessKeySecret: 'old-secret',
      stsRequestHeaders: '{"Authorization":"Bearer old"}',
    }
    const next = {
      accessKeyId: 'new-id',
      accessKeySecret: 'new-secret',
      stsRequestHeaders: '{"Authorization":"Bearer new"}',
    }
    const credentialStore = createCredentialStore({
      [OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID]: credentialDocument(previous),
    })
    const vault = new ObjectStorageCredentialVault(credentialStore)

    const unchanged = await vault.prepareMutation(config(previous), config(previous))
    await unchanged.rollback()
    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(credentialStore.delete).not.toHaveBeenCalled()

    const updated = await vault.prepareMutation(config(previous), config(next))
    expect(credentialStore.set).toHaveBeenCalledWith(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID, credentialDocument(next))
    await updated.rollback()
    expect(credentialStore.set).toHaveBeenLastCalledWith(
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      credentialDocument(previous),
    )

    const cleared = await vault.prepareMutation(config(previous), config())
    expect(credentialStore.set).toHaveBeenLastCalledWith(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID, credentialDocument())
    await cleared.rollback()
    expect(credentialStore.set).toHaveBeenLastCalledWith(
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      credentialDocument(previous),
    )
  })

  it('does not return a scrubbed projection when secure migration fails', async () => {
    const credentialStore = createCredentialStore()
    credentialStore.set.mockRejectedValueOnce(new Error('encryption unavailable'))
    const vault = new ObjectStorageCredentialVault(credentialStore)

    await expect(vault.securePersistedConfig(config({ accessKeySecret: 'must-remain-recoverable' }))).rejects.toThrow(
      'encryption unavailable',
    )
  })

  it('fails closed for malformed, non-canonical, or unknown encrypted credential fields', async () => {
    for (const malformed of [
      '{"version":1,"accessKeySecret":"secret"',
      '{ "version": 1, "accessKeySecret": "secret" }',
      '{"version":1,"unknown":"secret"}',
      '{"version":2,"accessKeySecret":"secret"}',
      '{"version":1,"stsRequestHeaders":"{\\"Authorization\\":\\"Bearer secret\\"\\n}"}',
    ]) {
      const credentialStore = createCredentialStore({
        [OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID]: malformed,
      })
      await expect(new ObjectStorageCredentialVault(credentialStore).securePersistedConfig(config())).rejects.toThrow(
        /object_storage_(credential_document|sts_headers)_invalid/u,
      )
    }
  })

  it('fails closed if encrypted credentials changed outside the serialized data transaction', async () => {
    const secured = { accessKeySecret: 'secured-secret' }
    const credentialStore = createCredentialStore({
      [OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID]: credentialDocument(secured),
    })
    const vault = new ObjectStorageCredentialVault(credentialStore)

    await expect(
      vault.prepareMutation(
        config({ accessKeySecret: 'stale-runtime-secret' }),
        config({ accessKeySecret: 'replacement-secret' }),
      ),
    ).rejects.toThrow('object_storage_credential_state_changed')
    expect(credentialStore.set).not.toHaveBeenCalled()
  })
})
