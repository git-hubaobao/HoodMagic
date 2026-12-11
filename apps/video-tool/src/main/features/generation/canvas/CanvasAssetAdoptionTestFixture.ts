import type { CanvasAssetAdoptionInput, CanvasAssetAdoptionResult } from '../GenerationRuntimeHostAssetAdoption'

export function canvasAssetAdoptionReceipt(input: CanvasAssetAdoptionInput): CanvasAssetAdoptionResult {
  const at = '2026-08-14T00:00:01.000Z'
  const owned = { workflowId: input.workflowId, nodeId: input.nodeId }
  const runId = 'adoption-run-1', artifactId = 'adoption-artifact-1'
  return {
    run: {
      ...owned, id: runId, commandId: input.commandId, commandFingerprint: 'fixture', mediaKind: input.mediaKind,
      purpose: 'asset_adoption', status: 'succeeded', revision: 6, submissionSequence: 1,
      inputSnapshot: { assetId: input.assetId, contentIdentity: input.contentIdentity }, configurationSnapshot: {},
      submittedBy: 'user', expectedNodeRevision: input.expectedWorkflowRevision, artifactIds: [artifactId],
      acceptedAt: at, updatedAt: at,
    },
    artifact: {
      ...owned, id: artifactId, runId, mediaKind: input.mediaKind, role: 'uploaded_asset', origin: 'uploaded_asset',
      outputIndex: 0, isPrimary: true, availability: 'available', locator: input.locator,
      contentIdentity: input.contentIdentity, metadata: input.metadata, createdAt: at,
    },
    selection: { ...owned, id: 'selection-1', policy: 'auto_latest_success', availability: 'available',
      revision: 1, hasNewerVersion: false, runId, artifactId, updatedAt: at },
  }
}
