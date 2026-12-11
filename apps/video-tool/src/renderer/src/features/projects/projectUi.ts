export const projectCopy = (language: 'zh' | 'en') => language === 'zh' ? {
  moreOptions: '更多', details: '详细信息', exportAction: '导出', openAction: '打开', importAction: '导入',
  currentCanvas: '当前画板', importTarget: '导入目标', materials: '素材', missingDetails: '查看缺失素材',
  capturePending: '快照尚未完成', captureIncomplete: '快照准备尚未完成，暂时无法确认原件数量或离线完整性。重试只检查原先选择的画板版本；取消会释放本次操作保留的原件，不删除原画板。',
  projects: '工程', importProject: '打开画板工程', mergeProject: '导入到当前画板', merged: '内容已导入当前画板', repairOriginals: '查看补齐原件方法', importAvailable: '仍导入可用内容', repairHint: '请在来源画板补齐列出的原件并重新导出，再选择修复后的工程。', exportProject: '导出画板工程', close: '关闭', back: '返回', retry: '重试', cancel: '取消操作',
  chooseZip: '选择工程包', chooseFolder: '选择工程文件夹', zip: '工程文件 · .hoodproject', folder: '独立文件夹', format: '保存格式',
  freeze: '检查并冻结当前画板', refreeze: '重新选择当前版本', snapshot: '已冻结快照', revision: '版本', files: '文件', nodes: '节点', outputs: '历史输出', originals: '原件',
  complete: '原件齐全', partial: '部分素材缺失', external: '未包含的依赖', bindings: '再次生成前需要选择模型',
  bindingNote: '只在本机存在唯一兼容模型时匹配；工程不携带连接凭据。已有文字和媒体无需密钥即可查看。',
  noExecution: '只保存创作内容与已完成结果，不迁移运行中的任务，不会自动开始生成。',
  agreePartial: '我已了解：这里只导出结构与已有内容，不是完整离线工程。', agreeImport: '我已了解并接受这些缺失项，仍然创建画板。',
  writeComplete: '保存完整工程', writePartial: '保存结构与已有内容', exportDone: '工程已保存', exportCancelled: '此导出快照已取消', pickerCancelled: '已取消选择位置，快照仍保留。',
  discardSnapshot: '取消此快照', preserved: '关闭后仍可在工程导出记录中继续，不会重新捕获较新的版本。',
  imports: '导入记录', exports: '导出记录', emptyImports: '还没有导入记录', emptyExports: '还没有导出记录', records: '导出记录', resume: '继续',
  importName: '新画板名称', publish: '导入新画板', continueCurrent: '继续使用当前画板', published: '独立画板已创建', openCanvas: '打开画板', cancelled: '已取消',
  inspected: '已检查', preparing: '准备中', writing: '写出中', created: '已创建', saved: '已保存',
  importNote: '原工程不会被改动。节点、素材、历史结果将获得独立身份；不会增加本机生成用量。',
  loadFailed: '导出记录暂时无法读取，请重试。现有工程没有被清空。', operationFailed: '操作尚未完成，原件与已接受的记录已保留。请重试或查看导出记录。',
  sourceChanged: '画板或原件已变化。请保存当前编辑后重新检查，避免混入不同版本。', importTargetChanged: '目标画板已变化，本次内容尚未合并。请取消本次准备，保存当前画板后重新选择工程。',
  destinationChanged: '保存位置的内容发生了变化，未覆盖原文件。请取消此快照后重新选择保存位置。',
  missingOriginal: '工程声明已包含的原件无法读取，操作尚未完成。来源与已保存内容仍保留，请检查文件后重试。',
  invalidPackage: '工程格式、路径或文件校验不通过。没有向工作区添加任何内容。',
  openFailed: '画板已经创建，当前内容尚未完成切换保存。请处理保存问题后点击打开画板，不必重新导入。',
  refreshFailed: '画板已经创建，但列表刷新未完成。可在导出记录中再次打开，不必重新导入。',
  preparingSnapshot: '冻结画板和原件', checkingPackage: '检查工程包', copyingOriginals: '准备原件', committing: '创建独立画板', validating: '校验内容', ready: '准备完成',
  importedResult: '工程历史结果', missingResult: '历史原件不可用', previewFailed: '预览暂不可用', preview: '查看原件', copied: '已复制正文', copy: '复制正文',
  useFallback: '跟随新结果', pinImported: '固定此历史结果', nativeResult: '使用本机生成结果', fallbackLabel: '尚无本机结果时使用', pinnedLabel: '固定历史结果', nativeLabel: '本机结果优先',
  chooseOutput: '选择历史输出', importedNote: '来自导入工程，不是本机新生成任务。', selectFailed: '历史结果选择尚未确认。当前编辑已保留，请重试。',
  historyBadge: '工程', downloadOriginal: '导出原件', textPreviewLimit: '只预览前 50,000 个字符；复制和导出保留完整正文。',
} : {
  moreOptions: 'More', details: 'Details', exportAction: 'Export', openAction: 'Open', importAction: 'Import',
  currentCanvas: 'Current Canvas', importTarget: 'Import destination', materials: 'Materials', missingDetails: 'View missing materials',
  capturePending: 'Snapshot not yet complete', captureIncomplete: 'Preparation did not finish, so original counts and offline completeness are not yet known. Retry checks only the originally selected Canvas revision. Cancelling releases this operation’s retained originals without deleting the Canvas.',
  projects: 'Projects', importProject: 'Open Canvas project', mergeProject: 'Import into current Canvas', merged: 'Content imported into current Canvas', repairOriginals: 'How to supply originals', importAvailable: 'Import available content', repairHint: 'Restore the listed originals in the source Canvas and export again, then choose the repaired project.', exportProject: 'Export Canvas project', close: 'Close', back: 'Back', retry: 'Retry', cancel: 'Cancel operation',
  chooseZip: 'Choose project archive', chooseFolder: 'Choose project folder', zip: 'Project file · .hoodproject', folder: 'Standalone folder', format: 'Save format',
  freeze: 'Check and freeze this Canvas', refreeze: 'Choose the current revision again', snapshot: 'Frozen snapshot', revision: 'Revision', files: 'Files', nodes: 'Nodes', outputs: 'Historical outputs', originals: 'Originals',
  complete: 'Originals included', partial: 'Some materials are missing', external: 'Dependencies not included', bindings: 'Choose models before generating again',
  bindingNote: 'Only a unique compatible local model is matched. Projects never carry connection credentials; included text and media remain viewable offline.',
  noExecution: 'Contains creative content and completed outputs, not running tasks. No generation starts automatically.',
  agreePartial: 'I understand this contains structure and available content, not a complete offline project.', agreeImport: 'I accept the listed missing dependencies and want to create the Canvas.',
  writeComplete: 'Save complete project', writePartial: 'Save structure and available content', exportDone: 'Project saved', exportCancelled: 'This export snapshot was cancelled', pickerCancelled: 'Destination selection cancelled. The snapshot is still retained.',
  discardSnapshot: 'Cancel this snapshot', preserved: 'Close and continue from Export history later. The accepted revision will not be recaptured.',
  imports: 'Imports', exports: 'Exports', emptyImports: 'No project imports yet', emptyExports: 'No project exports yet', records: 'Export history', resume: 'Continue',
  importName: 'New Canvas name', publish: 'Import new Canvas', continueCurrent: 'Continue using current Canvas', published: 'Independent Canvas created', openCanvas: 'Open Canvas', cancelled: 'Cancelled',
  inspected: 'Inspected', preparing: 'Preparing', writing: 'Writing', created: 'Created', saved: 'Saved',
  importNote: 'The source project is unchanged. Nodes, materials and historical results receive independent identities. No local generation usage is added.',
  loadFailed: 'Export history could not be read. Retry; existing projects were not cleared.', operationFailed: 'The operation did not finish. Originals and accepted records are preserved. Retry or review export history.',
  sourceChanged: 'The Canvas or an original changed. Save current edits and check again to avoid mixing revisions.', importTargetChanged: 'The target Canvas changed; this content has not been merged. Cancel this preparation, save the Canvas and choose the project again.',
  destinationChanged: 'The destination changed and was not overwritten. Cancel this snapshot and select a new export destination.',
  missingOriginal: 'An original declared as included could not be read. The operation is incomplete; source and saved content are retained. Check the files and retry.',
  invalidPackage: 'Project format, paths or file verification failed. Nothing was added to the workspace.',
  openFailed: 'The Canvas was created. Resolve saving the current Canvas, then open it without importing again.',
  refreshFailed: 'The Canvas was created, but its list did not refresh. Open it from export history instead of importing again.',
  preparingSnapshot: 'Freezing Canvas and originals', checkingPackage: 'Checking project', copyingOriginals: 'Preparing originals', committing: 'Creating independent Canvas', validating: 'Verifying content', ready: 'Ready',
  importedResult: 'Imported project output', missingResult: 'Historical original unavailable', previewFailed: 'Preview unavailable', preview: 'View original', copied: 'Text copied', copy: 'Copy text',
  useFallback: 'Follow new output', pinImported: 'Pin historical output', nativeResult: 'Use local generation output', fallbackLabel: 'Used until a local output exists', pinnedLabel: 'Historical output pinned', nativeLabel: 'Local output takes priority',
  chooseOutput: 'Choose historical output', importedNote: 'Imported project history, not a new local generation.', selectFailed: 'The historical selection is not yet confirmed. Current edits are preserved; retry.',
  historyBadge: 'Imported', downloadOriginal: 'Export original', textPreviewLimit: 'Preview limited to the first 50,000 characters. Copy and export preserve the complete original.',
}
export const projectBytes = (value: number, language: 'zh' | 'en'): string => {
  const unit = value >= 1024 ** 3 ? 'GiB' : value >= 1024 ** 2 ? 'MiB' : value >= 1024 ? 'KiB' : 'B'
  const divisor = unit === 'GiB' ? 1024 ** 3 : unit === 'MiB' ? 1024 ** 2 : unit === 'KiB' ? 1024 : 1
  return `${new Intl.NumberFormat(language === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 1 }).format(value / divisor)} ${unit}`
}
export function projectError(error: unknown, language: 'zh' | 'en'): string {
  const copy = projectCopy(language)
  const errorMessage = error instanceof Error ? error.message : ''
  const bridged = /^\[([a-z0-9_]+)\] (.*)$/u.exec(errorMessage)
  const code = bridged?.[1] ?? (error && typeof error === 'object' && 'code' in error ? String(error.code) : '')
  const message = bridged?.[2] ?? errorMessage
  if (code === 'project_adopted_outputs_open_separately') return language === 'zh'
    ? '请将含已采用加工片段的工程打开为独立画板。' : 'Open this project as a separate Canvas to keep its adopted originals.'
  if (message && ['project_file_integrity_failed', 'project_sequence_original_missing', 'project_sequence_original_invalid'].includes(code)) {
    const object = /[a-f0-9]{64}\.[a-z0-9]{1,12}/u.exec(message)?.[0]
    if (object && language === 'zh') return code === 'project_file_integrity_failed' && message.startsWith('SHA-256')
      ? `工程原件的 SHA-256 或大小不符（${object}）。`
      : code === 'project_sequence_original_invalid' ? `已采用原件的媒体信息不符（${object}）。` : `工程缺少原件（${object}）。`
    return message
  }
  if (/project_target_changed|canvas_revision_conflict/u.test(code)) return copy.importTargetChanged
  if (/snapshot_changed|source_changed|inspection_changed/u.test(code)) return copy.sourceChanged
  if (/destination_changed|export_target_changed|destination_exists/u.test(code)) return copy.destinationChanged
  if (/original_missing|input_missing|content_missing/u.test(code)) return copy.missingOriginal
  if (/invalid|archive_|project_path|digest|integrity|unsupported_project|future/u.test(code)) return copy.invalidPackage
  return copy.operationFailed
}
export function projectPhase(phase: string, language: 'zh' | 'en'): string {
  const c = projectCopy(language)
  return ({ capturing: c.preparingSnapshot, scanning: c.checkingPackage, extracting: c.checkingPackage, staging: c.checkingPackage, inspected: c.ready, validating: c.validating, 'preparing-originals': c.copyingOriginals, writing: c.writing, publishing: c.committing, published: c.published, completed: c.exportDone, cancelled: c.cancelled } as Record<string, string>)[phase] ?? c.preparing
}
