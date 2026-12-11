import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import type { NetworkConfiguration } from '@hoodmagic/storage'
import {
  type NetworkConfigurationDraft,
  type NetworkConfigurationPublicDto,
  networkConfigurationPublicDto,
} from '../../shared/ipc/networkConfiguration'

export type NetworkCredentialStore = Readonly<{
  get?(id: string): Promise<string | undefined>
  set?(id: string, value: string): Promise<void>
  delete?(id: string): Promise<void>
}>

type NetworkDataStore = Readonly<{
  read(): Promise<{ settings: { network?: NetworkConfiguration } }>
  transact(mutator: (data: any) => any): Promise<unknown>
}>

const defaultConfiguration = (): NetworkConfiguration => ({
  version: 1,
  mode: 'system',
  revision: 0,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

const hasOnly = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key))

const containsAsciiControl = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

const containsPasswordDelimiter = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code === 0 || code === 0x0a || code === 0x0d) return true
  }
  return false
}

const validHost = (host: string): boolean => {
  // A host is not a URL. In particular, never accept embedded credentials,
  // ports, paths, whitespace or control characters and then silently normalize.
  if (!host || host.length > 253 || containsAsciiControl(host) || /[\s/@?#\\]/u.test(host)) return false
  if (isIP(host) || (/^\[.+\]$/u.test(host) && isIP(host.slice(1, -1)) === 6)) return true
  return host
    .replace(/\.$/u, '')
    .split('.')
    .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))
}

const validateDraft = (draft: NetworkConfigurationDraft): NetworkConfiguration => {
  if (
    !isRecord(draft) ||
    !hasOnly(draft, ['version', 'mode', 'expectedRevision', 'manualProxy']) ||
    (draft.version !== undefined && draft.version !== 1) ||
    !['system', 'manual', 'direct'].includes(draft.mode) ||
    !Number.isSafeInteger(draft.expectedRevision) ||
    draft.expectedRevision < 0 ||
    draft.expectedRevision >= Number.MAX_SAFE_INTEGER
  )
    throw new Error('network_configuration_invalid')
  const proxy = draft.manualProxy
  if (
    proxy !== undefined &&
    (!isRecord(proxy) ||
      !hasOnly(proxy, ['protocol', 'host', 'port', 'authEnabled', 'username', 'passwordAction', 'password']) ||
      (proxy.protocol !== 'http' && proxy.protocol !== 'https') ||
      typeof proxy.host !== 'string' ||
      !validHost(proxy.host) ||
      !Number.isSafeInteger(proxy.port) ||
      proxy.port < 1 ||
      proxy.port > 65535 ||
      typeof proxy.authEnabled !== 'boolean' ||
      (proxy.username !== undefined &&
        (typeof proxy.username !== 'string' || proxy.username.length > 1024 || containsAsciiControl(proxy.username))) ||
      (proxy.passwordAction !== undefined && !['keep', 'replace', 'clear'].includes(proxy.passwordAction)) ||
      (proxy.password !== undefined &&
        (typeof proxy.password !== 'string' ||
          proxy.password.length > 4096 ||
          containsPasswordDelimiter(proxy.password))) ||
      (proxy.password !== undefined && proxy.passwordAction !== 'replace'))
  )
    throw new Error('network_manual_proxy_invalid')
  if (draft.mode !== 'manual' && proxy !== undefined) {
    throw new Error('network_configuration_invalid')
  }
  if (proxy?.authEnabled === false && proxy.password !== undefined) {
    throw new Error('network_manual_proxy_invalid')
  }
  if (draft.mode === 'system' || draft.mode === 'direct') {
    return {
      version: 1,
      mode: draft.mode,
      revision: draft.expectedRevision,
    }
  }
  if (!proxy) throw new Error('network_manual_proxy_invalid')
  return {
    version: 1,
    mode: 'manual',
    manualProxy: {
      protocol: proxy.protocol,
      host: proxy.host.trim(),
      port: proxy.port,
      authEnabled: proxy.authEnabled,
      ...(proxy.username?.trim() ? { username: proxy.username.trim() } : {}),
    },
    revision: draft.expectedRevision,
  }
}

/**
 * Main-owned configuration boundary. Passwords are never returned to the
 * renderer or included in VideoToolSettings.
 */
export class NetworkConfigurationService {
  private serial: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly dependencies: {
      dataStore: NetworkDataStore
      credentials?: NetworkCredentialStore
    },
  ) {}

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serial.then(operation)
    this.serial = result.catch(() => undefined)
    return result
  }

  async read(): Promise<NetworkConfiguration> {
    try {
      const data = await this.dependencies.dataStore.read()
      return structuredClone(data.settings.network ?? defaultConfiguration())
    } catch {
      throw new Error('network_configuration_unavailable')
    }
  }

  async readCredential(id: string): Promise<{ username?: string; password?: string } | undefined> {
    let value: string | undefined
    try {
      value = await this.dependencies.credentials?.get?.(id)
    } catch {
      throw new Error('network_proxy_credentials_unavailable')
    }
    if (!value) return undefined
    try {
      const parsed = JSON.parse(value) as { username?: unknown; password?: unknown }
      return isRecord(parsed) && typeof parsed.password === 'string' && parsed.password.length > 0
        ? {
            ...(typeof parsed.username === 'string' ? { username: parsed.username } : {}),
            password: parsed.password,
          }
        : undefined
    } catch {
      return undefined
    }
  }

  publicDto(): Promise<NetworkConfigurationPublicDto> {
    return this.exclusive(async () => {
      const configuration = await this.read()
      const hasSavedPassword = Boolean(
        configuration.proxyCredentialId && (await this.readCredential(configuration.proxyCredentialId)),
      )
      return networkConfigurationPublicDto(configuration, hasSavedPassword)
    })
  }

  async save(draft: NetworkConfigurationDraft): Promise<NetworkConfigurationPublicDto> {
    // Validate and copy before waiting; a caller cannot mutate a queued draft.
    validateDraft(draft)
    const snapshot = structuredClone(draft)
    return this.exclusive(() => this.saveExclusive(snapshot))
  }

  private async saveExclusive(draft: NetworkConfigurationDraft): Promise<NetworkConfigurationPublicDto> {
    const validated = validateDraft(draft)
    const current = await this.read()
    if (draft.expectedRevision !== current.revision) throw new Error('network_configuration_conflict')
    const previousCredentialId = current.proxyCredentialId
    let nextCredentialId: string | undefined
    let replacementCredentialId: string | undefined
    let hasSavedPassword = false
    if (validated.mode === 'manual' && validated.manualProxy?.authEnabled) {
      const action = draft.manualProxy?.passwordAction ?? 'keep'
      if (action !== 'clear') {
        const saved =
          action === 'keep' && previousCredentialId ? await this.readCredential(previousCredentialId) : undefined
        const password = action === 'replace' ? draft.manualProxy?.password : saved?.password
        if (!password) throw new Error('network_proxy_password_required')
        hasSavedPassword = true
        if (action === 'keep' && saved?.username === validated.manualProxy.username) {
          nextCredentialId = previousCredentialId
        } else {
          const vault = this.dependencies.credentials
          if (!vault?.get || !vault.set || !vault.delete) throw new Error('network_proxy_credentials_unavailable')
          replacementCredentialId = `network_proxy_${randomUUID().replaceAll('-', '')}`
          try {
            await vault.set(
              replacementCredentialId,
              JSON.stringify({
                ...(validated.manualProxy.username ? { username: validated.manualProxy.username } : {}),
                password,
              }),
            )
          } catch {
            await this.collectCredential(replacementCredentialId)
            throw new Error('network_proxy_credentials_unavailable')
          }
          nextCredentialId = replacementCredentialId
        }
      }
    }
    const next: NetworkConfiguration = {
      ...validated,
      revision: current.revision + 1,
      ...(nextCredentialId ? { proxyCredentialId: nextCredentialId } : {}),
    }
    try {
      await this.dependencies.dataStore.transact((data) => {
        // CAS belongs inside the serialized storage transaction, after async
        // credential preparation, including saves from other service instances.
        if ((data.settings.network?.revision ?? 0) !== draft.expectedRevision) {
          throw new Error('network_configuration_conflict')
        }
        return { ...data, settings: { ...data.settings, network: next } }
      })
    } catch (error) {
      if (replacementCredentialId) await this.collectCredential(replacementCredentialId)
      throw new Error(
        error instanceof Error && error.message === 'network_configuration_conflict'
          ? 'network_configuration_conflict'
          : 'network_configuration_save_failed',
      )
    }
    if (previousCredentialId && previousCredentialId !== nextCredentialId) {
      await this.collectCredential(previousCredentialId)
    }
    // No vault read after publication: a cleanup/read failure must not turn an
    // already committed save into a retryable write error.
    return networkConfigurationPublicDto(next, hasSavedPassword)
  }

  /** Copy both values before a save can retire the old vault reference. */
  readTransportSnapshot(): Promise<
    Readonly<{
      configuration: NetworkConfiguration
      proxyCredential?: { username?: string; password?: string }
    }>
  > {
    return this.exclusive(async () => {
      const configuration = await this.read()
      const proxyCredential =
        configuration.mode === 'manual' && configuration.manualProxy?.authEnabled && configuration.proxyCredentialId
          ? await this.readCredential(configuration.proxyCredentialId)
          : undefined
      return structuredClone({ configuration, ...(proxyCredential ? { proxyCredential } : {}) })
    })
  }

  private async collectCredential(id: string): Promise<void> {
    try {
      await this.dependencies.credentials?.delete?.(id)
    } catch {
      // Cleanup cannot roll back a published configuration or hide the original
      // failure. The unreferenced encrypted entry is never exposed to Renderer.
    }
  }

  /** Resolve secrets only in Main, without publishing the test draft. */
  async prepareDraft(draft: NetworkConfigurationDraft): Promise<
    Readonly<{
      configuration: NetworkConfiguration
      proxyCredential?: { username?: string; password?: string }
    }>
  > {
    validateDraft(draft)
    const snapshot = structuredClone(draft)
    return this.exclusive(() => this.prepareDraftExclusive(snapshot))
  }

  private async prepareDraftExclusive(draft: NetworkConfigurationDraft): Promise<
    Readonly<{
      configuration: NetworkConfiguration
      proxyCredential?: { username?: string; password?: string }
    }>
  > {
    const configuration = validateDraft(draft)
    const current = await this.read()
    if (current.revision !== draft.expectedRevision) throw new Error('network_configuration_conflict')
    let password: string | undefined
    if (configuration.mode === 'manual' && configuration.manualProxy?.authEnabled) {
      const action = draft.manualProxy?.passwordAction ?? 'keep'
      password =
        action === 'replace'
          ? draft.manualProxy?.password
          : action === 'keep' && current.proxyCredentialId
            ? (await this.readCredential(current.proxyCredentialId))?.password
            : undefined
      if (action !== 'clear' && !password) throw new Error('network_proxy_password_required')
    }
    // Do not pair a stale configuration with a newly saved credential.
    if ((await this.read()).revision !== draft.expectedRevision) throw new Error('network_configuration_conflict')
    return {
      configuration,
      ...(password
        ? {
            proxyCredential: {
              ...(configuration.manualProxy?.username ? { username: configuration.manualProxy.username } : {}),
              password,
            },
          }
        : {}),
    }
  }

  validateDraft(draft: NetworkConfigurationDraft): NetworkConfiguration {
    const currentRevision = draft.expectedRevision
    const validated = validateDraft(draft)
    return { ...validated, revision: currentRevision }
  }
}

export const defaultNetworkConfiguration = defaultConfiguration
