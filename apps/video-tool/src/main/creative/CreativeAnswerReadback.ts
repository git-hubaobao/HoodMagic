import type { WorkflowNode } from '@hoodmagic/video-core'
import type { CreativeArtifactRef } from '../../shared/creative/artifacts'
import type { CreativeObjectRef, CreativeToolScope } from '../../shared/creative/tools'
import type { AnimationService } from '../animation/AnimationService'
import type { CreativeProjectService } from './CreativeProjectService'
import { safeCreativeArtifactRefs } from './CreativeTurnArtifacts'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'

const MAX_TARGETS = 16
const MAX_ITEM_BYTES = 8_192
const MAX_RESULT_BYTES = 24_576
const MAX_TEXT_LENGTH = 2_000

type CurrentContent = Readonly<Record<string, unknown>>
type CurrentTarget = Readonly<{ revision: number; content: CurrentContent }>
type ReadbackItem = Readonly<{ ref: CreativeArtifactRef }> & (
  | Readonly<{ status: 'current'; revision: number; content: CurrentContent }>
  | Readonly<{ status: 'unavailable' | 'unsupported' }>
)

export type CreativeAnswerReadback = Readonly<{
  status: 'ok' | 'source_unavailable'
  items: readonly ReadbackItem[]
  truncated: boolean
}>

type ReadbackInput = Readonly<{
  projectId: string
  sessionId: string
  sourceTurnId: string
  refs: readonly CreativeArtifactRef[]
}>

type ReadbackDependencies = Readonly<{
  projects: Pick<CreativeProjectService, 'get'>
  ports: Pick<CreativeBusinessPorts, 'getWorkflow' | 'getChatTextMessage' | 'getStoryboardBook' | 'getDirectorScene'>
  animation?: Pick<AnimationService, 'get'>
  /** Existing Main object authorization. Denial rejects the promise. */
  authorizeRead(scope: CreativeToolScope, ref: CreativeObjectRef): Promise<void>
}>

const targetKey = (ref: CreativeArtifactRef): string => JSON.stringify([
  ref.kind, ref.id, 'parentId' in ref ? ref.parentId ?? null : null,
])
const receiptKey = (ref: CreativeArtifactRef): string => JSON.stringify([targetKey(ref), ref.revision ?? null])
const size = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

function projection() {
  let truncated = false
  return {
    get truncated() { return truncated },
    text(text: string | undefined): string | undefined {
      if (text === undefined || text.length <= MAX_TEXT_LENGTH) return text
      truncated = true
      return text.slice(0, MAX_TEXT_LENGTH).replace(/[\uD800-\uDBFF]$/u, '')
    },
    take<T>(items: readonly T[], limit: number): readonly T[] {
      if (items.length > limit) truncated = true
      return items.slice(0, limit)
    },
  }
}

type Projection = ReturnType<typeof projection>

function canvasNode(node: WorkflowNode, p: Projection): CurrentContent {
  switch (node.type) {
    case 'text_generation':
      return { type: node.type, label: p.text(node.data.label), documentText: p.text(node.data.documentText ?? '') }
    case 'prompt':
      return { type: node.type, label: p.text(node.data.label), text: p.text(node.data.text) }
    case 'image_asset':
    case 'video_asset':
    case 'audio_asset':
      return { type: node.type, name: p.text(node.data.name), assetId: p.text(node.data.assetId), placeholder: node.data.placeholder === true }
    case 'video_generation':
      return {
        type: node.type, label: p.text(node.data.label), prompt: p.text(node.data.prompt),
        duration: node.data.duration, generationMode: node.data.generationMode,
        frameInputs: p.take(node.data.frameInputs?.slots ?? [], 2).map(({ role, sourceNodeId, source }) => ({
          role, sourceNodeId: p.text(sourceNodeId),
          source: source.kind === 'asset' ? { kind: source.kind, assetId: p.text(source.assetId) }
            : source.kind === 'generation_artifact' ? { kind: source.kind, runId: p.text(source.runId), artifactId: p.text(source.artifactId) }
              : { kind: source.kind, snapshotId: p.text(source.snapshotId), outputId: p.text(source.outputId) },
        })),
      }
    case 'image_generation':
    case 'audio_generation':
      return { type: node.type, label: p.text(node.data.label), prompt: p.text(node.data.prompt) }
    default:
      return { type: node.type }
  }
}

/** Select the authorised native reader. Unsupported kinds do not fall back to any other identity or port. */
function reader(d: ReadbackDependencies, scope: CreativeToolScope, ref: CreativeArtifactRef): ((p: Projection) => Promise<CurrentTarget | undefined>) | undefined {
  switch (ref.kind) {
    case 'document':
      return async p => {
        const doc = await d.projects.get<{ title: string; text: string }>('document', ref.id)
        if (doc?.kind !== 'document' || doc.id !== ref.id || doc.projectId !== scope.projectId) return
        return { revision: doc.revision, content: { title: p.text(doc.value.title), text: p.text(doc.value.text) } }
      }
    case 'workflow':
    case 'canvas_node': {
      const getWorkflow = d.ports.getWorkflow
      if (!getWorkflow) return
      return async p => {
        const workflowId = ref.kind === 'workflow' ? ref.id : ref.parentId
        if (!workflowId) return
        const workflow = await getWorkflow(workflowId)
        if (workflow?.id !== workflowId) return
        if (ref.kind === 'workflow') {
          return { revision: workflow.revision, content: { name: p.text(workflow.name), nodeCount: workflow.nodes.length, edgeCount: workflow.edges.length } }
        }
        const node = workflow.nodes.find(node => node.id === ref.id)
        if (node) return { revision: workflow.revision, content: canvasNode(node, p) }
      }
    }
    case 'chat_message': {
      const getMessage = d.ports.getChatTextMessage
      if (!getMessage) return
      return async p => {
        if (!ref.parentId) return
        const message = await getMessage({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (message?.id !== ref.id || message.workspaceItemId !== ref.parentId || message.deletedAt) return
        return { revision: message.revision, content: { role: message.role, text: p.text(message.text) } }
      }
    }
    case 'storyboard': {
      const getBook = d.ports.getStoryboardBook
      if (!getBook) return
      return async p => {
        const { book, columns, rows, cells } = await getBook(ref.id)
        if (book.bookId !== ref.id || book.deletedAt) return
        const activeRows = rows.filter(row => row.bookId === ref.id && !row.deletedAt)
        const activeColumns = new Map(columns.filter(column => column.bookId === ref.id && !column.deletedAt).map(column => [column.columnId, column]))
        return { revision: book.revision, content: {
          title: p.text(book.title), rowCount: activeRows.length,
          rows: p.take(activeRows, 8).map(row => ({
            rowId: p.text(row.rowId), shotNumber: p.text(row.shotNumber), title: p.text(row.title),
            cells: p.take(cells.filter(cell => cell.bookId === ref.id && cell.rowId === row.rowId && activeColumns.has(cell.columnId) && (cell.value.kind === 'text' || cell.value.kind === 'motion')), 8)
              .flatMap(cell => cell.value.kind === 'text' || cell.value.kind === 'motion' ? [{
                cellId: p.text(cell.cellId), columnId: p.text(cell.columnId), columnTitle: p.text(activeColumns.get(cell.columnId)?.title),
                kind: cell.value.kind, text: p.text(cell.value.text),
              }] : []),
          })),
        } }
      }
    }
    case 'director_scene': {
      const getScene = d.ports.getDirectorScene
      if (!getScene) return
      return async p => {
        const scene = await getScene(ref.id)
        if (scene?.id !== ref.id || scene.deletedAt) return
        const { title, activeShotId, shots, cameras, objects, timeline } = scene.content
        return { revision: scene.revision, content: {
          title: p.text(title), activeShotId: p.text(activeShotId), fps: timeline.fps, objectCount: objects.length,
          shots: p.take(shots, 8).map(shot => {
            const camera = cameras.find(camera => camera.id === shot.cameraId)
            return {
              id: p.text(shot.id), name: p.text(shot.name), cameraId: p.text(shot.cameraId),
              firstFrame: shot.firstFrame, lastFrame: shot.lastFrame,
              keyframes: camera && p.take(camera.keyframes, 8).map(key => ({
                frame: key.frame, position: key.position, target: key.target,
                quaternion: key.quaternion, focalLengthMm: key.focalLengthMm, aspectRatio: key.aspectRatio,
              })),
            }
          }),
        } }
      }
    }
    case 'animation': {
      const animation = d.animation
      if (!animation) return
      return async p => {
        const doc = await animation.get(ref.id)
        if (doc?.id !== ref.id || doc.deletedAt) return
        const { title, fps, frameCount, layers, audio } = doc.content
        return { revision: doc.revision, content: {
          title: p.text(title), fps, frameCount,
          layers: p.take(layers, 8).map(layer => ({
            id: p.text(layer.id), name: p.text(layer.name), kind: layer.kind, startFrame: layer.startFrame, endFrame: layer.endFrame,
            text: layer.kind === 'text' ? p.text(layer.text) : undefined,
            opacityKeys: p.take(layer.keyframes.opacity ?? [], 12).map(key => ({ frame: key.frame, value: key.value, easing: key.easing })),
          })),
          audio: p.take(audio, 8).map(track => ({ id: p.text(track.id), startFrame: track.startFrame, durationFrames: track.durationFrames })),
        } }
      }
    }
  }
}

/** Current authorised saved content for the completed source turn's exact receipt identities. */
export async function readCreativeAnswerResults(input: ReadbackInput, d: ReadbackDependencies): Promise<CreativeAnswerReadback> {
  const unavailable: CreativeAnswerReadback = { status: 'source_unavailable', items: [], truncated: false }
  let turn
  try {
    turn = await d.projects.get('operation', input.sourceTurnId)
  } catch {
    return unavailable
  }
  if (turn?.kind !== 'operation' || turn.id !== input.sourceTurnId || turn.projectId !== input.projectId || turn.value.sessionId !== input.sessionId
      || typeof turn.value.inputId !== 'string' || !turn.value.inputId || turn.value.phase !== 'completed') return unavailable

  const stored = new Set(safeCreativeArtifactRefs(Array.isArray(turn.value.artifactRefs) ? turn.value.artifactRefs : []).map(receiptKey))
  const targets = new Map<string, CreativeArtifactRef>()
  for (const ref of safeCreativeArtifactRefs(input.refs)) {
    if (!stored.has(receiptKey(ref))) continue
    const key = targetKey(ref)
    const previous = targets.get(key)
    if (!previous || (ref.revision ?? -1) > (previous.revision ?? -1)) targets.set(key, ref)
  }

  const scope = { projectId: input.projectId, sessionId: input.sessionId, operationId: input.sourceTurnId }
  const bounded = projection()
  const result = { status: 'ok' as const, items: [] as ReadbackItem[], truncated: false }
  for (const ref of bounded.take([...targets.values()], MAX_TARGETS)) {
    const read = reader(d, scope, ref)
    let item: ReadbackItem = { ref, status: read ? 'unavailable' : 'unsupported' }
    if (read) {
      try {
        // Historical receipt revisions do not pin authorization or the native read to an old version.
        const target: CreativeObjectRef = ref.kind === 'document' ? { kind: 'task', id: ref.id }
          : { kind: ref.kind, id: ref.id, ...(ref.parentId ? { parentId: ref.parentId } : {}) }
        await d.authorizeRead(scope, target)
        const projected = await read(bounded)
        if (projected && Number.isSafeInteger(projected.revision) && projected.revision >= (ref.revision ?? 0)) {
          const current = { ref, status: 'current' as const, ...projected }
          if (size(current) <= MAX_ITEM_BYTES) item = current
          else {
            // Keep the verified revision and make the omitted content explicit.
            item = { ref, status: 'current', revision: current.revision, content: { omitted: true } }
            result.truncated = true
          }
        }
      } catch {
        // Do not expose raw repository or authorization errors to the rewrite model.
      }
    }
    if (size({ ...result, items: [...result.items, item] }) > MAX_RESULT_BYTES - 1) {
      result.truncated = true
      break
    }
    result.items.push(item)
  }
  return { ...result, truncated: result.truncated || bounded.truncated }
}
