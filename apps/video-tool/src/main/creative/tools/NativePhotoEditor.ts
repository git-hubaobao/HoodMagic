import { photoEditSchema, photoLayerBounds, photoTextColor } from '../../../shared/nativeTools/photoEditSchema'
import type { PhotoDocument, PhotoEdit, PhotoImport } from '../../../shared/photo-editor'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { PhotoEditorService } from '../../photo-editor/PhotoEditorService'
import { PhotoEditorRejection } from '../../photo-editor/PhotoFiles'
import type { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'

export type NativePhotoEditor = Pick<PhotoEditorService, 'assertProject' | 'get' | 'list' | 'create' | 'edit' | 'importLibrary' | 'versions' | 'checkout'>
type Schema = Readonly<Record<string, unknown>>
const obj = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum })
const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const dimension = integer(1, 8192), revision = integer(1, Number.MAX_SAFE_INTEGER)
const layer = integer(0, Number.MAX_SAFE_INTEGER), opacity = { type: 'number', minimum: 0, maximum: 1 }, visible = { type: 'boolean' }
const photoId = string(200), title = string(120)
const summaryFields = { id: photoId, title: { type: 'string' }, revision, width: integer(1, 16384), height: integer(1, 16384) }
const layerSchema = obj({ id: layer, name: { type: 'string' }, kind: { type: 'string' }, visible, opacity, text: { type: 'string' }, bounds: photoLayerBounds, color: photoTextColor, fontFamily:string(128), size: { type: 'number' } }, ['id', 'name', 'kind', 'visible', 'opacity'])
const photoSchema = obj({ ...summaryFields, layers: { type: 'array', items: layerSchema } })
export const photoEditorResultSchemas = {
  photocraft_list: obj({ items: { type: 'array', maxItems: 50, items: obj(summaryFields) }, nextOffset: { type: ['integer', 'null'] } }),
  photocraft_import: photoSchema, photocraft_create: photoSchema, photocraft_read: photoSchema, photocraft_edit: photoSchema,
}
export const photoEditorToolSpecs = [
  { name: 'photocraft_list', method: 'listPhotoEditor' as const, description: 'List this project’s linked image documents. Pass nextOffset as offset to read the next page. Read the chosen id before editing.', fields: { offset: integer(0, Number.MAX_SAFE_INTEGER) } },
  { name: 'photocraft_read', method: 'readPhotoEditor' as const, description: 'Read saved dimensions, revision and layers in stack order with numeric IDs, names, visibility, opacity and optional bounds [x,y,width,height], text, type size and uniform opaque RGB color (#rrggbb). Structural metadata only.', fields: { photoId }, required: ['photoId'] },
  { name: 'photocraft_import', method: 'importPhotoEditor' as const, write: true, description: 'Import a linked or attached Library PNG, JPEG or WebP using the exact entry and placement revisions. Specify mode:"place" to add a layer while keeping the canvas and prior layers. Omitted mode or "replace" resets the entire composition. Use replacement only for a new blank document or explicit replacement request.', fields: { photoId, expectedRevision: revision, entryId: string(300), placementId: string(300), expectedEntryRevision: revision, expectedPlacementRevision: integer(0, Number.MAX_SAFE_INTEGER), mode: { enum: ['place', 'replace'] } }, required: ['photoId', 'expectedRevision', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'] },
  { name: 'photocraft_create', method: 'createPhotoEditor' as const, write: true, description: 'Create a blank editable image document in the current project. Width and height in pixels, up to 33,554,432 pixels total. Use photocraft_edit to add type or adjust layers.', fields: { title, width: dimension, height: dimension }, required: ['title'] },
  { name: 'photocraft_edit', method: 'editPhotoEditor' as const, write: true, description: 'Apply one native edit at the saved revision. Use numeric layer IDs from the last read. Choose a pixel layer for stroke (erase:true for eraser), invert or blur. Use editText or textStyle on type layers. Coordinates and brush size are pixels, type size is points. Read back the same document after every change. Stop on conflict.', fields: { photoId, expectedRevision: revision, edit: photoEditSchema }, required: ['photoId', 'expectedRevision', 'edit'] },
]

const summary = ({ id, title, revision, width, height }: PhotoDocument) => ({ id, title, revision, width, height })
/** Positive projection keeps previews, source files and checkout details out of model history. */
export function publicPhoto(document: PhotoDocument) {
  return { ...summary(document), layers: document.layers.map(({ id, name, kind, visible, opacity, text, bounds, size, color, fontFamily }) => ({
    id, name, kind, visible, opacity, ...(text !== undefined ? { text } : {}),
    ...(bounds !== undefined ? { bounds } : {}), ...(size !== undefined ? { size } : {}),...(fontFamily?{fontFamily}:{}), ...(color ? { color } : {}),
  })) }
}

async function inProject<T>(service: NativePhotoEditor, scope: CreativeToolScope, run: () => Promise<T>) {
  try {
    service.assertProject(scope.projectId)
    return await run()
  } catch (error) {
    if (!(error instanceof PhotoEditorRejection)) throw error
    // Only the Main service can prove non-commit. Do not echo CLI diagnostics or local paths.
    const reasons: Record<string, string> = {
      photocraft_invalid: 'Read the document, check the edit bounds and layer IDs.',
      photocraft_stale: 'The document changed. Read the current revision and preserve newer edits.',
      photocraft_busy: 'The image editor is open for manual editing. Wait for the user to finish.',
      photocraft_engine: 'The image editor could not complete this operation. Check its availability or the selected layer.',
      photocraft_project: 'This document is outside the active file project.',
    }
    throw new KnownToolRejectionError(error.code, reasons[error.code] ?? 'The image editor rejected this operation.')
  }
}

type Actor = { scope: CreativeToolScope }
type Authorize = () => Promise<void>
export function photoEditorPorts(service: NativePhotoEditor, projects: Pick<CreativeProjectService, 'list'>) {
  return {
    listPhotoEditor: ({ scope, offset = 0 }: Actor & { offset?: number }) => inProject(service, scope, async () => {
      const links = await projects.list('link', scope.projectId)
      const granted = new Set(links.filter(link => !link.value.unlinkedAt && link.value.objectKind === 'photocraft').map(link => link.value.objectId))
      const documents = (await service.list()).filter(document => granted.has(document.id)).sort((a, b) => a.id.localeCompare(b.id))
      return { items: documents.slice(offset, offset + 50).map(summary), nextOffset: documents.length > offset + 50 ? offset + 50 : null }
    }),
    readPhotoEditor: ({ scope, photoId }: Actor & { photoId: string }) => inProject(service, scope, async () => publicPhoto(await service.get(photoId))),
    createPhotoEditor: ({ scope, ...input }: Actor & { title: string; width?: number; height?: number }, authorize: Authorize) =>
      inProject(service, scope, async () => publicPhoto(await service.create({ ...input, operationId: scope.operationId }, authorize))),
    importPhotoEditor: ({ scope, photoId, ...selection }: Actor & Omit<PhotoImport, 'id' | 'operationId'> & { photoId: string }, authorize: Authorize) =>
      inProject(service, scope, async () => publicPhoto(await service.importLibrary({ ...selection, id: photoId, operationId: scope.operationId }, authorize))),
    editPhotoEditor: ({ scope, photoId, expectedRevision, edit }: Actor & { photoId: string; expectedRevision: number; edit: PhotoEdit }, authorize: Authorize) =>
      inProject(service, scope, async () => publicPhoto(await service.edit({ id: photoId, expectedRevision, edit, operationId: scope.operationId }, authorize))),
  }
}
