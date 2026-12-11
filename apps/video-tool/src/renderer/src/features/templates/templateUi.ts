import type {
  TemplateMetadataInput,
  WorkbenchTemplateFolder,
  WorkbenchTemplateSummary,
} from '../../../../shared/workbench/templates'

const zh = {
  title: '模板库',
  prompts: '提示词',
  canvases: '画板',
  all: '全部模板',
  root: '未分类',
  folders: '文件夹',
  newFolder: '新建文件夹',
  favorites: '收藏',
  trash: '回收站',
  search: '搜索标题、正文或标签',
  scope: '搜索当前范围内的模板；不访问云端。',
  tag: '标签筛选',
  sortLoaded: '排序已加载的模板',
  recentlyUpdated: '最近更新',
  byName: '按名称',
  create: '新建模板',
  blank: '新建模板',
  import: '导入',
  export: '导出',
  importPrompt: '导入提示词',
  importCanvas: '导入画板模板',
  folder: '工程文件夹',
  zip: '工程包',
  transfers: '传输记录',
  transferFormat: '文件格式',
  exportVersionHint: '仅导出本次预览选中的版本，不改变模板或已有画板。',
  newTitle: '新建模板',
  edit: '编辑',
  rename: '重命名',
  move: '移动',
  duplicate: '复制一份',
  name: '名称',
  description: '说明',
  tags: '标签（逗号分隔）',
  body: '正文',
  favorite: '收藏此模板',
  unFavorite: '取消收藏',
  save: '保存',
  cancel: '取消',
  close: '关闭',
  viewOperations: '查看相关操作记录',
  reloadConfirm: '重新读取并确认',
  purged: '已彻底删除',
  purgeRefreshFailed: '已删除，列表刷新失败。重试仅刷新列表，不会再次删除。',
  noTrashTargets: '所选模板已不在回收站或已不存在。未将它们视为本次删除成功。',
  purgeUnknown: '删除结果尚未确认。请使用同一操作查回并重试，保持本次确认的模板和版本不变。',
  remove: '移入回收站',
  restore: '恢复',
  purge: '彻底删除',
  purgeTitle: '彻底删除所选模板？',
  purgeHint: '模板及其全部版本将永久删除，无法恢复。已创建的独立画板、其他模板和共享原件保留。',
  editMetadata: '编辑信息',
  fullProject: '保存完整画板工程，包括可收集的历史结果与原件；缺失依赖会在保存前列出。',
  removeTitle: '将模板移入回收站？',
  removeHint: '已有画板和插入的文字不受影响，可在回收站恢复。',
  select: '选择',
  selected: '已选择',
  clear: '清除筛选',
  loadMore: '加载更多',
  loading: '正在读取模板…',
  empty: '还没有模板',
  noMatches: '没有匹配的模板',
  emptyHint: '把常用文字或画板结构保存下来，下次直接使用。',
  noMatchesHint: '调整搜索、标签或文件夹范围。',
  readFailed: '模板暂时无法读取，已有内容没有被清除。',
  failed: '操作没有完成，原内容和已接受的操作记录均已保留。',
  retry: '重试',
  retrySame: '查回并重试本次操作',
  saved: '已保存',
  copied: '已复制',
  copy: '复制正文',
  insert: '插入选区',
  replace: '替换全文',
  applyNote: '只改变目标正文，不改变模型、参数、媒体模式或参考素材。',
  noTarget: '从创作输入框打开模板可直接插入；这里可以复制正文。',
  targetChanged: '目标输入已变化或关闭。没有覆盖任何文字，请从原输入框重新打开模板；当前模板仍可复制。',
  legacy: '旧模板已保留兼容资料；变量按普通文字保留，不自动展开。',
  unsaved: '保留未保存的修改？',
  unsavedHint: '关闭前保存，或明确放弃本次修改。',
  keep: '继续编辑',
  viewPending: '返回查看待决请求',
  returnCanvas: '返回画板处理保存',
  retainClose: '保存完整恢复草稿并返回画板',
  canvasNotSaved: '画板尚未保存，模板尚未提交。模板信息可继续编辑，请返回画板处理保存失败。',
  queryNotSubmitted: '模板状态查询失败，本次尚未提交模板。请重试查询或继续编辑。',
  discard: '放弃修改',
  pendingSave: '上次保存的结果尚未确认。先查回同一操作，避免重复创建或覆盖。',
  draftCopyClose: '复制草稿并关闭',
  saveCopy: '另存为新模板',
  version: '版本',
  nodes: '节点',
  outputs: '结果',
  slots: '待填位置',
  examples: '包含可收集的历史结果',
  examplesIncluded: '包含工程结果',
  canvasPreviewHint: '工程结果与依赖详情见预览',
  structure: '旧版结构模板（不含完整历史结果）',
  exampleHint: '必要的固定引用始终保留；示例结果可选。不会复制活动任务或自动生成。',
  newCanvas: '新建独立画板',
  editBlueprint: '打开画板',
  instanceHint: '新画板与模板、其他实例分别保存。需要生成时再绑定本机模型。',
  saveCanvas: '保存模板',
  capture: '冻结当前画板',
  confirmTemplate: '确认保存模板',
  captured: '已冻结模板内容',
  requiredSlots: '需补充的输入与绑定',
  updateTemplate: '保存为已有模板的新版本',
  newTemplate: '创建新模板',
  currentVersion: '当前版本',
  templatesKept: '模板与已有实例均保留；此操作不会启动生成。',
  importReview: '确认导入内容',
  confirmImport: '确认导入',
  importDone: '已导入',
  cancelled: '已取消',
  noTransfers: '没有待处理的模板操作',
  resume: '查看／继续',
  operation: '操作',
  preparing: '准备中',
  completed: '已完成',
  interrupted: '可继续',
  deleteFolder: '删除文件夹',
  folderImpact: '受影响模板',
  folderMoveOut: '保留模板并移到未分类',
  folderTrash: '同时把模板移入回收站',
  parent: '上级文件夹',
  folderName: '文件夹名称',
  order: '排序位置',
  rootFolder: '根目录',
  moveFolder: '移动文件夹',
  copyName: '副本',
  noneSelected: '请选择模板',
  chooseTemplate: '选择模板查看内容',
  confirmExternal: '我已了解缺失内容与待绑定项，保存此工程快照。',
  page: '条',
  openCanvas: '打开新画板',
  refreshFailed: '内容已保存，列表刷新失败。重试只刷新列表，不重复保存。',
} as const
const en: Record<keyof typeof zh, string> = {
  title: 'Templates',
  prompts: 'Prompts',
  canvases: 'Canvases',
  all: 'All templates',
  root: 'Unfiled',
  folders: 'Folders',
  newFolder: 'New folder',
  favorites: 'Favorites',
  trash: 'Trash',
  search: 'Search titles, text or tags',
  scope: 'Search templates in this scope. No cloud access.',
  tag: 'Filter by tag',
  sortLoaded: 'Sort loaded templates',
  recentlyUpdated: 'Recently updated',
  byName: 'Name',
  create: 'New template',
  blank: 'New template',
  import: 'Import',
  export: 'Export',
  importPrompt: 'Import prompts',
  importCanvas: 'Import Canvas template',
  folder: 'Project folder',
  zip: 'Project package',
  transfers: 'Transfer history',
  transferFormat: 'File format',
  exportVersionHint:
    'Only the version selected in this preview is exported. Templates and existing Canvases stay unchanged.',
  newTitle: 'New template',
  edit: 'Edit',
  rename: 'Rename',
  move: 'Move',
  duplicate: 'Make a copy',
  name: 'Name',
  description: 'Description',
  tags: 'Tags (comma-separated)',
  body: 'Text',
  favorite: 'Favorite this template',
  unFavorite: 'Remove favorite',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  viewOperations: 'View related operations',
  reloadConfirm: 'Reload and confirm',
  purged: 'Permanently deleted',
  purgeRefreshFailed: 'Deleted, but refreshing the list failed. Retry only refreshes the list; it does not delete again.',
  noTrashTargets: 'The selected templates are no longer in the recycle bin or are unavailable. This is not confirmation that this deletion succeeded.',
  purgeUnknown: 'The deletion outcome is not confirmed. Check or retry the same operation without changing the confirmed templates or revisions.',
  remove: 'Move to trash',
  restore: 'Restore',
  purge: 'Delete permanently',
  purgeTitle: 'Permanently delete selected templates?',
  purgeHint:
    'The templates and all their versions will be deleted permanently. Independent Canvases, other templates and shared originals are retained.',
  editMetadata: 'Edit information',
  fullProject:
    'Save the complete Canvas project, including available historical results and originals. Missing dependencies are listed before saving.',
  removeTitle: 'Move these templates to trash?',
  removeHint: 'Existing Canvases and inserted text stay unchanged. Restore templates from Trash.',
  select: 'Select',
  selected: 'selected',
  clear: 'Clear filters',
  loadMore: 'Load more',
  loading: 'Loading templates…',
  empty: 'No templates yet',
  noMatches: 'No matching templates',
  emptyHint: 'Save reusable text or Canvas structures for your next creation.',
  noMatchesHint: 'Adjust the search, tags or folder scope.',
  readFailed: 'Templates could not be read. Existing content has not been cleared.',
  failed: 'The operation did not finish. Original content and accepted operation records are preserved.',
  retry: 'Retry',
  retrySame: 'Resolve and retry this operation',
  saved: 'Saved',
  copied: 'Copied',
  copy: 'Copy text',
  insert: 'Insert at selection',
  replace: 'Replace all text',
  applyNote: 'Only the target text changes. Models, parameters, mode and references remain untouched.',
  noTarget: 'Open templates from a creative text field to insert directly, or copy text here.',
  targetChanged:
    'The target field changed or closed. No text was overwritten. Reopen from the intended field; the template is still available to copy.',
  legacy: 'Legacy metadata is preserved. Variables remain literal text and are not expanded automatically.',
  unsaved: 'Keep unsaved edits?',
  unsavedHint: 'Save before closing, or explicitly discard these edits.',
  keep: 'Keep editing',
  viewPending: 'View pending request',
  returnCanvas: 'Return to Canvas to resolve saving',
  retainClose: 'Save full recovery draft and return to Canvas',
  canvasNotSaved: 'Canvas is not saved; the template has not been submitted. You can edit template details or return to Canvas to resolve saving.',
  queryNotSubmitted: 'Template status could not be read. This template has not been submitted; retry or continue editing.',
  discard: 'Discard edits',
  pendingSave:
    'The previous save is not confirmed. Resolve the same operation first to avoid a duplicate or overwrite.',
  draftCopyClose: 'Copy draft and close',
  saveCopy: 'Save as a new template',
  version: 'Version',
  nodes: 'nodes',
  outputs: 'outputs',
  slots: 'required inputs',
  examples: 'Include available historical results',
  examplesIncluded: 'Project results included',
  canvasPreviewHint: 'Preview project results and dependencies',
  structure: 'Legacy structure template (incomplete result history)',
  exampleHint:
    'Pinned dependencies are always retained; example results are optional. No active tasks are copied or started.',
  newCanvas: 'Create independent Canvas',
  editBlueprint: 'Open Canvas',
  instanceHint:
    'The new Canvas saves independently of this template and other instances. Bind local models before generating.',
  saveCanvas: 'Save template',
  capture: 'Freeze current Canvas',
  confirmTemplate: 'Save this template',
  captured: 'Template content frozen',
  requiredSlots: 'Required inputs and bindings',
  updateTemplate: 'Save a new version of an existing template',
  newTemplate: 'Create a new template',
  currentVersion: 'Current version',
  templatesKept: 'Templates and existing instances are preserved. This operation starts no generation.',
  importReview: 'Review imported content',
  confirmImport: 'Import these templates',
  importDone: 'Imported',
  cancelled: 'Cancelled',
  noTransfers: 'No pending template operations',
  resume: 'View / continue',
  operation: 'Operation',
  preparing: 'Preparing',
  completed: 'Completed',
  interrupted: 'Ready to continue',
  deleteFolder: 'Delete folder',
  folderImpact: 'Affected templates',
  folderMoveOut: 'Keep templates and move to Unfiled',
  folderTrash: 'Also move templates to Trash',
  parent: 'Parent folder',
  folderName: 'Folder name',
  order: 'Sort position',
  rootFolder: 'Root',
  moveFolder: 'Move folder',
  copyName: 'copy',
  noneSelected: 'Select templates first',
  chooseTemplate: 'Choose a template to see its content',
  confirmExternal: 'I understand the missing content and bindings and wish to save this project snapshot.',
  page: 'items',
  openCanvas: 'Open new Canvas',
  refreshFailed: 'Content is saved, but refreshing the list failed. Retry only refreshes the list.',
}
export const templateCopy = (language: 'zh' | 'en') => (language === 'zh' ? zh : en)
export const templateError = (error: unknown, language: 'zh' | 'en'): string => {
  if (error instanceof TemplateSaveStageError && !error.code) return templateCopy(language)[error.stage === 'canvas' ? 'canvasNotSaved' : 'queryNotSubmitted']
  const code = templateErrorCode(error)
  if (code === 'sequence_output_template_fixed_only' || code === 'sequence_output_template_unsupported') return language === 'zh'
    ? '无法验证加工配方、输入、端口或剪点。这些已采用的产物只能作为固定素材，不能随模板复跑。可导出便携工程保留冻结原件。'
    : 'The recipe, input, ports or cuts could not be verified. Adopted outputs can only be used as fixed media, not recomputed by this template. Export a portable project to preserve the frozen originals.'
  if (code === 'project_sequence_output_not_portable') return language === 'zh'
    ? '不能将已采用的加工产物直接保存为完整画板模板。请选择时间轴保存可验证的流程，或导出便携工程保留冻结原件。'
    : 'Adopted outputs cannot be captured directly as a full Canvas template. Select the timeline to save a verifiable workflow, or export a portable project to keep the frozen originals.'
  const detail = error instanceof TemplateSaveStageError ? error.detail
    : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : ''
  if (code === 'sequence_recipe_audio_track_missing') {
    const track = /^Main video requires audio track (\d+)\.$/u.exec(detail)?.[1]
    return language === 'zh' ? `「Main video」槽位的源视频缺少所需音轨${track ? ` ${track}` : ''}。`
      : `The video bound to “Main video” is missing the required audio track${track ? ` ${track}` : ''}.`
  }
  if (code === 'sequence_recipe_trim_out_of_range') {
    const duration = /^Main video requires (\d+) ms\. The source has (\d+) ms\.$/u.exec(detail)
    return duration ? (language === 'zh' ? `「Main video」槽位需要至少 ${duration[1]} ms，源视频只有 ${duration[2]} ms。`
      : `“Main video” requires at least ${duration[1]} ms; the source has only ${duration[2]} ms.`)
      : (language === 'zh' ? '绑定的素材太短，无法覆盖模板剪点。' : 'The bound media is too short for the template’s source cuts.')
  }
  if (code === 'sequence_recipe_local_video_required' && detail === 'Main video requires a readable local video.') return language === 'zh'
    ? '「Main video」槽位需要可读取的本地视频原件。' : '“Main video” requires a readable local video original.'
  if (code === 'template_original_missing') {
    const original = /^The fixed original ((?:SHA-256 )[a-f0-9]{64}|[a-f0-9]{64}\.[a-z0-9]+) is missing or has changed\.$/u.exec(detail)?.[1]
    return language === 'zh' ? `固定原件${original ? ` ${original}` : ''}缺失或已变更。`
      : `The fixed original${original ? ` ${original}` : ''} is missing or has changed.`
  }
  if (code === 'project_source_media_invalid') return language === 'zh'
    ? '素材原件无法解码，模板尚未保存。请在原画板中重新绑定可读取的原件后重试。'
    : 'An original cannot be decoded. The template has not been saved. Rebind a readable original in the source Canvas and retry.'
  if (code === 'template_operation_in_progress') return language === 'zh'
    ? '模板仍被未完成操作使用。请查看相关操作记录，完成或明确取消后再删除。'
    : 'The template is still used by an unfinished operation. View its record and finish or explicitly cancel it before deleting.'
  if (code === 'template_not_in_trash') return language === 'zh'
    ? '模板已不在回收站。请刷新当前状态；不会自动将它重新移入回收站。'
    : 'The template is no longer in the recycle bin. Reload its state; it will not be moved back automatically.'
  if (code === 'template_missing' || code === 'template_purged') return language === 'zh'
    ? '模板已不存在。请重新读取当前状态；这不代表本次删除已成功。'
    : 'The template is unavailable. Reload its current state; this does not confirm that this deletion succeeded.'
  if (code === 'template_text_target_changed') return templateCopy(language).targetChanged
  if (/revision|conflict|changed/u.test(code))
    return language === 'zh'
      ? '内容或版本已变化。当前编辑已保留，请重新读取后再确认。'
      : 'The content or revision changed. Your edits are preserved; reload and confirm again.'
  return templateCopy(language).failed
}
export const templateErrorCode = (error: unknown): string =>
  error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : ''
export function templateMutationRejected(error: unknown): boolean {
  const code = templateErrorCode(error)
  return (
    code.startsWith('invalid_') ||
    [
      'template_revision_conflict',
      'template_folder_name_exists',
      'template_folder_cycle',
      'template_folder_not_empty',
      'template_folder_contents_changed',
      'template_in_trash',
      'template_kind_mismatch',
      'template_operation_in_progress',
      'template_operation_limit',
      'template_not_in_trash',
      'template_missing',
      'template_purged',
      'operation_conflict',
      'operation_revision_conflict',
      'runtime_closing',
    ].includes(code)
  )
}
export const templateMetadata = (
  template?: WorkbenchTemplateSummary,
  folderId: string | null = null,
): TemplateMetadataInput =>
  template
    ? {
        title: template.title,
        description: template.description,
        tags: [...template.tags],
        favorite: template.favorite,
        folderId: template.folderId,
      }
    : { title: '', description: '', tags: [], favorite: false, folderId }
export function templateFolderLabel(id: string, folders: readonly WorkbenchTemplateFolder[]): string {
  const names: string[] = [],
    visited = new Set<string>()
  let current: string | null = id
  while (current && !visited.has(current)) {
    visited.add(current)
    const folder = folders.find((item) => item.id === current)
    if (!folder) break
    names.unshift(folder.name)
    current = folder.parentId
  }
  return names.join(' / ')
}

/** Only callers that have not sent a mutation may release the editor request. */
export class TemplateSaveStageError extends Error {
  readonly submitted = false
  constructor(readonly stage: 'canvas' | 'query', readonly code = '', readonly detail = '') { super('Template preflight did not submit a mutation.'); this.name = 'TemplateSaveStageError' }
}
