import { createPrimaryWorkflow, sanitizeEditSequence } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import { titleProps } from '../../animation/remotion/TrustedTitle'
import { parsePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { parseAnimations } from './ProjectFileAnimationsValidation'
import { parseDirectors } from './ProjectFileDirectorValidation'
import type { ProjectTemplatePlugins } from './ProjectTemplatePlugins'
import { templateStoryboards } from './ProjectTemplatePluginsStoryboards'

export const templateBaseline = '1970-01-01T00:00:00.000Z'
type Plugins = Omit<ProjectTemplatePlugins, 'missing'>
function requireInert(ok: unknown): asserts ok {
  if (!ok) throw new Error('模板包含未剥离的原作内容、历史或执行绑定。')
}
const empty = (v: unknown) => Array.isArray(v) && !v.length
const baseline = (v: { createdAt: string; updatedAt: string }) => v.createdAt === templateBaseline && v.updatedAt === templateBaseline
const exact = (v: unknown, keys: string[], optional: string[] = []) => isRecord(v) && hasExactKeys(v, keys, optional)
const identity = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_.:-]{1,256}$/u.test(v) && !v.includes('..') && !Object.hasOwn(Object.prototype, v)

// The normal project reader has already verified the *actual* board aliases.
// Here check the smaller template language, without manufacturing fake boards.
function assertEmptyEdits(edits: Plugins['edits']) {
  requireInert(exact(edits, ['version','projects','backups','originals']) && edits.version === 2 &&
    empty(edits.originals) && empty(edits.backups) && Array.isArray(edits.projects) && edits.projects.length <= 1000)
  const ids = new Set<string>(), aliases = new Set<string>()
  for (const p of edits.projects) {
    requireInert(exact(p, ['id','name','revision','sequence','createdAt','updatedAt','undo','redo','operations'], ['assets','canvas']) &&
      typeof p.id === 'string' && /^edit-[a-f0-9]{64}$/u.test(p.id) && !ids.has(p.id) && baseline(p) && p.revision === 0 &&
      typeof p.name === 'string' && p.name.trim() && p.name.length <= 500 && !/\p{Cc}/u.test(p.name) &&
      empty(p.undo) && empty(p.redo) && empty(p.operations) && (p.assets === undefined || empty(p.assets)))
    ids.add(p.id)
    const c = p.canvas
    if (c !== undefined) {
      requireInert(exact(c, ['workflowId','workflowOwnerId','nodeId','legacySequenceRevision']) && c.legacySequenceRevision === 0 &&
        identity(c.nodeId) && identity(c.workflowOwnerId) && c.workflowId === createPrimaryWorkflow(c.workflowOwnerId).id)
      const key = JSON.stringify([c.workflowOwnerId, c.nodeId])
      requireInert(!aliases.has(key)); aliases.add(key)
    }
    const seq = p.sequence
    requireInert(sanitizeEditSequence(seq) && seq.id === p.id && seq.revision === 0 && seq.version === undefined &&
      seq.tracks.every(t => empty(t.clips) && t.cues === undefined))
  }
}

function assertInertStoryboards(input: Plugins['storyboards']) {
  const root = parsePortableStoryboard(input)
  requireInert(same(input, root) && root.scope === 'history' && !root.contents.length && !root.bindingHints?.length)
  for (const item of root.books) {
    const { book, rows, columns, cells } = item.document
    requireInert(!item.retainedOnly && !item.versions.length && !item.snapshots.length && !book.deletedAt &&
      cells.length === rows.length * columns.length && !rows.some(r => r.deletedAt) && !columns.some(c => c.deletedAt))
  }
  // Native draft parsing checks ownership; exact equality also rejects hidden
  // audio modes, provider registrations, model hints and dormant input receipts.
  requireInert(same({ bindingHints: [], ...root }, templateStoryboards(root, templateBaseline, [])))
}

// Display labels and editable text must not smuggle live locators or private
// blob keys through a field that is otherwise valid in the native project.
const locator = /(?:data:[\w.+-]+\/[\w.+-]+;base64,|(?:file|https?|blob):\/\/|(?:^|\s)(?:[a-z]:[\\/]|\\\\)|\b[a-f0-9]{64}\.[a-z0-9]+\b)/iu
const secret = /(?:\bBearer\s+\S{8,}|\bsk-[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access_token|authorization|password)\s*[:=]\s*\S+)/iu
function checkText(value: unknown, originals: ReadonlySet<string>): void {
  if (typeof value === 'string') {
    if (locator.test(value) || secret.test(value) || originals.size && value.match(/[a-f0-9]{64}/giu)?.some(hash => originals.has(hash.toLowerCase())))
      throw new Error('模板原作中仍含有私有素材或不安全的引用。')
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) checkText(item, originals)
  }
}

/** For verified v2 JSON. No loading of source modules, compilation, I/O or
 * command dispatch. Reject noncanonical data instead of sanitizing on import. */
export function assertTemplatePlugins({ storyboards, edits, directors, animations }: Plugins, originals: ReadonlySet<string> = new Set()): void {
  const a = parseAnimations(animations)
  requireInert(!a.originals.length && !a.renders.length && !a.tombstones.length && a.versions.length === a.documents.length)
  for (const d of a.documents) {
    requireInert(!d.deletedAt && baseline(d) && d.revision === 1)
    // parseAnimations establishes exact equality with the sole seed version.
    // Only the built-in declarative title may reach a template instance.
    titleProps(d.content)
  }
  const d = parseDirectors(directors)
  requireInert(!d.outputs.length && !d.originals.length)
  for (const { scene, versions, preview, recoveries } of d.scenes) {
    requireInert(baseline(scene) && scene.revision === 1 && versions.length === 1 && versions[0]!.savedAt === templateBaseline &&
      !scene.deletedAt && !scene.derivedFrom && !preview && !recoveries.length && !scene.content.pendingCameraPose && !scene.content.assetReferences.length)
  }
  assertEmptyEdits(edits)
  assertInertStoryboards(storyboards)
  checkText({ storyboards, edits, directors, animations }, originals)
}
