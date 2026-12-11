import { libraryRecord } from '../../../shared/workbench/libraryValidation'

export type CanvasSelectedImagePin = Readonly<{
  mode: 'pinned'; sourceNodeId: string; runId: string; artifactId: string; contentIdentity: string
}>
type FirstFramePin = Readonly<{workflowId: string; graphRevision: number; pin: CanvasSelectedImagePin}>

const record = (value: unknown) => libraryRecord(value) ? value : undefined
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const keys = (o: Record<string, unknown>, names: string[]) => Object.keys(o).length === names.length && names.every(key => Object.hasOwn(o, key))

/** Positive recognition, not a generic bypass for generation references. Any
 * extra use of the candidate IDs or hash remains under the normal run ACL. */
export function exactSelectedFirstFramePin(input: Readonly<Record<string, unknown>>): FirstFramePin | undefined {
  if (!nonempty(input.workflowId) || typeof input.expectedGraphRevision !== 'number' || !Number.isSafeInteger(input.expectedGraphRevision) || input.expectedGraphRevision < 0 || !Array.isArray(input.operations) || input.operations.length !== 2) return
  const [add, connect] = input.operations.map(record)
  if (add?.type !== 'add_nodes' || connect?.type !== 'connect_edges' || !Array.isArray(add.nodes) || !Array.isArray(connect.edges)) return
  const nodes = add.nodes.map(record), edges = connect.edges.map(record)
  if (nodes.some(node => !node || !nonempty(node.id)) || edges.some(edge => !edge || !nonempty(edge.id))) return
  if (new Set(nodes.map(node => node?.id)).size !== nodes.length || new Set(edges.map(edge => edge?.id)).size !== edges.length) return
  const videos = nodes.filter(node => node?.type === 'video_generation')
  const video = videos.length === 1 ? videos[0] : undefined
  const data = record(video?.data), frames = record(data?.frameInputs)
  if (!video || data?.generationMode !== 'first_frame' || frames?.version !== 1 || !Array.isArray(frames.slots) || frames.slots.length !== 1) return
  const slot = record(frames.slots[0]), slotSource = record(slot?.source)
  if (!slot || slot.role !== 'first_frame' || !keys(slot, ['role','edgeId','sourceNodeId','source','contentIdentity']) || !slotSource || slotSource.kind !== 'generation_artifact' || !keys(slotSource, ['kind','runId','artifactId'])) return
  const { sourceNodeId, contentIdentity } = slot, { runId, artifactId } = slotSource
  if (!nonempty(sourceNodeId) || !nonempty(runId) || !nonempty(artifactId) || !nonempty(contentIdentity) || !/^sha256:[a-f0-9]{64}$/u.test(contentIdentity) ||
      nodes.some(node => node?.id === sourceNodeId) || new Set([sourceNodeId,runId,artifactId,contentIdentity]).size !== 4) return
  const edge = edges.find(edge => edge?.id === slot.edgeId), pin = record(edge?.binding)
  if (!edge || edge.sourceNodeId !== sourceNodeId || edge.sourceHandle !== 'image' || edge.targetNodeId !== video.id || edge.targetHandle !== 'referenceImages' || edge.inputRole !== 'first_frame' ||
      !pin || !keys(pin, ['mode','sourceNodeId','runId','artifactId','contentIdentity']) || pin.mode !== 'pinned' || pin.sourceNodeId !== sourceNodeId ||
      pin.runId !== runId || pin.artifactId !== artifactId || pin.contentIdentity !== contentIdentity) return
  if (edges.some(other => other !== edge && (other?.sourceNodeId === sourceNodeId || other?.targetNodeId === sourceNodeId || other?.inputRole === 'first_frame' ||
      other?.targetNodeId === video.id && other?.targetHandle !== 'prompt'))) return
  // The two identified consumers are the only places the pin may appear.
  const stack: unknown[] = [input]
  while (stack.length) {
    const value = stack.pop()
    if (Array.isArray(value)) {
      if (value.some(item => item === runId || item === artifactId || item === contentIdentity)) return
      for (const item of value) stack.push(item)
      continue
    }
    const o = record(value)
    if (!o) continue
    for (const [key, child] of Object.entries(o)) {
      if (['runId','sourceRunId','artifactId','contentIdentity'].includes(key) || child === runId || child === artifactId || child === contentIdentity) {
        if (!((o === pin || o === slotSource) && (key === 'runId' || key === 'artifactId') ||
          (o === pin || o === slot) && key === 'contentIdentity')) return
      }
      if (child && typeof child === 'object') stack.push(child)
    }
  }
  return {workflowId: input.workflowId, graphRevision: input.expectedGraphRevision, pin: {mode:'pinned',sourceNodeId,runId,artifactId,contentIdentity}}
}
