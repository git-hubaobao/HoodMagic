import { storyboardIdentity } from '../../../shared/workbench/storyboardValidation'
import { sbFail, storyboardFingerprint } from './SqliteStoryboardRecords'
import type { StoryboardShotSnapshotRecord } from './StoryboardStoreContracts'

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return sbFail('storyboard_snapshot_mismatch', 'A retained snapshot record is required.')
  return value as Record<string, unknown>
}
const same = (a: unknown, b: unknown): boolean => storyboardFingerprint(a) === storyboardFingerprint(b)
const fail = (): never =>
  sbFail('storyboard_snapshot_mismatch', 'A derived snapshot must preserve its exact retained recipe and Canvas owner.')
/** A Main-only model rebind may derive from retained history, never from mutable source rows. */
export function validateStoryboardDerivedSnapshot(
  source: StoryboardShotSnapshotRecord,
  next: StoryboardShotSnapshotRecord,
): void {
  const before = object(source.snapshot),
    after = object(next.snapshot),
    owner = object(before.canvasOwner),
    nextOwner = object(after.canvasOwner)
  const frozen = object(before.compiled),
    compiled = object(after.compiled),
    preview = object(frozen.preview),
    nextPreview = object(compiled.preview)
  const config = object(preview.configuration),
    nextConfig = object(nextPreview.configuration)
  const { modelConfigId: oldModel, ...parameters } = config
  const { modelConfigId: nextModel, ...nextParameters } = nextConfig
  void oldModel
  storyboardIdentity(nextModel)
  const history = object(after.historySource)
  if (
    source.snapshotId === next.snapshotId ||
    before.foreignHistory !== true ||
    after.foreignHistory === true ||
    source.bookId !== next.bookId ||
    source.rowId !== next.rowId ||
    !same(source.acceptedRevisions, next.acceptedRevisions) ||
    !same(source.contentIds, next.contentIds) ||
    owner.workflowId !== nextOwner.workflowId ||
    owner.nodeId !== nextOwner.nodeId ||
    !owner.workflowId ||
    !owner.nodeId ||
    nextOwner.modelConfigId !== nextModel ||
    history.snapshotId !== source.snapshotId ||
    preview.bookId !== nextPreview.bookId ||
    preview.rowId !== nextPreview.rowId ||
    nextPreview.bookId !== next.bookId ||
    nextPreview.rowId !== next.rowId ||
    !same(frozen.acceptedRevisions, compiled.acceptedRevisions) ||
    !same(compiled.acceptedRevisions, next.acceptedRevisions) ||
    !same(frozen.references, compiled.references) ||
    !same(before.canvasReferences ?? [], after.canvasReferences ?? []) ||
    !same(preview.segments, nextPreview.segments) ||
    !same(parameters, nextParameters) ||
    (frozen.promptSource ?? preview.prompt) !== compiled.promptSource ||
    nextPreview.state !== 'ready' ||
    nextPreview.semanticHash !== next.semanticHash ||
    compiled.compilerVersion !== next.compilerVersion ||
    !Array.isArray(nextPreview.diagnostics) ||
    nextPreview.diagnostics.some((d) => object(d).severity === 'error')
  )
    fail()
}
