import { readChatAudioFailure } from '../../../../shared/ipc/chatAudio'

const zh = {
  audio: '音频生成', speech: '语音', music: '音乐', video_to_sound: '视频生音效', text_to_sound: '文生音效', soundPrompt: '音效描述', soundPlaceholder: '描述需要的环境声与音效…', model: '模型', chooseModel: '选择音频模型', parameters: '声音与输出',
  prompt: '朗读内容', musicPrompt: '音乐描述', promptPlaceholder: '写下要朗读的文字…', musicPlaceholder: '描述曲风、节奏与氛围…', lyrics: '歌词', instruction: '演绎说明',
  instrumental: '纯音乐', inputMode: '创作方式', description: '按描述', lyricsMode: '按歌词', autoLyrics: '自动作词',
  references: '参考素材', addReference: '添加参考', removeReference: '移除参考', referenceNote: '只引用已选择的原件；更换模型不会悄悄删除参考。',
  select: '选择', search: '搜索素材', emptyReference: '没有可用的本地参考素材', more: '加载更多', noResults: '这个会话还没有音频',
  noResultsHint: '选择语音、音乐或音效模式，按当前模式添加内容后生成。', refresh: '刷新', refreshing: '正在读取…', all: '音频记录', trash: '回收站', versions: '历史版本',
  generate: '生成音频', submitting: '正在确认提交', submitted: '已提交，结果将显示在记录中', retrySave: '重试保存', saved: '已保存', saving: '保存中', unsaved: '未保存',
  unknown: '上次提交尚未确认。当前输入已保留，不会自动再生成。', check: '查询原提交', redeliver: '查回并重发同一指令',
  retry: '重新生成', recover: '恢复原结果', cancel: '取消任务', export: '导出原件', saveLibrary: '加入素材库', addCanvas: '添加到画板', pin: '固定此版本', resume: '使用最新结果',
  restore: '恢复消息', remove: '移入回收站', close: '关闭', confirm: '确认', cancelAction: '取消', copy: '复制文字', copied: '已复制',
  acceptedInput: '已提交的内容', latestInput: '当前正在编辑', rejectedInput: '上次未被接受的内容', referenceUnavailable: '参考与当前模型不匹配，请调整后再提交。',
  conflict: '保存版本有变化', inspect: '查看已保存版本', keepLocal: '保存当前编辑', useSaved: '使用已保存版本',
  conflictHint: '不会自动覆盖任一版本。请选择要继续的内容。', waiting: '等待结果', title: '名称', destination: '目标画板', chooseCanvas: '选择已有画板',
  libraryHint: '保留已生成的原件，不重复请求供应商。',
  retryHint: '重新生成会建立一次新的模型调用，可能产生费用。恢复原结果不会重新生成。', deleteHint: '消息进入回收站；已保存的原件和用量记录仍然保留。',
  actionUnknown: '这次操作的回执尚未确认。重试仍使用原操作和原目标。', actionAgain: '查回并重试原操作', completed: '操作已完成',
  prepareCover: '准备翻唱参考', generateLyrics: '生成歌词', helperHint: '此辅助操作会调用当前模型服务，可能产生费用。只在确认后执行。',
  helperWaiting: '辅助操作进行中', helperResult: '辅助结果', applyLyrics: '使用这份歌词', helperChanged: '你已继续编辑，辅助结果未覆盖新内容。可复制后自行使用。',
  coverReady: '翻唱参考已准备，可用于本次生成', coverExpired: '参考、模型或草稿已变化，请重新准备或选择一步生成。', oneStep: '使用一步生成',
  noModel: '没有适用于此模式的音频模型。请先在设置中启用支持当前模式的型号。', disabled: '音频生成当前已关闭。已有记录与原件仍保留。',
  capped: '当前已展示 500 条记录；完整历史仍保留在存储中。', failed: '操作未完成，原内容已保留。', noOriginal: '这一版本暂无可播放的本地原件。',
  modelChanged: '已切换型号，声音与输出参数使用该型号默认值；文字与参考均保留。',
  chooseVoice: '选择音色', cloneVoice: '克隆音色', selected: '当前版本', loading: '正在读取音频…', noVersions: '暂无更早版本',
} as const
const en: Record<keyof typeof zh, string> = {
  audio: 'Audio generation', speech: 'Speech', music: 'Music', video_to_sound: 'Video to sound', text_to_sound: 'Text to sound', soundPrompt: 'Sound description', soundPlaceholder: 'Describe ambience and sound effects…', model: 'Model', chooseModel: 'Choose an audio model', parameters: 'Voice and output',
  prompt: 'Text to speak', musicPrompt: 'Music description', promptPlaceholder: 'Write the words to speak…', musicPlaceholder: 'Describe the style, rhythm and mood…', lyrics: 'Lyrics', instruction: 'Performance direction',
  instrumental: 'Instrumental', inputMode: 'Creation mode', description: 'Description', lyricsMode: 'Lyrics', autoLyrics: 'Automatic lyrics',
  references: 'References', addReference: 'Add reference', removeReference: 'Remove reference', referenceNote: 'Uses the selected original. Changing models never silently drops references.',
  select: 'Select', search: 'Search materials', emptyReference: 'No available local references', more: 'Load more', noResults: 'No audio in this conversation yet',
  noResultsHint: 'Choose speech, music or sound effects, add the required inputs, then generate.', refresh: 'Refresh', refreshing: 'Reading…', all: 'Audio history', trash: 'Trash', versions: 'Versions',
  generate: 'Generate audio', submitting: 'Confirming submission', submitted: 'Submitted. The result will appear in history.', retrySave: 'Retry saving', saved: 'Saved', saving: 'Saving', unsaved: 'Unsaved',
  unknown: 'The previous submission is not confirmed. Your current input is preserved; no automatic regeneration will occur.', check: 'Check original submission', redeliver: 'Recover or resend the same command',
  retry: 'Generate again', recover: 'Recover original result', cancel: 'Cancel task', export: 'Export original', saveLibrary: 'Save to library', addCanvas: 'Add to Canvas', pin: 'Pin this version', resume: 'Use latest result',
  restore: 'Restore message', remove: 'Move to trash', close: 'Close', confirm: 'Confirm', cancelAction: 'Cancel', copy: 'Copy text', copied: 'Copied',
  acceptedInput: 'Submitted input', latestInput: 'Current input', rejectedInput: 'Previously rejected input', referenceUnavailable: 'References do not match this model. Adjust them before submitting.',
  conflict: 'The saved version changed', inspect: 'Inspect saved version', keepLocal: 'Save current edits', useSaved: 'Use saved version',
  conflictHint: 'Neither version is overwritten automatically. Choose which one to continue.', waiting: 'Waiting for result', title: 'Name', destination: 'Destination Canvas', chooseCanvas: 'Choose an existing Canvas',
  libraryHint: 'Keeps the generated original without another provider request.',
  retryHint: 'Generating again creates a new model call and may incur a charge. Recovering an existing result does not regenerate it.', deleteHint: 'Moves this message to trash. Saved originals and usage evidence remain.',
  actionUnknown: 'The receipt is unconfirmed. Retrying uses the same operation and original destination.', actionAgain: 'Recover or retry the original operation', completed: 'Operation completed',
  prepareCover: 'Prepare cover reference', generateLyrics: 'Generate lyrics', helperHint: 'This helper calls the selected model service and may incur a charge. It runs only after confirmation.',
  helperWaiting: 'Helper operation in progress', helperResult: 'Helper result', applyLyrics: 'Use these lyrics', helperChanged: 'You continued editing. The helper did not replace your newer content. Copy its result to use it separately.',
  coverReady: 'Cover reference prepared for this generation', coverExpired: 'The reference, model or draft changed. Prepare again or explicitly choose one-step generation.', oneStep: 'Use one-step generation',
  noModel: 'No ready model for this mode. Enable a model supporting the current operation in Settings.', disabled: 'Audio generation is disabled. Existing history and originals are preserved.',
  capped: 'Showing 500 messages. Complete history remains in storage.', failed: 'The operation did not finish. Your original content is preserved.', noOriginal: 'No playable local original is available for this version.',
  modelChanged: 'Model changed. Voice and output use its defaults; text and references are preserved.',
  chooseVoice: 'Choose a voice', cloneVoice: 'Clone voice', selected: 'Current version', loading: 'Reading audio…', noVersions: 'No older versions',
}
export function chatAudioCopy(language: 'zh' | 'en'): Readonly<Record<keyof typeof zh, string>> { return language === 'zh' ? zh : en }
const messages: Record<string, readonly [string, string]> = {
  chat_audio_prompt_length: ['文字长度不符合当前型号要求，请参考输入区字数限制。', 'The text length is outside this model’s limits. Check the character counter.'],
  chat_audio_speech_text_required: ['请填写朗读文字，并移除当前型号不支持的独立演绎说明。', 'Enter text to speak and remove any separate instruction unsupported by this model.'],
  chat_audio_music_mode_unsupported: ['请选择当前型号支持的创作方式。', 'Choose a creation mode supported by this model.'],
  chat_audio_instrumental_unsupported: ['当前型号不支持纯音乐，请关闭纯音乐后继续。', 'This model does not support instrumental generation. Turn Instrumental off to continue.'],
  chat_audio_description_required: ['请先写下音乐描述。', 'Write a music description first.'],
  chat_audio_vocal_lyrics_required: ['人声音乐需要歌词。请选择按歌词或自动作词，也可以开启纯音乐。', 'Vocal music requires lyrics. Choose Lyrics or Automatic lyrics, or turn on Instrumental.'],
  chat_audio_lyrics_length: ['歌词长度不符合当前型号要求，请检查字数。中文歌词可能有独立上限。', 'Check this model’s lyric length limits. Chinese lyrics may have a separate maximum.'],
  chat_audio_cover_reference_required: ['翻唱需要选择一份可用的音频原件。', 'A cover requires one available audio original.'],
  chat_audio_parameters_changed: ['型号参数定义已有变化，请展开声音与输出并确认当前参数。', 'The model’s parameter definition changed. Open Voice and output and confirm the current parameters.'],
  chat_audio_parameter_invalid: ['音色或输出参数不可用，请重新选择。', 'A voice or output parameter is unavailable. Select a valid option.'],
  chat_audio_draft_save_timeout: ['草稿保存回执超时。当前输入已保留，重试会查询同一次保存，不覆盖其他会话。', 'The save receipt timed out. Your input is preserved; retrying reuses the same save operation.'],
  chat_audio_submission_timeout: ['提交回执超时，请查询原提交。不会自动再次生成。', 'The submission receipt timed out. Check the original submission; no automatic regeneration will occur.'],
  chat_audio_snapshot_superseded: ['这份输入已有更新版本，请检查当前文字后再提交。', 'A newer input version exists. Review the current text before submitting.'],
  chat_audio_draft_conflict: ['音频草稿已在别处变化。当前编辑已保留，请先检查两个版本。', 'The audio draft changed elsewhere. Your edits are preserved; inspect both versions.'],
  chat_audio_configuration_failed: ['暂时无法读取音频模型配置，请重试。', 'Audio model configuration could not be read. Retry.'],
  chat_audio_model_required: ['请先选择已就绪的音频模型。', 'Choose a ready audio model first.'],
  chat_audio_model_mode_mismatch: ['该型号不适用于当前音频模式。', 'This model does not support the selected audio mode.'],
  chat_audio_cover_expired: ['翻唱准备已过期或应用已重启。请重新准备，或明确选择一步生成。', 'Cover preparation expired or the app restarted. Prepare again or explicitly choose one-step generation.'],
  chat_audio_cover_changed: ['翻唱准备绑定的原件、型号或会话已变化，未发送新的请求。', 'The prepared original, model or conversation changed. No new request was sent.'],
  chat_audio_helper_outcome_unknown: ['辅助请求结果未知，不会自动重复调用。已保留原操作记录。', 'The helper outcome is unknown. It will not be called again automatically; its original operation is retained.'],
  chat_audio_reference_changed: ['参考素材已变化。请重新选择原件。', 'A reference changed. Select its original again.'],
  chat_audio_reference_invalid: ['该参考不符合当前型号要求，请检查数量与素材类型。', 'Check the reference count and media types for this model.'],
  chat_audio_attempt_active: ['该版本仍在执行，先查询状态或取消，不会重复生成。', 'This attempt is still active. Check its status or cancel it instead of generating twice.'],
  chat_audio_artifact_unavailable: ['该版本的音频原件暂时不可用。已有记录未被删除。', 'The audio original is unavailable. Its history has not been deleted.'],
  chat_audio_target_missing: ['目标画板已删除或不可用。音频原件仍保留。', 'The destination Canvas is unavailable. The audio original is preserved.'],
  canvas_revision_conflict: ['目标画板已有新修改，未覆盖它。请重新选择目标后操作。', 'The Canvas has newer edits and was not overwritten. Select the destination again.'],
  chat_audio_acceptance_unknown: ['上次提交尚未确认，请查询原提交或重发同一指令。', 'Check the previous submission or resend the same command; its outcome is unconfirmed.'],
  chat_audio_draft_save_failed: ['草稿保存失败。当前文字保留在输入区，请重试保存后离开。', 'Draft saving failed. Your current text remains in the editor. Retry before leaving.'],
  chat_audio_history_load_failed: ['记录暂时无法读取。已经显示的结果没有被清空。', 'History could not be read. Already displayed results have been retained.'],
  chat_audio_disabled: ['音频生成已关闭，无法提交新的任务。', 'Audio generation is disabled; new tasks cannot be submitted.'],
}
export function chatAudioError(error: unknown, language: 'zh' | 'en'): string {
  const code = typeof error === 'string' ? error : readChatAudioFailure(error)?.code
  const message = code ? messages[code] : undefined
  return message ? message[language === 'zh' ? 0 : 1] : chatAudioCopy(language).failed
}
export function chatAudioStatus(status: string, language: 'zh' | 'en'): string {
  const labels: Record<string, readonly [string, string]> = { accepted: ['已接受', 'Accepted'], preparing: ['准备中', 'Preparing'], prepared: ['准备完成', 'Prepared'], submitting: ['提交中', 'Submitting'], submission_unknown: ['提交结果未知', 'Submission unknown'], queued: ['排队中', 'Queued'], running: ['生成中', 'Generating'], finalizing: ['保存原件', 'Saving original'], succeeded: ['已完成', 'Completed'], failed: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], interrupted: ['已中断', 'Interrupted'], abandoned: ['已结束', 'Abandoned'] }
  return labels[status]?.[language === 'zh' ? 0 : 1] ?? (language === 'zh' ? '状态待确认' : 'Status unconfirmed')
}
