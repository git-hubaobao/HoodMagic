import {
  parseWorkflowMaterialMentions,
  visitWorkflowNodeReferences,
  type WorkflowDocument,
} from '@hoodmagic/video-core'

type RejectedReference = Readonly<{ edgeId?: string; nodeId?: string; field?: string }>
type Value = Record<string, unknown>
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const object = (value: unknown): Value | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Value) : undefined

function correctRejectedFrameField(
  base: WorkflowDocument,
  attempted: WorkflowDocument,
  live: WorkflowDocument,
  rejection: RejectedReference,
): WorkflowDocument | undefined {
  if (!rejection.nodeId || !rejection.field) return undefined
  const prefix = `nodes.${rejection.nodeId}.`
  if (!rejection.field.startsWith(prefix)) return undefined
  const path = rejection.field.slice(prefix.length).split('.')
  if (
    !/^data\.(?:videoOperationDrafts\.(?:normal|edit|extend)\.)?frameInputs(?:\.slots\.(?:first_frame|last_frame))?$/.test(
      path.join('.'),
    )
  )
    return undefined
  const corrected = structuredClone(live)
  const beforeNode = base.nodes.find((node) => node.id === rejection.nodeId)
  const submittedNode = attempted.nodes.find((node) => node.id === rejection.nodeId)
  const node = corrected.nodes.find((node) => node.id === rejection.nodeId)
  if (!node || !submittedNode || node.type !== 'video_generation' || submittedNode.type !== node.type) return undefined
  const frameIndex = path.indexOf('frameInputs')
  const readParent = (value: unknown) =>
    path.slice(0, frameIndex).reduce<unknown>((parent, key) => object(parent)?.[key], value)
  const before = object(readParent(beforeNode)),
    submitted = object(readParent(submittedNode)),
    value = object(readParent(node))
  if (!submitted || !value) return undefined
  const role = path[frameIndex + 2]
  if (!role) {
    if (same(before?.frameInputs, submitted.frameInputs) || !same(value.frameInputs, submitted.frameInputs))
      return undefined
    if (before && Object.hasOwn(before, 'frameInputs')) value.frameInputs = structuredClone(before.frameInputs)
    else delete value.frameInputs
    return corrected
  }
  const previousSlots = object(before?.frameInputs)?.slots,
    submittedSlots = object(submitted.frameInputs)?.slots,
    slots = object(value.frameInputs)?.slots
  if (!Array.isArray(slots) || !Array.isArray(submittedSlots)) return undefined
  const oldSlot = Array.isArray(previousSlots) ? previousSlots.find((slot) => object(slot)?.role === role) : undefined
  const submittedSlot = submittedSlots.find((slot) => object(slot)?.role === role)
  const currentSlot = slots.find((slot) => object(slot)?.role === role)
  if (same(oldSlot, submittedSlot) || !same(currentSlot, submittedSlot)) return undefined
  object(value.frameInputs)!.slots = slots.flatMap((slot) =>
    object(slot)?.role === role ? (oldSlot ? [structuredClone(oldSlot)] : []) : [slot],
  )
  return corrected
}

/** Three-way correction of the rejected input, not a replacement of the live graph. */
export function correctRejectedCanvasReference(
  base: WorkflowDocument,
  attempted: WorkflowDocument,
  live: WorkflowDocument,
  rejectedReference: string | RejectedReference,
): WorkflowDocument | undefined {
  if (base.id !== attempted.id || live.id !== base.id) return undefined
  const rejection = typeof rejectedReference === 'string' ? { edgeId: rejectedReference } : rejectedReference
  const edgeId = rejection.edgeId
  if (!edgeId) return correctRejectedFrameField(base, attempted, live, rejection)
  const rejected = attempted.edges.find((edge) => edge.id === edgeId)
  const current = live.edges.find((edge) => edge.id === edgeId)
  if (!rejected || !current) return correctRejectedFrameField(base, attempted, live, rejection)
  if (!same(current, rejected)) return undefined
  const corrected = structuredClone(live)
  let changed = false
  const restoreField = (before: Value | undefined, submitted: Value, value: Value, key: string) => {
    if (!same(submitted[key], before?.[key]) && same(value[key], submitted[key])) {
      if (before && Object.hasOwn(before, key)) value[key] = structuredClone(before[key])
      else delete value[key]
      changed = true
    }
  }
  const correctData = (before: Value | undefined, submitted: Value, value: Value) => {
    const frames = object(value.frameInputs),
      submittedFrames = object(submitted.frameInputs),
      beforeFrames = object(before?.frameInputs)
    if (Array.isArray(frames?.slots) && Array.isArray(submittedFrames?.slots)) {
      const submittedSlots = submittedFrames.slots
      const oldSlots = Array.isArray(beforeFrames?.slots) ? beforeFrames.slots : []
      frames.slots = frames.slots.flatMap((slot) => {
        const item = object(slot),
          submittedSlot = submittedSlots.find((candidate: unknown) => object(candidate)?.role === item?.role)
        if (item?.edgeId !== edgeId || !same(slot, submittedSlot)) return [slot]
        const previousSlot = oldSlots.find((candidate) => object(candidate)?.role === item.role)
        if (same(slot, previousSlot)) return [slot]
        changed = true
        return previousSlot ? [structuredClone(previousSlot)] : []
      })
    }
    for (const key of ['prompt', 'generationPrompt']) {
      if (typeof value[key] !== 'string' || typeof submitted[key] !== 'string') continue
      const binding = `edge:${edgeId}`
      const beforeParts = parseWorkflowMaterialMentions(typeof before?.[key] === 'string' ? before[key] : '')
      const submittedParts = parseWorkflowMaterialMentions(submitted[key])
      const introduced =
        submittedParts.filter((part) => part.type === 'material' && part.bindingId === binding).length -
        beforeParts.filter((part) => part.type === 'material' && part.bindingId === binding).length
      if (introduced <= 0) continue
      let remaining = introduced
      const nextPrompt = parseWorkflowMaterialMentions(value[key])
        .map((part) => {
          if (part.type === 'material' && part.bindingId === binding && remaining > 0) {
            remaining--
            changed = true
            return ''
          }
          return part.type === 'text' ? part.text : part.marker
        })
        .join('')
      value[key] = nextPrompt
    }
    const editor = object(submitted.imageEditorSource)
    if (editor?.edgeId === edgeId)
      for (const key of ['imageEditorSource', 'invocationInputs']) restoreField(before, submitted, value, key)
    if (submitted.primarySourceNodeId === rejected.sourceNodeId) {
      // A source failure can restore an annotation snapshot only as a whole.
      // Preserve later authored text instead of coupling it to an older image.
      const promptFields = ['prompt', 'annotationPrompt', 'annotationDocument']
      const changedSnapshot = promptFields.some((key) => !same(submitted[key], before?.[key]))
      const snapshotStillCurrent = promptFields.every((key) => same(value[key], submitted[key]))
      if (!changedSnapshot || snapshotStillCurrent)
        for (const key of ['primarySourceNodeId', 'primarySource', 'sourceAsset', 'editRange', ...promptFields])
          restoreField(before, submitted, value, key)
    }
    const drafts = object(value.videoOperationDrafts),
      submittedDrafts = object(submitted.videoOperationDrafts),
      beforeDrafts = object(before?.videoOperationDrafts)
    if (drafts && submittedDrafts)
      for (const mode of Object.keys(drafts)) {
        const draft = object(drafts[mode]),
          submittedDraft = object(submittedDrafts[mode])
        if (draft && submittedDraft) correctData(object(beforeDrafts?.[mode]), submittedDraft, draft)
      }
  }
  for (const node of corrected.nodes) {
    if (node.id !== rejected.targetNodeId) continue
    const submitted = attempted.nodes.find((item) => item.id === node.id),
      before = base.nodes.find((item) => item.id === node.id)
    if (!submitted || node.type !== submitted.type) continue
    correctData(object(before?.data), submitted.data as Value, node.data as Value)
  }
  let referenced = false
  for (const node of corrected.nodes)
    visitWorkflowNodeReferences(node, (reference) => {
      if (reference.kind === 'edge' && reference.id === edgeId) referenced = true
    })
  const previous = base.edges.find((edge) => edge.id === edgeId)
  if (!referenced && !same(previous, current)) {
    corrected.edges = corrected.edges.flatMap((edge) =>
      edge.id === edgeId ? (previous ? [structuredClone(previous)] : []) : [edge],
    )
    changed = true
  }
  return changed ? corrected : undefined
}
