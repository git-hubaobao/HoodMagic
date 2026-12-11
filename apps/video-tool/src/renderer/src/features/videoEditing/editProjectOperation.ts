import type { EditProject, EditProjectCommand, EditProjectCommandResult, EditProjectIpcApi, EditProjectOperationIdentity } from '../../../../shared/ipc/editProjects'

export class EditProjectOutcomeUnknown extends Error {
  constructor(readonly identity: EditProjectOperationIdentity, language: 'en' | 'zh') {
    super(language === 'zh' ? '剪辑保存结果未知。请核对原操作，不要重复提交。' : 'The edit outcome is unknown. Check the original operation instead of submitting again.')
  }
}

export async function checkEditProjectOperation(api: EditProjectIpcApi, identity: EditProjectOperationIdentity) {
  const receipt = await api.getEditProjectOperation(identity)
  if (!receipt || receipt.editProjectId !== identity.editProjectId || receipt.operationId !== identity.operationId) return
  const project = await api.getEditProject(identity.editProjectId)
  return project.id === identity.editProjectId && project.revision >= receipt.resultingRevision ? project : undefined
}

export async function runEditProjectOperation(api: EditProjectIpcApi, identity: EditProjectOperationIdentity,
  request: () => Promise<EditProjectCommandResult | undefined>, language: 'en' | 'zh'): Promise<EditProject | undefined> {
  try {
    const result = await request()
    if (!result) return undefined
    const { project, receipt } = result
    if (project.id !== identity.editProjectId || receipt.editProjectId !== identity.editProjectId ||
        receipt.operationId !== identity.operationId || project.revision < receipt.resultingRevision) throw Error('edit_project_receipt_mismatch')
    return project
  } catch (error) {
    const recovered = await checkEditProjectOperation(api, identity).catch(() => undefined)
    if (recovered) return recovered
    // Only recognized pre-write rejections may release the operation identity without a durable receipt.
    if (error instanceof Error && /(?:^|Error: )edit_project_(?:revision_conflict: expected [0-9]+, current [0-9]+|reorder_requires_simple_picture_track|reorder_requires_contiguous_clips|reorder_invalid_clip_ids|patch_invalid|history_empty|sequence_invalid|command_invalid|not_found|source_graph_revision_conflict|source_not_connected|canvas_link_conflict|asset_unavailable|asset_not_managed|asset_store_unavailable|append_unavailable|no_change|disk_file_required|asset_(?:limit|batch_invalid|request_invalid|file_invalid|unsupported_kind|identity_mismatch|in_use|reference_invalid|library_requires_local|not_found)|track_locked|track_not_found|clip_not_found|linked_cut_requires_detaching_group|track_already_exists|track_kind_mismatch|detach_source_invalid|timeline_command_invalid|timeline_collision_or_invalid_range)$/u.test(error.message)) throw error
    if (error instanceof Error && /(?:^|Error: )sequence_(?:patch_invalid|clip_missing: [^\r\n]+|clip_range_invalid: [^\r\n]+|subtitle_track_invalid: [^\r\n]+|source_not_local|source_not_regular|source_changed|source_timing_unavailable|track_locked|track_not_found|clip_not_found|linked_cut_requires_detaching_group|track_already_exists|track_kind_mismatch|asset_unavailable|detach_source_invalid|timeline_collision_or_invalid_range)$/u.test(error.message)) throw error
    throw new EditProjectOutcomeUnknown(identity, language)
  }
}

export async function applyEditProjectOperation(api: EditProjectIpcApi, command: EditProjectCommand, language: 'en' | 'zh'): Promise<EditProject> {
  const identity = { editProjectId: command.editProjectId, operationId: command.operationId }
  const result = await runEditProjectOperation(api, identity, () => api.applyEditProjectCommand(command), language)
  if (!result) throw new EditProjectOutcomeUnknown(identity, language)
  return result
}

export function newestEditProject(previous: EditProject | undefined, next: EditProject) {
  return previous?.id === next.id && previous.revision >= next.revision ? previous : next
}
