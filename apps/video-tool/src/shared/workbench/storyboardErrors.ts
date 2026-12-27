/** Only bounded identities and reviewed error codes cross the bridge; never provider messages. */
export type StoryboardErrorDto = Readonly<{ code: string; retryable: boolean; nodeId?: string; edgeId?: string; portId?: string }>
const canvasCodes = new Set(['upstream_media_empty','upstream_text_empty','upstream_selection_missing','upstream_artifact_missing','upstream_artifact_invalid','material_source_missing','material_hash_missing','material_media_incompatible','material_mention_model_unsupported','incompatible_media','missing_artifact','model_protocol_retired','model_unconfigured'])
export const isStoryboardErrorCode = (code: unknown): code is string => typeof code === 'string' && (/^(?:storyboard|generation_owner|content)_[a-z0-9_]{1,70}$/u.test(code) || canvasCodes.has(code))
export function storyboardErrorDto(value: unknown): StoryboardErrorDto | undefined {
  if (!value || typeof value !== 'object') return undefined
  const source = value as Record<string, unknown>
  if (!isStoryboardErrorCode(source.code) || typeof source.retryable !== 'boolean') return undefined
  const result: { code: string; retryable: boolean; nodeId?: string; edgeId?: string; portId?: string } = { code: source.code, retryable: source.retryable }
  for (const key of ['nodeId','edgeId','portId'] as const) if (typeof source[key] === 'string' && /^[\w:.-]{1,160}$/u.test(source[key])) result[key] = source[key]
  return Object.freeze(result)
}
export function storyboardContextErrorMessage(error: unknown, language: 'zh' | 'en'): string {
  const code = error && typeof error === 'object' ? (error as {code?: unknown}).code : undefined
  const messages: Record<string, readonly [string,string]> = {
    upstream_media_empty:['请先上传素材或断开连接','Upload media or disconnect this input'],
    upstream_text_empty:['请先填写文本或断开连接','Enter text or disconnect this input'],
    upstream_selection_missing:['请选择上游结果','Select an upstream result'],
    upstream_artifact_missing:['素材已丢失，请重新上传','Media is missing. Upload it again'],
    upstream_artifact_invalid:['素材已失效，请重新选择','Media is unavailable. Select it again'],
    material_source_missing:['素材已丢失，请重新上传','Media is missing. Upload it again'],
    material_hash_missing:['素材已丢失，请重新上传','Media is missing. Upload it again'],
    storyboard_input_changed:['上下文已更新，请重试','Context changed. Try again'],
    storyboard_target_deleted:['来源镜头已删除','The source shot was deleted'],
    storyboard_columns_fixed:['分镜列固定，可改名、调序或隐藏','Storyboard columns are fixed. Rename, reorder or hide them.'],
    storyboard_column_read_only:['旧视频列仅供查看','This legacy video column is read-only.'],
    storyboard_generation_required:['请先生成或采用分镜视频提示词','Generate or adopt a video prompt first.'],
    storyboard_source_missing:['分镜连接已断开，请重新连接','The storyboard connection was removed. Reconnect it'],
    storyboard_original_missing:['素材已丢失，请重新上传','Media is missing. Upload it again'],
    storyboard_row_missing:['来源镜头已删除','The source shot was deleted'],
    storyboard_row_deleted:['来源镜头已删除','The source shot was deleted'],
    storyboard_book_missing:['来源分镜本不可用','The source storyboard is unavailable'],
    storyboard_reference_unsupported:['当前模型不支持此素材','This model does not support this media'],
    material_media_incompatible:['当前模型不支持此素材','This model does not support this media'],
    material_mention_model_unsupported:['当前模型不支持此素材','This model does not support this media'],
    incompatible_media:['当前模型不支持此素材','This model does not support this media'],
    model_protocol_retired:['此模型服务已停用，请重新选择','This model service is retired. Select another model'],
    model_unconfigured:['请先选择模型','Select a model first'],
  }
  return (typeof code === 'string' ? messages[code] : undefined)?.[language === 'zh' ? 0 : 1] ?? (language === 'zh' ? '暂时无法读取上下文' : 'Context is temporarily unavailable')
}
