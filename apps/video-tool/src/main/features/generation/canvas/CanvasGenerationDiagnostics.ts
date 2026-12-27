import type { CanvasGraphDiagnostic } from '@hoodmagic/video-core'

/** Safe, renderer-facing diagnostics for Canvas preflight/start failures. */
export type CanvasGenerationDiagnosticCode =
  | CanvasGraphDiagnostic['code']
  | 'video_annotation_unsaved'
  | 'invalid_request'
  | 'revision_conflict'
  | 'command_conflict'
  | 'snapshot_mismatch'
  | 'upstream_media_empty'
  | 'upstream_text_empty'
  | 'upstream_selection_missing'
  | 'upstream_artifact_missing'
  | 'upstream_artifact_invalid'
  | 'model_unconfigured'
  | 'model_protocol_retired'
  | 'generation_unavailable'
  | 'material_source_missing'
  | 'material_selection_missing'
  | 'material_transport_unavailable'
  | 'material_media_incompatible'
  | 'material_asset_stale'
  | 'material_artifact_stale'
  | 'material_mention_invalid'
  | 'material_mention_unbound'
  | 'material_mention_cross_target'
  | 'material_mention_media_mismatch'
  | 'material_mention_model_unsupported'
  | 'material_mention_reference_limit'
  | 'material_mention_mode_conflict'
  | 'material_mention_selection_missing'
  | 'image_editor_source_missing'
  | 'image_editor_source_ambiguous'
  | 'image_editor_source_stale'
  | 'image_editor_source_cross_node'
  | 'image_editor_mask_missing'
  | 'image_editor_input_order_invalid'
  | 'prompt_too_long'
  | 'audio_parameter_schema_mismatch'
  | 'audio_reference_media_unsupported'
  | 'audio_reference_media_mixed'
  | 'internal_error'

export type CanvasGenerationDiagnostic = Readonly<{
  code: CanvasGenerationDiagnosticCode
  message: string
  nodeId: string
  portId: string
  path?: string
  edgeId?: string
  retryable?: boolean
}>

export type CanvasGenerationPreflightResult = Readonly<{
  ok: boolean
  workflowId: string
  nodeId: string
  workflowRevision: number
  mediaKind?: 'text' | 'image' | 'audio' | 'video'
  fingerprint?: string
  imageSize?: string
  diagnostics: readonly CanvasGenerationDiagnostic[]
}>

const safeMessage = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string' || !value.trim()) return fallback
  return value.trim().slice(0, 512)
}

export const canvasGenerationDiagnostic = (
  input: Pick<CanvasGenerationDiagnostic, 'code' | 'nodeId' | 'portId'> &
    Partial<Pick<CanvasGenerationDiagnostic, 'path' | 'edgeId' | 'retryable'>> & { message?: unknown },
): CanvasGenerationDiagnostic =>
  Object.freeze({
    code: input.code,
    message: safeMessage(input.message, 'Canvas generation cannot run.'),
    nodeId: input.nodeId,
    portId: input.portId,
    ...(input.path ? { path: input.path } : {}),
    ...(input.edgeId ? { edgeId: input.edgeId } : {}),
    ...(input.retryable === undefined ? {} : { retryable: input.retryable }),
  })

/** Converts arbitrary Main errors to a bounded, fail-closed diagnostic. */
export const diagnosticFromError = (
  error: unknown,
  identity: Readonly<{ workflowId: string; nodeId: string }>,
): CanvasGenerationDiagnostic => {
  const candidate = error as { code?: unknown; message?: unknown }
  const code = typeof candidate.code === 'string' ? candidate.code : 'internal_error'
  const known = new Set<CanvasGenerationDiagnosticCode>([
    'video_annotation_unsaved',
    'cycle',
    'missing_input',
    'incompatible_media',
    'missing_artifact',
    'model_unconfigured',
    'invalid_graph',
    'invalid_request',
    'revision_conflict',
    'command_conflict',
    'snapshot_mismatch',
    'upstream_media_empty',
    'upstream_text_empty',
    'upstream_selection_missing',
    'upstream_artifact_missing',
    'upstream_artifact_invalid',
    'generation_unavailable',
    'model_protocol_retired',
    'material_source_missing',
    'material_selection_missing',
    'material_transport_unavailable',
    'material_media_incompatible',
    'material_asset_stale',
    'material_artifact_stale',
    'material_mention_invalid',
    'material_mention_unbound',
    'material_mention_cross_target',
    'material_mention_media_mismatch',
    'material_mention_model_unsupported',
    'material_mention_reference_limit',
    'material_mention_mode_conflict',
    'material_mention_selection_missing',
    'image_editor_source_missing',
    'image_editor_source_ambiguous',
    'image_editor_source_stale',
    'image_editor_source_cross_node',
    'image_editor_mask_missing',
    'image_editor_input_order_invalid',
    'prompt_too_long',
    'audio_parameter_schema_mismatch',
    'audio_reference_media_unsupported',
    'audio_reference_media_mixed',
    'internal_error',
  ])
  return canvasGenerationDiagnostic({
    code: known.has(code as CanvasGenerationDiagnosticCode)
      ? (code as CanvasGenerationDiagnosticCode)
      : 'internal_error',
    message: candidate.message,
    nodeId: identity.nodeId,
    portId: 'graph',
    retryable: false,
  })
}

export const failedPreflight = (
  identity: Readonly<{ workflowId: string; nodeId: string; workflowRevision: number }>,
  diagnostic: CanvasGenerationDiagnostic,
): CanvasGenerationPreflightResult =>
  Object.freeze({
    ok: false,
    workflowId: identity.workflowId,
    nodeId: identity.nodeId,
    workflowRevision: identity.workflowRevision,
    diagnostics: Object.freeze([diagnostic]),
  })
