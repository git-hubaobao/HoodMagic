/** Main-only proof of a refusal before any native mutation. Mark only at the
 * owned transaction guard, never from public error codes or readback guesses.
 * CAS proof remains separate because a lease refusal is not a revision CAS. */
export type AuthoritativePreflightSource = 'animation' | 'storyboard' | 'director' | 'library'
export type AuthoritativePreflightProof = Readonly<{ source: AuthoritativePreflightSource; code: string; path?: string }>
const proofs = new WeakMap<object, AuthoritativePreflightProof>()
const diagnosticPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 240 && /^\$(?:\.[A-Za-z_]\w*|\[\d+\])*$/u.test(value)

// Pure native parser codes and explicitly owned read-only transaction guards.
// Eligibility never creates provenance without the exact owned boundary.
const parserCodes: Readonly<Record<AuthoritativePreflightSource, readonly string[]>> = {
  library: ['invalid_identity', 'invalid_name', 'invalid_revision', 'invalid_scope', 'invalid_query', 'invalid_category', 'invalid_search', 'invalid_cursor', 'invalid_page_size', 'invalid_mutation', 'invalid_delete_mode', 'folder_impact_required', 'invalid_selection', 'duplicate_selection', 'unknown_action', 'operation_conflict', 'entry_missing', 'folder_missing', 'folder_scope_mismatch', 'folder_tree_limit', 'folder_cycle', 'folder_not_empty', 'placement_missing', 'placement_trashed', 'mixed_library_scopes', 'library_revision_conflict', 'folder_impact_changed', 'library_page_changed'],
  animation: ['animation_manual_lease_active', 'animation_deletion_blocked', 'animation_identity_invalid', 'animation_number_invalid', 'animation_text_invalid', 'animation_input_invalid', 'animation_color_invalid', 'animation_fps_invalid', 'animation_size_invalid', 'animation_asset_invalid', 'animation_identity_conflict', 'animation_parameter_invalid', 'animation_layer_invalid', 'animation_keyframe_invalid', 'animation_asset_missing', 'animation_template_invalid', 'animation_format_invalid', 'animation_frame_invalid', 'animation_fade_invalid', 'workflow_revision_conflict'],
  storyboard: ['storyboard_input_invalid', 'storyboard_cell_type_mismatch', 'storyboard_parameter_invalid', 'storyboard_revision_conflict', 'storyboard_input_changed', 'workflow_revision_conflict'],
  director: ['director_input_invalid', 'director_identity_invalid', 'director_name_invalid', 'director_number_invalid', 'director_color_invalid', 'director_transform_invalid', 'director_scene_limit', 'director_object_unsupported', 'director_duplicate_frame', 'director_reference_missing', 'director_camera_invalid', 'director_camera_degenerate', 'director_asset_invalid', 'director_scene_version_unsupported', 'director_frame_rate_invalid', 'director_duplicate_identity', 'director_export_spec_invalid', 'director_edit_invalid', 'director_object_locked', 'director_object_missing', 'director_camera_missing', 'director_scene_conflict', 'director_texture_selection_changed', 'director_scene_unavailable'],
}

export function markAuthoritativePreflightRefusal<T extends Error & { code: string }>(error: T, source?: AuthoritativePreflightSource, path?: string): T {
  // Preserve the narrow legacy API used by the owned SQLite manual-lease guard.
  if (!source && error.code !== 'animation_manual_lease_active' || source && !parserCodes[source].includes(error.code)) throw new Error('Invalid authoritative preflight refusal code.')
  if (path !== undefined && !diagnosticPath(path)) throw new Error('Invalid authoritative preflight diagnostic path.')
  proofs.set(error, { source: source ?? 'animation', code: error.code, ...(path ? { path } : {}) })
  return error
}
export function authoritativePreflightProof(error: unknown): AuthoritativePreflightProof | undefined {
  return typeof error === 'object' && error !== null ? proofs.get(error) : undefined
}
/** Called only by the owned SQLite worker error decoder. Remote/MCP payloads
 * must never enter this restoration boundary. */
export function restoreAuthoritativePreflightProof<T extends Error>(error: T, proof: unknown): T {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return error
  const candidate = proof as Partial<AuthoritativePreflightProof>
  if (!candidate.source || !Object.hasOwn(parserCodes, candidate.source) || typeof candidate.code !== 'string' || !parserCodes[candidate.source].includes(candidate.code) || (error as Error & { code?: string }).code !== candidate.code) return error
  if (candidate.path !== undefined && !diagnosticPath(candidate.path)) return error
  proofs.set(error, { source: candidate.source, code: candidate.code, ...(candidate.path ? { path: candidate.path } : {}) })
  return error
}
