import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { ClassicExchangeResult, EditProject } from '../../../shared/ipc/editProjects'
import { currentProjectDomain } from '../../projects/ProjectDomain'
import { isWithinDirectory } from '../../creative/CreativeDirectoryGrants'
import { readStagedProjectJson, stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import type { EditProjectAssets } from '../EditProjectAssets'
import type { EditProjectService } from '../EditProjectService'
import { CLASSIC, prepareClassicExchange } from './OpenCutClassicAdapter'

const invalid = (reason: string): never => { throw new Error('opencut_classic_' + reason) }
const json = (path: string, document: unknown): ProjectWriteEntry => {
  const bytes = Buffer.from(JSON.stringify(document))
  return { path, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), source: { kind: 'bytes', bytes } }
}

// A .hoodclassic file transports one Classic scene and exactly its referenced
// originals. It is a HoodMagic exchange archive, not a Classic browser profile.
// No paths, executable modules, or additional project history cross this boundary.
export async function exchangeClassicEdit(input: unknown, deps: {
  host: string
  staging: string
  service: Pick<EditProjectService,'get'>
  assets: Pick<EditProjectAssets,'resolveOriginal'>
  choose: (action: 'inspect' | 'export') => Promise<string | undefined>
  authorize: () => void
}): Promise<ClassicExchangeResult> {
  if (!isRecord(input) || !hasExactKeys(input, ['editProjectId','expectedRevision','action']) ||
      typeof input.editProjectId !== 'string' || !Number.isSafeInteger(input.expectedRevision) ||
      (input.action !== 'inspect' && input.action !== 'export')) return invalid('request')
  const { editProjectId, expectedRevision, action } = input
  const { service, assets, authorize } = deps
  authorize()
  const project = await service.get(editProjectId)
  if (project.revision !== expectedRevision) return invalid('stale_project')
  const assertCurrent = async () => {
    const current = await service.get(editProjectId)
    authorize()
    if (!same(project, current)) return invalid('stale_project')
  }
  const used = new Set(project.sequence.tracks.flatMap(track => track.clips.map(clip => clip.source.assetId)))
  const usedAssets = (project.assets ?? []).filter(a => used.has(a.id))
  const selected: EditProject = { ...project, assets: usedAssets }
  const files: ProjectWriteEntry[] = []
  const proofs = []
  for (const asset of usedAssets) {
    authorize()
    const original = await assets.resolveOriginal(asset.source)
    if (!original) return invalid('original_missing_or_changed')
    const info = await lstat(original.filePath)
    if (!info.isFile() || info.isSymbolicLink()) return invalid('original_missing_or_changed')
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(original.filePath)) { authorize(); hash.update(chunk) }
    const sha256 = hash.digest('hex')
    proofs.push({ id: asset.id, size: info.size, sha256 })
    files.push({ path: 'media/' + asset.id, sha256, sizeBytes: info.size, source: { kind: 'file', filePath: original.filePath } })
  }
  const bridge = prepareClassicExchange(selected, proofs)
  const revision = project.revision
  const manifest = { format: 'hoodmagic-classic', version: 1, classic: CLASSIC, editProjectId, revision, media: bridge.media }
  await assertCurrent()
  const path = await deps.choose(action)
  authorize()
  if (!path) return { status: 'cancelled' }
  if (extname(path).toLowerCase() !== '.hoodclassic' || resolve(path) !== path || resolve(dirname(path)) !== await realpath(dirname(path)) ||
      isWithinDirectory(deps.host,path)) return invalid('location')
  if (action === 'export') {
    await writeProjectContainer({ destination: path, format: 'zip', createOnly: true, protectedDataDirectory: deps.host,
      entries: [json('manifest.json', manifest), json('scene.json', bridge.document), ...files], beforePublish: assertCurrent })
    return { status: 'exported', revision, mediaCount: files.length, captionLayoutDiffers: bridge.warnings.length > 0 }
  }
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) return invalid('location')
  const staged = await stageProjectContainer(path, deps.staging, { limits: { entries: files.length + 2 }, onProgress: authorize })
  try {
    if (staged.files.size !== files.length + 2 || !same(await readStagedProjectJson(staged,'manifest.json'),manifest)) return invalid('manifest')
    for (const file of files) {
      const item = staged.files.get(file.path)
      if (!item || item.sizeBytes !== file.sizeBytes || item.sha256 !== file.sha256) return invalid('media_changed')
    }
    const scene = await readStagedProjectJson(staged,'scene.json')
    await assertCurrent()
    // Inspection cannot change the timeline. Only the editor's ordinary
    // revision-checked mutation after explicit confirmation may apply the edit.
    const command = bridge.planReturn(selected, scene, bridge.media, 'review')
    if (!command) return { status: 'unchanged' }
    if (command.type === 'timeline' && command.edit.kind === 'track' && typeof command.edit.muted === 'boolean')
      return { status: 'review', revision, change: { kind: 'mute', trackId: command.edit.trackId, muted: command.edit.muted } }
    const edit = command.type === 'patch' && command.edits.length === 1 && command.edits[0]
    if (edit && 'clipId' in edit && 'outMs' in edit && typeof edit.outMs === 'number')
      return { status: 'review', revision, change: { kind: 'trim', clipId: edit.clipId, outMs: edit.outMs } }
    return invalid('unsupported_delta')
  } finally { await staged.dispose() }
}

export async function desktopClassicEdit(input: unknown, service: EditProjectService, assets: EditProjectAssets, authorize: () => void) {
  const { app, dialog } = await import('electron')
  const { host, domain } = await currentProjectDomain(app)
  const filters = [{ name:'HoodMagic • OpenCut Classic', extensions:['hoodclassic'] }]
  return exchangeClassicEdit(input, { host, service, assets, authorize, staging:join(app.getPath('userData'),domain ? 'video-tool' : 'creative-home','classic-import'),
    choose: async action => {
      if (action === 'export') {
        const answer = await dialog.showSaveDialog({ filters, defaultPath: 'Timeline.hoodclassic' })
        return answer.canceled ? undefined : answer.filePath
      }
      const answer = await dialog.showOpenDialog({ filters, properties:['openFile'] })
      return answer.canceled ? undefined : answer.filePaths[0]
    } })
}
