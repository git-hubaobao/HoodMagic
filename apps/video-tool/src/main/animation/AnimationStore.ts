import type { ProjectFileAnimations } from '../projects/files/ProjectFileAnimationsValidation'
import type { AnimationCatalogPage, AnimationCatalogQuery, AnimationContent, AnimationDeletionImpact, AnimationDocument, AnimationEditorLease, AnimationPurgeReceipt, AnimationPurgeRequest, AnimationRender, AnimationRevisionRequest, AnimationSave, AnimationVersion } from '../../shared/animation/contracts'
import type { AnimationFadeEdit } from '../../shared/animation/animationEdits'

export const ANIMATION_SCHEMA_SQL = `
CREATE TABLE animation_documents (
 id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), content_json TEXT NOT NULL CHECK(json_valid(content_json)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE TABLE animation_versions (
 animation_id TEXT NOT NULL, revision INTEGER NOT NULL, content_json TEXT NOT NULL CHECK(json_valid(content_json)), created_at TEXT NOT NULL,
 PRIMARY KEY(animation_id,revision), FOREIGN KEY(animation_id) REFERENCES animation_documents(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE animation_receipts (
 operation_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE animation_renders (
 id TEXT PRIMARY KEY, animation_id TEXT NOT NULL, request_fingerprint TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json)), updated_at TEXT NOT NULL,
 FOREIGN KEY(animation_id) REFERENCES animation_documents(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX animation_render_document_idx ON animation_renders(animation_id,updated_at DESC,id);
`
export type AnimationStoreCalls = {
  /** Private project checkpoint only, never exposed through AnimationApi. */
  archiveRevision: { input: Record<string, never>; result: string }
  archiveSnapshot: { input: Record<string, never>; result: ProjectFileAnimations }
  archiveRestore: { input: { animations: ProjectFileAnimations; resume: boolean }; result: void }
  list: { input: Record<string, never>; result: readonly AnimationDocument[] }
  listCatalog: { input: AnimationCatalogQuery; result: AnimationCatalogPage }
  get: { input: { animationId: string }; result: AnimationDocument | undefined }
  create: { input: { operationId: string; animationId: string; content: AnimationContent }; result: AnimationDocument }
  save: { input: AnimationSave; result: AnimationDocument }
  saveFade: { input: AnimationRevisionRequest & { edit: AnimationFadeEdit }; result: AnimationDocument }
  rename: { input: AnimationRevisionRequest & { title: string }; result: AnimationDocument }
  duplicate: { input: AnimationRevisionRequest & { title?: string }; result: AnimationDocument }
  trash: { input: AnimationRevisionRequest; result: AnimationDocument }
  restoreTrashed: { input: AnimationRevisionRequest; result: AnimationDocument }
  deletionImpact: { input: { animationId: string }; result: AnimationDeletionImpact }
  purge: { input: AnimationPurgeRequest; result: AnimationPurgeReceipt }
  editorLease: { input: AnimationEditorLease; result: void }
  setProjects: { input: AnimationRevisionRequest & { projectIds: readonly string[] }; result: AnimationDocument }
  versions: { input: { animationId: string }; result: readonly AnimationVersion[] }
  restore: { input: { operationId: string; animationId: string; expectedRevision: number; sourceRevision: number; editorId?: string }; result: AnimationDocument }
  renderGet: { input: { renderId: string }; result: AnimationRender | undefined }
  reviewInterrupted: { input: { renderId: string; expectedUpdatedAt: string }; result: AnimationRender }
  renderPut: { input: { requestFingerprint: string; render: AnimationRender; editorId?: string }; result: AnimationRender }
  renders: { input: { animationId: string }; result: readonly AnimationRender[] }
  /** Main-only provenance query, including retained renders of purged sources. */
  rendersForEntry: { input: { entryId: string }; result: readonly AnimationRender[] }
  recover: { input: Record<string, never>; result: number }
}
export type AnimationStoreRequest = { [K in keyof AnimationStoreCalls]: { type: K; input: AnimationStoreCalls[K]['input'] } }[keyof AnimationStoreCalls]
/** Adapt this port to a single animationCall in the existing generation SQLite worker. */
export interface AnimationPersistence { execute(request: AnimationStoreRequest): Promise<unknown> }
export const animationReadMethods = new Set(['archiveRevision', 'archiveSnapshot', 'list', 'listCatalog', 'get', 'versions', 'renderGet', 'renders', 'rendersForEntry', 'deletionImpact'])
