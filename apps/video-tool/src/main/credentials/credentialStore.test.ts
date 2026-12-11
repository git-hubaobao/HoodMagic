import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

import { CredentialStore, CredentialStoreError, type SafeStorageLike } from './credentialStore'

const projectTemporaryDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../tmp')

const createCipher = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: vi.fn(() => available),
  encryptString: vi.fn((value) => Buffer.from(`encrypted:${value}`, 'utf8')),
  decryptString: vi.fn((value) => value.toString('utf8').replace(/^encrypted:/, '')),
})

const createTemporaryDirectory = async (prefix: string) => {
  await mkdir(projectTemporaryDirectory, { recursive: true })
  return mkdtemp(join(projectTemporaryDirectory, prefix))
}

const createStore = async (cipher = createCipher()) => {
  const directory = await createTemporaryDirectory('hoodmagic-credentials-')
  const filePath = join(directory, 'image-credentials.v1.json')
  return {
    cipher,
    filePath,
    store: new CredentialStore({
      filePath,
      safeStorage: cipher,
      now: () => '2026-07-17T00:00:00.000Z',
    }),
  }
}

describe('CredentialStore', () => {
  it('round-trips a named multi-field credential binding without persisting plaintext', async () => {
    const { store, filePath } = await createStore()
    const schema = {
      id: 'credential.volcengine-seed-audio.v1',
      version: 1,
      fields: [
        { key: 'apiKey', storageClass: 'encrypted', required: true, minLength: 1, maxLength: 256 },
        { key: 'region', storageClass: 'public', required: true, minLength: 1, maxLength: 64 },
      ],
    } as const

    await store.replaceBinding('volcengine-seed-audio-primary', schema, {
      apiKey: 'seed-audio-secret',
      region: 'cn-beijing',
    })

    await expect(store.getBinding('volcengine-seed-audio-primary', schema)).resolves.toEqual({
      apiKey: 'seed-audio-secret',
      region: 'cn-beijing',
    })
    await expect(store.bindingStatus('volcengine-seed-audio-primary', schema)).resolves.toEqual({
      schemaId: 'credential.volcengine-seed-audio.v1',
      fields: [
        { fieldKey: 'apiKey', configured: true },
        { fieldKey: 'region', configured: true },
      ],
      complete: true,
      usable: true,
    })

    const persisted = await readFile(filePath, 'utf8')
    expect(persisted).not.toContain('seed-audio-secret')
    expect(persisted).not.toContain('cn-beijing')
  })

  it('parses V1 credential documents through the V4 facade without rewriting them during reads', async () => {
    const { store, filePath } = await createStore()
    const legacyDocument = JSON.stringify({
      version: 1,
      entries: {
        'legacy-credential': {
          ciphertextBase64: Buffer.from('encrypted:legacy-secret', 'utf8').toString('base64'),
          updatedAt: '2026-07-16T00:00:00.000Z',
        },
      },
    })
    await writeFile(filePath, legacyDocument, 'utf8')

    await expect(store.get('legacy-credential')).resolves.toBe('legacy-secret')
    await expect(store.status('legacy-credential')).resolves.toEqual({
      credentialId: 'legacy-credential',
      configured: true,
      usable: true,
      maskedValue: '••••••••',
    })
    await expect(readFile(filePath, 'utf8')).resolves.toBe(legacyDocument)

    await store.set('new-credential', 'new-secret')

    await expect(store.get('legacy-credential')).resolves.toBe('legacy-secret')
    const upgradedDocument = await readFile(filePath, 'utf8')
    expect(JSON.parse(upgradedDocument)).toMatchObject({ version: 2 })
    expect(upgradedDocument).not.toContain('legacy-secret')
    expect(upgradedDocument).not.toContain('new-secret')
  })

  it('rejects invalid and unknown binding fields without replacing the existing binding', async () => {
    const { store } = await createStore()
    const schema = {
      id: 'credential.openai-bearer.v1',
      version: 1,
      fields: [{ key: 'apiKey', storageClass: 'encrypted', required: true, minLength: 8, maxLength: 128 }],
    } as const

    await store.replaceBinding('openai-primary', schema, { apiKey: 'initial-secret' })

    await expect(
      store.replaceBinding('openai-primary', schema, { apiKey: 'replacement-secret', unknownField: 'unknown' }),
    ).rejects.toMatchObject({ code: 'invalid_credential_field', message: 'invalid_credential_field' })
    await expect(store.replaceBinding('openai-primary', schema, { apiKey: 'short' })).rejects.toMatchObject({
      code: 'invalid_credential_field',
      message: 'invalid_credential_field',
    })
    await expect(store.getBinding('openai-primary', schema)).resolves.toEqual({ apiKey: 'initial-secret' })
  })

  it('returns only schema and configured field status for multi-field bindings', async () => {
    const { store } = await createStore()
    const schema = {
      id: 'credential.hoodmagic-bearer.v1',
      version: 1,
      fields: [
        { key: 'apiKey', storageClass: 'encrypted', required: true, minLength: 1, maxLength: 256 },
        { key: 'accountId', storageClass: 'public', required: false, maxLength: 128 },
      ],
    } as const

    await store.replaceBinding('hoodmagic-primary', schema, { apiKey: 'hoodmagic-secret' })
    const status = await store.bindingStatus('hoodmagic-primary', schema)

    expect(status).toEqual({
      schemaId: 'credential.hoodmagic-bearer.v1',
      fields: [
        { fieldKey: 'apiKey', configured: true },
        { fieldKey: 'accountId', configured: false },
      ],
      complete: true,
      usable: true,
    })
    expect(JSON.stringify(status)).not.toContain('hoodmagic-primary')
    expect(JSON.stringify(status)).not.toContain('hoodmagic-secret')
    expect(Object.hasOwn(status, 'credentialBindingId')).toBe(false)
  })

  it('accepts deterministic legacy catalog credential IDs idempotently', async () => {
    const { store } = await createStore()
    const credentialId = 'legacy-video-provider:hoodmagic:credential'

    await store.set(credentialId, 'first')
    await store.set(credentialId, 'second')

    await expect(store.get(credentialId)).resolves.toBe('second')
  })

  it('encrypts credentials in a separate atomic document and never writes plaintext', async () => {
    const { store, filePath, cipher } = await createStore()

    await store.set('credential-1', 'sk-super-secret')

    await expect(store.get('credential-1')).resolves.toBe('sk-super-secret')
    const persisted = await readFile(filePath, 'utf8')
    expect(persisted).not.toContain('sk-super-secret')
    expect(persisted).toContain(Buffer.from('encrypted:sk-super-secret').toString('base64'))
    expect(cipher.encryptString).toHaveBeenCalledTimes(1)
  })

  it('returns only non-secret status and supports idempotent delete', async () => {
    const { store } = await createStore()
    await store.set('credential-1', 'secret')

    expect(await store.status('credential-1')).toEqual({
      credentialId: 'credential-1',
      configured: true,
      usable: true,
      maskedValue: '••••••••',
    })
    expect(JSON.stringify(await store.status('credential-1'))).not.toContain('secret')

    await store.delete('credential-1')
    await store.delete('credential-1')
    await expect(store.get('credential-1')).resolves.toBeUndefined()
  })

  it('fails closed when OS encryption is unavailable but still permits deletion', async () => {
    const available = createCipher()
    const fixture = await createStore(available)
    await fixture.store.set('credential-1', 'secret')

    const unavailable = createCipher(false)
    const store = new CredentialStore({ filePath: fixture.filePath, safeStorage: unavailable })
    await expect(store.get('credential-1')).rejects.toMatchObject({ code: 'encryption_unavailable' })
    await expect(store.set('credential-2', 'plaintext')).rejects.toMatchObject({ code: 'encryption_unavailable' })
    expect(await store.status('credential-1')).toMatchObject({ configured: true, usable: false })
    expect(unavailable.decryptString).not.toHaveBeenCalled()
    await expect(store.delete('credential-1')).resolves.toBeUndefined()
  })

  it('refuses to overwrite invalid JSON or corrupt ciphertext', async () => {
    const { store, filePath } = await createStore()
    await writeFile(filePath, '{broken', 'utf8')
    await expect(store.set('credential-1', 'secret')).rejects.toMatchObject({ code: 'invalid_credential_document' })
    await expect(readFile(filePath, 'utf8')).resolves.toBe('{broken')

    await writeFile(
      filePath,
      JSON.stringify({ version: 1, entries: { 'credential-1': { ciphertextBase64: '***', updatedAt: 'now' } } }),
      'utf8',
    )
    await expect(store.get('credential-1')).rejects.toBeInstanceOf(CredentialStoreError)
    await expect(store.set('credential-2', 'secret')).rejects.toMatchObject({ code: 'invalid_credential_ciphertext' })
  })

  it('serializes concurrent updates without losing credentials', async () => {
    const { store } = await createStore()
    await Promise.all([store.set('credential-1', 'one'), store.set('credential-2', 'two')])

    await expect(store.get('credential-1')).resolves.toBe('one')
    await expect(store.get('credential-2')).resolves.toBe('two')
  })

  it.each([
    '__proto__',
    'constructor',
    'prototype',
    'toString',
    'credential/one',
    'credential one',
    `credential-${'x'.repeat(128)}`,
  ])('rejects unsafe or oversized credential id %s', async (credentialId) => {
    const { store } = await createStore()
    await expect(store.set(credentialId, 'secret')).rejects.toMatchObject({ code: 'invalid_credential_id' })
    await expect(store.get(credentialId)).rejects.toMatchObject({ code: 'invalid_credential_id' })
  })

  it('rejects inherited-key documents and never treats prototype properties as entries', async () => {
    const { store, filePath } = await createStore()
    await writeFile(
      filePath,
      '{"version":1,"entries":{"__proto__":{"ciphertextBase64":"ZW5jcnlwdGVkOnNlY3JldA==","updatedAt":"now"}}}',
      'utf8',
    )

    await expect(store.status('credential-1')).rejects.toMatchObject({ code: 'invalid_credential_document' })
  })

  it('reports encryption failures with an accurate stable code', async () => {
    const cipher = createCipher()
    vi.mocked(cipher.encryptString).mockImplementation(() => {
      throw new Error('encrypt failed')
    })
    const { store } = await createStore(cipher)

    await expect(store.set('credential-1', 'secret')).rejects.toMatchObject({ code: 'credential_encrypt_failed' })
  })

  it('rebuilds filesystem read failures at every public boundary without exposing paths or causes', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-credential-read-failure-')
    const filePath = join(directory, 'private', 'image-credentials.v1.json')
    const store = new CredentialStore({
      filePath,
      safeStorage: createCipher(),
      fileSystem: {
        readFile: vi.fn(async () => {
          throw Object.assign(new Error(`EACCES: ${filePath}`), { path: filePath, cause: new Error('private') })
        }),
      },
    })
    const operations = [
      store.get('credential-1'),
      store.status('credential-1'),
      store.delete('credential-1'),
      store.set('credential-1', 'secret'),
    ]

    const results = await Promise.allSettled(operations)
    for (const result of results) {
      expect(result.status).toBe('rejected')
      if (result.status !== 'rejected') continue
      expect(result.reason).toMatchObject({ code: 'credential_persist_failed', message: 'credential_persist_failed' })
      expect(JSON.stringify(result.reason)).not.toContain(filePath)
      expect(Object.hasOwn(result.reason as object, 'cause')).toBe(false)
    }
  })

  it('rebuilds filesystem write failures without changing corruption or encryption classifications', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-credential-write-failure-')
    const filePath = join(directory, 'private', 'image-credentials.v1.json')
    const store = new CredentialStore({
      filePath,
      safeStorage: createCipher(),
      fileSystem: {
        writeJson: vi.fn(async () => {
          throw Object.assign(new Error(`ENOSPC: ${filePath}`), { path: filePath, cause: new Error('private') })
        }),
      },
    })

    const error = await store.set('credential-1', 'secret').catch((value) => value)
    expect(error).toMatchObject({ code: 'credential_persist_failed', message: 'credential_persist_failed' })
    expect(JSON.stringify(error)).not.toContain(filePath)
    expect(Object.hasOwn(error as object, 'cause')).toBe(false)
  })
})
