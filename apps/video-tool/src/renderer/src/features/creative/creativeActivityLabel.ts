import type { CreativeConversationEvent, CreativeEvent, CreativeRunState } from '../../../../shared/creative/contracts'

const roles: Record<string, readonly [string, string]> = {
  canvas_production: ['画板调度', 'Canvas coordinator'], canvas: ['画板', 'Canvas'],
  generation: ['媒体生成', 'Generation'], plugin: ['插件', 'Plugin'],
  director: ['导演台', 'Director'], photocraft: ['图片编辑', 'Image editor'], creative: ['创作', 'Creative'],
  animation: ['动画', 'Animation'], sound: ['声音', 'Sound'], editing: ['剪辑', 'Editing'],
  review: ['审核', 'Review'], storyboard: ['分镜', 'Storyboard'],
}

export function creativeRoleLabel(role: string, language: 'zh' | 'en'): string {
  return Object.hasOwn(roles, role) ? roles[role]![language === 'zh' ? 0 : 1] : language === 'zh' ? '协作任务' : 'Agent task'
}

export function creativeWorkIssue(state: string, error: unknown, language: 'zh' | 'en'): string | undefined {
  const zh = language === 'zh'
  if (state === 'reconciliation_required') return zh ? '结果尚未确认。请核对原任务，避免重复提交。' : 'Check the original task before submitting again. Its outcome is unknown.'
  if (state !== 'failed') return
  if (error === 'canvas_production_plan_missing') return zh ? '画板助手未提交制作计划，生成尚未开始。' : 'The canvas agent did not submit a plan. Generation has not started.'
  if (error === 'goal_conditions_incomplete') return zh ? '部分要求尚未完成，请对照指令检查已保存的作品。' : 'Some requirements are unmet. Check the saved work against the instruction.'
  if (error === 'delivery_check_failed') return zh ? '未能核实完整交付，请检查已保存的作品和原件。' : 'Delivery could not be verified. Check the saved work and originals.'
  return zh ? '任务未能完成，请查看执行记录。' : 'The task could not finish. Review its activity.'
}

export const workStatusLabels = {
  queued: ['排队中', 'Queued'], ready: ['准备就绪', 'Ready'], running: ['执行中', 'Running'],
  waiting_dependency: ['等待依赖成果', 'Waiting for dependencies'], waiting_generation: ['等待生成', 'Waiting for generation'],
  waiting_user: ['等待你的操作', 'Waiting for you'], paused: ['已暂停', 'Paused'], succeeded: ['已完成', 'Completed'],
  failed: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], reconciliation_required: ['待核对', 'Needs reconciliation'],
} as const

export function creativeWorkStatusLabel(state: string, language: 'zh' | 'en'): string {
  return Object.hasOwn(workStatusLabels, state) ? workStatusLabels[state as keyof typeof workStatusLabels][language === 'zh' ? 0 : 1] : language === 'zh' ? '状态未知' : 'Unknown state'
}

const runStatusLabels: Readonly<Record<CreativeRunState, readonly [string, string]>> = {
  idle: ['等待输入', 'Ready'], submitting: ['提交中', 'Submitting'], queued: ['已排队', 'Queued'],
  running: ['执行中', 'Running'], waiting_tool: ['工具执行中', 'Running tool'], waiting_media: ['等待媒体生成', 'Waiting for media'],
  waiting_user: ['等待你的操作', 'Waiting for you'], paused: ['已暂停', 'Paused'], stopping: ['正在停止', 'Stopping'],
  interrupted: ['执行中断，待核对', 'Interrupted; review required'], reconciliation_required: ['待核对', 'Needs reconciliation'],
  completed: ['已完成', 'Completed'], failed_before_submit: ['尚未提交', 'Not submitted'], failed: ['执行失败', 'Failed'],
}

export function creativeRunStatusLabel(state: CreativeRunState, language: 'zh' | 'en'): string {
  return runStatusLabels[state][language === 'zh' ? 0 : 1]
}

const exactToolLabels: Readonly<Record<string, readonly [string, string]>> = {
  project_document: ['项目文档', 'Project document'],
  request_decision: ['项目决定', 'Project decision'], read_decision: ['项目决定', 'Project decision'],
  delivery_collect: ['原任务交付核对', 'Original delivery check'], models_available: ['可用模型', 'Available models'],
}
const toolFamilyLabels = [
  ['canvas_', ['画板操作', 'Canvas action']],
  ['chat_text_', ['Chat 文本', 'Chat text']], ['chat_audio_', ['Chat 音频', 'Chat audio']],
  ['chat_image_', ['Chat 图片', 'Chat image']], ['chat_video_', ['Chat 视频', 'Chat video']],
  ['chat_media_', ['Chat 媒体', 'Chat media']], ['chat_', ['聊天作品操作', 'Chat content action']],
  ['storyboard_', ['分镜操作', 'Storyboard action']], ['director_', ['导演台操作', 'Director action']],
  ['photocraft_', ['图片编辑', 'Image editor']],
  ['animation_', ['动画操作', 'Animation action']], ['generation_', ['媒体生成', 'Media generation']],
  ['library_', ['素材操作', 'Asset action']], ['template_', ['模板操作', 'Template action']],
  ['project_', ['项目操作', 'Project action']], ['harness_', ['协作任务', 'Agent task']],
  ['skill_', ['技能扩展', 'Skill extension']], ['ext_', ['扩展工具', 'Extension tool']],
] as const

/** Business-facing names never derive visible text from a runtime tool ID.
 * Exact IDs remain on the event/diagnostic data; unknown tools stay readable. */
export function creativeToolLabel(tool: string | undefined, language: 'zh' | 'en'): string {
  const exact = tool && Object.hasOwn(exactToolLabels, tool) ? exactToolLabels[tool] : undefined
  const labels = exact ?? toolFamilyLabels.find(([prefix]) => tool?.startsWith(prefix))?.[1] ?? ['业务操作', 'Project action']
  return labels[language === 'zh' ? 0 : 1]
}

/** These are product verbs, not text derived from a tool's wire identifier.
 * Main's scoped, allowlisted projection takes precedence when available. */
const toolActionLabels: Readonly<Record<string, readonly [string, string]>> = {
  project_context: ['读取项目概况', 'Read project overview'], project_context_page: ['读取项目资料列表', 'Read project records'],
  project_context_read: ['读取项目资料内容', 'Read project record contents'], project_session_messages: ['读取会话历史', 'Read conversation history'],
  project_files: ['查看项目文件', 'Inspect project files'], project_document: ['保存项目文档', 'Save project document'],
  project_create_task: ['创建工作区作品', 'Create workspace content'], models_available: ['查看可用模型', 'Inspect available models'],
  native_modules: ['查看原生能力', 'Inspect native capabilities'], native_load_modules: ['准备原生工具', 'Prepare native tools'],
  native_schema_read: ['读取工具参数要求', 'Read tool requirements'], native_goal_read: ['读取创作目标', 'Read creative goal'],
  native_goal_check: ['核对创作目标', 'Check creative goal'], native_delivery_check: ['核对交付内容', 'Check delivery'],
  delivery_collect: ['收集原生结果', 'Collect native results'], request_decision: ['请求你的决定', 'Request your decision'],
  read_decision: ['读取已保存的决定', 'Read saved decision'], harness_work: ['查看协作任务', 'Inspect agent tasks'],
  canvas_read: ['读取画板', 'Read canvas'], canvas_create_nodes: ['添加画板节点', 'Add canvas nodes'], canvas_apply: ['修改画板', 'Edit canvas'],
  canvas_generate: ['生成画板媒体', 'Generate canvas media'], canvas_prepare_mask_edit: ['准备蒙版编辑', 'Prepare masked edit'],
  chat_text_write: ['写入 Chat 文本', 'Write Chat text'], chat_text_generate: ['生成 Chat 文本', 'Generate Chat text'],
  chat_audio_generate: ['生成 Chat 音频', 'Generate Chat audio'], chat_image_generate: ['生成 Chat 图片', 'Generate Chat image'],
  chat_video_generate: ['生成 Chat 视频', 'Generate Chat video'], chat_result_to_canvas: ['将 Chat 结果放入画板', 'Place Chat result on canvas'],
  storyboard_create: ['创建分镜本', 'Create storyboard'], storyboard_apply: ['修改分镜', 'Edit storyboard'],
  storyboard_generate: ['生成分镜内容', 'Generate storyboard content'], storyboard_list: ['查看分镜本列表', 'List storyboards'],
  storyboard_window: ['读取分镜行与单元格', 'Read storyboard rows and cells'],
  director_create: ['创建导演场景', 'Create director scene'], director_apply: ['修改导演场景', 'Edit director scene'],
  director_render: ['渲染导演场景', 'Render director scene'], director_list: ['查看导演场景列表', 'List director scenes'],
  photocraft_list: ['列出图片作品', 'List image documents'], photocraft_read: ['读取图层', 'Read image layers'],
  photocraft_create: ['新建图片', 'Create image'], photocraft_edit: ['编辑图片', 'Edit image'],
  animation_create: ['创建动画工程', 'Create animation'], animation_get: ['读取动画工程', 'Read animation'],
  animation_compile: ['编译动画', 'Compile animation'], animation_preview: ['预览动画', 'Preview animation'],
  animation_render: ['渲染动画', 'Render animation'], animation_adopt: ['采用动画结果', 'Adopt animation result'],
  library_read: ['读取素材', 'Read asset'], library_list: ['查看素材列表', 'List assets'], library_text: ['保存文本素材', 'Save text asset'],
  template_list: ['查看模板列表', 'List templates'], template_read: ['读取模板', 'Read template'],
  template_save_commit: ['保存模板', 'Save template'], template_apply: ['应用模板', 'Apply template'],
}

/** Optional Main projection is structurally compatible with older events.
 * Renderer never formats raw arguments, result objects, paths or identities. */
export type CreativeActivityProjection = NonNullable<CreativeConversationEvent['activity']>
export type CreativeActivityEvent = CreativeConversationEvent

export function creativeToolActionLabel(event: CreativeActivityEvent, language: 'zh' | 'en'): string {
  if (event.activity?.action) return event.activity.action[language]
  const labels = event.tool && Object.hasOwn(toolActionLabels, event.tool) ? toolActionLabels[event.tool] : undefined
  return labels?.[language === 'zh' ? 0 : 1]
    ?? (language === 'zh' ? event.messageZh : event.messageEn) ?? event.text ?? creativeToolLabel(event.tool, language)
}

const readActions = new Set(['project_context', 'project_context_page', 'project_context_read', 'project_session_messages', 'project_files', 'models_available', 'native_modules', 'native_schema_read', 'native_goal_read', 'read_decision', 'harness_work', 'canvas_read', 'storyboard_list', 'storyboard_window', 'director_list', 'photocraft_list', 'photocraft_read', 'animation_get', 'library_read', 'library_list', 'template_list', 'template_read'])

export function creativeActivityIsRead(event: CreativeActivityEvent): boolean {
  return event.activity?.category === 'read' || (!event.activity?.category && !!event.tool && readActions.has(event.tool))
}

/** Activity titles describe business actions. Runtime wire metadata remains in
 * the collapsed diagnostic record and never substitutes for a delivery. */
export function creativeActivityLabel(event: CreativeEvent, language: 'zh' | 'en'): string {
  const zh = language === 'zh'
  const labels: Record<string, readonly [string, string]> = {
    project_created: ['项目已建立', 'Project created'], task_created: ['子任务已建立', 'Task created'],
    session_created: ['会话已建立', 'Conversation created'], work_updated: ['协作工作状态已更新', 'Agent work updated'],
    document_saved: ['项目作品已保存', 'Document saved'], project_updated: ['项目已更新', 'Project updated'],
    decision_requested: ['等待你的决定', 'Waiting for your decision'], decision_answered_by_human: ['已保存你的决定', 'Your decision was saved'],
    decision_revised_by_human: ['决定已修改，请重审相关工作', 'Decision changed; review related work'],
    runtime_compatibility_issue: ['运行时需要核对', 'Runtime needs reconciliation'],
  }
  const entry = labels[event.type]
  if (entry) return entry[zh ? 0 : 1]
  if (event.type === 'tool_completed') {
    const data = event.data && typeof event.data === 'object' ? event.data as Record<string, unknown> : {}
    const tool = String(data.tool ?? '')
    const group = creativeToolLabel(tool, language)
    const phase: readonly [string, string] = data.phase === 'accepted' || data.phase === 'queued' ? ['已受理', 'accepted']
      : data.phase === 'waiting' ? ['仍在等待', 'pending']
        : data.phase === 'unknown' ? ['需要核对', 'needs reconciliation'] : ['回执已保存', 'receipt saved']
    return zh ? `${group}：${phase[0]}` : `${group}: ${phase[1]}`
  }
  return zh ? '项目活动' : 'Project activity'
}
