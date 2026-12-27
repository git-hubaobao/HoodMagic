import { validateNativeDomainSchema } from './tools/CreativeDomainToolContract'
import type { GoalProposal, GoalRequirement } from '../../shared/creative/goals'
import { creativeGoalProposalSchema } from '../../shared/nativeTools/goalSchema'
import { KnownToolRejectionError } from './CreativeToolRejection'
export { creativeGoalProposalSchema } from '../../shared/nativeTools/goalSchema'

function invalid(message: string): never { throw new KnownToolRejectionError('creative_goal_proposal_invalid', message) }
function exactIds(items: readonly { id: string }[], name: string) {
  if (new Set(items.map(item => item.id)).size !== items.length) invalid(`${name} identities must be unique.`)
}
/** Same schema goes into request_decision's strict purpose discriminator.
 * No Boolean, actor, root identity, approval, hash or arbitrary JSONPath exists. */
export function parseCreativeGoalProposal(raw: unknown): GoalProposal {
  validateNativeDomainSchema(creativeGoalProposalSchema, raw)
  const proposal = structuredClone(raw) as GoalProposal
  exactIds(proposal.slots, 'Slot'); exactIds(proposal.requirements, 'Requirement')
  if (proposal.slots.some(slot => ['__proto__', 'constructor', 'prototype'].includes(slot.id))) invalid('Reserved slot identities are unsupported.')
  const slots = new Map(proposal.slots.map(slot => [slot.id, slot]))
  for (const slot of proposal.slots) if (slot.ref && slot.kind !== slot.ref.kind) invalid('An existing slot must have exactly the declared native kind.')
  const needs = (name: string, allowed?: readonly string[]) => {
    const slot = slots.get(name)
    if (!slot || allowed && !allowed.includes(slot.kind)) invalid(`Requirement slot ${name} is missing or has an incompatible native kind.`)
  }
  for (const r of proposal.requirements) {
    if ('sourceSlot' in r) needs(r.sourceSlot, ['generation_run', 'image_task', 'video_task', 'director_export', 'animation_render', 'library_entry'])
    if ('sourceSlot' in r && slots.get(r.sourceSlot)?.kind === 'library_entry') {
      const slot = slots.get(r.sourceSlot)!
      if (slot.source !== 'existing' || !slot.ref?.parentId || !Number.isSafeInteger(slot.ref.revision) || Number(slot.ref.revision) < 1) invalid('A Library media source requires an existing exact entry, placement and revision; preparation is not a CREATE or a generation.')
    }
    if ('targetSlot' in r) needs(r.targetSlot, targetKinds(r))
    if (r.kind === 'canvas_graph') {
      if (new Set(r.nodes.map(n => n.key)).size !== r.nodes.length) invalid('Canvas blueprint keys must be unique.')
      const keys = new Set(r.nodes.map(n => n.key))
      for (const edge of r.edges) if (!keys.has(edge.source) || !keys.has(edge.target)) invalid('Each edge must join two declared blueprint nodes.')
      if (new Set(r.edges.map(edge => JSON.stringify(edge))).size !== r.edges.length) invalid('Canvas blueprint edges must be unique.')
      for (const n of r.nodes) {
        // Explicit mode is essential: reference img2img never becomes mask edit.
        if (n.type.endsWith('_generation') && !n.data.modelConfigId) {
          // A portable text document can retain its exact editable body while
          // intentionally awaiting a local model binding. This predicate proves
          // saved text only; generation requires its separate native task proof.
          const savedTextOnly = n.type === 'text_generation' && typeof n.data.documentText === 'string' && Object.keys(n.data).every(key => key === 'documentText')
          if (!savedTextOnly) invalid('Generation blueprint nodes require a frozen, exact modelConfigId; an unbound text document may specify its exact saved documentText only.')
        }
        if (n.type === 'image_generation' && !n.data.functionMode) invalid('Image blueprint nodes require an explicit generate/image_editor mode.')
        if (n.type === 'prompt' && Object.keys(n.data).some(key => key !== 'text')) invalid('Prompt blueprint data accepts exact text only.')
        if (n.type === 'image_generation' && !['generate', 'image_editor'].includes(n.data.functionMode!)) invalid('Unsupported image mode.')
        if (n.type === 'image_generation' && n.data.functionMode === 'image_editor' && (!n.data.imageEditorSource || n.data.invocationInputs?.length !== 2 || n.data.invocationInputs.filter(i => i.role === 'image').length !== 1 || n.data.invocationInputs.filter(i => i.role === 'mask').length !== 1)) invalid('Masked editing must freeze exact native source and separate image/mask invocation inputs.')
      }
    }
    if (r.kind === 'storyboard_grid') {
      for (const c of r.cells) if (c.row >= r.rowCount || c.column >= r.columns.length) invalid('Storyboard grid coordinates must be in the complete declared structure.')
      if (new Set(r.cells.map(c => `${c.row}:${c.column}`)).size !== r.cells.length) invalid('Storyboard cell expectations must not duplicate coordinates.')
    }
    if (r.kind === 'director_structure') {
      for (const shot of r.shots) if (shot.cameraIndex >= r.cameras.length || shot.firstFrame > shot.lastFrame || shot.lastFrame >= r.frameCount) invalid('Director shots must use a declared camera and valid frame range.')
      for (const camera of r.cameras) if (camera.keyframes.some(key => key.frame >= r.frameCount) || new Set(camera.keyframes.map(key => key.frame)).size !== camera.keyframes.length) invalid('Director keyframes must have exact unique frame identities within the scene.')
    }
    if (r.kind === 'animation_structure') for (const layer of r.layers) {
      if (layer.startFrame >= layer.endFrame || layer.endFrame > r.frameCount) invalid('Animation layers must use a valid frame range.')
      if (layer.kind === 'text' && layer.text === undefined || ['image', 'video'].includes(layer.kind) && !layer.assetSha256) invalid('Text/media layers must freeze exact text or the actual asset hash.')
      for (const frames of Object.values(layer.keyframes)) if (frames.some(key => key.frame >= r.frameCount) || new Set(frames.map(key => key.frame)).size !== frames.length) invalid('Animation keyframes must have unique frames and exact values within the document.')
    }
    if (r.kind === 'observed' && (r.modality === 'video_frames' ? !r.frameTimesMs?.length : r.frameTimesMs !== undefined)) invalid('Only sampled video observations accept explicit frame times; this never claims a full viewing.')
  }
  return proposal
}
function targetKinds(r: GoalRequirement): readonly string[] {
  switch (r.kind) {
    case 'canvas_graph': return ['workflow', 'template']
    case 'storyboard_grid': return ['storyboard']
    case 'director_structure': return ['director_scene']
    case 'photocraft_structure': return ['photocraft']
    case 'animation_structure': return ['animation']
    case 'text_exact': return ['chat_message', 'library_entry']
    case 'adopted': return ['canvas_node', 'chat_message', 'storyboard_cell', 'task']
    default: return []
  }
}
