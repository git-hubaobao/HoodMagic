import type { DirectorExport, DirectorExportState, DirectorRenderSnapshot } from '../../../shared/workbench/director'
import { DirectorInputError, directorIdentity, directorOperationId, directorRecord, parseDirectorExportRequest } from '../../../shared/workbench/directorValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { directorExportOperationId } from './DirectorExportCoordinator'
import type { DirectorOutputRecord } from './DirectorStoreContracts'
import { freezeDirectorRender, parseDirectorRenderSnapshot } from './DirectorSnapshots'

export type ReadDirectorExportSnapshot = Readonly<{
  export: DirectorExport
  snapshot: DirectorRenderSnapshot
  output?: DirectorOutputRecord
}>
const states: readonly DirectorExportState[] = ['queued', 'rendering', 'encoding', 'verifying', 'publishing', 'completed', 'failed', 'cancelled', 'interrupted']
const invalid = (): never => { throw new DirectorInputError('director_export_record_invalid', 'The exact native export, frozen scene or publication record is unavailable or changed.') }
const same = (left: unknown, right: unknown) => workbenchFingerprint(left) === workbenchFingerprint(right)

/** Main-only persisted snapshot. The caller authorizes its project/owner before
 * using the result. Unlike the interactive Director runtime, this read cannot
 * initialize Library services, recover another attempt, publish, download,
 * resume or manufacture a completed state from a pending publication. Original
 * byte validation remains the responsibility of the delivery/proof reader. */
export async function readDirectorExportSnapshot(store: WorkbenchStorePort, exportId: string): Promise<ReadDirectorExportSnapshot> {
  const id = directorOperationId(exportId)
  const operation = await store.workbench({ type: 'getOperation', input: { id } })
  if (!operation || operation.id !== id || operation.kind !== 'director_render'
    || !states.includes(operation.state as DirectorExportState) || !Number.isSafeInteger(operation.revision) || operation.revision < 1) return invalid()
  const intent = directorRecord(operation.privateData, ['version', 'request', 'snapshot', 'retryOf', 'stageId', 'originals'])
  if (intent.version !== 1) return invalid()
  const request = parseDirectorExportRequest(intent.request), snapshot = parseDirectorRenderSnapshot(intent.snapshot)
  if (directorExportOperationId(request.operationId) !== id || request.sceneId !== snapshot.sceneId || request.expectedRevision !== snapshot.sceneRevision
    || !same(snapshot, freezeDirectorRender({ id: snapshot.sceneId, revision: snapshot.sceneRevision, content: snapshot.scene, createdAt: operation.createdAt, updatedAt: operation.createdAt }, request))) return invalid()
  const retryOf = intent.retryOf === undefined ? undefined : directorOperationId(intent.retryOf)
  if (operation.fingerprint !== workbenchFingerprint({ request, snapshot, retryOf: retryOf ?? null })) return invalid()
  if (intent.stageId !== undefined && !/^stage-[a-f0-9-]{36}$/u.test(directorIdentity(intent.stageId))) return invalid()
  const originals = intent.originals === undefined ? undefined : directorRecord(intent.originals, ['contentId', 'thumbnailId'])
  if (originals && (typeof originals.contentId !== 'string' || !/^[a-f0-9]{64}\.(png|mp4)$/u.test(originals.contentId)
    || typeof originals.thumbnailId !== 'string' || !/^[a-f0-9]{64}\.png$/u.test(originals.thumbnailId))) return invalid()
  const value = directorRecord(operation.publicResult, ['id', 'sceneId', 'sceneRevision', 'sceneHash', 'title', 'shotId', 'cameraId', 'kind', 'state', 'revision', 'createdAt', 'updatedAt', 'width', 'height', 'fps', 'frameCount', 'completedFrames', 'firstFrame', 'lastFrame', 'durationSeconds', 'errorCode', 'entryId', 'contentId', 'previewUrl', 'thumbnailUrl', 'videoSha256'])
  const expected = { id, sceneId: snapshot.sceneId, sceneRevision: snapshot.sceneRevision, sceneHash: snapshot.sceneHash, title: snapshot.scene.title, shotId: snapshot.shotId, cameraId: snapshot.cameraId,
    kind: snapshot.kind, width: snapshot.width, height: snapshot.height, fps: snapshot.spec.fps, frameCount: snapshot.frameCount, firstFrame: snapshot.firstFrame, lastFrame: snapshot.lastFrame,
    durationSeconds: snapshot.kind === 'video' ? snapshot.frameCount / snapshot.spec.fps : 0 }
  for (const [key, item] of Object.entries(expected)) if (value[key] !== item) return invalid()
  if (!Number.isSafeInteger(value.completedFrames) || Number(value.completedFrames) < 0 || Number(value.completedFrames) > snapshot.frameCount
    || value.errorCode !== undefined && typeof value.errorCode !== 'string') return invalid()
  const output = await store.workbench({ type: 'getDirectorOutput', input: { exportId: id } })
  if (output && (output.exportId !== id || !same(parseDirectorRenderSnapshot(output.snapshot), snapshot)
    || !originals || output.contentId !== originals.contentId)) return invalid()
  if (operation.state === 'completed') {
    if (!output || !originals || value.contentId !== output.contentId || typeof value.entryId !== 'string'
      || value.completedFrames !== snapshot.frameCount) return invalid()
    const entry = await store.workbench({ type: 'getEntry', input: { entryId: directorIdentity(value.entryId) } })
    if (!entry || entry.entry.id !== value.entryId || entry.entry.source.kind !== 'director_export' || entry.entry.source.exportId !== id
      || entry.entry.contentKind !== snapshot.kind) return invalid()
  }
  // The operation row owns state/revision. A committed output beside a pending
  // row is still pending until the explicit native recovery acknowledges it.
  const projected = { ...value, state: operation.state as DirectorExportState, revision: operation.revision, createdAt: operation.createdAt, updatedAt: operation.updatedAt } as DirectorExport
  return { export: projected, snapshot, ...(output ? { output } : {}) }
}
