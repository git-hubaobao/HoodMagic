import { readFileSync } from 'node:fs'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto, ImageTask, ImageTaskStatus } from '@hoodmagic/image-core'
import type { UsageRecord } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { DownloadImageArtifactResult, ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import * as taskHistoryModule from './TaskHistoryView'

const { TaskHistoryView } = taskHistoryModule
const source = ['./TaskHistoryView.tsx', './TaskHistoryVideoRow.tsx', './taskHistorySupport.ts']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const asyncNoop = async (): Promise<void> => undefined
const noop = (): void => undefined
type TaskHistoryProps = Parameters<typeof TaskHistoryView>[0]

type ImageActionController = Readonly<{
  cancel: (taskId: string) => Promise<void>
  delete: (taskId: string) => Promise<void>
  download: (artifactId: string) => Promise<void>
}>

type ImageActionControllerFactory = (
  options: Readonly<{
    language: 'zh' | 'en'
    onCancelImageTask: (taskId: string) => Promise<void>
    onDeleteImageTask: (taskId: string) => Promise<void>
    onDownloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
    onToast: (message: string) => void
    onError: (message: string) => void
  }>,
) => ImageActionController

const createImageActionController = (
  taskHistoryModule as typeof taskHistoryModule &
    Readonly<{
      createTaskHistoryImageActionController?: ImageActionControllerFactory
    }>
).createTaskHistoryImageActionController

const videoTask = (
  id: string,
  status: VideoTask['status'],
  createdAt: string,
  overrides: Partial<VideoTask> = {},
): VideoTask => ({
  id,
  providerTaskId: `provider-${id}`,
  provider: 'hoodmagic',
  status,
  model: `seedance-${id}`,
  createdAt,
  updatedAt: createdAt,
  ...overrides,
})

const imageTask = (
  id: string,
  status: ImageTaskStatus,
  createdAt: string,
  overrides: Partial<ImageTask> = {},
): ImageTask => ({
  id,
  type: 'image_generation',
  status,
  request: {
    providerProfileId: `private-provider-${id}`,
    modelConfigId: `private-model-${id}`,
    upstreamModelSnapshot: `historical-upstream-${id}`,
    configurationFingerprint: `private-fingerprint-${id}`,
    prompt: `private prompt ${id}`,
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
    origin: {
      kind: 'workflow',
      workflowId: `private-workflow-${id}`,
      nodeId: `private-node-${id}`,
      runId: `private-run-${id}`,
    },
  },
  createdAt,
  updatedAt: createdAt,
  ...overrides,
})

const imageUsage = (
  taskId: string,
  overrides: Partial<Extract<UsageRecord, { mediaKind: 'image' }>> = {},
): UsageRecord => ({
  id: `usage-${taskId}`,
  taskId,
  mediaKind: 'image',
  operation: 'text_to_image',
  providerProfileId: `private-provider-${taskId}`,
  providerNameSnapshot: 'Image Provider Snapshot',
  modelConfigId: `private-model-${taskId}`,
  upstreamModelSnapshot: 'gpt-image-snapshot',
  status: 'succeeded',
  requestedImages: 2,
  successfulImages: 1,
  billingUnit: 'image',
  createdAt: '2026-07-16T02:00:00.000Z',
  completedAt: '2026-07-16T02:00:09.000Z',
  ...overrides,
})

const artifact = (
  id: string,
  taskId: string,
  outputIndex = 0,
  overrides: Partial<ImageArtifactPublicDto> = {},
): ImageArtifactPublicDto => ({
  id,
  taskId,
  outputId: `output-${id}`,
  outputIndex,
  fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(id)}`,
  mimeType: 'image/png',
  sizeBytes: 512,
  source: 'provider_url',
  contentHash: `hash-${id}`,
  contentIdentity: `identity-${id}`,
  promotions: [],
  createdAt: '2026-07-16T02:00:09.000Z',
  ...overrides,
})

const providerRuntimeCatalog = (
  _providerId: string,
  providerName: string,
  upstreamModel: string,
): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'configured-image-model',
      mediaKind: 'image',
      display: { groupLabel: providerName, modelLabel: upstreamModel },
      capabilities: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: true,
        maxReferenceImages: 1,
        supportedSizes: ['1024x1024'],
        supportedQualities: ['auto'],
        supportedFormats: ['png'],
        maxOutputCount: 1,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { image: 'configured-image-model' },
})

const taskHistoryProps = (
  videoTasks: readonly VideoTask[] = [],
  imageTasks: readonly ImageTask[] = [],
  imageArtifacts: readonly ImageArtifactPublicDto[] = [],
  overrides: Partial<TaskHistoryProps> = {},
): TaskHistoryProps => ({
  tasks: videoTasks,
  imageTasks,
  imageArtifacts,
  providerRuntimeCatalog: {
    schemaVersion: 1,
    models: [],
    retiredModels: [],
    defaults: {},
  },
  language: 'en',
  onRefreshTasks: asyncNoop,
  onCopy: asyncNoop,
  onDownloadTask: asyncNoop,
  onCancelTask: asyncNoop,
  onDeleteTask: asyncNoop,
  onCancelImageTask: asyncNoop,
  onDeleteImageTask: asyncNoop,
  onDownloadImageArtifact: async () => ({ cancelled: false }),
  onToast: noop,
  onError: noop,
  ...overrides,
})

const renderHistory = (
  videoTasks: readonly VideoTask[] = [],
  imageTasks: readonly ImageTask[] = [],
  imageArtifacts: readonly ImageArtifactPublicDto[] = [],
  overrides: Partial<TaskHistoryProps> = {},
): string =>
  renderToStaticMarkup(
    createElement(TaskHistoryView, taskHistoryProps(videoTasks, imageTasks, imageArtifacts, overrides)),
  )

type TreeElementProps = Readonly<{
  children?: ReactNode
  className?: string
  title?: string
  onClick?: () => void
}>

const treeElements = (node: ReactNode): ReactElement<TreeElementProps>[] => {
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
    (element): element is ReactElement<TreeElementProps> => element.type === 'button' && element.props.title === title,
  )

const click = (button: ReactElement<TreeElementProps>): void => {
  expect(button.props.onClick).toBeTypeOf('function')
  button.props.onClick?.()
}

const flushMicrotasks = async (): Promise<void> => {
  for (let count = 0; count < 5; count += 1) await Promise.resolve()
}

describe('TaskHistoryView compact mixed history', () => {
  it('renders a stable four-column table with labelled action cells', () => {
    const image = imageTask('image', 'succeeded', '2026-07-16T02:00:00.000Z')
    const video = videoTask('video', 'queued', '2026-07-16T01:00:00.000Z')
    const markup = renderHistory([video], [image], [], {
      usageRecords: [imageUsage(image.id)],
    })

    expect(markup.match(/<th\b/gu)).toHaveLength(4)
    expect(markup.match(/<td\b/gu)).toHaveLength(10)
    expect(markup.match(/class="row-actions task-row-actions"/gu)).toHaveLength(2)
    expect(markup.match(/aria-label="Actions"/gu)).toHaveLength(2)
    expect(markup).not.toContain('<th scope="col">Actions</th>')
  })

  it('shows only provider and model snapshots and hides internal task metadata', () => {
    const image = imageTask('metadata', 'succeeded', '2026-07-16T02:00:00.000Z')
    const markup = renderHistory([], [image], [], {
      usageRecords: [imageUsage(image.id)],
    })

    expect(markup).toContain('Image Provider Snapshot')
    expect(markup).toContain('gpt-image-snapshot')
    expect(markup).not.toContain('private-provider-metadata')
    expect(markup).not.toContain('private-model-metadata')
    expect(markup).not.toContain('private-workflow-metadata')
    expect(markup).not.toContain('private prompt metadata')
  })

  it('maps current and legacy task identifiers to the provider name entered in settings', () => {
    const configuredProviderId = 'b2314f11-c7f3-4417-9ab1-59fb4d797cb4'
    const configuredProviderName = 'Configured HoodMagic'
    const upstreamModel = 'gpt-image-2'
    const current = imageTask('current-provider', 'succeeded', '2026-07-16T02:00:00.000Z')
    current.request.providerProfileId = configuredProviderId
    current.request.modelConfigId = 'configured-image-model'
    current.request.upstreamModelSnapshot = upstreamModel
    const legacy = imageTask('legacy-provider', 'succeeded', '2026-07-16T01:00:00.000Z')
    legacy.request.providerProfileId = 'legacy-video-provider:hoodmagic'
    legacy.request.modelConfigId = 'legacy-video-model:hoodmagic:gpt-image-2'
    legacy.request.upstreamModelSnapshot = upstreamModel

    const markup = renderHistory([], [current, legacy], [], {
      providerRuntimeCatalog: providerRuntimeCatalog(configuredProviderId, configuredProviderName, upstreamModel),
      usageRecords: [
        imageUsage(current.id, {
          providerProfileId: configuredProviderId,
          providerNameSnapshot: configuredProviderId,
          modelConfigId: 'configured-image-model',
          upstreamModelSnapshot: upstreamModel,
        }),
        imageUsage(legacy.id, {
          providerProfileId: 'legacy-video-provider:hoodmagic',
          providerNameSnapshot: 'legacy-video-provider:hoodmagic',
          modelConfigId: 'legacy-video-model:hoodmagic:gpt-image-2',
          upstreamModelSnapshot: upstreamModel,
        }),
      ],
    })

    expect(markup.match(/Configured HoodMagic/gu)).toHaveLength(2)
    expect(markup).not.toContain(configuredProviderId)
    expect(markup).not.toContain('legacy-video-provider:hoodmagic')
  })

  it('summarizes available images without rendering previews, prompts, or URLs', () => {
    const image = imageTask('outputs', 'succeeded', '2026-07-16T02:00:00.000Z')
    const safe = artifact('safe', image.id)
    const unsafe = artifact('unsafe', image.id, 1, {
      fileUrl: 'https://provider.example/PRIVATE_RESULT_URL',
    })
    const markup = renderHistory([], [image], [safe, unsafe])

    expect(markup).toContain('Generated 1 image result(s)')
    expect(markup).not.toContain('<img')
    expect(markup).not.toContain('hoodmagic-image://')
    expect(markup).not.toContain('PRIVATE_RESULT_URL')
    expect(markup.match(/title="Download"/gu)).toHaveLength(1)
    expect(source).not.toMatch(/task-result-prompt|task-history-image-preview/u)
  })

  it('renders an owned V2 image generation once while retaining its model and download action', () => {
    const providerId = 'b2314f11-c7f3-4417-9ab1-59fb4d797cb4'
    const taskBase = imageTask('owned-provider-task', 'succeeded', '2026-07-16T02:00:01.000Z')
    const run = {
      id: 'owned-v2-run',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      status: 'succeeded',
      acceptedAt: '2026-07-16T02:00:00.000Z',
      updatedAt: '2026-07-16T02:00:09.000Z',
      completedAt: '2026-07-16T02:00:09.000Z',
      configurationSnapshot: { providerProfileId: providerId, modelConfigId: 'configured-image-model' },
      providerBinding: {
        provider: 'hoodmagic-image-task',
        accountScope: providerId,
        providerTaskId: taskBase.id,
        boundAt: '2026-07-16T02:00:01.000Z',
      },
    } as unknown as GenerationRun
    const task: ImageTask = {
      ...taskBase,
      request: {
        ...taskBase.request,
        providerProfileId: providerId,
        modelConfigId: 'configured-image-model',
        upstreamModelSnapshot: 'gpt-image-2',
        origin: { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id },
      },
    }
    const taskArtifact = artifact('owned-task-artifact', task.id)
    const generationArtifact = {
      id: 'owned-generation-artifact',
      runId: run.id,
      mediaKind: 'image',
      outputIndex: 0,
      availability: 'available',
      isPrimary: true,
    } as GenerationArtifact

    const markup = renderHistory([], [task], [taskArtifact], {
      generationRuns: [run],
      generationArtifacts: [generationArtifact],
      providerRuntimeCatalog: providerRuntimeCatalog(providerId, 'Configured HoodMagic', 'gpt-image-2'),
    })

    expect(markup.match(/class="task-table-row"/gu)).toHaveLength(1)
    expect(markup).toContain('Configured HoodMagic')
    expect(markup).toContain('gpt-image-2')
    expect(markup).toContain('Generated 1 image result(s)')
    expect(markup.match(/title="Download"/gu)).toHaveLength(1)
  })

  it('shows one timestamp, elapsed seconds, and compact active/failure/cancel summaries', () => {
    const succeeded = imageTask('succeeded', 'succeeded', '2026-07-16T02:00:00.000Z', {
      finishedAt: '2026-07-16T02:00:09.000Z',
      updatedAt: '2026-07-16T02:00:09.000Z',
    })
    const running = imageTask('running', 'running', '2026-07-16T03:00:00.000Z')
    const failed = imageTask('failed', 'failed', '2026-07-16T04:00:00.000Z', {
      finishedAt: '2026-07-16T04:00:07.000Z',
      updatedAt: '2026-07-16T04:00:07.000Z',
      error: {
        message: 'Safe stored image failure.',
        endpoint: 'https://private.example',
      },
    })
    const cancelled = imageTask('cancelled', 'cancelled', '2026-07-16T05:00:00.000Z')
    const markup = renderHistory([], [succeeded, running, failed, cancelled])

    expect(markup).toContain('Duration: 9s')
    expect(markup).toContain('Duration: 7s')
    expect(markup).toContain('Generating')
    expect(markup).toContain('Generation failed: Safe stored image failure.')
    expect(markup).toContain('Generation failed: Task cancelled')
    expect(markup).not.toContain('Completed ')
    expect(markup).not.toContain('https://private.example')
  })

  it('activates the rendered refresh, video, and image controls with exact IDs', async () => {
    const video = videoTask('video-action', 'running', '2026-07-16T06:00:00.000Z', {
      videoUrl: 'https://video.example.test/action.mp4',
    })
    const image = imageTask('image-action', 'succeeded', '2026-07-16T05:00:00.000Z')
    const imageArtifact = artifact('artifact-action', image.id)
    const onRefreshTasks = vi.fn(async () => undefined)
    const onCopy = vi.fn(async () => undefined)
    const onDownloadTask = vi.fn(async () => undefined)
    const onCancelTask = vi.fn(async () => undefined)
    const onDeleteTask = vi.fn(async () => undefined)
    const onDeleteImageTask = vi.fn(async () => undefined)
    const onDownloadImageArtifact = vi.fn(async () => ({ cancelled: false }))
    const onToast = vi.fn()
    const tree = TaskHistoryView(
      taskHistoryProps([video], [image], [imageArtifact], {
        onRefreshTasks,
        onCopy,
        onDownloadTask,
        onCancelTask,
        onDeleteTask,
        onDeleteImageTask,
        onDownloadImageArtifact,
        onToast,
      }),
    )
    const rows = treeElements(tree).filter((element) => element.props.className === 'task-table-row')
    const videoRow = rows.find((row) => elementText(row).includes('seedance-video-action'))
    const imageRow = rows.find((row) => elementText(row).includes('historical-upstream-image-action'))

    expect(videoRow).toBeDefined()
    expect(imageRow).toBeDefined()
    if (!videoRow || !imageRow) return

    for (const button of [
      buttonsWithTitle(tree, 'Refresh generation tasks')[0],
      buttonsWithTitle(videoRow, 'Copy video link')[0],
      buttonsWithTitle(videoRow, 'Download video')[0],
      buttonsWithTitle(videoRow, 'Cancel generation task')[0],
      buttonsWithTitle(videoRow, 'Delete local record')[0],
      buttonsWithTitle(imageRow, 'Download')[0],
      buttonsWithTitle(imageRow, 'Delete local record')[0],
    ]) {
      expect(button).toBeDefined()
      if (button) click(button)
    }
    await flushMicrotasks()

    expect(onRefreshTasks).toHaveBeenCalledTimes(1)
    expect(onCopy).toHaveBeenCalledExactlyOnceWith('https://video.example.test/action.mp4', 'Video link copied.')
    expect(onDownloadTask).toHaveBeenCalledExactlyOnceWith('video-action')
    expect(onCancelTask).toHaveBeenCalledExactlyOnceWith('video-action')
    expect(onDeleteTask).toHaveBeenCalledExactlyOnceWith('video-action')
    expect(onDownloadImageArtifact).toHaveBeenCalledExactlyOnceWith('artifact-action')
    expect(onDeleteImageTask).toHaveBeenCalledExactlyOnceWith('image-action')
    expect(onToast).toHaveBeenCalledExactlyOnceWith('Image saved.', undefined, 'success')
  })
})

describe('TaskHistoryView image action controller', () => {
  it('uses exact task/artifact IDs and pathless success, cancel, and generic error feedback', async () => {
    expect(createImageActionController).toBeTypeOf('function')
    if (createImageActionController === undefined) return

    const onCancelImageTask = vi.fn(async () => undefined)
    const onDeleteImageTask = vi.fn(async () => undefined)
    const onDownloadImageArtifact = vi.fn(async (artifactId: string) => ({
      cancelled: artifactId === 'artifact-cancelled',
    }))
    const onToast = vi.fn()
    const onError = vi.fn()
    const controller = createImageActionController({
      language: 'en',
      onCancelImageTask,
      onDeleteImageTask,
      onDownloadImageArtifact,
      onToast,
      onError,
    })

    await controller.cancel('image-task-cancel')
    await controller.delete('image-task-delete')
    await controller.download('artifact-success')
    await controller.download('artifact-cancelled')

    expect(onCancelImageTask).toHaveBeenCalledExactlyOnceWith('image-task-cancel')
    expect(onDeleteImageTask).toHaveBeenCalledExactlyOnceWith('image-task-delete')
    expect(onToast.mock.calls).toEqual([['Image saved.', undefined, 'success'], ['Image save cancelled.', undefined, 'info']])

    onDownloadImageArtifact.mockRejectedValueOnce(new Error('PRIVATE_DOWNLOAD_PATH'))
    onCancelImageTask.mockRejectedValueOnce(new Error('PRIVATE_CANCEL_CAUSE'))
    onDeleteImageTask.mockRejectedValueOnce(new Error('PRIVATE_DELETE_CAUSE'))
    await controller.download('artifact-error')
    await controller.cancel('image-task-cancel-error')
    await controller.delete('image-task-delete-error')

    expect(onError.mock.calls).toEqual([['Image download failed.'], ['Operation failed.'], ['Operation failed.']])
    expect(JSON.stringify(onToast.mock.calls)).not.toMatch(/PRIVATE_|filePath|destinationPath/u)
    expect(JSON.stringify(onError.mock.calls)).not.toMatch(/PRIVATE_|filePath|destinationPath/u)
  })
})
