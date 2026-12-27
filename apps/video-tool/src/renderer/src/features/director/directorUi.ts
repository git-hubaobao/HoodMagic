import type { DirectorExportState } from '../../../../shared/workbench/director'
export type DirectorLanguage = 'zh' | 'en'
export const directorText = (language: DirectorLanguage) => (zh: string, en: string): string => language === 'zh' ? zh : en
const messages: Record<string, readonly [string, string]> = {
  director_purge_canvas_referenced: ['画板仍在引用这个场景。请先移除画板上的场景节点。','Remove the scene nodes from Canvas before deleting this scene.'],
  director_purge_requires_trash: ['请先移入回收站。','Move to trash first.'],
  director_purge_unverified: ['暂时无法核对画板引用，请刷新后重试。','Cannot check Canvas references. Refresh and retry.'],
  director_model_invalid: ['请使用 8 MB 以内、不含外部贴图且最多一万三角面的静态 OBJ 或 FBX。', 'Select a static OBJ or FBX up to 8 MB and 10,000 triangles without external textures.'],
  director_scene_version_unsupported: ['当前版本无法读取这个场景。原件已保留，请返回目录并用兼容版本打开。','Unsupported scene. The original is preserved. Return to the catalog and open in a compatible version.'],
  director_track_unsupported: ['角色轨道无法读取，原件已保留。','Unsupported actor track. The original is preserved.'],
  director_path_invalid: ['请绘制更长的路径，镜头至少需要两帧。','Draw a longer path and use at least two frames.'],
  director_pose_pending: ['请先记录机位或放弃本次机位，再跳转、播放或离开。待记录姿态已随场景保留。', 'Record or discard the pending pose before seeking, playing or leaving. The pending pose is preserved with the scene.'],
  director_keyframes_missing: ['当前镜头内还没有已记录机位。', 'This shot has no recorded camera poses.'],
  director_preview_invalid: ['场景预览无法读取，场景内容仍保留。', 'The scene preview could not be read. Scene content is preserved.'],
  director_revision_conflict: ['场景已在其他位置更新。本地草稿仍在，请查看恢复副本后决定使用哪一版。', 'The saved scene changed elsewhere. Your local draft is preserved; review the recovery copies before deciding.'],
  director_recovery_conflict: ['恢复副本已更新，请重新查看。没有覆盖较新的副本。', 'The recovery copy changed. Review the available copies again; newer work was not overwritten.'],
  director_recovery_acknowledgement_pending: ['上次恢复操作尚未确认。请先重试同一操作，不要切换恢复决定。', 'The previous recovery decision is not acknowledged. Retry that same action before choosing a different version.'],
  director_save_acknowledgement_invalid: ['保存回执与提交的场景不一致。当前草稿仍在，请重试保存后再离开。', 'The save response did not match the submitted scene. Your draft is still open. Retry before leaving.'],
  director_acknowledgement_timeout: ['操作回复超时，结果尚未确认。重试会沿用同一操作身份，不会重复创建。', 'The acknowledgement timed out. Retry retains the same operation identity rather than creating a duplicate.'],
  director_scene_unavailable: ['场景不存在或已移入回收站。原导出文件不受影响。', 'The scene is missing or in the recycle bin. Existing export originals are unchanged.'],
  director_source_unavailable: ['导出来源暂时不可用。请保留原件并重试读取。', 'The export source is unavailable. Keep the original and retry reading it.'],
  director_target_missing: ['所选对话或画板已删除。原件仍保留在素材库，请另选目标。', 'The selected Chat or Canvas was deleted. The original remains in the library; choose another destination.'],
  director_target_revision_conflict: ['目标草稿或画板已修改，没有覆盖新内容。请重新选择目标。', 'The destination draft or Canvas changed. Its newer content was not overwritten; select the destination again.'],
  director_object_locked: ['请先解锁对象，再移动、旋转、缩放或删除。', 'Unlock the object before moving, rotating, scaling or deleting it.'],
  director_duplicate_frame: ['该帧已有关键帧。请选择空闲帧，不会覆盖另一关键帧。', 'That frame already has a keyframe. Choose an unoccupied frame; no keyframe was overwritten.'],
  director_number_invalid: ['数值超出支持范围，请检查输入。', 'The value is outside the supported range. Check the input.'],
  director_field_invalid: ['输入尚未完成或超出范围。请修正，或按 Esc 还原这个输入框。', 'An input is incomplete or outside its range. Correct it, or press Esc to restore that field.'],
  director_field_changed: ['这个字段的来源已改变。请按 Esc 读取当前值后再编辑。', 'The field source changed. Press Esc to load its current value before editing.'],
  director_camera_degenerate: ['机位经过了注视目标。请移动目标，或改用旋转角度控制。', 'The camera would pass through its target. Move the target or use explicit rotation.'],
  director_camera_invalid: ['请至少保留一个机位、镜头和关键帧。', 'Retain at least one camera, shot and camera keyframe.'],
  director_name_invalid: ['名称不能为空，最多 240 个字符。', 'A name is required, with at most 240 characters.'],
  director_scene_limit: ['场景内容达到上限：256 个对象、24 个机位、64 个镜头，每机位 240 个关键帧。', 'Scene limits: 256 objects, 24 cameras, 64 shots and 240 keyframes per camera.'],
  director_asset_unavailable: ['纹理原件缺失或内容发生变化。场景数据保留，请重新选择原件。', 'A texture original is missing or changed. The scene is preserved; select the original again.'],
  director_texture_selection_changed: ['所选图片已更新，请重新选择素材。', 'The selected image changed. Select the material again.'],
  director_texture_memory_limit: ['纹理须为单帧图片，最长边不超过 4096 像素；场景解码总量也受限制。', 'Textures must be single-frame images no larger than 4096 pixels per side; total decoded scene size is also limited.'],
  director_webgl_unavailable: ['当前窗口无法建立 WebGL 2 上下文。场景和数值编辑仍保留，可重试视口。', 'This window cannot create a WebGL 2 context. Scene data and numeric editing remain available; retry the viewport.'],
  director_render_context_lost: ['图形上下文已中断。场景数据保留，请重试视口或导出。', 'The graphics context was lost. Scene data is preserved; retry the viewport or export.'],
  director_export_interrupted: ['导出已中断。可使用该任务冻结的场景重新导出。', 'The export was interrupted. Retry with that job’s frozen scene.'],
  director_reference_missing: ['所选对象、机位或素材已不存在，请重新选择。', 'The selected object, camera or material no longer exists. Select it again.'],
  director_target_in_use: ['机位正在跟随此对象。请先在机位面板解除绑定，再删除对象。', 'A camera follows this object. Unbind it in the camera panel before deleting it.'],
  director_page_changed: ['场景列表已变化，请刷新后继续翻页。', 'The scene list changed. Refresh before loading more.'],
}
export function directorError(error: unknown, language: DirectorLanguage): string {
  const code = typeof error === 'string' ? error : (error as { code?: unknown })?.code
  const message = typeof code === 'string' ? messages[code] : undefined
  return message?.[language === 'zh' ? 0 : 1] ?? directorText(language)('操作没有完成。已有场景和原件保留，请重试；未确认的写入不会被当成成功。', 'The operation did not finish. Existing scenes and originals are preserved. Retry; an unacknowledged write is not treated as successful.')
}
export const directorCode = (error: unknown): string => {
  const code = typeof error === 'string' ? error : (error as { code?: unknown })?.code
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,99}$/u.test(code) ? code : 'director_operation_failed'
}
export function directorJobState(state: DirectorExportState, language: DirectorLanguage): string {
  const labels: Record<DirectorExportState, readonly [string, string]> = { queued: ['排队中', 'Queued'], rendering: ['逐帧渲染', 'Rendering frames'], encoding: ['编码中', 'Encoding'], verifying: ['核验原件', 'Verifying original'], publishing: ['写入素材库', 'Adding to library'], completed: ['已完成', 'Completed'], failed: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], interrupted: ['已中断', 'Interrupted'] }
  return labels[state][language === 'zh' ? 0 : 1]
}
export const directorIsJobActive = (state: DirectorExportState): boolean => ['queued', 'rendering', 'encoding', 'verifying', 'publishing'].includes(state)
export async function directorRequest<T>(request: Promise<T>, timeoutMs = 30_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('Director acknowledgement timed out'), { code: 'director_acknowledgement_timeout' })), timeoutMs) })
  try { return await Promise.race([request, timeout]) } finally { clearTimeout(timer) }
}
