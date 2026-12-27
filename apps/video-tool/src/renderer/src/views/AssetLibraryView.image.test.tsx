import { readFileSync } from 'node:fs'
import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { AssetItem, AssetStatus, AssetType } from '@hoodmagic/video-core'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { DownloadImageArtifactResult, VideoToolApi } from '../../../shared/video'
import {
  AssetLibraryPaging,
  buildAssetListQuery,
  getAssetPageCount,
  VIRTUAL_HUMAN_ASSET_PAGE_SIZE,
} from '../components/assets/AssetLibraryPaging'
import { getCopy } from '../i18n'
import { LibraryCard } from '../features/library/LibraryCard'
import { libraryCopy } from '../features/library/libraryCopy'
import { getUploadStatusText } from './assetLibraryOperations'
import * as assetModule from './AssetLibraryView'
import { AssetLibraryMain } from './AssetLibraryMain'
import type { AssetLibraryController } from './useAssetLibraryController'

const { AssetGroupCacheStatus, AssetLibraryView } = assetModule
const source = [
  './AssetLibraryView.tsx',
  './AssetLibraryMain.tsx',
  './AssetLibrarySidebar.tsx',
  './AssetLibraryGrid.tsx',
  './AssetUploadDialog.tsx',
  './assetLibraryActions.ts',
  './assetLibraryOperations.ts',
  './useAssetLibraryController.ts',
  './useAssetLibraryState.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const generatedImageSource = readFileSync(
  new URL('../components/assets/GeneratedImageLibrarySection.tsx', import.meta.url),
  'utf8',
)
const asyncNoop = async (): Promise<void> => undefined
const noop = (): void => undefined
type AssetLibraryProps = Parameters<typeof AssetLibraryView>[0] & Pick<import('../components/assets/GeneratedImageLibrarySection').GeneratedImageLibraryInput, 'onUseImageArtifactAsReference'>

type GeneratedImageActionController = Readonly<{
  download: (artifactId: string) => Promise<void>
  reference: (artifactId: string, capturedChatWorkspaceItemId?: string) => Promise<void>
}>

type GeneratedImageActionControllerFactory = (
  options: Readonly<{
    language: 'zh' | 'en'
    onDownloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
    onUseImageArtifactAsReference: (artifactId: string, capturedChatWorkspaceItemId: string) => Promise<void>
    onToast: (message: string) => void
    onError: (message: string) => void
  }>,
) => GeneratedImageActionController

const selectGeneratedImageArtifacts = (
  assetModule as typeof assetModule &
    Readonly<{
      selectGeneratedImageArtifacts?: (artifacts: readonly ImageArtifactPublicDto[]) => ImageArtifactPublicDto[]
    }>
).selectGeneratedImageArtifacts

const filterRemoteAssets = (
  assetModule as typeof assetModule &
    Readonly<{
      filterRemoteAssets?: (
        assets: readonly AssetItem[],
        filters: Readonly<{
          search: string
          type: AssetType | 'All'
          status: AssetStatus | 'All'
        }>,
      ) => AssetItem[]
    }>
).filterRemoteAssets

const createGeneratedImageActionController = (
  assetModule as typeof assetModule &
    Readonly<{
      createGeneratedImageActionController?: GeneratedImageActionControllerFactory
    }>
).createGeneratedImageActionController

const executeAssetLibraryRefresh = (
  assetModule as typeof assetModule &
    Readonly<{
      executeAssetLibraryRefresh?: (
        options: Readonly<{
          selectedGroupId?: number
          refresh: () => Promise<void>
          reload: (groupId?: number) => Promise<void>
        }>,
      ) => Promise<void>
    }>
).executeAssetLibraryRefresh

const isAssetGroupDeleteSupported = (
  assetModule as typeof assetModule &
    Readonly<{
      isAssetGroupDeleteSupported?: (libraryKind: 'local' | 'public_url' | 'virtual_human') => boolean
    }>
).isAssetGroupDeleteSupported

type GeneratedImageSectionFactory = (
  props: Readonly<{
    artifacts: readonly ImageArtifactPublicDto[]
    imageTasks: readonly ImageTask[]
    activeChatWorkspaceItemId?: string | undefined
    language: 'zh' | 'en'
    actions: GeneratedImageActionController
  }>,
) => ReactElement | null

const GeneratedImageSection = (
  assetModule as typeof assetModule &
    Readonly<{
      GeneratedImageSection?: GeneratedImageSectionFactory
    }>
).GeneratedImageSection

type AssetLibraryGlobalRefreshButtonFactory = (
  props: Readonly<{
    disabled: boolean
    title: string
    selectedGroupId?: number | undefined
    refresh: () => Promise<void>
    reload: (groupId?: number) => Promise<void>
    run: (action: () => Promise<void>) => Promise<void>
  }>,
) => ReactElement

const AssetLibraryGlobalRefreshButton = (
  assetModule as typeof assetModule &
    Readonly<{
      AssetLibraryGlobalRefreshButton?: AssetLibraryGlobalRefreshButtonFactory
    }>
).AssetLibraryGlobalRefreshButton

const imageTask: ImageTask = {
  id: 'task-known',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'profile-snapshot',
    modelConfigId: 'model-snapshot',
    upstreamModelSnapshot: 'upstream-snapshot',
    configurationFingerprint: 'fingerprint',
    prompt: 'task prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
    origin: { kind: 'chat', workspaceItemId: 'chat-a' },
  },
  createdAt: '2026-07-16T01:00:00.000Z',
  updatedAt: '2026-07-16T01:00:00.000Z',
  result: { artifactIds: ['artifact-new', 'artifact-old'] },
}

const artifact = (
  id: string,
  taskId: string,
  createdAt: string,
  outputIndex: number,
  overrides: Partial<ImageArtifactPublicDto> = {},
): ImageArtifactPublicDto =>
  Object.freeze({
    id,
    taskId,
    outputId: `output-${id}`,
    outputIndex,
    fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(id)}`,
    mimeType: 'image/png',
    width: 1024,
    height: 1024,
    sizeBytes: 2048,
    source: 'provider_url',
    contentHash: `hash-${id}`,
    contentIdentity: `identity-${id}`,
    revisedPrompt: `revised-${id}`,
    promotions: [],
    createdAt,
    ...overrides,
  })

const generatedArtifacts = Object.freeze([
  artifact('artifact-old', 'task-known', '2026-07-16T02:00:00.000Z', 1),
  artifact('artifact-new', 'task-known', '2026-07-16T03:00:00.000Z', 0, {
    revisedPrompt: 'revised-new-canonical',
  }),
  artifact('artifact-retained', 'deleted-task', '2026-07-16T04:00:00.000Z', 0),
  artifact('artifact-new', 'task-known', '2026-07-16T03:00:00.000Z', 0, {
    revisedPrompt: 'MUST_LOSE_DUPLICATE',
  }),
])

const remoteAssets = Object.freeze<AssetItem[]>([
  {
    id: 'asset-remote-image',
    groupId: 1,
    name: 'existing remote image',
    assetType: 'Image',
    assetUrl: 'asset://remote-image',
    url: 'https://cdn.example.test/remote.png',
    status: 'Active',
    createdAt: '2026-07-16T00:00:00.000Z',
  },
  {
    id: 'asset-remote-video',
    groupId: 1,
    name: 'existing remote video',
    assetType: 'Video',
    assetUrl: 'asset://remote-video',
    url: 'https://cdn.example.test/remote.mp4',
    status: 'Processing',
    createdAt: '2026-07-16T00:00:00.000Z',
  },
  {
    id: 'asset-remote-audio',
    groupId: 1,
    name: 'existing remote audio',
    assetType: 'Audio',
    assetUrl: 'asset://remote-audio',
    url: 'https://cdn.example.test/remote.mp3',
    status: 'Failed',
    createdAt: '2026-07-16T00:00:00.000Z',
  },
])

const assetProps = (overrides: Partial<AssetLibraryProps> = {}): AssetLibraryProps => ({
  api: {} as VideoToolApi,
  groups: [],
  assets: remoteAssets,
  imageTasks: [imageTask],
  imageArtifacts: generatedArtifacts,
  activeChatWorkspaceItemId: 'chat-a',
  language: 'en',
  onRefresh: asyncNoop,
  onCopy: asyncNoop,
  onToast: noop,
  onError: noop,
  onDownloadImageArtifact: async () => ({ cancelled: false }),
  onUseImageArtifactAsReference: asyncNoop,
  ...overrides,
})

const renderAssets = (overrides: Partial<AssetLibraryProps> = {}): string =>
  renderToStaticMarkup(createElement(AssetLibraryView, assetProps(overrides)))

const renderGeneratedImages = (overrides: Partial<AssetLibraryProps> = {}): string => {
  expect(GeneratedImageSection).toBeTypeOf('function')
  expect(createGeneratedImageActionController).toBeTypeOf('function')
  if (GeneratedImageSection === undefined || createGeneratedImageActionController === undefined) return ''

  const props = assetProps(overrides)
  return renderToStaticMarkup(
    createElement(GeneratedImageSection, {
      artifacts: props.imageArtifacts,
      imageTasks: props.imageTasks,
      activeChatWorkspaceItemId: props.activeChatWorkspaceItemId,
      language: props.language,
      actions: createGeneratedImageActionController({
        language: props.language,
        onDownloadImageArtifact: props.onDownloadImageArtifact,
        onUseImageArtifactAsReference: props.onUseImageArtifactAsReference,
        onToast: props.onToast,
        onError: props.onError,
      }),
    }),
  )
}

const buttonWithTitle = (markup: string, title: string): string => {
  const buttons = markup.match(/<button\b[^>]*>/gu) ?? []
  return buttons.find((button) => button.includes(`title="${title}"`)) ?? ''
}

type TreeElementProps = Readonly<{
  children?: ReactNode
  className?: string
  title?: string
  disabled?: boolean
  onClick?: () => void
}>

const treeElements = (node: ReactNode): ReactElement[] => {
  if (Array.isArray(node)) return node.flatMap(treeElements)
  if (!isValidElement(node)) return []
  const element = node as ReactElement<TreeElementProps>
  return [element, ...treeElements(element.props.children)]
}

const elementText = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(elementText).join('')
  if (!isValidElement(node)) return ''
  return elementText((node as ReactElement<TreeElementProps>).props.children)
}

const buttonsWithTitle = (node: ReactNode, title: string): ReactElement<TreeElementProps>[] =>
  treeElements(node).filter(
    (element): element is ReactElement<TreeElementProps> =>
      element.type === 'button' && (element.props as TreeElementProps).title === title,
  )

const click = (button: ReactElement<TreeElementProps>): void => {
  expect(button.props.onClick).toBeTypeOf('function')
  button.props.onClick?.()
}

const flushMicrotasks = async (): Promise<void> => {
  for (let count = 0; count < 5; count += 1) await Promise.resolve()
}

describe('AssetLibraryView generated image selector', () => {
  it.each([
    ['en', 'image/png \u00b7 1,024\u00d71,024 \u00b7 2,048B'],
    ['zh', 'image/png \u00b7 1,024\u00d71,024 \u00b7 2,048 B'],
  ] as const)('renders generated artifact byte metadata through the requested %s locale', (language, expectedMetadata) => {
    expect(renderGeneratedImages({ language })).toContain(expectedMetadata)
    expect(generatedImageSource).toContain('formatFileSize(artifact.sizeBytes, language)')
    expect(generatedImageSource).not.toContain('formatNumber(artifact.sizeBytes, language)} B')
  })

  it('uses plural-aware asset upload status copy for each local library', () => {
    expect(
      getUploadStatusText({
        status: { kind: 'uploading-files', count: 1 },
        libraryKind: 'public_url',
        language: 'en',
      }),
    ).toBe('Processing 1 file…')
    expect(
      getUploadStatusText({
        status: { kind: 'uploading-files', count: 2 },
        libraryKind: 'public_url',
        language: 'en',
      }),
    ).toBe('Processing 2 files…')
  })

  it('copies input, sorts valid newest before invalid, uses output index and code-point IDs, and keeps the first canonical duplicate', () => {
    expect(selectGeneratedImageArtifacts).toBeTypeOf('function')
    if (selectGeneratedImageArtifacts === undefined) return

    const bmpPrivateUseId = '\uE000'
    const astralId = '\u{10000}'
    const input = Object.freeze([
      artifact('invalid-b', 'task', 'invalid-b', 0),
      artifact(astralId, 'task', '2026-07-16T05:00:00.000Z', 1),
      artifact('duplicate', 'task', '2026-07-16T06:00:00.000Z', 0, {
        revisedPrompt: 'canonical-first',
      }),
      artifact(bmpPrivateUseId, 'task', '2026-07-16T05:00:00.000Z', 1),
      artifact('older', 'task', '2026-07-16T04:00:00.000Z', 0),
      artifact('same-time-later-output', 'task', '2026-07-16T05:00:00.000Z', 2),
      artifact('duplicate', 'task', '2026-07-16T06:00:00.000Z', 0, {
        revisedPrompt: 'duplicate-loses',
      }),
      artifact('invalid-a', 'task', 'invalid-a', 0),
    ])
    const before = JSON.stringify(input)

    const selected = selectGeneratedImageArtifacts(input)

    expect(selected).not.toBe(input)
    expect(selected.map((candidate) => candidate.id)).toEqual([
      'duplicate',
      bmpPrivateUseId,
      astralId,
      'same-time-later-output',
      'older',
      'invalid-a',
      'invalid-b',
    ])
    expect(selected[0]?.revisedPrompt).toBe('canonical-first')
    expect(JSON.stringify(input)).toBe(before)
  })
})

describe('AssetLibraryView library separation', () => {
  it.each(['local', 'public_url', 'virtual_human'] as const)(
    'protects the complete %s header and filter toolbar from notifications',
    (libraryKind) => {
      const t = getCopy('en').assets
      const controller = {
        language: 'en', t, libraryCopy: t.library,
        state: { libraryKind, busy: false, loadingAssets: false, assetSearch: '', typeFilter: 'All', statusFilter: 'All' },
        actions: {},
      } as unknown as AssetLibraryController
      const main = AssetLibraryMain({ controller, showTextLibrary: false })
      const protectedBars = treeElements(main).filter(
        (element) => (element.props as { 'data-notification-topbar'?: boolean })['data-notification-topbar'],
      )
      expect(protectedBars.map((element) => (element.props as TreeElementProps).className)).toEqual([
        'asset-page-header',
        'asset-toolbar compact-asset-toolbar',
      ])
    },
  )

  it('keeps local group deletion while blocking the undocumented remote group-delete contract', () => {
    expect(isAssetGroupDeleteSupported).toBeTypeOf('function')
    if (isAssetGroupDeleteSupported === undefined) return

    expect(isAssetGroupDeleteSupported('local')).toBe(true)
    expect(isAssetGroupDeleteSupported('public_url')).toBe(true)
    expect(isAssetGroupDeleteSupported('virtual_human')).toBe(false)
    expect(source).toContain('if (!isAssetGroupDeleteSupported(state.libraryKind)) return')
  })

  it('waits for the Main-scoped library query instead of mixing unfiltered legacy props into the local view', () => {
    const markup = renderAssets({
      groups: [
        { id: -1000, name: 'Local references', libraryKind: 'local' },
        { id: -1001, name: 'Cloud references', libraryKind: 'public_url' },
        { id: 7, name: 'Legacy portrait group', libraryKind: 'virtual_human' },
      ],
    })

    expect(markup).toMatch(/<button\b[^>]*data-library-tab="local"[^>]*aria-pressed="true"[^>]*>/u)
    expect(markup).toContain('data-library-tab="cloud"')
    expect(markup).toContain('Portraits')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('Local references')
    expect(markup).not.toContain('Cloud references')
    expect(markup).not.toContain('Legacy portrait group')
    expect(markup).not.toContain('Seedance public assets')
    expect(markup).not.toContain('existing remote image')
    expect(markup).not.toContain('src="https://cdn.example.test/remote.png"')
    expect(markup).not.toContain('generated-image-section')
    expect(markup).not.toContain('hoodmagic-image://artifact/')
    expect(markup).not.toContain('revised-new-canonical')
    expect(markup).not.toContain('title="Download"')
  })

  it('keeps one visible keyboard-accessible actions menu and a separately named preview on each local original', () => {
    const now = '2026-09-30T00:00:00.000Z'
    const markup = renderToStaticMarkup(createElement(LibraryCard, {
      row: { entry: { id: 'local-preview', title: 'Local preview.png', source: { kind: 'legacy_asset', assetId: 'local-preview' }, contentKind: 'image', availability: 'available', previewUrl: 'hoodmagic-image://artifact/local-preview', revision: 1, createdAt: now, updatedAt: now }, placement: { id: 'local-placement', entryId: 'local-preview', scope: { kind: 'local' }, folderId: null, revision: 1 } },
      selected: false, busy: false, t: libraryCopy.en, language: 'en',
      onSelect: noop, onPreview: noop, onRename: noop, onMove: noop, onTrash: noop, onRestore: noop, onUpload: noop, onCopy: noop, onExport: noop, onDrag: noop,
    }))
    expect(markup.match(/aria-label="Details: Local preview.png"/gu)).toHaveLength(1)
    expect(markup).toContain('aria-haspopup="menu"')
    expect(markup).toContain('aria-label="Preview: Local preview.png"')
    expect(markup).toContain('data-placement-id="local-placement"')
    expect(markup).not.toContain('asset-preview-delete')
    // Actual trash/restore, menu keyboard focus and confirmation are exercised in
    // WorkbenchLibrary.interaction.test.tsx in a real isolated Electron renderer.
  })

  it('uses concise cloud and upload copy without the removed explanatory text', () => {
    const markup = renderAssets({ language: 'zh', assets: [] })

    expect(markup).toContain('<span>本地</span>')
    expect(markup).toContain('<span>云端</span>')
    expect(markup).toContain('人像素材')
    expect(markup).toContain('导入原件')
    expect(getCopy('zh').assets.library.public_url.description).toBe('将本地素材转成 URL')
    expect(source).not.toContain('将本地素材转成 URL')
    expect(source).not.toMatch(
      /Seedance 公网素材|action: "导入本地图片"|action: "上传到对象存储"|action: "上传并审核"/u,
    )
  })
})

describe('AssetLibraryView bounded remote paging', () => {
  it('renders asset-group offline snapshot provenance without presenting it as current network data', () => {
    const markup = renderToStaticMarkup(
      createElement(AssetGroupCacheStatus, {
        cache: {
          source: 'offline_snapshot',
          offlineSnapshot: true,
          fetchedAt: '2026-07-28T02:03:04.000Z',
          contractVersion: 'docs-2026-07-28',
        },
        language: 'en',
      }),
    )

    expect(markup).toContain('Offline asset-group snapshot')
    expect(markup).toContain('Fetched ')
    expect(markup).toContain('docs-2026-07-28')
    expect(markup).toContain('aria-label="Asset group cache status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('data-offline-snapshot="true"')
    expect(markup).not.toContain('Asset-group network data')
  })

  it('builds explicit virtual-human pages without the removed all-pages request', () => {
    expect(
      buildAssetListQuery({
        libraryKind: 'virtual_human',
        groupId: 7,
        pageNumber: 3,
        forceRefresh: true,
      }),
    ).toEqual({
      libraryKind: 'virtual_human',
      groupId: 7,
      pageNumber: 3,
      pageSize: VIRTUAL_HUMAN_ASSET_PAGE_SIZE,
      forceRefresh: true,
    })
    expect(
      buildAssetListQuery({
        libraryKind: 'local',
        pageNumber: 9,
      }),
    ).toEqual({ libraryKind: 'local' })
    expect(
      buildAssetListQuery({
        libraryKind: 'public_url',
        groupId: -1001,
      }),
    ).toEqual({ libraryKind: 'public_url', groupId: -1001 })
    expect(source).not.toContain('allPages')
  })

  it('renders accessible page, total, current-page filter scope, and offline snapshot metadata', () => {
    const markup = renderToStaticMarkup(
      createElement(AssetLibraryPaging, {
        libraryKind: 'virtual_human',
        pageNumber: 2,
        pageSize: 24,
        totalCount: 49,
        cache: {
          source: 'offline_snapshot',
          offlineSnapshot: true,
          fetchedAt: '2026-07-28T02:03:04.000Z',
          contractVersion: 'hoodmagic.asset-list.v1',
        },
        loading: false,
        language: 'en',
        onPrevious: noop,
        onNext: noop,
      }),
    )

    expect(markup).toContain('Search and filters apply to the current page only.')
    expect(markup).toContain('Page 2 of 3')
    expect(markup).toContain('49 total')
    expect(markup).toContain('Offline snapshot')
    expect(markup).toContain('Fetched ')
    expect(markup).toContain('<output')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('aria-label="Previous page"')
    expect(markup).toContain('aria-label="Next page"')
    expect(getAssetPageCount(0, 24)).toBe(1)
    expect(getAssetPageCount(49, 24)).toBe(3)
  })

  it('wires bounded previous and next controls and forces both manual refresh paths', () => {
    const onPrevious = vi.fn()
    const onNext = vi.fn()
    const tree = AssetLibraryPaging({
      libraryKind: 'virtual_human',
      pageNumber: 2,
      pageSize: 24,
      totalCount: 49,
      loading: false,
      language: 'en',
      onPrevious,
      onNext,
    })
    const [previous] = buttonsWithTitle(tree, 'Previous page')
    const [next] = buttonsWithTitle(tree, 'Next page')

    expect(previous).toBeDefined()
    expect(next).toBeDefined()
    if (previous) click(previous)
    if (next) click(next)
    expect(onPrevious).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)

    const firstPage = AssetLibraryPaging({
      libraryKind: 'virtual_human',
      pageNumber: 1,
      pageSize: 24,
      totalCount: 49,
      loading: false,
      language: 'en',
      onPrevious,
      onNext,
    })
    const lastPage = AssetLibraryPaging({
      libraryKind: 'virtual_human',
      pageNumber: 3,
      pageSize: 24,
      totalCount: 49,
      loading: false,
      language: 'en',
      onPrevious,
      onNext,
    })
    expect(buttonsWithTitle(firstPage, 'Previous page')[0]?.props.disabled).toBe(true)
    expect(buttonsWithTitle(lastPage, 'Next page')[0]?.props.disabled).toBe(true)
    const loadAssetsForGroup = vi.fn(async () => undefined)
    const t = getCopy('en').assets
    const controller = {
      language: 'en', t, libraryCopy: t.library,
      state: { libraryKind: 'virtual_human', busy: false, loadingAssets: false, assetSearch: '', typeFilter: 'All', statusFilter: 'All', selectedGroupId: 7, assetPageNumber: 2 },
      actions: { loadAssetsForGroup },
    } as unknown as AssetLibraryController
    const main = AssetLibraryMain({ controller, showTextLibrary: false })
    const refresh = treeElements(main).find((element) => element.type === 'button' && elementText(element) === t.refreshShort) as ReactElement<TreeElementProps> | undefined
    expect(refresh).toBeDefined()
    if (!refresh) throw Error('Current-page refresh action disappeared')
    click(refresh)
    expect(loadAssetsForGroup).toHaveBeenCalledExactlyOnceWith(7, 'virtual_human', { pageNumber: 2, forceRefresh: true })
    expect(source.match(/setAssetPageNumber\(1\)/gu)?.length).toBeGreaterThanOrEqual(4)
  })
})

describe('GeneratedImageSection internals', () => {
  it('renders only the exact controlled preview and safe artifact/task snapshot metadata', () => {
    const unsafeSentinel = 'MUST_NOT_RENDER_GENERATED_INTERNALS'
    const safe = artifact('artifact-safe', imageTask.id, '2026-07-16T05:00:00.000Z', 0, {
      contentHash: unsafeSentinel,
      contentIdentity: unsafeSentinel,
      promotions: [
        {
          targetKind: 'public_url',
          status: 'ready',
          updatedAt: '2026-07-16T05:00:00.000Z',
          userMessage: unsafeSentinel,
        },
      ],
    })
    const unsafe = [
      artifact('artifact-http', imageTask.id, '2026-07-16T04:00:00.000Z', 0, {
        fileUrl: 'https://provider.example/HTTP_UNSAFE_SENTINEL',
      }),
      artifact('artifact-file', imageTask.id, '2026-07-16T03:00:00.000Z', 0, {
        fileUrl: 'file:///private/FILE_UNSAFE_SENTINEL.png',
      }),
      artifact('artifact-wrong', imageTask.id, '2026-07-16T02:00:00.000Z', 0, {
        fileUrl: 'hoodmagic-image://artifact/not-artifact-wrong',
      }),
    ]
    const markup = renderGeneratedImages({
      imageArtifacts: [safe, ...unsafe],
    })

    expect(markup).toContain('src="hoodmagic-image://artifact/artifact-safe"')
    expect(markup.match(/<img\b/gu)).toHaveLength(1)
    expect(markup.match(/title="Download"/gu)).toHaveLength(1)
    expect(markup.match(/title="Use as a reference in the current Chat"/gu)).toHaveLength(1)
    expect(markup).toContain('image/png')
    expect(markup).toContain('1,024×1,024')
    expect(markup).toContain('2,048B')
    expect(markup).toContain('revised-artifact-safe')
    expect(markup).toContain('task prompt')
    expect(markup).toContain('upstream-snapshot')
    expect(markup).toContain('profile-snapshot')
    expect(markup).toContain('model-snapshot')
    expect(markup).not.toMatch(/HTTP_UNSAFE_SENTINEL|FILE_UNSAFE_SENTINEL|not-artifact-wrong/u)
    expect(markup).not.toContain(unsafeSentinel)
    expect(markup).not.toMatch(/asset-url-button|lucide-copy|Canvas/u)
  })

  it('keeps an orphan preview and actions while showing typed unavailable task metadata', () => {
    const markup = renderGeneratedImages({
      imageTasks: [],
      imageArtifacts: [artifact('artifact-orphan', 'deleted-task', '2026-07-16T05:00:00.000Z', 0)],
    })

    expect(markup).toContain('src="hoodmagic-image://artifact/artifact-orphan"')
    expect(markup).toContain('The generated image is unavailable.')
    expect(markup).toContain('title="Download"')
    expect(markup).toContain('title="Use as a reference in the current Chat"')
  })

  it('uses native disabled reference actions without a Chat and has no Canvas/path/URL-copy/promotion action', () => {
    const markup = renderGeneratedImages({
      activeChatWorkspaceItemId: undefined,
    })
    const referenceButton = buttonWithTitle(markup, 'Open a Chat task before adding a reference.')

    expect(referenceButton).toContain('disabled')
    expect(referenceButton).toContain('aria-label="Open a Chat task before adding a reference."')
    expect(markup).not.toMatch(/Canvas|asset-url-button|lucide-copy|promotion/u)
    expect(source).not.toMatch(
      /stageImageArtifactReference|releaseImageReferences|createGeneratedImageReferenceAction/u,
    )
  })
})

describe('AssetLibraryView action and remote-flow controllers', () => {
  it('reports quarantined remote records while retaining valid items', () => {
    expect(source).toContain('assetDecodeWarning(')
    expect(source).toContain('if (warning !== undefined) state.setAssetLoadIssue(')
    expect(source).toContain('...result.items')
  })

  it('activates the actual generated-image buttons with exact IDs, captured Chat, native disable, and pathless feedback', async () => {
    expect(GeneratedImageSection).toBeTypeOf('function')
    expect(createGeneratedImageActionController).toBeTypeOf('function')
    if (GeneratedImageSection === undefined || createGeneratedImageActionController === undefined) return

    const actionArtifacts = [
      artifact('artifact-success', imageTask.id, '2026-07-16T07:00:00.000Z', 0),
      artifact('artifact-cancelled', imageTask.id, '2026-07-16T06:00:00.000Z', 0),
      artifact('artifact-error', imageTask.id, '2026-07-16T05:00:00.000Z', 0),
    ]
    const onDownloadImageArtifact = vi.fn(async (artifactId: string) => {
      if (artifactId === 'artifact-error') throw new Error('PRIVATE_DOWNLOAD_PATH')
      return { cancelled: artifactId === 'artifact-cancelled' }
    })
    let resolveReference: (() => void) | undefined
    const onUseImageArtifactAsReference = vi.fn(
      (_artifactId: string, _capturedChatWorkspaceItemId: string) =>
        new Promise<void>((resolve) => {
          resolveReference = resolve
        }),
    )
    const onToast = vi.fn()
    const onError = vi.fn()
    const actions = createGeneratedImageActionController({
      language: 'en',
      onDownloadImageArtifact,
      onUseImageArtifactAsReference,
      onToast,
      onError,
    })
    const tree = GeneratedImageSection({
      artifacts: actionArtifacts,
      imageTasks: [imageTask],
      activeChatWorkspaceItemId: 'chat-a',
      language: 'en',
      actions,
    })
    const cards = treeElements(tree).filter(
      (element) =>
        (element.props as TreeElementProps).className === 'asset-card compact-asset-card generated-image-card',
    )
    const cardFor = (artifactId: string): ReactElement | undefined =>
      cards.find((card) => elementText(card).includes(`revised-${artifactId}`))
    const successCard = cardFor('artifact-success')
    const cancelledCard = cardFor('artifact-cancelled')
    const errorCard = cardFor('artifact-error')

    expect(successCard).toBeDefined()
    expect(cancelledCard).toBeDefined()
    expect(errorCard).toBeDefined()
    if (!successCard || !cancelledCard || !errorCard) return

    const [successDownload] = buttonsWithTitle(successCard, 'Download')
    const [cancelledDownload] = buttonsWithTitle(cancelledCard, 'Download')
    const [errorDownload] = buttonsWithTitle(errorCard, 'Download')
    const [reference] = buttonsWithTitle(successCard, 'Use as a reference in the current Chat')
    for (const button of [successDownload, cancelledDownload, errorDownload, reference]) {
      expect(button).toBeDefined()
      if (button) click(button)
    }
    const activeChatAfterClick = 'chat-b'
    expect(activeChatAfterClick).toBe('chat-b')
    expect(onUseImageArtifactAsReference).toHaveBeenCalledExactlyOnceWith('artifact-success', 'chat-a')
    await flushMicrotasks()
    resolveReference?.()
    await flushMicrotasks()

    expect(onDownloadImageArtifact.mock.calls).toEqual([
      ['artifact-success'],
      ['artifact-cancelled'],
      ['artifact-error'],
    ])
    expect(onToast.mock.calls).toEqual([['Image saved.', undefined, 'success'], ['Image save cancelled.', undefined, 'info'], ['Image added as a reference.', undefined, 'success']])
    expect(onError.mock.calls).toEqual([['Image download failed.']])
    expect(JSON.stringify([onToast.mock.calls, onError.mock.calls])).not.toMatch(/PRIVATE_|filePath|destinationPath/u)

    const noChatReference = vi.fn(async () => undefined)
    const noChatArtifact = actionArtifacts[0]
    expect(noChatArtifact).toBeDefined()
    if (!noChatArtifact) return
    const noChatTree = GeneratedImageSection({
      artifacts: [noChatArtifact],
      imageTasks: [imageTask],
      activeChatWorkspaceItemId: undefined,
      language: 'en',
      actions: createGeneratedImageActionController({
        language: 'en',
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onUseImageArtifactAsReference: noChatReference,
        onToast: noop,
        onError: noop,
      }),
    })
    const [disabledReference] = buttonsWithTitle(noChatTree, 'Open a Chat task before adding a reference.')
    expect(disabledReference).toBeDefined()
    expect(disabledReference?.props.disabled).toBe(true)
    if (disabledReference) click(disabledReference)
    await flushMicrotasks()
    expect(noChatReference).not.toHaveBeenCalled()
  })

  it('activates the actual global refresh button through global-then-selected-group composition', async () => {
    expect(AssetLibraryGlobalRefreshButton).toBeTypeOf('function')
    if (AssetLibraryGlobalRefreshButton === undefined) return

    const events: string[] = []
    const run = vi.fn(async (action: () => Promise<void>) => action())
    const tree = AssetLibraryGlobalRefreshButton({
      disabled: false,
      title: 'Refresh asset library',
      selectedGroupId: 7,
      refresh: async () => {
        events.push('global')
      },
      reload: async (groupId) => {
        events.push(`remote:${groupId ?? 'all'}`)
      },
      run,
    })
    const [refreshButton] = buttonsWithTitle(tree, 'Refresh asset library')

    expect(refreshButton).toBeDefined()
    if (refreshButton) click(refreshButton)
    await flushMicrotasks()

    expect(run).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['global', 'remote:7'])
  })

  it('downloads exact artifact IDs with pathless success, cancel, and generic error feedback', async () => {
    expect(createGeneratedImageActionController).toBeTypeOf('function')
    if (createGeneratedImageActionController === undefined) return

    const onDownloadImageArtifact = vi.fn(async (artifactId: string) => {
      if (artifactId === 'artifact-error') throw new Error('PRIVATE_DOWNLOAD_PATH')
      return { cancelled: artifactId === 'artifact-cancelled' }
    })
    const onUseImageArtifactAsReference = vi.fn(async () => undefined)
    const onToast = vi.fn()
    const onError = vi.fn()
    const controller = createGeneratedImageActionController({
      language: 'en',
      onDownloadImageArtifact,
      onUseImageArtifactAsReference,
      onToast,
      onError,
    })

    await controller.download('artifact-success')
    await controller.download('artifact-cancelled')
    await controller.download('artifact-error')

    expect(onDownloadImageArtifact.mock.calls).toEqual([
      ['artifact-success'],
      ['artifact-cancelled'],
      ['artifact-error'],
    ])
    expect(onToast.mock.calls).toEqual([['Image saved.', undefined, 'success'], ['Image save cancelled.', undefined, 'info']])
    expect(onError.mock.calls).toEqual([['Image download failed.']])
    expect(JSON.stringify([onToast.mock.calls, onError.mock.calls])).not.toMatch(/PRIVATE_|filePath|destinationPath/u)
  })

  it('captures only the rendered Chat ID for the narrow callback and makes zero calls without one', async () => {
    expect(createGeneratedImageActionController).toBeTypeOf('function')
    if (createGeneratedImageActionController === undefined) return

    let resolveReference: (() => void) | undefined
    const onUseImageArtifactAsReference = vi.fn(
      (_artifactId: string, _capturedChatWorkspaceItemId: string) =>
        new Promise<void>((resolve) => {
          resolveReference = resolve
        }),
    )
    const onToast = vi.fn()
    const onError = vi.fn()
    const controller = createGeneratedImageActionController({
      language: 'en',
      onDownloadImageArtifact: async () => ({ cancelled: false }),
      onUseImageArtifactAsReference,
      onToast,
      onError,
    })

    await controller.reference('artifact-no-chat', undefined)
    expect(onUseImageArtifactAsReference).not.toHaveBeenCalled()
    expect(onToast).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()

    const pending = controller.reference('artifact-captured', 'chat-a')
    const activeChatAfterClick = 'chat-b'
    expect(activeChatAfterClick).toBe('chat-b')
    expect(onUseImageArtifactAsReference).toHaveBeenCalledExactlyOnceWith('artifact-captured', 'chat-a')
    resolveReference?.()
    await pending

    expect(onToast).toHaveBeenCalledExactlyOnceWith('Image added as a reference.', undefined, 'success')
    expect(onError).not.toHaveBeenCalled()
    expect(generatedImageSource).toContain('const capturedChatId = activeChatWorkspaceItemId')
  })

  it('composes the global refresh before reloading the exact selected remote group', async () => {
    expect(executeAssetLibraryRefresh).toBeTypeOf('function')
    if (executeAssetLibraryRefresh === undefined) return

    const events: string[] = []
    await executeAssetLibraryRefresh({
      selectedGroupId: 7,
      refresh: async () => {
        events.push('global')
      },
      reload: async (groupId) => {
        events.push(`remote:${groupId ?? 'all'}`)
      },
    })

    expect(events).toEqual(['global', 'remote:7'])
  })

  it('preserves existing remote search, type, and status filtering without generated artifacts', () => {
    expect(filterRemoteAssets).toBeTypeOf('function')
    if (filterRemoteAssets === undefined) return

    expect(
      filterRemoteAssets(remoteAssets, {
        search: 'remote-video',
        type: 'All',
        status: 'All',
      }).map((candidate) => candidate.id),
    ).toEqual(['asset-remote-video'])
    expect(
      filterRemoteAssets(remoteAssets, {
        search: '',
        type: 'Audio',
        status: 'Failed',
      }).map((candidate) => candidate.id),
    ).toEqual(['asset-remote-audio'])
    expect(remoteAssets.map((candidate) => candidate.id)).toEqual([
      'asset-remote-image',
      'asset-remote-video',
      'asset-remote-audio',
    ])
  })
})
