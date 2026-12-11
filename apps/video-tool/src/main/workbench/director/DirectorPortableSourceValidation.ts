import type { DirectorRenderSnapshot } from '../../../shared/workbench/director'
import type { PortableProjectBundle, PortableProjectInput } from '../../../shared/workbench/portableProject'
import { directorOperationId, directorRecord } from '../../../shared/workbench/directorValidation'
import { libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseDirectorRenderSnapshot } from './DirectorSnapshots'

export const DIRECTOR_PORTABLE_SOURCE_FORMAT = 'hoodmagic-director-source/1'
export const MAX_DIRECTOR_SOURCE_BYTES = 4 * 1024 * 1024
export type DirectorPortableSource = Readonly<{
  format: typeof DIRECTOR_PORTABLE_SOURCE_FORMAT
  exportId: string
  snapshot: DirectorRenderSnapshot
  original: Readonly<{ contentId: string; sha256: string; mimeType: 'video/mp4' | 'image/png'; sizeBytes: number }>
}>
const fail = (message: string): never => { throw new WorkbenchInputError('project_scene_dependency_invalid', message) }
export function parseDirectorPortableSource(input: unknown): DirectorPortableSource {
  const value = directorRecord(input, ['format', 'exportId', 'snapshot', 'original'])
  if (value.format !== DIRECTOR_PORTABLE_SOURCE_FORMAT) return fail('The included director source format is unsupported.')
  const snapshot = parseDirectorRenderSnapshot(value.snapshot), original = directorRecord(value.original, ['contentId', 'sha256', 'mimeType', 'sizeBytes'])
  const extension = snapshot.kind === 'video' ? 'mp4' : 'png', mimeType = snapshot.kind === 'video' ? 'video/mp4' : 'image/png'
  if (typeof original.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(original.sha256) || original.contentId !== `${original.sha256}.${extension}` || original.mimeType !== mimeType || libraryRevision(original.sizeBytes) === 0) return fail('The included director original does not match its frozen media identity.')
  return { format: DIRECTOR_PORTABLE_SOURCE_FORMAT, exportId: directorOperationId(value.exportId), snapshot, original: { contentId: String(original.contentId), sha256: original.sha256, mimeType, sizeBytes: Number(original.sizeBytes) } }
}

/** Closed-world validation: neither an existing local managed blob nor a preview
 * file may substitute for an original omitted from the actual transfer package. */
export function validatePortableDirectorSource(bundle: PortableProjectBundle, input: PortableProjectInput, payload: unknown): DirectorPortableSource {
  if (input.kind !== 'scene' || input.content.kind !== 'managed' || input.content.sizeBytes > MAX_DIRECTOR_SOURCE_BYTES || input.descriptor.sourceKind !== 'director_scene' || input.descriptor.schemaVersion !== 1) return fail('A scene source must be a bounded, versioned original in the project.')
  const source = parseDirectorPortableSource(payload)
  if (source.exportId !== input.inputId) return fail('The included director source belongs to a different portable identity.')
  const original = source.original
  const includedOriginal = bundle.manifest.files.find((file) => file.path === `blobs/${original.contentId}`)
  if (!includedOriginal || includedOriginal.role !== 'original' || includedOriginal.sha256 !== original.sha256 || includedOriginal.mimeType !== original.mimeType || includedOriginal.sizeBytes !== original.sizeBytes) return fail('The original director output is missing from the package or was replaced by a preview.')
  const resultOwners = bundle.results.filter((result) => result.directorExportId === source.exportId)
  const materialOwners = bundle.materials.filter((material) => material.directorExportId === source.exportId)
  const storyboardOwners = bundle.storyboards?.books.flatMap(book => book.versions.flatMap(version => version.mediaSource?.director?.exportId === source.exportId ? [version.mediaSource] : [])) ?? []
  if (!resultOwners.length && !materialOwners.length && !storyboardOwners.length) return fail('A portable scene source has no typed originating result, material or storyboard version.')
  for (const owner of storyboardOwners) if (owner.contentId !== original.contentId || owner.mediaKind !== source.snapshot.kind || owner.director?.sceneId !== source.snapshot.sceneId || owner.director?.shotId !== source.snapshot.shotId || owner.director?.cameraId !== source.snapshot.cameraId || owner.director?.sceneRevision !== source.snapshot.sceneRevision) return fail('A storyboard version is attached to the wrong frozen director source.')
  const matching = (content: { kind: string; [key: string]: unknown }) => content.kind === 'managed' && content.contentId === original.contentId && content.sha256 === original.sha256 && content.mimeType === original.mimeType && content.sizeBytes === original.sizeBytes
  for (const result of resultOwners) if (result.mediaKind !== source.snapshot.kind || result.outputs.some((output) => output.mediaKind !== source.snapshot.kind || !matching(output.content))) return fail('A director result is attached to the wrong source original.')
  for (const material of materialOwners) if (material.mediaKind !== source.snapshot.kind || !matching(material.content)) return fail('A director material is attached to the wrong source original.')
  for (const texture of source.snapshot.scene.assetReferences) {
    const declared = bundle.inputs.find((candidate) => candidate.kind === 'image' && candidate.inputId === texture.sha256 && candidate.content.kind === 'managed' && candidate.content.contentId === texture.contentId)
    const file = bundle.manifest.files.find((file) => file.path === `blobs/${texture.contentId}`)
    if (!declared || declared.content.kind !== 'managed' || declared.content.sha256 !== texture.sha256 || declared.content.mimeType !== texture.mimeType || declared.content.sizeBytes !== texture.sizeBytes || !file || file.role !== 'original' || file.sha256 !== texture.sha256 || file.mimeType !== texture.mimeType || file.sizeBytes !== texture.sizeBytes) return fail('A texture original required by the frozen director scene is missing or does not match.')
  }
  return source
}

export async function validatePortableDirectorSources(bundle: PortableProjectBundle, readJson: (input: PortableProjectInput) => Promise<unknown>): Promise<void> {
  for (const input of bundle.inputs) if (input.kind === 'scene') {
    if(input.content.kind==='missing' && bundle.storyboards?.books.some(book=>book.versions.some(version=>version.mediaSource?.director?.exportId===input.inputId))) continue
    validatePortableDirectorSource(bundle, input, await readJson(input))
  }
}
