import { archiveUnsupportedWorkflowNode, isWorkflowFrameMode, sanitizeWorkflowFrameInputs, workflowFrameRoles, type WorkflowCompatibilityNode } from '@hoodmagic/video-core'

export const LEGACY_VIDEO_ARCHIVE = 'hoodmagic-legacy-video/1'
const modes = new Set(['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'extend', 'avatar', 'lip_sync', 'motion_control'])
const strings = new Set(['label', 'prompt', 'generationMode', 'resolution', 'ratio', 'outputFormat', 'functionMode'])
const flags = new Set(['generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'])

/** Only portable snapshot or material references are allowed. Never resolve a
 * run, arbitrary locator, model or supplier selection from an archive. */
export function isLegacyVideoArchive(node: WorkflowCompatibilityNode) {
  const { archive } = node.data
  if (archive.namespace !== LEGACY_VIDEO_ARCHIVE || archive.originalType !== 'video_generation' ||
      archive.nodeVersion !== 1 || node.data.reason !== 'invalid_parameters' ||
      Object.keys(archive.payload).some(key => key !== 'data' && key !== 'importedSelection')) return false
  const data = archive.payload.data
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.generationMode !== 'string' ||
      !modes.has(data.generationMode) || typeof data.prompt !== 'string' || typeof data.label !== 'string') return false
  for (const [key, value] of Object.entries(data)) {
    if (key === 'frameInputs') {
      const frames = sanitizeWorkflowFrameInputs(value)
      if (!frames || !isWorkflowFrameMode(data.generationMode) || frames.slots.some(slot =>
        slot.source.kind === 'generation_artifact' || !slot.contentIdentity || !workflowFrameRoles(data.generationMode).includes(slot.role))) return false
      continue
    }
    if (key === 'labelMode' && (value === 'default' || value === 'custom')) continue
    if (strings.has(key) && typeof value === 'string') continue
    if (flags.has(key) && typeof value === 'boolean') continue
    if ((key === 'seed' || key === 'duration') && Number.isSafeInteger(value)) continue
    return false
  }
  const selected = archive.payload.importedSelection
  if (selected !== undefined && (!selected || typeof selected !== 'object' || Array.isArray(selected) ||
      Object.keys(selected).length !== 3 || !['fallback','pinned'].includes(String(selected.mode)) ||
      ![selected.snapshotId, selected.outputId].every(value => typeof value === 'string' && /^[0-9a-zA-Z_.:-]{1,220}$/u.test(value)))) return false
  const checked = archiveUnsupportedWorkflowNode({ id: node.id, position: node.position, type: 'video_generation', data,
    ...(selected ? { importedSelection: selected } : {}) }, LEGACY_VIDEO_ARCHIVE)
  if (!checked || checked.data.archive.attachments.length !== archive.attachments.length) return false
  const expected = new Set(checked.data.archive.attachments.map(({ kind, id }) => {
    const mapped = archive.identityMap[kind === 'snapshot' ? 'snapshots' : 'materials']?.[id] ?? id
    return kind + ':' + mapped
  }))
  if (archive.attachments.some(item => !expected.delete(item.kind + ':' + item.id))) return false
  // The ordinary portable re-save emits immutable files for these attachments.
  return !archive.files?.some(file => !archive.attachments.length || file.missing || file.sizeBytes < 1 ||
    !['image/png', 'image/jpeg', 'image/webp', 'video/mp4'].includes(file.mimeType))
}
