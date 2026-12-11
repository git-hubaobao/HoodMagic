/** Only a short allowed title may accompany the business action. Prompts,
 * objectives, tool payloads, local paths and credentials are never summaries. */
export function safeCreativeReviewTitle(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /(?:[a-z]:[\\/]|\\\\|https?:\/\/|bearer\s|api[_ -]?key|sk-[a-z0-9]{12,})/iu.test(value)) return undefined
  return value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 80)
}
const actions: Readonly<Record<string, readonly [string, string]>> = {
  project_document: ['保存创作文档', 'Save a creative document'], harness_delegate: ['安排创作子任务', 'Schedule a creative subtask'],
  canvas_apply: ['修改画板工作流', 'Edit a Canvas workflow'], canvas_undo: ['撤销画板编辑', 'Undo a Canvas edit'], canvas_redo: ['重做画板编辑', 'Redo a Canvas edit'], canvas_generate: ['提交画板媒体生成', 'Submit Canvas media generation'],
  canvas_adopt: ['采用画板媒体原件', 'Adopt a Canvas media original'], canvas_detach: ['移除画板媒体引用', 'Detach a Canvas media reference'],
  storyboard_create: ['创建分镜本', 'Create a Storyboard book'], storyboard_apply: ['修改分镜本', 'Edit a Storyboard book'], storyboard_undo: ['撤销分镜本编辑', 'Undo a Storyboard edit'], storyboard_redo: ['重做分镜本编辑', 'Redo a Storyboard edit'], storyboard_generate: ['提交分镜单元格生成', 'Submit Storyboard cell generation'], storyboard_attach_library: ['将媒体采用到分镜本', 'Adopt media into a Storyboard'], storyboard_add_canvas: ['将分镜本关联到画板', 'Link a Storyboard to Canvas'],
  director_create: ['创建导演场景', 'Create a Director scene'], director_save: ['保存导演场景', 'Save a Director scene'], director_edit: ['修改导演场景', 'Edit a Director scene'], director_render: ['渲染导演场景', 'Render a Director scene'], director_attach: ['采用导演台成果', 'Adopt a Director result'],
  animation_create: ['创建动画', 'Create an animation'], animation_save: ['保存动画编辑', 'Save animation edits'], animation_restore: ['恢复动画源版本', 'Restore an animation source version'], animation_render: ['渲染动画', 'Render an animation'], animation_cancel: ['停止动画渲染', 'Stop an animation render'], animation_import_asset: ['将媒体导入动画', 'Import media into an animation'], animation_adopt: ['采用已完成动画媒体', 'Adopt completed animation media'],
  chat_text_write: ['保存聊天文本作品', 'Save a Chat text work'], chat_text_restore: ['恢复聊天文本版本', 'Restore a Chat text version'], chat_text_to_canvas: ['将聊天文本送到画板', 'Send Chat text to Canvas'], chat_result_to_canvas: ['将聊天成果送到画板', 'Send a Chat result to Canvas'], chat_media_save_draft: ['保存聊天媒体草稿', 'Save a Chat media draft'],
  generation_cancel: ['停止现有媒体任务', 'Stop an existing media task'], director_render_cancel: ['停止现有导演渲染', 'Stop an existing Director render'], storyboard_cancel: ['停止现有分镜生成', 'Stop an existing Storyboard generation'],
}
export function creativeToolReviewSummary(toolName: string, args: Readonly<Record<string, unknown>>, input: Readonly<{ targetTitle?: string; mayCharge?: boolean }> = {}): { zh: string; en: string } {
  const creation = ['project_create_task', 'storyboard_create', 'director_create', 'animation_create'].includes(toolName) || toolName === 'project_document' && args.documentId === undefined
  const title = safeCreativeReviewTitle(input.targetTitle) ?? (creation ? safeCreativeReviewTitle(args.title) : undefined)
  const action = toolName === 'project_create_task' ? args.kind === 'canvas' ? ['创建画板', 'Create a Canvas'] : ['创建聊天作品', 'Create a Chat work'] : actions[toolName] ??
    (toolName.startsWith('ext_') ? ['执行已授权扩展操作', 'Run an authorized extension action'] : toolName.startsWith('chat_') && toolName.includes('generate') ? ['提交聊天媒体生成', 'Submit Chat media generation'] : toolName.startsWith('library_') ? ['更新作品库', 'Update the Library'] : toolName.startsWith('template_') ? ['应用或保存模板', 'Apply or save a template'] : ['执行本次项目操作', 'Apply this project action'])
  const detail = toolName === 'canvas_apply' && Array.isArray(args.operations) ? [`（${args.operations.length} 项编辑）`, ` (${args.operations.length} edits)`] : ['', '']
  return { zh: `${action[0]}${title ? `「${title}」` : ''}${detail[0]}${input.mayCharge ? '，使用现有模型配置提交媒体任务。' : '。'}`, en: `${action[1]}${title ? ` “${title}”` : ''}${detail[1]}${input.mayCharge ? ' using the current model configuration for a media job.' : '.'}` }
}

export function creativeToolActivity(tool:string,args:Readonly<Record<string,unknown>>,readOnly:boolean,targetTitle?:string){
  const domain=tool.startsWith('canvas_')?['画板','Canvas']:tool.startsWith('storyboard_')?['分镜本','Storyboard']:tool.startsWith('animation_')?['动画','animation']:tool.startsWith('director_')?['导演场景','Director scene']:tool.startsWith('chat_')?['聊天作品','Chat work']:tool.startsWith('library_')?['素材库','Library']:['项目资料','project context']
  const discovery=tool==='native_modules'?{zh:'发现已授权能力',en:'Discover authorized capabilities'}:tool==='native_load_modules'?{zh:'加载当前所需工具',en:'Load tools for this step'}:tool==='native_schema_read'?{zh:'读取完整工具契约',en:'Read the complete tool schema'}:undefined
  const summary=creativeToolReviewSummary(tool,args,{...(targetTitle?{targetTitle}:{})})
  const action=discovery??(tool==='native_observe'?{zh:'观察真实媒体原件',en:'Observe the actual media original'}:readOnly?{zh:`读取${domain[0]}`,en:`Read ${domain[1]}`}:{zh:summary.zh,en:summary.en})
  const title=safeCreativeReviewTitle(targetTitle)
  return {action,...(title?{object:{zh:title,en:title}}:{}),category:tool==='native_observe'?'observe' as const:readOnly?'read' as const:['canvas_generate','chat_text_generate','chat_audio_generate','chat_image_generate','chat_video_generate','storyboard_generate','director_render','animation_render'].includes(tool)?'generate' as const:'write' as const}
}
