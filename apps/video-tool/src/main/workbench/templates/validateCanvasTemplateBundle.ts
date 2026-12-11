import { portableResultsDocument, parsePortableTransferredHistories } from '../projects/PortableTransferredHistory'
import { createHash } from 'node:crypto'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { parsePortableProjectManifest, parsePortableMaterials, parsePortableCanvas, parsePortableInputs, validatePortableBundleRelationships } from '../projects/PortableProjectValidation'
import { parseImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parsePortableStoryboard } from '../storyboard/StoryboardPortable'

/** An immutable template stores the same byte manifest and relationships as a portable project. */
export function validateCanvasTemplateBundle(value: unknown): asserts value is PortableProjectBundle {
  if (!libraryRecord(value) || Object.keys(value).some((key) => !['manifest', 'canvas', 'materials', 'results', 'inputs', 'storyboards', 'transferredHistories'].includes(key))) throw new WorkbenchInputError('invalid_canvas_template', 'A Canvas template requires a validated project bundle.')
  const manifest = parsePortableProjectManifest(value.manifest)
  const canvas = parsePortableCanvas(value.canvas)
  const materials = parsePortableMaterials({ version: 1, materials: value.materials })
  const inputs = parsePortableInputs({ version: 1, inputs: value.inputs })
  if (!Array.isArray(value.results) || value.results.length > 10000) throw new WorkbenchInputError('invalid_canvas_template', 'Canvas template results must be a bounded collection.')
  const results = value.results.map(parseImportedResultSnapshot)
  const storyboards = value.storyboards === undefined ? undefined : parsePortableStoryboard(value.storyboards)
  validatePortableBundleRelationships({ manifest, canvas, materials, inputs, results, ...(storyboards ? { storyboards } : {}), ...(value.transferredHistories === undefined ? {} : { transferredHistories: parsePortableTransferredHistories(value.transferredHistories) }) })
  const bundle = value as unknown as PortableProjectBundle
  const declared = new Map(manifest.files.map((file) => [file.path, file]))
  // Preserve document key order: these are the actual bytes assembled by the project
  // writer, not a second canonical serialization with different document checksums.
  const documents: readonly (readonly [string, unknown])[] = [
    [manifest.documents.canvas, bundle.canvas],
    [manifest.documents.materials, { version: 1, materials: bundle.materials }],
    [manifest.documents.results, portableResultsDocument(bundle)],
    [manifest.documents.inputs, { version: 1, inputs: bundle.inputs }],
    ...(bundle.storyboards && manifest.documents.storyboards ? [[manifest.documents.storyboards, bundle.storyboards] as const] : []),
  ]
  for (const [path, body] of documents) {
    const bytes = Buffer.from(`${JSON.stringify(body)}\n`, 'utf8'), declaration = declared.get(path)
    if (!declaration || declaration.role !== 'metadata' || declaration.mimeType !== 'application/json' || declaration.sizeBytes !== bytes.length || declaration.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new WorkbenchInputError('template_document_mismatch', 'The immutable template document does not match its accepted manifest.')
  }
  const documentPaths = new Set<string>(documents.map(([path]) => path))
  for (const declaration of manifest.files) {
    if (!documentPaths.has(declaration.path) && (!/^blobs\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(declaration.path) || !['original', 'text', 'scene'].includes(declaration.role))) throw new WorkbenchInputError('invalid_template_original', 'Template contents must be declared documents or immutable originals.')
  }
}
