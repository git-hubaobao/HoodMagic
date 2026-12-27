import { withPortableArchiveDiagnostics } from './PortableArchiveDiagnostics'
import { createHash } from 'node:crypto'
import type { PortableProjectBundle, PortableProjectFile } from '../../../shared/workbench/portableProject'
import { PORTABLE_PROJECT_DOCUMENTS, PORTABLE_STORYBOARD_DOCUMENT } from '../../../shared/workbench/portableProject'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ManagedWorkbenchContent } from '../WorkbenchStoreContracts'
import type { ProjectWriteEntry } from './ProjectContainerWriter'
import { parsePortableCanvas, parsePortableInputs, parsePortableMaterials, parsePortableProjectManifest } from './PortableProjectValidation'
import { validatePortableSequenceOriginals } from './PortableSequenceOriginals'
import { validatePortableReferenceClosure } from './PortableProjectIdentityMap'
import { portableResultsDocument, validatePortableTransferredHistories } from './PortableTransferredHistory'

export type PortableProjectOriginal = Readonly<{ content: ManagedWorkbenchContent; filePath: string }>
export type InlineProjectOriginal = Readonly<{ content: ManagedWorkbenchContent; bytes: Buffer }>
type ProjectOriginal = PortableProjectOriginal | InlineProjectOriginal
export type AssembledPortableProject = Readonly<{ bundle: PortableProjectBundle; entries: readonly ProjectWriteEntry[] }>
const jsonEntry = (path: string, value: unknown): ProjectWriteEntry => {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8')
  return { path, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), source: { kind: 'bytes', bytes } }
}

/** The exact same manifest and document bytes are written to both folder and ZIP containers. */
export function assemblePortableProject(bundle: PortableProjectBundle, originals: readonly ProjectOriginal[]): AssembledPortableProject {
  bundle = withPortableArchiveDiagnostics({ ...bundle, canvas: parsePortableCanvas(bundle.canvas) })
  parsePortableMaterials({ version: 1, materials: bundle.materials })
  parsePortableInputs({ version: 1, inputs: bundle.inputs })
  validatePortableSequenceOriginals(bundle)
  validatePortableReferenceClosure(bundle)
  validatePortableTransferredHistories(bundle)
  const referenced = new Set([...(bundle.storyboards?.contents ?? []), ...bundle.materials.map((item) => item.content), ...bundle.inputs.map((item) => item.content), ...bundle.results.flatMap((snapshot) => snapshot.outputs.map((output) => output.content))].flatMap((content) => content.kind === 'managed' ? [content.contentId] : []))
  for (const node of bundle.canvas.nodes) if (node.type === 'compatibility') for (const file of node.data.archive.files ?? []) if (!file.missing) referenced.add(file.contentId)
  const blobs = new Map<string, ProjectOriginal>()
  for (const original of originals) {
    if (!referenced.has(original.content.id)) continue
    if ('bytes' in original && (original.bytes.length !== original.content.sizeBytes ||
        createHash('sha256').update(original.bytes).digest('hex') !== original.content.sha256))
      throw new WorkbenchInputError('project_blob_identity_conflict', 'Inline project bytes must match the recorded original.')
    const previous = blobs.get(original.content.id)
    if (previous && (previous.content.sha256 !== original.content.sha256 || previous.content.sizeBytes !== original.content.sizeBytes || previous.content.mimeType !== original.content.mimeType)) throw new WorkbenchInputError('project_blob_identity_conflict', 'Two project originals share an identity but not the same immutable content facts.')
    blobs.set(original.content.id, original)
  }
  if ([...referenced].some((id) => !blobs.has(id))) throw new WorkbenchInputError('project_original_missing', 'Not every required original has been frozen into the project export.')
  const entries: ProjectWriteEntry[] = [
    jsonEntry(PORTABLE_PROJECT_DOCUMENTS.canvas, bundle.canvas),
    jsonEntry(PORTABLE_PROJECT_DOCUMENTS.results, portableResultsDocument(bundle)),
    jsonEntry(PORTABLE_PROJECT_DOCUMENTS.materials, { version: 1, materials: bundle.materials }),
    jsonEntry(PORTABLE_PROJECT_DOCUMENTS.inputs, { version: 1, inputs: bundle.inputs }),
    ...(bundle.storyboards ? [jsonEntry(PORTABLE_STORYBOARD_DOCUMENT, bundle.storyboards)] : []),
    ...[...blobs.values()].map((original):ProjectWriteEntry => {
      const {content}=original
      return {path:`blobs/${content.id}`,sha256:content.sha256,sizeBytes:content.sizeBytes,
        source:'bytes' in original ? {kind:'bytes',bytes:original.bytes} : {kind:'file',filePath:original.filePath}}
    }),
  ]
  const files: PortableProjectFile[] = entries.map((entry) => {
    const blob = [...blobs.values()].find((original) => `blobs/${original.content.id}` === entry.path)
    return { path: entry.path, sha256: entry.sha256, sizeBytes: entry.sizeBytes, mimeType: blob?.content.mimeType ?? 'application/json', role: blob ? blob.content.contentKind === 'text' ? 'text' : 'original' : 'metadata' }
  })
  const manifest = parsePortableProjectManifest({ ...bundle.manifest, files })
  entries.push(jsonEntry('manifest.json', manifest))
  return { bundle: { ...bundle, manifest }, entries }
}
