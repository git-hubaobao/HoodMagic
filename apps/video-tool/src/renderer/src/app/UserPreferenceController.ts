import { parseUserPreferencePatch, USER_PREFERENCE_KEYS, type PatchUserPreferencesRequest, type UserPreferenceKey, type UserPreferencePatch, type UserPreferenceReceipt, type UserPreferences } from '@hoodmagic/storage'

/** Failure identity is independent of property order, locale and notification owner. */
export const userPreferenceFailureFingerprint = (patch: UserPreferencePatch): string =>
  JSON.stringify(USER_PREFERENCE_KEYS.filter((key) => patch[key] !== undefined).map((key) => [key, patch[key]]))

function copyField(target: UserPreferencePatch, key: UserPreferenceKey, source: UserPreferences | UserPreferencePatch): void {
  if (key === 'appearanceTheme' && source.appearanceTheme !== undefined) target.appearanceTheme = source.appearanceTheme
  if (key === 'interfaceLanguage' && source.interfaceLanguage !== undefined) target.interfaceLanguage = source.interfaceLanguage
  if (key === 'desktopPreferences' && source.desktopPreferences !== undefined) target.desktopPreferences = source.desktopPreferences
  if (key === 'providerOrderPreferences' && source.providerOrderPreferences !== undefined) target.providerOrderPreferences = source.providerOrderPreferences
  if (key === 'libraryViewPreferences' && source.libraryViewPreferences !== undefined) target.libraryViewPreferences = source.libraryViewPreferences
}

/** Optimistic fields are independent; an old IPC acknowledgement cannot roll them back. */
export class UserPreferenceController {
  private sequence = 0
  private readonly pending = new Map<UserPreferenceKey, { sequence: number; patch: UserPreferencePatch }>()
  private readonly confirmed: UserPreferencePatch = {}
  private readonly confirmedRevision = new Map<UserPreferenceKey, number>()
  private readonly failed = new Set<UserPreferenceKey>()

  constructor(private readonly options: {
    read(): UserPreferences | undefined
    update(patch: UserPreferencePatch): void
    send(request: PatchUserPreferencesRequest): Promise<UserPreferenceReceipt>
    onStatusChange?(): void
    clientId?: string
  }, private readonly clientId = options.clientId ?? crypto.randomUUID()) {}

  async patch(value: UserPreferencePatch): Promise<UserPreferenceReceipt> {
    const patch = parseUserPreferencePatch(value)
    const current = this.options.read()
    if (!current) throw new Error('Settings have not loaded.')
    const sequence = ++this.sequence
    const operationId = `${this.clientId}:${sequence}`
    const keys = USER_PREFERENCE_KEYS.filter((key) => patch[key] !== undefined)
    for (const key of keys) {
      if (!this.pending.has(key)) copyField(this.confirmed, key, current)
      this.pending.set(key, { sequence, patch })
      this.failed.delete(key)
    }
    this.options.update(patch)
    this.options.onStatusChange?.()
    try {
      const receipt = await this.options.send({ operationId, clientId: this.clientId, sequence, patch })
      if (receipt.operationId !== operationId || !Number.isSafeInteger(receipt.revision) || receipt.revision < 0) throw new Error('Invalid settings acknowledgement.')
      const preferences = parseUserPreferencePatch(receipt.preferences)
      if (preferences.appearanceTheme === undefined || preferences.interfaceLanguage === undefined) throw new Error('Incomplete settings acknowledgement.')
      if (keys.some(key => preferences[key] === undefined)) throw new Error('Missing preference confirmation.')
      const projection: UserPreferencePatch = {}
      for (const key of keys) {
        if (receipt.revision >= (this.confirmedRevision.get(key) ?? -1)) {
          copyField(this.confirmed, key, preferences)
          this.confirmedRevision.set(key, receipt.revision)
        }
        if (this.pending.get(key)?.sequence === sequence) { this.pending.delete(key); this.failed.delete(key) }
        if (!this.pending.has(key)) copyField(projection, key, this.confirmed)
      }
      if (Object.keys(projection).length) this.options.update(projection)
      this.options.onStatusChange?.()
      return receipt
    } catch (error) {
      for (const key of keys) {
        if (this.pending.get(key)?.sequence !== sequence) continue
        this.failed.add(key)
      }
      this.options.onStatusChange?.()
      throw error
    }
  }

  failedPatch(): UserPreferencePatch {
    const result: UserPreferencePatch = {}
    for (const key of this.failed) {
      const intent = this.pending.get(key)
      if (intent) copyField(result, key, intent.patch)
    }
    return result
  }

  async retryFailed(): Promise<void> {
    const patch = this.failedPatch()
    if (Object.keys(patch).length) await this.patch(patch)
  }

  /** A full settings refresh must retain any not-yet-acknowledged field intent. */
  pendingPatch(): UserPreferencePatch {
    const result: UserPreferencePatch = {}
    for (const [key, value] of this.pending) copyField(result, key, value.patch)
    return result
  }
}
