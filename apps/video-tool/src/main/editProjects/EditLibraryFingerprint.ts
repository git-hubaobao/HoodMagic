import { createHash } from 'node:crypto'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import { libraryIdentity, libraryRevision } from '../../shared/workbench/libraryValidation'

// Library placements can be private to another domain. Carry only the digest
// needed to distinguish a retry of the same operation from a changed selection.
// Called on local writes, receipt replay and legacy local capture. Never repair
// foreign project files on read: they must already have canonical fingerprints.
export function editLibraryFingerprint(value: unknown): unknown {
  if (!isRecord(value) || value.type !== 'referenceAsset') return value
  const keys = ['type', 'editProjectId', 'operationId', 'expectedRevision']
  const selection = value.selection
  let parts: readonly unknown[]
  if (hasExactKeys(value, [...keys, 'assetId'])) {
    parts = ['asset', libraryIdentity(value.assetId)]
  } else if (hasExactKeys(value, [...keys, 'selection']) && isRecord(selection) &&
    hasExactKeys(selection, ['entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'])) {
    parts = ['placement', libraryIdentity(selection.entryId), libraryIdentity(selection.placementId),
      libraryRevision(selection.expectedEntryRevision), libraryRevision(selection.expectedPlacementRevision)]
  } else if (hasExactKeys(value, [...keys, 'selectionHash']) && typeof value.selectionHash === 'string' && /^[a-f0-9]{64}$/u.test(value.selectionHash)) {
    return value
  } else throw new Error('edit_project_asset_request_invalid')
  const { type, editProjectId, operationId, expectedRevision } = value
  return { type, editProjectId, operationId, expectedRevision,
    selectionHash: createHash('sha256').update(JSON.stringify(parts)).digest('hex') }
}
