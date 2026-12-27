import { sanitizeEditSequence, type EditSequence } from '@hoodmagic/video-core'
import { assertTemplatePlugins, templateBaseline as at } from './ProjectTemplatePluginValidation'
import { createAnimationContent, REMOTION_TITLE } from '../../../shared/animation/model'
import type { PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import { validateProjectFileAnimations, type ProjectFileAnimations } from './ProjectFileAnimations'
import { inspectAnimations } from './ProjectFileAnimationsValidation'
import { validateProjectFileDirectors, type ProjectFileDirectors } from './ProjectFileDirectors'
import { inspectDirectors } from './ProjectFileDirectorValidation'
import { validateProjectFileEdits, type ProjectFileEdits } from './ProjectFileEdits'
import type { ProjectCapture } from './ProjectFileModel'
import { validateProjectStoryboards } from './ProjectFileStoryboards'
import { templateStoryboards } from './ProjectTemplatePluginsStoryboards'

export type ProjectTemplatePlugins = {
  directors: ProjectFileDirectors
  animations: ProjectFileAnimations
  edits: ProjectFileEdits
  storyboards: PortableStoryboardDocument
  missing: string[]
}

const baseline = { revision: 1, createdAt: at, updatedAt: at }

function directorStructure(input: ProjectFileDirectors, missing: string[]) {
  return inspectDirectors(input.scenes.filter(d => !d.scene.deletedAt).map(({ scene }, index) => {
    const { id } = scene
    const { pendingCameraPose, panoramaId, assetReferences, ...layout } = scene.content
    const used = new Set<string>()
    const objects = layout.objects.map(({ textureAssetId, mesh, ...object }, n) => {
      if (mesh) {
        missing.push(`导演台/${index + 1}/对象/${n + 1}/模型`)
        object.visible = false
      }
      if (!textureAssetId) return object
      used.add(textureAssetId)
      missing.push(`导演台/${index + 1}/对象/${n + 1}/贴图`)
      // A bare image_plane is illegal. Keep the transform, animation and camera
      // target identity, but never render a replacement as if it were the image.
      return object.kind === 'image_plane' ? { ...object, kind: 'wall' as const, visible: false } : object
    })
    assetReferences.forEach((a, i) => { if (!used.has(a.id)) missing.push(`导演台/${index + 1}/素材/${i + 1}`) })
    const content = { ...layout, objects, assetReferences: [] }
    return { scene: { id, ...baseline, content }, recoveries: [], versions: [{ sceneId: id, revision: 1, content, savedAt: at }] }
  }), [])
}

// The three native Canvas presets share one stock source. Compare it byte for
// byte, never compile it or copy it into a template, even for a hidden layer.
const stockSource = createAnimationContent('Template', 'title', key => key).source
function animationStructure(input: ProjectFileAnimations, missing: string[]) {
  const documents = input.documents.filter(d => !d.deletedAt).map(({ id, content: c }, index) => {
    if (c.source !== REMOTION_TITLE && c.source !== stockSource && (c.source !== '' || c.layers.some(l => l.kind === 'code'))) {
      throw new Error('工程模板不允许自定义动画代码，请先换用内置动画。')
    }
    const used = new Set<string>()
    const layers = c.layers.filter(l => l.kind !== 'code').map(({ assetId, ...layer }, n) => {
      if (assetId) {
        used.add(assetId)
        missing.push(`动画/${index + 1}/图层/${n + 1}/${layer.kind}`)
      }
      return layer.kind === 'image' || layer.kind === 'video'
        ? { ...layer, kind: 'shape' as const, visible: false, text: '' } : layer
    })
    for (const [n, track] of c.audio.entries()) {
      used.add(track.assetId)
      missing.push(`动画/${index + 1}/音轨/${n + 1}/帧 ${track.startFrame}–${track.startFrame + track.durationFrames}`)
    }
    c.assets.forEach((a, i) => { if (!used.has(a.id)) missing.push(`动画/${index + 1}/素材/${i + 1}`) })
    const content = { ...c, source: REMOTION_TITLE, layers, parameters: [], values: {}, assets: [], audio: [] }
    return { id, ...baseline, content }
  })
  return inspectAnimations({ documents, renders: [], tombstones: [],
    versions: documents.map(({ id, content }) => ({ animationId: id, revision: 1, content, createdAt: at })) })
}

function editStructure(input: ProjectFileEdits, missing: string[]): ProjectFileEdits {
  const projects = input.projects.map(({ id, name, canvas, sequence, assets }, index) => {
    const used = new Set<string>()
    const tracks = sequence.tracks.map(({ id: trackId, kind, clips }, n) => {
      for (const [i, clip] of clips.entries()) {
        used.add(clip.source.assetId)
        missing.push(`剪辑/${index + 1}/${kind}/${n + 1}/片段/${i + 1}/${clip.startMs}–${clip.startMs + clip.outMs - clip.inMs}ms`)
      }
      return { id: trackId, kind, clips: [] }
    })
    assets?.forEach((a, i) => { if (!used.has(a.id)) missing.push(`剪辑/${index + 1}/素材/${i + 1}/${a.kind}`) })
    // A native v2 timeline requires an upgrade receipt and backup. A new,
    // editable sequence starts at revision zero without synthesizing either.
    const structure: EditSequence = { id, revision: 0, tracks }
    if (!sanitizeEditSequence(structure)) throw new Error('剪辑结构无法安全地转换为无历史模板。')
    return { createdAt: at, updatedAt: at, id, name, revision: 0, sequence: structure, assets: [], undo: [], redo: [], operations: [],
      ...(canvas && { canvas: { ...canvas, legacySequenceRevision: 0 } }) }
  })
  return { version: 2, projects, originals: [], backups: [] }
}

/** Project from the complete private capture, not the subset reachable from
 * canvas nodes. The normal project copier owns all identity allocation. */
export function projectTemplatePlugins(capture: ProjectCapture): ProjectTemplatePlugins {
  if (capture.photos?.length) throw new Error('模板暂不能携带 图片编辑器分层文档。请使用工程另存副本。 / Use Save a Copy to keep image documents.')
  const { payload } = capture
  if (payload.directors.length || payload.animations.length) throw new Error('旧版内嵌原作不能作为独立工程模板。')
  const boards = new Map([...capture.boards].map(([id, board]) => [id, board.bundle]))
  // Check the source *before* removing history: redaction must not turn a
  // broken original, cross-document selection or missing receipt into success.
  const d = validateProjectFileDirectors(capture.directors, payload.originals, payload.library)
  const a = validateProjectFileAnimations(capture.animations, payload.originals, payload.library)
  const e = validateProjectFileEdits(capture.edits, boards, payload.originals)
  validateProjectStoryboards(payload, boards)
  const missing: string[] = []
  const directors = directorStructure(d, missing), animations = animationStructure(a, missing)
  const edits = editStructure(e, missing), storyboards = templateStoryboards(payload.storyboards, at, missing)
  const scenes = new Map(d.scenes.filter(x => !x.scene.deletedAt).map(x => [x.scene.id, x.scene.revision]))
  const documents = new Map(a.documents.filter(x => !x.deletedAt).map(x => [x.id, x.revision]))
  const rows = new Map(storyboards.books.map(({ document }) => [document.book.bookId, new Set(document.rows.map(r => r.rowId))]))
  for (const board of boards.values()) for (const node of board.canvas.nodes) {
    // A revived recovery shell is neither a current alias nor a standalone
    // work. Never turn it into write authority over the detached project.
    if (node.type === 'edit_sequence' && !node.data.editProjectId) throw new Error('请先处理画板中的剪辑恢复快照，再保存模板。')
    if (node.type === 'storyboard_source') {
      const selected = node.data.rowScope, active = rows.get(node.data.bookId)
      if (!active || selected.kind === 'selected' && selected.rowIds.some(id => !active.has(id))) throw new Error('模板画板引用了不可用的分镜或行。')
    }
    if (node.type === 'video_generation' && node.data.storyboardInput?.source) {
      const { bookId, rowId } = node.data.storyboardInput.source
      if (!rows.get(bookId)?.has(rowId)) throw new Error('模板视频输入引用了不可用的分镜行。')
    }
    if ((node.type === 'director_scene' || node.type === 'director_stage') || node.type === 'animation_source') {
      const revisions = (node.type === 'director_scene' || node.type === 'director_stage') ? scenes : documents
      const { documentId, sourceRevision } = node.data
      if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1 || (revisions.get(documentId) ?? 0) < sourceRevision)
        throw new Error('画板引用的导演场景或动画版本不可用。')
    }
  }
  if (missing.length > 10000 || missing.some(s => s.length > 1000)) throw new Error('工程模板的缺失素材位置超出支持范围。')
  const result = { directors, animations, edits, storyboards, missing }
  assertTemplatePlugins(result, new Set(payload.originals.map(o => o.sha256)))
  return structuredClone(result)
}
