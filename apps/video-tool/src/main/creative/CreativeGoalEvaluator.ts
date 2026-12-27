import { creativeFingerprint } from './CreativeStore'
import { randomUUID } from 'node:crypto'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { GoalAdoptionSnapshot, GoalConditionResult, GoalContract, GoalDeliverySnapshot, GoalEvaluation, GoalNativeReader, GoalNativeRef, GoalNativeSnapshot, GoalObservationSnapshot, GoalOriginal, GoalReadContext, GoalRequirement, GoalSlotBinding } from './CreativeGoalTypes'

const same = (a: unknown, b: unknown) => a === undefined || b === undefined ? a === b : creativeFingerprint(a) === creativeFingerprint(b)
const identity = (ref: GoalNativeRef) => `${ref.kind}:${ref.parentId ?? ''}:${ref.id}`
const exactRef = (a: GoalNativeRef, b: GoalNativeRef) => identity(a) === identity(b) && (b.revision === undefined || a.revision === b.revision)
const safeHash = (s: string) => /^[a-f0-9]{64}$/u.test(s)
const originalValid = (o: GoalOriginal) => !!o.id && safeHash(o.sha256) && Number.isSafeInteger(o.sizeBytes) && o.sizeBytes > 0
const samplesMatch = (o: GoalObservationSnapshot, requested: readonly number[] | undefined) => {
  if (o.frameRequestProofUnavailable) return false
  if (o.actualFrameTimesMs.length !== o.contentHashes.length || !o.actualFrameTimesMs.every(time => Number.isFinite(time) && time >= 0 && time <= 86400000)) return false
  // The native extractor establishes actual times. Main can additionally
  // prove the exact ordered request -> frame mapping from the original
  // receipt. Never use a tolerance or label the request as an actual time.
  const times = o.requestedFrameTimesMs ?? o.actualFrameTimesMs
  return times.length === o.actualFrameTimesMs.length && times.every(time => Number.isFinite(time) && time >= 0 && time <= 86400000) && same(times, requested)
}
type Read = Readonly<{ key: string; token: string }>
class GoalReadError extends Error { constructor(readonly code: string) { super(code) } }
const fail = (code: string): never => { throw new GoalReadError(code) }

/** Pure finite predicates over exact saved native DTOs. No keyword classification,
 * arbitrary path evaluator, model done flag or "any substantive" shortcut. */
export async function evaluateCreativeGoal(input: {
  contract?: GoalContract; replyEnded: boolean; reader: GoalNativeReader
  /** Main reads this only from the persisted worker assignment. Root callers
   * MUST omit it; evaluateRoot in CreativeGoalContracts enforces that. */
  requirementIds?: readonly string[]
}): Promise<GoalEvaluation> {
  const { contract: c, replyEnded } = input
  if (!c || c.status !== 'confirmed' || !(c.version === 1 && c.confirmation || c.version === 2 && c.admission?.kind === 'policy_admitted')) return { goal: 'unresolved', status: 'Blocked', replyEnded, complete: false, conditions: [], code: 'goal_confirmation_required' }
  const goalRef = { rootTurnId: c.rootTurnId, hash: c.hash, generation: c.generation }
  if (c.proposal.intent === 'discussion') return { goal: 'discussion', status: replyEnded ? 'Passed' : 'Blocked', replyEnded, complete: replyEnded, conditions: [], code: replyEnded ? 'explicit_discussion_complete' : 'reply_not_ended', goalRef }
  const selected = input.requirementIds === undefined ? c.proposal.requirements : c.proposal.requirements.filter(r => input.requirementIds!.includes(r.id))
  if (!selected.length || input.requirementIds && (new Set(input.requirementIds).size !== input.requirementIds.length || selected.length !== input.requirementIds.length)) return { goal: 'native', status: 'Blocked', replyEnded, complete: false, conditions: [], code: 'goal_assignment_invalid', goalRef }
  const context: GoalReadContext = { projectId: c.projectId, sessionId: c.sessionId, rootTurnId: c.rootTurnId, hash: c.hash, assessmentId: randomUUID() }
  const reads = new Map<string, Read>(), native = new Map<string, Promise<GoalNativeSnapshot>>(), deliveries = new Map<string, Promise<GoalDeliverySnapshot>>()
  const record = (key: string, token: string) => {
    if (!token || reads.has(key) && reads.get(key)!.token !== token) fail('native_version_changed_during_read')
    reads.set(key, { key, token })
  }
  const binding = (slot: string): GoalSlotBinding => c.bindings[slot] ?? fail(`goal_slot_unbound:${slot}`)
  const snapshot = (slot: string) => {
    const bound = binding(slot), key = `native:${identity(bound.ref)}`
    if (!native.has(key)) native.set(key, input.reader.read(context, bound.ref).then(s => {
      if (identity(s.ref) !== identity(bound.ref)) fail('native_identity_mismatch')
      record(key, s.token); return s
    }))
    return native.get(key)!
  }
  const delivery = (slot: string) => {
    const bound = binding(slot)
    if (!bound.sourceOperationId) fail('goal_source_operation_unbound')
    const key = `delivery:${bound.sourceOperationId}`
    if (!deliveries.has(key)) deliveries.set(key, input.reader.delivery(context, bound).then(s => {
      if (s.sourceOperationId !== bound.sourceOperationId || !exactRef(s.sourceRef, bound.ref)) fail('delivery_identity_mismatch')
      record(key, s.token); return s
    }))
    return deliveries.get(key)!
  }
  const originals = (s: GoalDeliverySnapshot): readonly GoalOriginal[] => {
    if (!s.proofs.length) fail('native_proofs_missing')
    if (s.proofs.some(p => p.state === 'outcome_unknown')) fail('native_outcome_unknown')
    if (s.proofs.some(p => p.terminalFailure || p.state === 'unavailable' || p.state === 'cancelled')) fail('native_terminal_failure')
    if (s.proofs.some(p => p.state !== 'completed')) fail('native_not_terminal')
    const list = s.proofs.flatMap(p => p.originals ?? [])
    if (!list.length || list.some(o => !originalValid(o)) || new Set(list.map(o => o.id)).size !== list.length) fail('native_originals_missing_or_invalid')
    return list
  }
  const conditions: GoalConditionResult[] = []
  for (const r of selected) {
    const refs: GoalNativeRef[] = []
    if ('targetSlot' in r && c.bindings[r.targetSlot]) refs.push(c.bindings[r.targetSlot]!.ref)
    if ('sourceSlot' in r && c.bindings[r.sourceSlot]) refs.push(c.bindings[r.sourceSlot]!.ref)
    try {
      let ok = false
      switch (r.kind) {
        case 'canvas_graph': {
          const s = await snapshot(r.targetSlot)
          ok = s.kind === 'canvas' && canvasMatches(s.value, r)
          break
        }
        case 'storyboard_grid': {
          const s = await snapshot(r.targetSlot)
          if (s.kind !== 'storyboard') break
          const d = s.value, rows = d.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey || a.rowId.localeCompare(b.rowId)), columns = d.columns.filter(column => !column.deletedAt)
          ok = !d.book.deletedAt && rows.length === r.rowCount && columns.length === r.columns.length && r.columns.every((wanted, i) => {
            const column = columns[i]!, role = 'role' in column.binding ? column.binding.role : 'parameterKey' in column.binding ? column.binding.parameterKey : undefined
            return column.kind === wanted.kind && column.binding.kind === wanted.bindingKind && (wanted.bindingRole === undefined || wanted.bindingRole === role)
          }) && r.cells.every(wanted => {
            const cell = d.cells.find(cell => cell.rowId === rows[wanted.row]?.rowId && cell.columnId === columns[wanted.column]?.columnId)
            return !!cell && cell.bookId === d.book.bookId && cell.value.kind === wanted.valueKind && (wanted.text === undefined || 'text' in cell.value && cell.value.text === wanted.text) && (!Object.hasOwn(wanted, 'scalar') || cell.value.kind === 'scalar' && same(cell.value.value, wanted.scalar)) && (!wanted.draft || Object.entries(wanted.draft).every(([key, value]) => cell.draft[key as keyof typeof cell.draft] === value))
          })
          break
        }
        case 'director_structure': {
          const s = await snapshot(r.targetSlot)
          if (s.kind !== 'director') break
          const d = s.value.content
          ok = !s.value.deletedAt && d.timeline.fps === r.fps && d.timeline.frameCount === r.frameCount && d.objects.length === r.objects.length && d.cameras.length === r.cameras.length && d.shots.length === r.shots.length && r.objects.every((o, i) => {
            const actual = d.objects[i]!
            return actual.kind === o.kind && actual.visible === o.visible && same(actual.position, o.position) && same(actual.quaternion, o.quaternion) && same(actual.scale, o.scale) && same(actual.positionKeys ?? [], o.positionKeys)
          }) && r.cameras.every((camera, i) => same(d.cameras[i]!.keyframes, camera.keyframes)) && r.shots.every((shot, i) => d.shots[i]!.cameraId === d.cameras[shot.cameraIndex]?.id && d.shots[i]!.firstFrame === shot.firstFrame && d.shots[i]!.lastFrame === shot.lastFrame)
          break
        }
        case 'photocraft_structure': {
          const s = await snapshot(r.targetSlot)
          if (s.kind !== 'photocraft' || s.value.width !== r.width || s.value.height !== r.height) break
          if (r.lastEdit && (s.action !== r.lastEdit || s.value.revision <= (binding(r.targetSlot).ref.revision ?? 0))) break
          // Match the requested subset in saved stack order, consuming each layer at most once.
          let index = 0
          ok = r.layers.every(wanted => {
            while (index < s.value.layers.length) {
              const actual = s.value.layers[index++]!
              if (Object.entries(wanted).every(([key, value]) => key === 'color' && typeof value === 'string'
                ? actual.color?.toLowerCase() === value.toLowerCase()
                : same(actual[key as keyof typeof actual], value))) return true
            }
            return false
          })
          break
        }
        case 'animation_structure': {
          const s = await snapshot(r.targetSlot)
          if (s.kind !== 'animation') break
          const d = s.value.content
          ok = !s.value.deletedAt && d.width === r.width && d.height === r.height && d.fps === r.fps && d.frameCount === r.frameCount && d.layers.length === r.layers.length && d.audio.length === r.audio.length && r.layers.every((wanted, i) => {
            const layer = d.layers[i]!
            return layer.kind === wanted.kind && layer.visible === wanted.visible && layer.startFrame === wanted.startFrame && layer.endFrame === wanted.endFrame && same(layer.transform, wanted.transform) && (wanted.text === undefined || layer.text === wanted.text) && (wanted.assetSha256 === undefined || d.assets.find(a => a.id === layer.assetId)?.sha256 === wanted.assetSha256) && Object.entries(wanted.keyframes).every(([key, frames]) => same(layer.keyframes[key as keyof typeof layer.keyframes] ?? [], frames))
          }) && r.audio.every((wanted, i) => d.audio[i]!.startFrame === wanted.startFrame && d.audio[i]!.durationFrames === wanted.durationFrames && d.audio[i]!.trimStartSeconds === wanted.trimStartSeconds && d.audio[i]!.volume === wanted.volume && d.assets.find(a => a.id === d.audio[i]!.assetId)?.sha256 === wanted.assetSha256)
          break
        }
        case 'text_exact': {
          const s = await snapshot(r.targetSlot); ok = s.kind === 'text' && s.text === r.text; break
        }
        case 'task_terminal': {
          const s = await delivery(r.sourceSlot)
          if (s.nativeStates.some(p => p.state === 'outcome_unknown')) fail('native_outcome_unknown')
          if (s.nativeStates.some(p => p.state === 'failed' || p.state === 'cancelled')) fail('native_terminal_failure')
          if (!s.nativeStates.length || s.nativeStates.some(p => p.state !== 'succeeded')) fail('native_not_terminal')
          ok = true; break
        }
        case 'originals': ok = originals(await delivery(r.sourceSlot)).length === r.count; break
        case 'adopted': {
          const source = await delivery(r.sourceSlot), list = originals(source), original = list[r.candidateIndex]
          if (!original) fail('requested_candidate_unavailable')
          const target = binding(r.targetSlot), key = `adoption:${identity(target.ref)}`, s: GoalAdoptionSnapshot = await input.reader.adoption(context, target.ref)
          if (identity(s.targetRef) !== identity(target.ref)) fail('adoption_target_identity_mismatch')
          record(key, s.token)
          ok = s.selections.some(selection => selection.sourceOperationId === source.sourceOperationId && !!selection.nativeAdoptionOperationId && same(selection.original, original))
          break
        }
        case 'observed': {
          const source = await delivery(r.sourceSlot), original = originals(source)[r.candidateIndex] ?? fail('requested_candidate_unavailable')
          const observations = await input.reader.observations(context, source.sourceOperationId)
          for (const observation of observations) record(`observation:${source.sourceOperationId}:${observation.observationOperationId}`, observation.token)
          ok = observations.some(o => o.rootTurnId === c.rootTurnId && o.sourceOperationId === source.sourceOperationId && o.sourceSha256 === original.sha256 && o.modality === r.modality && o.state === 'submitted_to_transport' && !!o.acknowledgedInputId && o.contentHashes.length > 0 && o.contentHashes.every(h => safeHash(h) && o.wireContentHashes.includes(h)) && (r.modality !== 'video_frames' || samplesMatch(o, r.frameTimesMs)) && o.conclusion?.actor === r.review && o.conclusion.inputId === o.acknowledgedInputId && o.conclusion.observationOperationId === o.observationOperationId && !!o.conclusion.text.trim())
          break
        }
      }
      conditions.push({ id: r.id, status: ok ? 'Passed' : 'Failed', code: ok ? 'native_condition_satisfied' : 'native_condition_missing', refs })
    } catch (error) {
      const code = error instanceof GoalReadError ? error.code : 'native_reader_unavailable'
      const knownFailure = ['native_terminal_failure', 'native_originals_missing_or_invalid', 'requested_candidate_unavailable', 'native_identity_mismatch', 'delivery_identity_mismatch', 'adoption_target_identity_mismatch'].includes(code)
      conditions.push({ id: r.id, status: knownFailure ? 'Failed' : 'Blocked', code, refs })
    }
  }
  let stable = true
  try {
    const current = await input.reader.versions(context, [...reads.values()])
    stable = [...reads.values()].every(read => current[read.key] === read.token)
  } catch { stable = false }
  if (!stable) conditions.push({ id: '$versions', status: 'Blocked', code: 'native_versions_changed', refs: [] })
  const status = conditions.some(r => r.status === 'Failed') ? 'Failed' : !replyEnded || conditions.some(r => r.status !== 'Passed') ? 'Blocked' : 'Passed'
  return { goal: 'native', status, replyEnded, complete: status === 'Passed', conditions, code: !stable ? 'native_versions_changed' : !replyEnded ? 'reply_not_ended' : status === 'Passed' ? 'all_required_conditions_satisfied' : 'required_conditions_incomplete', goalRef }
}

function canvasMatches(d: WorkflowDocument, r: Extract<GoalRequirement, { kind: 'canvas_graph' }>): boolean {
  if (r.exact && (d.nodes.length !== r.nodes.length || d.edges.length !== r.edges.length)) return false
  const nodes = r.nodes.map(wanted => ({ wanted, candidates: d.nodes.filter(n => n.type === wanted.type && Object.entries(wanted.data).every(([key, expected]) => {
    const data = n.data as unknown as Record<string, unknown>, actual = key === 'functionMode' && n.type === 'image_generation' ? data[key] ?? 'generate' : data[key]
    return same(actual, expected)
  })) })).sort((a, b) => a.candidates.length - b.candidates.length)
  if (nodes.some(n => !n.candidates.length)) return false
  const assignments = new Map<string, string>(), used = new Set<string>(); let attempts = 0
  const edgesMatch = () => r.edges.every(edge => {
    const source = assignments.get(edge.source), target = assignments.get(edge.target)
    return !source || !target || d.edges.some(actual => actual.sourceNodeId === source && actual.targetNodeId === target && actual.sourceHandle === edge.sourceHandle && actual.targetHandle === edge.targetHandle && actual.order === edge.order)
  })
  const visit = (i: number): boolean => {
    if (++attempts > 20000) fail('canvas_structure_match_limit')
    if (i === nodes.length) return edgesMatch()
    for (const candidate of nodes[i]!.candidates) if (!used.has(candidate.id)) {
      assignments.set(nodes[i]!.wanted.key, candidate.id); used.add(candidate.id)
      if (edgesMatch() && visit(i + 1)) return true
      assignments.delete(nodes[i]!.wanted.key); used.delete(candidate.id)
    }
    return false
  }
  return visit(0)
}
