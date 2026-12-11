import type { NetworkConfiguration } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'

import type { NetworkConfigurationDraft } from '../../shared/ipc/networkConfiguration'
import { NetworkConfigurationService } from './NetworkConfigurationService'

const manual = (expectedRevision = 0, passwordAction: 'keep' | 'replace' | 'clear' = 'replace'): NetworkConfigurationDraft => ({
  version: 1,
  mode: 'manual',
  expectedRevision,
  manualProxy: {
    protocol: 'http',
    host: '127.0.0.1',
    port: 8899,
    authEnabled: true,
    username: 'fixture-user',
    passwordAction,
    ...(passwordAction === 'replace' ? { password: 'fixture-password' } : {}),
  },
})

const harness = () => {
  let data: { settings: { network?: NetworkConfiguration }; unrelated: string } = {
    settings: {},
    unrelated: 'preserve',
  }
  let queue: Promise<unknown> = Promise.resolve()
  const values = new Map<string, string>()
  const read = vi.fn(async () => structuredClone(data))
  const transact = vi.fn((mutator: (input: typeof data) => typeof data) => {
    const operation = queue.then(() => {
      data = mutator(structuredClone(data))
      return structuredClone(data)
    })
    queue = operation.catch(() => undefined)
    return operation
  })
  const credentials = {
    get: vi.fn(async (id: string) => values.get(id)),
    set: vi.fn(async (id: string, value: string) => { values.set(id, value) }),
    delete: vi.fn(async (id: string) => { values.delete(id) }),
  }
  const service = new NetworkConfigurationService({ dataStore: { read, transact }, credentials })
  return {
    service,
    credentials,
    values,
    read,
    transact,
    data: () => structuredClone(data),
    secondService: () => new NetworkConfigurationService({ dataStore: { read, transact }, credentials }),
    mutate: (network: NetworkConfiguration) => { data.settings.network = network },
  }
}

describe('NetworkConfigurationService persistence and credential boundaries', () => {
  it('rejects one of two concurrent saves at the transaction revision boundary', async () => {
    const h = harness()
    const results = await Promise.allSettled([
      h.service.save(manual()),
      h.secondService().save({ mode: 'direct', expectedRevision: 0 }),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ message: 'network_configuration_conflict' })
    expect(h.data().settings.network?.revision).toBe(1)
    expect(h.data().unrelated).toBe('preserve')
    expect(h.values.size).toBe(h.data().settings.network?.proxyCredentialId ? 1 : 0)
  })

  it('rechecks the revision after credential preparation and collects the unused replacement', async () => {
    const h = harness()
    h.credentials.set.mockImplementationOnce(async (id, value) => {
      h.values.set(id, value)
      h.mutate({ version: 1, mode: 'direct', revision: 1 })
    })
    await expect(h.service.save(manual())).rejects.toThrow('network_configuration_conflict')
    expect(h.data().settings.network).toEqual({ version: 1, mode: 'direct', revision: 1 })
    expect(h.values.size).toBe(0)
  })

  it('preserves the old configuration and credential when disk publication fails', async () => {
    const h = harness()
    await h.service.save(manual())
    const before = h.data()
    const secretsBefore = [...h.values]
    h.transact.mockRejectedValueOnce(new Error('fixture disk failure'))
    await expect(h.service.save(manual(1))).rejects.toThrow()
    expect(h.data()).toEqual(before)
    expect([...h.values]).toEqual(secretsBefore)
  })

  it('does not publish a dangling credential reference when the vault is unavailable', async () => {
    const h = harness()
    const service = new NetworkConfigurationService({ dataStore: { read: h.read, transact: h.transact } })
    await expect(service.save(manual())).rejects.toThrow('network_proxy_credentials_unavailable')
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.data().settings.network).toBeUndefined()
  })

  it('rejects keep without a saved usable password and rejects an empty replacement', async () => {
    const h = harness()
    await expect(h.service.save(manual(0, 'keep'))).rejects.toThrow('network_proxy_password_required')
    await expect(h.service.save({
      ...manual(),
      manualProxy: { ...manual().manualProxy!, password: '' },
    })).rejects.toThrow('network_proxy_password_required')
    expect(h.data().settings.network).toBeUndefined()
  })

  it('keeps the password while updating its username consistently in Main', async () => {
    const h = harness()
    await h.service.save(manual())
    const saved = await h.service.save({
      ...manual(1, 'keep'),
      manualProxy: { ...manual(1, 'keep').manualProxy!, username: 'changed-user' },
    })
    const internal = await h.service.read()
    expect(saved.manualProxy?.username).toBe('changed-user')
    expect(await h.service.readCredential(internal.proxyCredentialId!)).toEqual({
      username: 'changed-user',
      password: 'fixture-password',
    })
    expect(h.values.size).toBe(1)
    expect(JSON.stringify(saved)).not.toContain('fixture-password')
    expect(JSON.stringify(h.data())).not.toContain('fixture-password')
  })

  it('clears the password on explicit clear and when authentication is disabled', async () => {
    const h = harness()
    await h.service.save(manual())
    const cleared = await h.service.save(manual(1, 'clear'))
    expect(cleared.manualProxy?.hasSavedPassword).toBe(false)
    expect(h.values.size).toBe(0)
    await h.service.save(manual(2))
    const disabled = await h.service.save({
      ...manual(3, 'keep'),
      manualProxy: { ...manual(3, 'keep').manualProxy!, authEnabled: false },
    })
    expect(disabled.manualProxy?.hasSavedPassword).toBe(false)
    expect((await h.service.read()).proxyCredentialId).toBeUndefined()
    expect(h.values.size).toBe(0)
  })

  it('does not report a committed save as failed solely because old credential cleanup failed', async () => {
    const h = harness()
    await h.service.save(manual())
    h.credentials.delete.mockRejectedValueOnce(new Error('fixture cleanup failure'))
    await expect(h.service.save({ mode: 'direct', expectedRevision: 1 })).resolves.toMatchObject({
      mode: 'direct',
      revision: 2,
    })
    expect(h.data().settings.network).toEqual({ version: 1, mode: 'direct', revision: 2 })
  })

  it.each([
    null,
    { mode: 'socks', expectedRevision: 0 },
    { version: 2, mode: 'system', expectedRevision: 0 },
    { mode: 'system', expectedRevision: -1 },
    { mode: 'system', expectedRevision: 0.5 },
    { mode: 'system', expectedRevision: Number.MAX_SAFE_INTEGER },
    { mode: 'system', expectedRevision: 0, password: 'fixture-secret' },
    { ...manual(), manualProxy: { ...manual().manualProxy!, host: 'user:password@proxy.test' } },
    { ...manual(), manualProxy: { ...manual().manualProxy!, host: 'proxy.test/path' } },
    { ...manual(), manualProxy: { ...manual().manualProxy!, host: 'proxy.test\n' } },
    { ...manual(), manualProxy: { ...manual().manualProxy!, passwordAction: 'guess' } },
    { ...manual(), manualProxy: { ...manual().manualProxy!, authEnabled: 'yes' } },
  ])('rejects malformed input before touching persistence: %j', async (value) => {
    const h = harness()
    await expect(h.service.save(value as NetworkConfigurationDraft)).rejects.toThrow()
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.credentials.set).not.toHaveBeenCalled()
  })

  it('provides an isolated draft snapshot without writing or returning saved secrets', async () => {
    const h = harness()
    await h.service.save(manual())
    h.transact.mockClear()
    const draft = h.service.validateDraft({
      ...manual(1),
      manualProxy: { ...manual(1).manualProxy!, port: 7777 },
    })
    expect(draft.manualProxy?.port).toBe(7777)
    expect((await h.service.read()).manualProxy?.port).toBe(8899)
    expect(h.transact).not.toHaveBeenCalled()
    expect(draft).not.toHaveProperty('proxyCredentialId')
    expect(JSON.stringify(draft)).not.toContain('fixture-password')
  })

  it('rejects every ASCII control in proxy hosts and usernames without weakening password validation', () => {
    const h = harness()
    for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
      const control = String.fromCharCode(code)
      for (const field of ['host', 'username'] as const) {
        expect(() => h.service.validateDraft({
          ...manual(),
          manualProxy: { ...manual().manualProxy!, [field]: `proxy${control}fixture` },
        })).toThrow('network_manual_proxy_invalid')
      }
    }
    for (const code of [0, 10, 13]) {
      expect(() => h.service.validateDraft({
        ...manual(),
        manualProxy: { ...manual().manualProxy!, password: `test-${String.fromCharCode(code)}password-only` },
      })).toThrow('network_manual_proxy_invalid')
    }
    expect(h.service.validateDraft({
      ...manual(),
      manualProxy: { ...manual().manualProxy!, username: '用户-fixture', password: 'fixture\tpassword' },
    }).manualProxy?.username).toBe('用户-fixture')
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.credentials.set).not.toHaveBeenCalled()
  })

  it('returns a complete transport snapshot before a queued save can retire its credential', async () => {
    const h = harness()
    await h.service.save(manual())
    const current = h.data().settings.network!
    let releaseCredentialRead!: () => void
    const credentialRead = new Promise<void>((resolve) => { releaseCredentialRead = resolve })
    let credentialReadStarted!: () => void
    const credentialReadStartedPromise = new Promise<void>((resolve) => { credentialReadStarted = resolve })
    h.credentials.get.mockImplementation(async (id) => {
      if (id === current.proxyCredentialId) {
        credentialReadStarted()
        await credentialRead
      }
      return h.values.get(id)
    })

    const snapshotPromise = h.service.readTransportSnapshot()
    await credentialReadStartedPromise
    const savePromise = h.service.save({ mode: 'direct', expectedRevision: 1 })
    await Promise.resolve()
    expect(h.data().settings.network).toEqual(current)
    expect(h.values.has(current.proxyCredentialId!)).toBe(true)

    releaseCredentialRead()
    const snapshot = await snapshotPromise
    await savePromise
    expect(snapshot.configuration).toEqual(current)
    expect(snapshot.proxyCredential).toEqual({
      username: 'fixture-user',
      password: 'fixture-password',
    })
    expect(h.data().settings.network).toEqual({ version: 1, mode: 'direct', revision: 2 })
    expect(h.values.has(current.proxyCredentialId!)).toBe(false)
  })
})
