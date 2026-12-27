import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { createAcceptedGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import { createImageTask, markImageTaskRunning, markImageTaskSucceeded, type ImageArtifact } from '@hoodmagic/image-core'
import { createDefaultVideoToolData, createWorkspaceItem } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { WorkflowRepository } from '../../workflows/workflowRepository'

const time = '2026-01-02T03:04:05.000Z'

async function imageCandidate(profile: string, taskId: string, outputIndex: number): Promise<ImageArtifact> {
  const id = `${taskId}-${outputIndex}`
  const filePath = join(profile, `${id}.png`)
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: outputIndex ? 'red' : 'blue' } }).png().toBuffer()
  await writeFile(filePath, bytes)
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  return { id, taskId, outputId: id, outputIndex, filePath, fileUrl: pathToFileURL(filePath).href,
    mimeType: 'image/png', sizeBytes: bytes.length, source: 'provider_base64', contentHash,
    contentIdentity: `sha256:${contentHash}`, promotions: [], createdAt: time }
}

/** Old shared profile, not two already isolated databases. Never opens an application profile. */
export async function createLegacyProjectFixture() {
  const base = fileURLToPath(new URL('../../../../../../tmp/project-canvas/', import.meta.url))
  await mkdir(base, { recursive: true })
  const profile = await mkdtemp(join(base, 'legacy-'))
  const databasePath = join(profile, 'generation.sqlite')
  const store = new SqliteGenerationRepository(databasePath)
  try {
    let data = createDefaultVideoToolData()
    const projects = new CreativeProjectService(store, {
      read: async () => data, transact: async update => (data = await update(data)),
    })
    const workflows = new WorkflowRepository({ dataDirectory: profile })
    const book = async (commandId: string) => (await store.workbench({ type: 'createStoryboardBook',
      input: { commandId, title: '同名分镜' } })).book.bookId
    const sharedBook = await book('shared')
    const independentBook = await book('independent')
    async function project(key: 'a' | 'b') {
      const { projectId, sessionId } = await projects.createProject({ operationId: key, title: '同名工程', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      const task = async (kind: 'canvas' | 'chat', suffix: string) => (await projects.createTask({ operationId: `${key}-${suffix}`,
        kind, title: '同名任务', projectId, sessionId }) as { workspaceItemId: string }).workspaceItemId
      async function board(index: number) {
        const id = await task('canvas', `board-${index}`)
        const ownerId = index ? `legacy-owner-${key}` : id
        if (index) data.workspaceItems = data.workspaceItems.map(item => item.id === id && item.kind === 'canvas' ? { ...item, workflowOwnerId: ownerId } : item)
        const initial = await workflows.getPrimaryWorkflow(ownerId, createCanvasPrimaryWorkflow)
        const graph = await workflows.saveWorkflow({ expectedRevision: initial.revision, workflow: { ...initial, nodes: [
          { id: 'same-node', type: 'video_generation', position: { x: 0, y: 0 }, data: {
            label: 'Video', requiredCapability: 'text-to-video', prompt: `private-${key}`, modelConfigId: 'offline-model', generationMode: index ? 'extend' : 'first_last_frame',
            resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false,
          } },
          ...(key === 'a' ? [{ id: 'book', type: 'storyboard_source' as const, position: { x: 0, y: 320 },
            data: { bookId: sharedBook, rowScope: { kind: 'all' as const } } }] : []),
        ] } })
        return { id, graph }
      }
      return { projectId, sessionId, main: await board(0), ...(key === 'a' ? { other: await board(1) } : {}), chat: await task('chat', 'chat') }
    }
    const a = await project('a'), b = await project('b')
    const independent = createWorkspaceItem(data, { kind: 'chat', title: '同名任务' }, { id: 'independent-chat', createdAt: time })
    data = independent.data
    const text = new ChatTextService({ store, chatExists: async id => data.workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
    await text.write({ workspaceItemId: a.chat, operationId: 'message', role: 'user', text: 'private-a-message', expectedRevision: 0 })
    await text.saveDraft({ workspaceItemId: a.chat, operationId: 'draft', text: 'private-a-draft', expectedRevision: 0, modelConfigId: null })
    const image = createImageTask({ origin: { kind: 'chat', workspaceItemId: a.chat }, prompt: 'private-a-image',
      providerProfileId: 'offline', modelConfigId: 'offline', upstreamModel: 'offline', configurationFingerprint: 'offline',
      size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 2 }, { taskId: 'image-a' })
    data.imageArtifacts = await Promise.all([0, 1].map(index => imageCandidate(profile, image.id, index)))
    data.imageTasks = [markImageTaskSucceeded(markImageTaskRunning(image), { artifactIds: data.imageArtifacts.map(item => item.id), outputCount: 2 })]
    data.tasks = [{ id: 'old-video', conversationId: independent.item.id, provider: 'hoodmagic', model: 'offline',
      mode: 'avatar', status: 'unknown', createdAt: time, updatedAt: time }]
    for (const [index, owner] of [a, b].entries()) {
      const workflowId = owner.main.graph.id, nodeId = 'same-node'
      const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: `command-${index}`, workflowId, nodeId,
        owner: { kind: 'canvas', workspaceItemId: owner.main.id, workflowId, nodeId }, mediaKind: 'video',
        inputSnapshot: { prompt: `private-run-${index}` }, configurationSnapshot: { generationMode: 'first_last_frame' },
        expectedNodeRevision: 1, submittedBy: 'user' }, 1, { clock: { now: () => time }, ids: { nextId: () => `run-${index}` } })
      const pending: GenerationRun = index ? { ...run, status: 'submission_unknown' } : { ...run, status: 'running',
        providerBinding: { provider: 'offline', accountScope: 'local-only', providerTaskId: 'remote-only', boundAt: time } }
      await store.transact(workflowId, unit => unit.insertRun(pending))
    }
    return { profile, databasePath, data, a, b, sharedBook, independentBook, independentChat: independent.item.id }
  } finally {
    await store.close()
  }
}
