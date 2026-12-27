import { creativeFingerprint } from './CreativeStore'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import type { DirectorScene } from '../../shared/workbench/director'
import type { AnimationDocument } from '../../shared/animation/contracts'
import type { GoalAdoptionSnapshot, GoalDeliverySnapshot, GoalNativeReader, GoalNativeRef, GoalNativeSnapshot, GoalObservationSnapshot, GoalReadContext, GoalSlotBinding } from './CreativeGoalTypes'

/** Bind these to the existing Main native services. All callbacks are required;
 * missing a domain/authority adapter must throw, never return fabricated proof.
 * readDelivery MUST reuse existing byte-validating delivery readers plus native
 * terminal records; readAdoption MUST inspect both its native receipt and CURRENT
 * target selection. Neither can be replaced by a tool receipt or project link. */
export type CreativeGoalReaderPorts = Readonly<{
  authorizeRead(context: GoalReadContext, ref: GoalNativeRef): Promise<void>
  saveBarrier(context: GoalReadContext, ref: GoalNativeRef): Promise<void>
  workflow(id: string): Promise<WorkflowDocument>
  storyboard(id: string): Promise<StoryboardDocument>
  director(id: string): Promise<DirectorScene>
  photocraft?(context: GoalReadContext, id: string): Promise<{ value: import('../../shared/photo-editor').PhotoDocument; action: string }>
  animation(id: string): Promise<AnimationDocument>
  text(context: GoalReadContext, ref: GoalNativeRef): Promise<Readonly<{ ref: GoalNativeRef; revision: number; text: string }>>
  /** Template data must come from the actual published template version. */
  template(context: GoalReadContext, ref: GoalNativeRef): Promise<Readonly<{ ref: GoalNativeRef; revision: number; workflow: WorkflowDocument }>>
  resolveSourceOperation(context: GoalReadContext, ref: GoalNativeRef): Promise<string | undefined>
  /** Native media messages/Library originals have an identity and revision,
   * without pretending to be editable text documents. */
  resolveMediaIdentity?(context: GoalReadContext, ref: GoalNativeRef): Promise<GoalNativeRef | undefined>
  created(context: GoalReadContext, sourceOperationId: string): ReturnType<GoalNativeReader['created']>
  readDelivery(context: GoalReadContext, binding: GoalSlotBinding): Promise<GoalDeliverySnapshot>
  readAdoption(context: GoalReadContext, ref: GoalNativeRef): Promise<GoalAdoptionSnapshot>
  readObservations(context: GoalReadContext, sourceOperationId: string): Promise<readonly GoalObservationSnapshot[]>
}>

const identity = (ref: GoalNativeRef) => `${ref.kind}:${ref.parentId ?? ''}:${ref.id}`
/** No business state is duplicated: only ephemeral read closures are kept long
 * enough to reread the exact native version vector at an assessment boundary. */
export function createCreativeGoalReader(ports: CreativeGoalReaderPorts): GoalNativeReader {
  const rereads = new Map<string, () => Promise<string>>()
  const contextPrefix = (context: GoalReadContext) => `${context.projectId}:${context.rootTurnId}:${context.hash}:${context.assessmentId ?? 'proposal'}:`
  const contextKey = (context: GoalReadContext, key: string) => `${contextPrefix(context)}${key}`
  const readDocument = async (context: GoalReadContext, ref: GoalNativeRef): Promise<GoalNativeSnapshot> => {
    await ports.authorizeRead(context, ref); await ports.saveBarrier(context, ref)
    switch (ref.kind) {
      case 'workflow': {
        const value = await ports.workflow(ref.id)
        if (value.id !== ref.id) throw new Error('native_workflow_identity_mismatch')
        return { kind: 'canvas', ref: { ...ref, revision: value.revision }, token: creativeFingerprint(value), value }
      }
      case 'canvas_node': {
        if (!ref.parentId) throw new Error('native_canvas_owner_required')
        const value = await ports.workflow(ref.parentId)
        if (value.id !== ref.parentId || !value.nodes.some(node => node.id === ref.id)) throw new Error('native_canvas_node_identity_mismatch')
        return { kind: 'canvas', ref: { ...ref, revision: value.revision }, token: creativeFingerprint(value), value }
      }
      case 'storyboard': {
        const value = await ports.storyboard(ref.id)
        if (value.book.bookId !== ref.id || value.book.deletedAt) throw new Error('native_storyboard_identity_mismatch')
        return { kind: 'storyboard', ref: { ...ref, revision: value.book.revision }, token: creativeFingerprint(value), value }
      }
      case 'director_scene': {
        const value = await ports.director(ref.id)
        if (value.id !== ref.id || value.deletedAt) throw new Error('native_director_identity_mismatch')
        return { kind: 'director', ref: { ...ref, revision: value.revision }, token: creativeFingerprint(value), value }
      }
      case 'photocraft': {
        if (!ports.photocraft || ref.parentId !== undefined) throw new Error('native_photocraft_unavailable')
        const { value, action } = await ports.photocraft(context, ref.id)
        if (value.id !== ref.id) throw new Error('native_photocraft_identity_mismatch')
        return { kind: 'photocraft', ref: { ...ref, revision: value.revision }, token: creativeFingerprint({ value, action }), value, action }
      }
      case 'animation': {
        const value = await ports.animation(ref.id)
        if (value.id !== ref.id || value.deletedAt) throw new Error('native_animation_identity_mismatch')
        return { kind: 'animation', ref: { ...ref, revision: value.revision }, token: creativeFingerprint(value), value }
      }
      case 'chat_message': case 'library_entry': {
        const value = await ports.text(context, ref)
        if (identity(value.ref) !== identity(ref)) throw new Error('native_text_identity_mismatch')
        return { kind: 'text', ref: { ...value.ref, revision: value.revision }, token: creativeFingerprint(value), text: value.text }
      }
      case 'template': {
        const value = await ports.template(context, ref)
        if (identity(value.ref) !== identity(ref)) throw new Error('native_template_identity_mismatch')
        return { kind: 'canvas', ref: { ...value.ref, revision: value.revision }, token: creativeFingerprint(value), value: value.workflow }
      }
      default: throw new Error(`native_goal_structure_reader_unsupported:${ref.kind}`)
    }
  }
  const read = async (context: GoalReadContext, ref: GoalNativeRef) => {
    const snapshot = await readDocument(context, ref)
    rereads.set(contextKey(context, `native:${identity(ref)}`), async () => (await readDocument(context, ref)).token)
    return snapshot
  }
  return {
    async resolveExisting(context, ref) {
      await ports.authorizeRead(context, ref); await ports.saveBarrier(context, ref)
      // The exact existing identity/version is frozen by its actual Main native
      // reader. Generation/adoption refs use their dedicated actual readers.
      let resolved = ref
      const mediaIdentity = await ports.resolveMediaIdentity?.(context, ref)
      if (mediaIdentity) {
        if (identity(mediaIdentity) !== identity(ref)) throw new Error('native_media_identity_mismatch')
        resolved = mediaIdentity
      } else if (['workflow', 'canvas_node', 'storyboard', 'director_scene', 'animation', 'photocraft', 'chat_message', 'library_entry', 'template'].includes(ref.kind)) resolved = (await readDocument(context, ref)).ref
      else if (ref.kind === 'storyboard_cell') {
        if (!ref.parentId) throw new Error('native_storyboard_cell_owner_required')
        const d = await ports.storyboard(ref.parentId), cell = d.cells.find(cell => cell.cellId === ref.id)
        if (!cell || cell.bookId !== ref.parentId || d.book.deletedAt) throw new Error('native_storyboard_cell_identity_mismatch')
        resolved = { ...ref, revision: cell.valueRevision }
      }
      const sourceOperationId = await ports.resolveSourceOperation(context, resolved)
      if (['generation_run', 'image_task', 'video_task', 'director_export', 'animation_render'].includes(ref.kind)) {
        if (!sourceOperationId) throw new Error('native_source_operation_missing')
        const source = await ports.readDelivery(context, { ref: resolved, sourceOperationId })
        if (identity(source.sourceRef) !== identity(ref) || source.sourceOperationId !== sourceOperationId) throw new Error('native_source_identity_mismatch')
        resolved = source.sourceRef
      }
      return { ref: resolved, ...(sourceOperationId ? { sourceOperationId } : {}) }
    },
    created: ports.created,
    read,
    async delivery(context, binding) {
      await ports.authorizeRead(context, binding.ref)
      const snapshot = await ports.readDelivery(context, binding)
      rereads.set(contextKey(context, `delivery:${snapshot.sourceOperationId}`), async () => { await ports.authorizeRead(context, binding.ref); return (await ports.readDelivery(context, binding)).token })
      return snapshot
    },
    async adoption(context, ref) {
      await ports.authorizeRead(context, ref); await ports.saveBarrier(context, ref)
      const snapshot = await ports.readAdoption(context, ref)
      rereads.set(contextKey(context, `adoption:${identity(ref)}`), async () => { await ports.authorizeRead(context, ref); await ports.saveBarrier(context, ref); return (await ports.readAdoption(context, ref)).token })
      return snapshot
    },
    async observations(context, sourceOperationId) {
      const snapshots = await ports.readObservations(context, sourceOperationId)
      for (const snapshot of snapshots) rereads.set(contextKey(context, `observation:${sourceOperationId}:${snapshot.observationOperationId}`), async () => (await ports.readObservations(context, sourceOperationId)).find(current => current.observationOperationId === snapshot.observationOperationId)?.token ?? 'observation_removed')
      return snapshots
    },
    async versions(context, reads) {
      const result: Record<string, string> = {}
      try {
        for (const read of reads) {
          const reread = rereads.get(contextKey(context, read.key))
          if (!reread) throw new Error('native_goal_version_reader_missing')
          result[read.key] = await reread()
        }
        return result
      } finally { for (const key of rereads.keys()) if (key.startsWith(contextPrefix(context))) rereads.delete(key) }
    },
  }
}
