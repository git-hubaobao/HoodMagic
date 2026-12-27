import { describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
  },
  shell: { showItemInFolder: vi.fn() },
}))

import { registerWorkspaceAndVideoIpc } from './registerWorkspaceAndVideoIpc'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'

describe('registerWorkspaceAndVideoIpc', () => {
  it('validates provider-order membership in Main and persists only the order through latest-value transactions', async () => {
    const { createDefaultVideoToolData, sanitizeVideoToolSettings } = await import('@hoodmagic/storage')
    let data = createDefaultVideoToolData()
    data.providerConfigurationV5 = { ...data.providerConfigurationV5!, providerProfiles: [
      { id: 'official', name: 'Official', providerDefinitionId: 'openai-compatible', connectionKind: 'official', enabled: true },
      { id: 'third', name: 'Third', providerDefinitionId: 'openai-compatible', connectionKind: 'custom', enabled: true },
    ] }
    const defaultBefore = structuredClone(data.providerConfigurationV5.defaults)
    registerWorkspaceAndVideoIpc({ dataStore: { transact: async (mutate: (value: typeof data) => typeof data) => { data = mutate(data); return data } } as never,
      readData: async () => data, redactSettings: value => value, getProjectCleanupCoordinator: () => ({}) as never, getVideoTaskCoordinator: () => ({}) as never })
    const official = toProviderInstallationPublicId('official'), third = toProviderInstallationPublicId('third')
    const order = { version: 1, officialDefinitionIds: ['openai-compatible'], officialInstallationIds: { 'openai-compatible': [official] }, customInstallationIds: [third] }
    const patch = (value: unknown, sequence: number) => handlers.get('video-tool:patch-user-preferences')!({}, { operationId: `sort:${sequence}`, clientId: 'sort', sequence, patch: { providerOrderPreferences: value } }) as Promise<unknown>
    await patch(order, 1)
    expect(sanitizeVideoToolSettings(JSON.parse(JSON.stringify(data.settings))).providerOrderPreferences).toEqual(order)
    await expect(patch({ ...order, officialInstallationIds: { volcengine: [official] } }, 2)).rejects.toThrow('across groups')
    await expect(patch({ ...order, officialInstallationIds: {}, customInstallationIds: [official] }, 3)).rejects.toThrow('across groups')
    await expect(patch({ ...order, officialInstallationIds: {}, customInstallationIds: ['unknown'] }, 4)).rejects.toThrow()
    await handlers.get('video-tool:save-settings')!({}, { ...data.settings, providerOrderPreferences: { ...order, officialDefinitionIds: ['forged'] } })
    expect(data.settings.providerOrderPreferences).toEqual(order)
    expect(data.providerConfigurationV5.defaults).toEqual(defaultBefore)
  })
  it('cannot overwrite the latest independent network revision through a stale ordinary settings save', async () => {
    const { createDefaultVideoToolData } = await import('@hoodmagic/storage')
    let data = createDefaultVideoToolData()
    const staleSettings = structuredClone(data.settings)
    data.settings.libraryViewPreferences = { version: 1, activeTab: 'portrait', filters: { portrait: { category: 'image', search: 'saved filter' } } }
    data.settings.network = { version: 1, mode: 'manual', revision: 9, proxyCredentialId: 'vault-only',
      manualProxy: { protocol: 'http', host: 'proxy.example.test', port: 8443, authEnabled: true } }
    registerWorkspaceAndVideoIpc({
      dataStore: { transact: async (mutator: (value: typeof data) => typeof data) => {
        data = mutator(data)
        return data
      } } as never,
      readData: async () => data,
      redactSettings: (settings) => settings,
      getProjectCleanupCoordinator: () => ({}) as never,
      getVideoTaskCoordinator: () => ({}) as never,
    })
    await handlers.get('video-tool:save-settings')!({}, { ...staleSettings, appearanceTheme: 'light',
      network: { version: 1, mode: 'direct', revision: 100 } })
    expect(data.settings.network).toMatchObject({ mode: 'manual', revision: 9, proxyCredentialId: 'vault-only' })
    expect(data.settings.appearanceTheme).toBe('light')
    expect(data.settings.libraryViewPreferences?.filters.portrait?.search).toBe('saved filter')
  })
  it('updates window appearance only after settings or preferences are committed', async () => {
    const { createDefaultVideoToolData } = await import('@hoodmagic/storage')
    let data = createDefaultVideoToolData()
    let fail = false
    const onAppearanceThemeSaved = vi.fn()
    registerWorkspaceAndVideoIpc({
      dataStore: {
        transact: async (mutate: (value: typeof data) => typeof data) => {
          if (fail) throw new Error('write failed')
          data = mutate(data)
          return data
        },
      } as never,
      readData: async () => data,
      redactSettings: (settings) => settings,
      getProjectCleanupCoordinator: () => ({}) as never,
      getVideoTaskCoordinator: () => ({}) as never,
      onAppearanceThemeSaved,
    })
    const save = (theme: 'dark' | 'light') =>
      handlers.get('video-tool:save-settings')!({}, { ...data.settings, appearanceTheme: theme }) as Promise<unknown>
    const patch = (theme: 'dark' | 'light') =>
      handlers.get('video-tool:patch-user-preferences')!({}, {
        operationId: crypto.randomUUID(), clientId: 'window-test', sequence: 1, patch: { appearanceTheme: theme },
      }) as Promise<unknown>
    await save('light')
    expect(onAppearanceThemeSaved).toHaveBeenLastCalledWith('light', undefined)
    await patch('dark')
    expect(onAppearanceThemeSaved).toHaveBeenLastCalledWith('dark', undefined)
    onAppearanceThemeSaved.mockClear()
    await handlers.get('video-tool:patch-user-preferences')!({}, { operationId: 'library-test:1', clientId: 'library-test', sequence: 1, patch: { libraryViewPreferences: { version: 1, activeTab: 'portrait', filters: {} } } })
    expect(onAppearanceThemeSaved).not.toHaveBeenCalled()
    fail = true
    await expect(save('light')).rejects.toThrow('write failed')
    await expect(patch('light')).rejects.toThrow('write failed')
    expect(onAppearanceThemeSaved).not.toHaveBeenCalled()
  })
  it('keeps workspace and video task handlers behind one registrar boundary', async () => {
    const dataStore = {
      transact: vi.fn(async (mutation: (value: unknown) => unknown) =>
        mutation({ settings: { objectStorage: {} }, conversations: [], projects: [] }),
      ),
    }
    const tasks = {
      createTask: vi.fn(),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
      deleteTask: vi.fn(),
      listTasks: vi.fn(),
      downloadTask: vi.fn(async () => ({ filePath: 'C:\\result.mp4' })),
    }

    registerWorkspaceAndVideoIpc({
      dataStore: dataStore as never,
      readData: async () => ({ settings: { objectStorage: {} } }) as never,
      redactSettings: (settings) => settings,
      getProjectCleanupCoordinator: () => ({ deleteProject: vi.fn() }) as never,
      getVideoTaskCoordinator: () => tasks as never,
    })

    expect([...handlers.keys()]).toEqual(
      expect.arrayContaining([
        'video-tool:get-settings',
        'video-tool:get-session-state',
        'video-tool:save-settings',
        'video-tool:download-video',
      ]),
    )

    await (handlers.get('video-tool:download-video') as (event: unknown, id: string) => Promise<unknown>)({}, 'task-1')
    expect(tasks.downloadTask).toHaveBeenCalledWith('task-1')
    const settings = await handlers.get('video-tool:save-settings')?.({}, {
      objectStorageConnections: [{ connectionId: 'forged', bucket: 'forged', accessKeySecret: 'forged' }],
      defaultObjectStorageConnectionId: 'forged',
      seedanceAssetRegistration: { autoCreate: true, autoPoll: true, groupId: 7 },
    })
    expect(settings).not.toHaveProperty('objectStorageConnections')
    expect(settings).not.toHaveProperty('defaultObjectStorageConnectionId')
    expect(settings).not.toHaveProperty('seedanceAssetRegistration')

    for (const name of ['create-conversation','create-project','set-active-conversation','create-video-task','video-task-recipe','regenerate-video-task']) {
      expect(handlers.has('video-tool:' + name)).toBe(false)
    }
    expect(tasks.createTask).not.toHaveBeenCalled()
  })
})
