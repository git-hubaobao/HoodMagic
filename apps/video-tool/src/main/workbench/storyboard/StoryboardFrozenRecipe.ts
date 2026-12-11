import type { FrozenStoryboardReference, ResolvedStoryboardOriginal, StoryboardShotCompilerDependencies } from './StoryboardShotCompiler'
import type { StoryboardMediaSource, StoryboardShotPreview } from '../../../shared/workbench/storyboardContracts'
import { STORYBOARD_PROMPT_ROLES, STORYBOARD_REFERENCE_ROLES } from '../../../shared/workbench/storyboardContracts'
import { parseStoryboardDefaults, storyboardArray as array, storyboardEnum as choice, storyboardIdentity as id, storyboardInteger as integer, storyboardRecord as record, storyboardText as text, StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

const fail = (message: string): never => { throw new StoryboardInputError('storyboard_snapshot_mismatch', message) }
function original(value: unknown): ResolvedStoryboardOriginal {
  const r = record(value, ['contentId', 'sha256', 'mediaKind', 'mimeType', 'sizeBytes', 'width', 'height', 'durationMs'])
  const sha256 = text(r.sha256, 64)
  if (!/^[a-f0-9]{64}$/u.test(sha256)) return fail('The retained original has no valid content hash.')
  return {
    contentId: id(r.contentId), sha256, mediaKind: choice(r.mediaKind, ['image', 'video', 'audio']),
    mimeType: text(r.mimeType, 256), sizeBytes: integer(r.sizeBytes),
    ...Object.fromEntries(['width', 'height', 'durationMs'].filter(k => r[k] !== undefined).map(k => [k, integer(r[k])])),
  }
}
function source(value: unknown): StoryboardMediaSource {
  const r = record(value, ['contentId', 'mediaKind', 'name', 'availability', 'previewUrl', 'width', 'height', 'durationMs', 'sourceRunId', 'sourceArtifactId', 'director'])
  // Imported portable recipes contain no locators. Native recipes can have a safe preview, but rebind never resolves it.
  if (r.previewUrl !== undefined) text(r.previewUrl, 4096)
  if (r.director !== undefined) {
    const d = record(r.director, ['exportId', 'sceneId', 'sceneRevision', 'shotId', 'cameraId'])
    for (const k of ['exportId', 'sceneId', 'shotId', 'cameraId']) id(d[k])
    integer(d.sceneRevision)
  }
  for (const k of ['sourceRunId', 'sourceArtifactId']) if (r[k] !== undefined) id(r[k])
  for (const k of ['width', 'height', 'durationMs']) if (r[k] !== undefined) integer(r[k])
  id(r.contentId); choice(r.mediaKind, ['image', 'video', 'audio']); text(r.name, 1024)
  choice(r.availability, ['available', 'missing', 'pending'])
  return structuredClone(r) as StoryboardMediaSource
}
/** Imported facts are only a recipe. Re-read every original and reject any changed byte identity or media fact. */
export async function readFrozenStoryboardRecipe(value: unknown, resolveOriginal: StoryboardShotCompilerDependencies['resolveOriginal']) {
  const frozen = record(value, ['preview', 'references', 'acceptedRevisions', 'compilerVersion', 'capabilityVersion', 'promptSource', 'mentions', 'mentionDialect'])
  const p = record(frozen.preview, ['bookId', 'rowId', 'state', 'prompt', 'segments', 'configuration', 'references', 'diagnostics', 'contextToken', 'semanticHash'])
  const bookId = id(p.bookId), rowId = id(p.rowId)
  const configuration = parseStoryboardDefaults({ configuration: p.configuration }).configuration
  const segments = array(p.segments, value => {
    const s = record(value, ['columnId', 'role', 'text'])
    return { columnId: s.columnId === '' ? '' : id(s.columnId), role: choice(s.role, STORYBOARD_PROMPT_ROLES), text: text(s.text) }
  }, 200) as StoryboardShotPreview['segments']
  if (frozen.promptSource === undefined && Array.isArray(frozen.mentions) && frozen.mentions.length)
    return fail('A retained material mention recipe requires its original structured prompt.')
  const promptSource = text(frozen.promptSource ?? p.prompt)
  const revisions = record(frozen.acceptedRevisions, Object.keys(frozen.acceptedRevisions && typeof frozen.acceptedRevisions === 'object' ? frozen.acceptedRevisions : {}))
  integer(revisions.structure); integer(revisions.defaults)
  const acceptedRevisions = Object.fromEntries(Object.entries(revisions).map(([key, n]) => [id(key), integer(n)]))
  const references = array(frozen.references, value => {
    const r = record(value, ['cellId', 'columnId', 'slotId', 'versionId', 'role', 'order', 'original', 'source'])
    return { cellId: id(r.cellId), columnId: id(r.columnId), slotId: id(r.slotId), versionId: id(r.versionId),
      role: choice(r.role, STORYBOARD_REFERENCE_ROLES), order: integer(r.order), original: original(r.original), source: source(r.source) }
  }, 200) as FrozenStoryboardReference[]
  const slots = new Set<string>()
  for (const ref of references) {
    const expectedKind = ref.role === 'reference_audio' ? 'audio' : ref.role === 'reference_video' ? 'video' : 'image'
    if (ref.role === 'postproduction' || slots.has(ref.slotId) || ref.source.contentId !== ref.original.contentId ||
        ref.source.mediaKind !== expectedKind || ref.original.mediaKind !== expectedKind)
      return fail('The retained reference identity or role is invalid.')
    slots.add(ref.slotId)
    const current = await resolveOriginal(ref.original.contentId)
    if (!current || ['contentId', 'sha256', 'mediaKind', 'mimeType', 'sizeBytes', 'width', 'height', 'durationMs'].some(
      key => current[key as keyof ResolvedStoryboardOriginal] !== ref.original[key as keyof ResolvedStoryboardOriginal]))
      throw new StoryboardInputError('storyboard_original_unavailable', 'An original required by the retained recipe is unavailable or changed.')
  }
  for (const role of ['first_frame', 'last_frame']) if (references.filter(ref => ref.role === role).length > 1)
    return fail('The retained recipe has conflicting frame roles.')
  return { bookId, rowId, configuration, segments, promptSource, acceptedRevisions, references }
}
