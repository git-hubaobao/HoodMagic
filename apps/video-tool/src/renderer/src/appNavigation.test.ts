import { readFileSync } from 'node:fs'
import {
  createDefaultLegacyVideoToolSettings,
  createDefaultVideoToolSettings,
  type WorkspaceItem,
} from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, test, vi } from 'vitest'

import {
  APP_NAVIGATION,
  applyVisibleVideoTaskEvent,
  countQuickGenerateTasksByConversation,
  DEFAULT_VIEW,
  filterQuickGenerateTasks,
  getQuickGenerateConversationTaskCount,
  isActiveProviderConfigured,
  resolveRenderedView,
} from './appNavigation'
import { getCopy } from './i18n'
import { loadLocalAssetCatalog } from './features/library/legacyAssetCatalog'

const appSource = ['./app/AppRuntimeState.ts', './app/AppActions.ts', './app/AppView.tsx']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n'))
  .join('\n')
const rendererHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

const appSourceSection = (start: string, end: string): string => {
  const startIndex = appSource.indexOf(start)
  const endIndex = appSource.indexOf(end, startIndex + start.length)
  expect(startIndex, `Missing App source section start: ${start}`).toBeGreaterThanOrEqual(0)
  expect(endIndex, `Missing App source section end: ${end}`).toBeGreaterThan(startIndex)
  return appSource.slice(startIndex, endIndex)
}

const configuredSettings = (): ReturnType<typeof createDefaultLegacyVideoToolSettings> => {
  const settings = createDefaultLegacyVideoToolSettings()
  settings.providers.hoodmagic.apiKey = 'hoodmagic-key'
  settings.providers.hoodmagic.baseUrl = 'https://api.hoodmagic.example'
  return settings
}

const task = (id: string, conversationId: string | undefined, origin: VideoTask['origin']): VideoTask => ({
  id,
  provider: 'hoodmagic',
  status: 'queued',
  model: 'doubao-seedance-2-0-260128',
  createdAt: '2026-07-12T10:00:00.000Z',
  updatedAt: '2026-07-12T10:00:00.000Z',
  ...(conversationId ? { conversationId } : {}),
  ...(origin ? { origin } : {}),
})

const workspaceItem = (kind: 'chat' | 'canvas'): WorkspaceItem =>
  kind === 'chat'
    ? {
        id: 'chat-active',
        kind,
        title: 'Active chat',
        createdAt: '2026-07-14T00:00:00.000Z',
        updatedAt: '2026-07-14T00:00:00.000Z',
        sortOrder: 0,
        taskIds: [],
      }
    : {
        id: 'canvas-active',
        kind,
        title: 'Active canvas',
        createdAt: '2026-07-14T00:00:00.000Z',
        updatedAt: '2026-07-14T00:00:00.000Z',
        sortOrder: 0,
        workflowOwnerId: 'private-owner',
      }

describe('App navigation decisions', () => {
  test('loads the complete shared asset inventory without a renderer page cap', () => {
    const loadAssets = appSourceSection('const loadAssets = useCallback(', 'const loadInitialState = useCallback(')

    expect(loadAssets).toContain('await loadLocalAssetCatalog(api)')
    expect(loadAssets).toContain('setAssets(assetResult.items)')
    expect(loadAssets).not.toMatch(/pageNumber|pageSize/u)
    const bootstrap = readFileSync(new URL('./features/library/legacyAssetCatalog.ts', import.meta.url), 'utf8')
    expect(bootstrap).toContain("api.listAssets({ libraryKind: 'all' })")
    expect(bootstrap).toContain("api.listAssetGroups('local')")
    expect(bootstrap).toContain("api.listAssetGroups('public_url')")
    expect(bootstrap).not.toMatch(/listAssetGroups\(\s*(?:\)|['"](?:all|virtual_human)['"])/u)
    expect(bootstrap).not.toMatch(/pageNumber|pageSize|\.slice\(/u)
  })

  test('retains the full persisted inventory and never automatically reads remote groups', async () => {
    type CatalogApi = Parameters<typeof loadLocalAssetCatalog>[0]
    const items = Array.from({ length: 185 }, (_, index) => ({ id: `persisted-${index}` }))
    const assetResult = { items } as unknown as Awaited<ReturnType<CatalogApi['listAssets']>>
    const listAssets = vi.fn(async () => assetResult)
    const listAssetGroups = vi.fn(async (kind: string) => {
      if (!['local', 'public_url'].includes(kind)) throw new Error('Unexpected automatic remote request')
      return { groups: [{ id: kind === 'local' ? 1 : 2 }], cache: { source: 'persistent' } }
    })
    const result = await loadLocalAssetCatalog({ listAssets, listAssetGroups } as unknown as CatalogApi)
    expect(listAssets).toHaveBeenCalledExactlyOnceWith({ libraryKind: 'all' })
    expect(listAssetGroups.mock.calls).toEqual([['local'], ['public_url']])
    expect(result.assetResult.items).toBe(items)
    expect(result.assetResult.items).toHaveLength(185)
    expect(result.assetResult.items.at(-1)?.id).toBe('persisted-184')
    expect(result.groupResult.groups.map(group => group.id)).toEqual([1, 2])
  })

  test('keeps initial loading independent from interface-language changes', () => {
    const loadAssets = appSourceSection('const loadAssets = useCallback(', 'const loadInitialState = useCallback(')
    const loadInitialState = appSourceSection(
      'const loadInitialState = useCallback(',
      'useEffect(() => {\n    void loadInitialState()',
    )

    expect(appSource).toContain('const languageRef = useRef(language)')
    expect(loadAssets).toContain("rendererErrorMessage(assetError, languageRef.current, 'app.assets')")
    expect(loadAssets).not.toContain('t.assetLoadFailed')
    expect(loadInitialState).toContain("rendererErrorMessage(initialError, languageRef.current, 'app.load')")
    expect(loadInitialState).not.toMatch(/\bt\.|\blanguage\b/u)
  })

  test('resolves settings-save feedback with the latest interface language', () => {
    const saveSettings = appSourceSection('const saveSettings = useCallback(', 'const patchSettings = useCallback(')
    const saveIndex = saveSettings.indexOf('await api.saveSettings(nextSettings)')
    const latestCopyIndex = saveSettings.indexOf('getCopy(languageRef.current).app.saved')

    expect(saveIndex).toBeGreaterThanOrEqual(0)
    expect(latestCopyIndex).toBeGreaterThan(saveIndex)
    expect(saveSettings).not.toContain('t.saved')
  })

  test('uses a neutral initial title and updates it from the active catalog', () => {
    const documentEffect = appSourceSection(
      'useEffect(() => {\n    const root = document.documentElement',
      'const saveSettings = useCallback(',
    )

    expect(rendererHtml).toContain('<title>HoodMagic</title>')
    expect(documentEffect).toContain('document.title = getCopy(language).app.product')
    expect(documentEffect).toContain('}, [language, settings?.appearanceTheme, settings?.desktopPreferences])')
  })

  test('describes HoodMagic as one image and video creation product', () => {
    expect(getCopy('zh').app.product).toBe('图像与视频创作工作室')
    expect(getCopy('en').app.product).toBe('Image & Video Studio')
  })

  test('recognizes only fully configured active providers', () => {
    expect(isActiveProviderConfigured(createDefaultVideoToolSettings())).toBe(false)
    expect(isActiveProviderConfigured(configuredSettings())).toBe(true)
    const missingKey = configuredSettings()
    missingKey.providers.hoodmagic.apiKey = ' \t\n '
    expect(isActiveProviderConfigured(missingKey)).toBe(false)
    const missingBaseUrl = configuredSettings()
    missingBaseUrl.providers.hoodmagic.baseUrl = ' \t\n '
    expect(isActiveProviderConfigured(missingBaseUrl)).toBe(false)

    const changedProvider = configuredSettings()
    changedProvider.providers.volcengine.apiKey = ''
    changedProvider.providers.volcengine.baseUrl = 'https://ark.cn-beijing.volces.com'
    expect(isActiveProviderConfigured(changedProvider)).toBe(true)
    changedProvider.activeProvider = 'volcengine'
    expect(isActiveProviderConfigured(changedProvider)).toBe(false)
  })

  test('places the assistant and animation around the existing Workspace navigation and resolves its active item kind', () => {
    expect(DEFAULT_VIEW).toBe('assistant')
    expect(APP_NAVIGATION).toEqual([
      { key: 'assistant', labelKey: 'assistant' },
      { key: 'workspace', labelKey: 'board' },
      { key: 'toolbox', labelKey: 'toolbox' },
      { key: 'assets', labelKey: 'assets' },
      { key: 'templates', labelKey: 'templates' },
      { key: 'tasks', labelKey: 'tasks' },
    ])
    expect(getCopy('zh').navigation.workspace).toBe('工作台')
    expect(getCopy('zh').navigation.videoEditing).toBe('视频剪辑')
    expect(resolveRenderedView('toolbox', undefined)).toBe('toolbox')
    expect(resolveRenderedView('videoEditing', undefined)).toBe('videoEditing')
    expect(APP_NAVIGATION.map((item) => getCopy('en').navigation[item.labelKey])).toEqual([
      'Creative Assistant',
      'Canvas',
      'Toolbox',
      'Assets',
      'Templates',
      'Generation task history',
    ])
    expect(resolveRenderedView('workspace', workspaceItem('chat'))).toBe('empty')
    expect(resolveRenderedView('workspace', workspaceItem('canvas'))).toBe('canvas')
    expect(resolveRenderedView('workspace', undefined)).toBe('empty')
    expect(resolveRenderedView('assets', workspaceItem('chat'))).toBe('assets')
    expect(resolveRenderedView('templates', workspaceItem('chat'))).toBe('templates')
    expect(getCopy('zh').navigation.director).toBe('导演台')
    for (const owner of [workspaceItem('chat'), workspaceItem('canvas'), undefined]) {
      expect(resolveRenderedView('assistant', owner)).toBe('assistant')
      expect(resolveRenderedView('animation', owner)).toBe('animation')
      expect(resolveRenderedView('photocraft', owner)).toBe('photocraft')
      expect(resolveRenderedView('director', owner)).toBe('director')
    }
    // Legacy intents open Settings without replacing the creative surface beneath it.
    expect(resolveRenderedView('usage', workspaceItem('chat'))).toBe('tasks')
    expect(resolveRenderedView('tasks', workspaceItem('canvas'))).toBe('tasks')
    expect(resolveRenderedView('usage', undefined)).toBe('tasks')
    expect(APP_NAVIGATION.some((item) => item.key === ('usage' as string))).toBe(false)
  })

  test('never exposes or counts workflow-origin tasks in Quick Generate', () => {
    const tasks = [
      task('legacy-quick', 'conversation-a', undefined),
      task('explicit-quick', 'conversation-a', {
        kind: 'quick_generate',
        conversationId: 'conversation-a',
      }),
      task('other-quick', 'conversation-b', {
        kind: 'quick_generate',
        conversationId: 'conversation-b',
      }),
      {
        ...task('hidden-quick', 'conversation-a', {
          kind: 'quick_generate',
          conversationId: 'conversation-a',
        }),
        hidden: true,
      } as VideoTask,
      task('workflow-leak', 'conversation-a', {
        kind: 'workflow',
        projectId: 'project-first',
        workflowId: 'workflow-project-first-primary',
        nodeId: 'video-1',
        runId: 'run-1',
      }),
    ]

    expect(filterQuickGenerateTasks(tasks, 'conversation-a').map((item) => item.id)).toEqual([
      'legacy-quick',
      'explicit-quick',
    ])
    expect([...countQuickGenerateTasksByConversation(tasks)]).toEqual([
      ['conversation-a', 2],
      ['conversation-b', 1],
    ])
  })

  test('ignores hidden task updates so renderer events cannot reinsert Task History rows', () => {
    const current = [task('visible-task', 'conversation-a', undefined)]
    const hiddenUpdate = {
      ...task('hidden-workflow', undefined, {
        kind: 'workflow',
        projectId: 'project-first',
        workflowId: 'workflow-project-first-primary',
        nodeId: 'video-1',
        runId: 'run-1',
      }),
      hidden: true,
    } as VideoTask

    expect(
      applyVisibleVideoTaskEvent(current, {
        type: 'updated',
        task: hiddenUpdate,
      }),
    ).toEqual(current)
    expect(
      applyVisibleVideoTaskEvent([hiddenUpdate, ...current], {
        type: 'updated',
        task: hiddenUpdate,
      }),
    ).toEqual(current)
  })

  test('treats zero origin-filtered Quick Generate tasks as a valid conversation count', () => {
    expect(getQuickGenerateConversationTaskCount(new Map(), 'conversation-with-only-stale-or-workflow-ids')).toBe(0)
    expect(getQuickGenerateConversationTaskCount(new Map([['conversation-a', 2]]), 'conversation-a')).toBe(2)
  })
})
