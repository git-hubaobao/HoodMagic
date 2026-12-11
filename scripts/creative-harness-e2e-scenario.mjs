/**
 * Deterministic MODEL fixture scenario. OpenCode owns the Agent loop; every mutation
 * below is a model tool call handled by the packaged production Main process.
 * No business store, IPC, filesystem original or provider is written by this module.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'

const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(item => item?.text ?? '').join('\n') : ''
const assert = (condition, reason) => { if (!condition) throw new Error(`creative_e2e_scenario:${reason}`) }
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const value = receipt => receipt.result ?? receipt
const hasError = receipt => Object.hasOwn(object(receipt), 'error') && receipt.error !== undefined && receipt.error !== null && receipt.error !== false
const isReceipt = receipt => ['operationId', 'phase', 'state', 'result', 'snapshot', 'workItemId'].some(key => Object.hasOwn(object(receipt), key))
function parseOutput(output) {
  if (typeof output === 'string') { let parsed; try { parsed = JSON.parse(output) } catch { return { text: output } }; return parseOutput(parsed) }
  if (Array.isArray(output)) {
    const parsed = output.map(item => parseOutput(item?.text ?? item))
    return parsed.find(item => hasError(item) || item.isError === true) ?? parsed.find(isReceipt) ?? (parsed.length === 1 ? parsed[0] : { text: text(output), content: output })
  }
  const result = object(output)
  if (result.isError === true) { const parsed = parseOutput(result.content); return { ...result, error: hasError(result) ? result.error : hasError(parsed) ? parsed.error : parsed.text ?? text(result.content) ?? 'MCP returned isError=true' } }
  if (result.content && !result.operationId && !hasError(result)) return parseOutput(result.content)
  return result
}
export function creativeScenarioReplies(body) {
  const replies = new Map()
  for (const message of body.messages ?? []) if (message.role === 'tool' && message.tool_call_id) replies.set(message.tool_call_id, parseOutput(message.content))
  for (const item of body.input ?? []) if (item.type === 'function_call_output' && item.call_id) replies.set(item.call_id, parseOutput(item.output))
  return replies
}
function checkedToolReply(name, receipt, options = {}) {
  const nested = object(receipt?.result), nativeState = object(receipt?.state), rejected = hasError(receipt) ? receipt.error : hasError(nested) ? nested.error : hasError(nativeState) ? nativeState.error : undefined
  const failed = rejected !== undefined || receipt?.isError === true || !isReceipt(receipt) || !options.allowUnknown && ['failed', 'outcome_unknown', 'submission_unknown'].includes(receipt?.phase ?? receipt?.state)
  // One explicitly negative native CAS case may consume exactly its known
  // rejection. Every ordinary scenario and the subsequent merged write retain
  // fail-fast behavior; accepting an arbitrary error here would hide defects.
  if (options.expectedError !== undefined) {
    assert(name === 'animation_save' && options.expectedError === 'animation_revision_conflict', `unsupported_expected_error:${name}`)
    const errorText = JSON.stringify(rejected ?? receipt?.text ?? receipt ?? '')
    assert(failed && (errorText.includes('animation_revision_conflict') || errorText.includes('The animation changed. Re-read the current version before merging your draft.')), `expected_native_rejection_missing:${name}:${errorText}`)
    return receipt
  }
  assert(!failed, `tool_failed:${name}:${JSON.stringify(rejected ?? receipt?.text ?? receipt ?? 'Missing tool reply')}`)
  return receipt
}
function* action(name, args = {}, options = {}) { const replies = yield [{ name, args, ...options }]; return checkedToolReply(name, replies?.[0], options) }
function* result(name, args = {}) { return value(yield* action(name, args)) }
function* collect(operation, limit) {
  assert(operation?.operationId, 'original_operation_identity_missing')
  for (let index = 0; index < limit; index++) {
    const receipt = yield* action('delivery_collect', { sourceOperationId: operation.operationId })
    const phase = receipt.phase ?? receipt.state
    if (phase === 'completed') { assert((receipt.artifacts ?? receipt.targetRefs ?? []).length > 0, 'empty_verified_delivery'); return receipt }
    assert(!['outcome_unknown', 'submission_unknown', 'cancelled', 'failed'].includes(phase), `original_${operation.operationId}_${phase}`)
    const proofs = value(receipt).proofs ?? []
    assert(!proofs.some(proof => proof.state === 'unavailable'), `original_unavailable:${proofs.find(proof => proof.state === 'unavailable')?.reason ?? ''}`)
  }
  throw new Error(`creative_e2e_scenario:delivery_poll_limit:${operation.operationId}`)
}
const graphRevision = graph => { assert(Number.isSafeInteger(graph.revision), 'graph_revision_missing'); return graph.revision }
const formalTarget = cell => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
const rowOrder = document => document.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)

function* assetWorker(config) {
  const context = yield* action('project_context')
  const grantId = config.grantId ?? context.directoryGrants?.find(grant => grant.active)?.id
  assert(grantId, 'case1_directory_grant_required')
  const listing = yield* result('project_files', { grantId, limit: 100 })
  const relativePaths = config.relativePaths ?? (listing.entries ?? []).filter(entry => entry.kind === 'file' && /\.(?:png|jpe?g|webp)$/iu.test(entry.name)).slice(0, 3).map(entry => entry.relativePath)
  assert(relativePaths.length === 3, 'case1_requires_exactly_three_source_images')
  const imported = yield* action('library_import', { grantId, relativePaths })
  const delivery = yield* collect(imported, config.pollLimit)
  yield* action('project_document', { title: '产品原件与使用说明', text: `已通过 Main 导入三个产品图片原件。真实素材身份：${(delivery.artifacts ?? []).map(ref => ref.id).join('、')}。后续仅引用这些托管原件，生成与人工编辑保持独立版本。`, expectedRevision: 0 })
}
function* copyWorker() {
  yield* action('project_context')
  const task = yield* result('project_create_task', { kind: 'chat', title: '产品创意文案' })
  yield* action('chat_text_write', { workspaceItemId: task.workspaceItemId, expectedRevision: 0, text: '产品创意：以真实产品细节切入，通过六镜展示发现、细节、使用、体验、价值、收束。保留真实材质、轮廓与标识，形成可编辑的短片文案。' })
}
function* waitWorkers(ids, config) {
  for (let index = 0; index < config.pollLimit; index++) {
    const receipt = yield* action('harness_work', { workIds: ids }), work = receipt.snapshot?.works ?? value(receipt).works ?? []
    const selected = ids.map(id => work.find(item => item.id === id))
    assert(!selected.some(item => item && ['failed', 'interrupted', 'reconciliation_required', 'cancelled'].includes(item.state)), `worker_failed:${selected.map(item => item?.state).join(',')}`)
    if (selected.every(item => item?.state === 'succeeded')) { assert(selected.every(item => item.deliveries?.length > 0), 'worker_has_no_verified_delivery'); return }
  }
  throw new Error('creative_e2e_scenario:worker_poll_limit')
}
function* canvasCase(config) {
  yield* action('project_context')
  const delegation = yield [
    { name: 'harness_delegate', args: { role: 'assets', objective: 'FIXTURE_FULL_ASSETS：读取授权产品图片目录，通过 Main 导入三张真实图片并交付可继续引用的素材与使用说明。', dependsOn: [], targetRefs: [] } },
    { name: 'harness_delegate', args: { role: 'copy', objective: 'FIXTURE_FULL_COPY：创建真实 Chat 子任务并保存产品创意文案，保留可编辑的原生文本消息。', dependsOn: [], targetRefs: [] } },
  ]
  const workIds = delegation.map(receipt => receipt.workItemId)
  assert(workIds.every(Boolean), 'worker_identity_missing')
  yield* waitWorkers(workIds, config)
  const refreshed = yield* action('project_context')
  const task = yield* result('project_create_task', { kind: 'canvas', title: '产品短片画板' })
  const library = yield* result('library_search', { scope: { kind: 'local' }, limit: 100 })
  let items = (library.items ?? []).filter(item => item.entry?.contentKind === 'image' && item.placement?.scope?.kind === 'local')
  const importedIds = new Set((refreshed.snapshot?.links ?? []).filter(link => link.value?.objectKind === 'library_entry').map(link => link.value.objectId))
  if (importedIds.size) items = items.filter(item => importedIds.has(item.entry.id))
  assert(items.length >= 3, 'three_imported_images_not_found')
  const assets = []
  for (const item of items.slice(0, 3)) assets.push(yield* result('library_prepare_asset', { entryId: item.entry.id, placementId: item.placement.id, expectedEntryRevision: item.entry.revision, expectedPlacementRevision: item.placement.revision }))
  let graph = yield* result('canvas_read', { workflowId: task.workflowId })
  const media = ['text', 'image', 'audio', 'video']
  assert(media.every(kind => config.canvasNodeData?.[kind]), 'four_media_node_configuration_required')
  const nodes = assets.map((asset, index) => ({ id: `product-source-${index}`, type: 'image_asset', position: { x: 30, y: 60 + index * 250 }, data: { assetId: asset.id, assetUrl: asset.assetUrl ?? asset.url, name: asset.fileName ?? asset.name ?? `产品原图${index + 1}`, status: asset.status, namespace: asset.namespace ?? 'hoodmagic', ...(asset.width ? { width: asset.width } : {}), ...(asset.height ? { height: asset.height } : {}) } }))
  media.forEach((kind, index) => nodes.push({ id: `product-${kind}`, type: `${kind}_generation`, position: { x: 460 + index * 470, y: 80 }, data: { ...config.canvasNodeData[kind], label: `完整案例-${kind}` } }))
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graphRevision(graph), operations: [{ type: 'add_nodes', nodes }] })
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  const imageTarget = graph.nodes.find(node => node.type === 'image_generation' && node.data.label === '完整案例-image'), sources = graph.nodes.filter(node => node.type === 'image_asset')
  assert(imageTarget && sources.length >= 3, 'main_remapped_nodes_missing')
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graphRevision(graph), operations: [{ type: 'connect_edges', edges: sources.slice(0, 3).map((node, index) => ({ id: `product-ref-${index}`, sourceNodeId: node.id, sourceHandle: 'image', targetNodeId: imageTarget.id, targetHandle: 'referenceImages', order: index, binding: { mode: 'asset', sourceNodeId: node.id, assetId: node.data.assetId } })) }] })
  for (const kind of media) {
    graph = yield* result('canvas_read', { workflowId: task.workflowId })
    const node = graph.nodes.find(item => item.type === `${kind}_generation` && item.data.label === `完整案例-${kind}`)
    assert(node, `generation_node_missing:${kind}`)
    const request = { workflowId: graph.id, nodeId: node.id, expectedWorkflowRevision: graphRevision(graph) }
    const preflight = yield* result('canvas_preflight', request)
    assert(preflight.ok, `canvas_preflight:${kind}:${JSON.stringify(preflight.diagnostics)}`)
    yield* collect(yield* action('canvas_generate', request), config.pollLimit)
  }
  let storyboard = yield* result('storyboard_create', { title: '六镜产品短片' })
  const bookId = storyboard.book.bookId, initialRows = rowOrder(storyboard)
  if (initialRows.length < 6) yield* action('storyboard_apply', { bookId, guard: { structureRevision: storyboard.book.structureRevision }, operation: { kind: 'insertRows', count: 6 - initialRows.length } })
  storyboard = yield* result('storyboard_read', { bookId })
  const rows = rowOrder(storyboard), visualColumn = storyboard.columns.find(column => column.binding.kind === 'prompt' && column.binding.role === 'visual') ?? storyboard.columns.find(column => column.kind === 'text')
  assert(rows.length === 6 && visualColumn, 'six_formal_rows_missing')
  const descriptions = ['发现：产品主图出现，建立真实轮廓与材质。', '细节：靠近产品局部，展示纹理与工艺。', '使用：手部与产品的实际交互，保持标识清晰。', '体验：放入可信使用场景，展示尺度与关系。', '价值：以细节和体验呼应核心产品利益。', '收束：产品与品牌信息清晰停留，形成行动提示。']
  const cells = rows.map(row => storyboard.cells.find(cell => cell.rowId === row.rowId && cell.columnId === visualColumn.columnId))
  assert(cells.every(Boolean), 'formal_visual_cell_missing')
  yield* action('storyboard_apply', { bookId, guard: { cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision })) }, operation: { kind: 'batchSetValues', values: cells.map((cell, index) => ({ cellId: cell.cellId, value: { kind: 'text', text: descriptions[index] } })) } })
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  yield* action('storyboard_add_canvas', { bookId, workspaceItemId: task.workspaceItemId, expectedGraphRevision: graphRevision(graph), rowIds: rows.map(row => row.rowId), createVideoNodes: false })
  let scene = yield* result('director_create', { title: '产品机位参考' })
  const editable = scene.content.objects.find(item => !item.locked) ?? scene.content.objects[0]
  scene = yield* result('director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'change_object', objectId: editable.id, patch: { name: '产品机位可编辑场景对象' } }] })
  const render = yield* action('director_render', { sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.shots[0].id, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
  yield* collect(render, config.pollLimit)
  const exportId = value(render).id
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  yield* action('director_attach', { exportId, target: { kind: 'canvas', workspaceItemId: task.workspaceItemId, expectedGraphRevision: graphRevision(graph) } })
  storyboard = yield* result('storyboard_read', { bookId })
  const imageColumn = storyboard.columns.find(column => column.kind === 'image'), imageCell = storyboard.cells.find(cell => cell.rowId === rows[0].rowId && cell.columnId === imageColumn?.columnId)
  assert(imageCell, 'director_reference_cell_missing')
  yield* action('storyboard_attach_director', { target: formalTarget(imageCell), expectedValueRevision: imageCell.valueRevision, exportId, role: 'reference_image' })
  // Compile the adopted Director original, then generate through an ordinary
  // connected Canvas video node. Formal shot history must remain locatable.
  storyboard = yield* result('storyboard_read', { bookId })
  const videoData = config.canvasNodeData.video
  const shotConfiguration = { ...storyboard.book.defaults?.configuration, modelConfigId: config.models.video, mode: 'reference', aspectRatio: videoData.ratio ?? '16:9', resolution: videoData.resolution ?? '720p', durationSeconds: videoData.duration ?? 5, generateAudio: videoData.generateAudio ?? false }
  assert(Number.isSafeInteger(storyboard.book.defaultsRevision), 'formal_defaults_revision_missing')
  yield* action('storyboard_apply', { bookId, guard: { defaultsRevision: storyboard.book.defaultsRevision }, operation: { kind: 'setDefaults', defaults: { ...storyboard.book.defaults, configuration: shotConfiguration }, globalContext: storyboard.book.globalContext ?? '' } })
  const shot = yield* result('storyboard_compile_shot', { bookId, rowId: rows[0].rowId, overrides: { configuration: shotConfiguration } })
  assert(shot.state === 'ready' && shot.bookId === bookId && shot.rowId === rows[0].rowId, `formal_shot_not_ready:${JSON.stringify(shot.diagnostics)}`)
  const directorReference = shot.references?.find(ref => ref.role === 'reference_image' && ref.source?.director?.exportId === exportId)
  assert(directorReference?.source?.contentId, 'compiled_director_original_missing')
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  const linked = yield* result('storyboard_add_canvas', { bookId, workspaceItemId: task.workspaceItemId, expectedGraphRevision: graphRevision(graph), rowIds: [rows[0].rowId], createVideoNodes: true })
  assert(linked.createdVideoNodeIds?.length === 1, 'formal_video_identity_missing')
  const shotNodeId = linked.createdVideoNodeIds[0]
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  const shotNode = graph.nodes.find(node => node.id === shotNodeId && node.type === 'video_generation')
  const shotEdge = graph.edges.find(edge => edge.targetNodeId === shotNodeId && edge.targetHandle === 'shotInput' && edge.binding?.mode === 'storyboard_row' && edge.binding.bookId === bookId && edge.binding.rowId === rows[0].rowId)
  assert(shotNode?.data.storyboardInput && shotEdge && graph.nodes.some(node => node.id === shotEdge.sourceNodeId && node.type === 'storyboard_source' && node.data.bookId === bookId), 'formal_video_connection_missing')
  const input = shotNode.data.storyboardInput
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graphRevision(graph), operations: [{ type: 'replace_nodes', nodes: [{ ...shotNode, data: { ...shotNode.data, ...videoData, label: '完整案例-正式首镜视频', generationMode: 'reference', storyboardInput: { ...input, overrides: { ...input.overrides, configuration: { ...input.overrides?.configuration, ...shotConfiguration } } } } }] }] })
  graph = yield* result('canvas_read', { workflowId: task.workflowId })
  const shotRequest = { workflowId: graph.id, nodeId: shotNodeId, expectedWorkflowRevision: graphRevision(graph) }
  const shotPreflight = yield* result('canvas_preflight', shotRequest)
  assert(shotPreflight.ok, `formal_video_preflight:${JSON.stringify(shotPreflight.diagnostics)}`)
  const shotOperation = yield* action('canvas_generate', shotRequest)
  yield* collect(shotOperation, config.pollLimit)
  const shotRunId = value(shotOperation).id
  assert(shotRunId, 'formal_video_run_missing')
  const shotRun = yield* result('generation_read', { runId: shotRunId })
  const frozen = shotRun.graphSnapshot
  assert(frozen?.storyboard?.bookId === bookId && frozen.storyboard.rowId === rows[0].rowId && frozen.storyboard.snapshotId && frozen.targetNodeId === shotNodeId, 'formal_video_history_source_missing')
  assert(frozen.references?.some(ref => ref.source?.kind === 'workbench_content' && ref.source.contentId === directorReference.source.contentId && ref.role === 'reference_image'), 'formal_video_history_director_original_missing')
  yield* action('project_document', { title: '完整案例一交付', text: `实际 Canvas ${task.workspaceItemId}；正式六镜分镜 ${bookId}；可编辑导演场景 ${scene.id}；机位参考原件 ${exportId}。文、图、音、视频均由生产 Main 生成入口调用本地协议夹具并保存真实原件。正式首镜 ${rows[0].rowId} 的导演原件 ${directorReference.source.contentId} 已编译并通过普通视频节点 ${shotNodeId} 生成；执行 ${shotRunId} 的冻结历史 ${frozen.storyboard.snapshotId} 保留同一分镜来源及导演引用。两个独立 Agent 已各自交付。`, expectedRevision: 0 })
  yield* action('project_context')
}
function* chatCase(config) {
  yield* action('project_context')
  const task = yield* result('project_create_task', { kind: 'chat', title: '四媒体原生对话创作' }), workspaceItemId = task.workspaceItemId
  yield* action('chat_text_write', { workspaceItemId, expectedRevision: 0, text: '可以人工编辑的产品文案。原生 Chat 内容与助手主会话拥有不同身份。' })
  let draft = yield* result('chat_text_draft', { workspaceItemId })
  draft = yield* result('chat_text_save_draft', { workspaceItemId, expectedRevision: draft.revision, text: config.textDraftPatch?.text ?? '生成产品短片的开场文案。', modelConfigId: config.models.text })
  yield* collect(yield* action('chat_text_generate', { workspaceItemId, expectedDraftRevision: draft.revision }), config.pollLimit)
  assert(config.imageRequest && config.videoRequest, 'chat_media_requests_required')
  yield* collect(yield* action('chat_image_generate', { workspaceItemId, request: config.imageRequest }), config.pollLimit)
  let audio = yield* result('chat_audio_draft', { workspaceItemId })
  const audioDraft = structuredClone(audio.draft)
  audioDraft.mode = 'speech'; audioDraft.speech = { ...audioDraft.speech, prompt: '这是通过真实 Main 生成并保存的产品短片旁白。', modelConfigId: config.models.audio, ...config.audioDraftPatch }
  audio = yield* result('chat_audio_save_draft', { workspaceItemId, expectedRevision: audio.revision, draft: audioDraft })
  yield* collect(yield* action('chat_audio_generate', { workspaceItemId, expectedDraftRevision: audio.revision }), config.pollLimit)
  yield* collect(yield* action('chat_video_generate', { workspaceItemId, request: config.videoRequest }), config.pollLimit)
  yield* action('chat_text_list', { workspaceItemId, limit: 100 })
  yield* action('project_document', { title: '完整案例二交付', text: `原生 Chat 子任务 ${workspaceItemId} 中已交付可编辑文本及文、图、音、视频真实本地原件。可在 UI 人工修改文本，随后发 CREATIVE_CASE2_AFTER_HUMAN，让 Agent 按最新版本继续合并。`, expectedRevision: 0 })
}
function* afterHuman() {
  const context = yield* action('project_context'), tasks = context.snapshot?.tasks ?? []
  const task = tasks.find(item => item.value?.title === '四媒体原生对话创作')
  const workspaceItemId = task?.value?.workspaceItemId ?? task?.id
  assert(workspaceItemId, 'case2_chat_task_missing')
  const messages = yield* result('chat_text_list', { workspaceItemId, limit: 100 }), message = (messages.items ?? messages.messages ?? messages).find(item => item.text?.includes('人工') || item.text?.includes('human'))
  assert(message?.id && Number.isSafeInteger(message.revision), 'human_message_missing')
  yield* action('chat_text_write', { workspaceItemId, messageId: message.id, expectedRevision: message.revision, text: `${message.text}\n\nAgent 基于这次实际读取的人工版本补充：保留已确认的产品表达，后续镜头和旁白沿用当前文案。` })
}

function* lostResponseCase(config, afterRestart) {
  const context = yield* action('project_context')
  let workspaceItemId
  if (afterRestart) {
    const task = (context.snapshot?.tasks ?? []).find(item => item.value?.title === '响应丢失与重启恢复')
    workspaceItemId = task?.value?.workspaceItemId
    assert(workspaceItemId, 'case4_original_chat_missing_after_restart')
  } else {
    assert(config.lostResponseTextModelId, 'case4_lost_response_model_required')
    const task = yield* result('project_create_task', { kind: 'chat', title: '响应丢失与重启恢复' }); workspaceItemId = task.workspaceItemId
    const draft = yield* result('chat_text_draft', { workspaceItemId })
    const saved = yield* result('chat_text_save_draft', { workspaceItemId, expectedRevision: draft.revision, modelConfigId: config.lostResponseTextModelId, text: 'CREATIVE_CASE4: 保留这个唯一提交身份。文本供应商发送部分内容后丢失完整响应，不允许自动重发。' })
    const original = yield* action('chat_text_generate', { workspaceItemId, expectedDraftRevision: saved.revision }, { allowUnknown: true })
    assert(value(original).run?.id, 'case4_original_run_missing')
  }
  for (let index = 0; index < config.pollLimit; index++) {
    const receipt = yield* action('chat_text_generations', { workspaceItemId }, { allowUnknown: true }), runs = value(receipt)
    assert(Array.isArray(runs) && runs.length === 1, 'case4_duplicate_submission_or_missing_original')
    const original = runs[0]
    assert(original.run?.id, 'case4_persisted_run_missing')
    if (original.run.status === 'submission_unknown') {
      assert(!original.artifacts.length && !original.outputs.length, 'case4_partial_text_became_delivery')
      yield* action('chat_text_generation_read', { workspaceItemId, runId: original.run.id }, { allowUnknown: true })
      return
    }
    assert(!['succeeded', 'cancelled', 'failed'].includes(original.run.status), `case4_unexpected_state:${original.run.status}`)
  }
  throw new Error('creative_e2e_scenario:case4_unknown_state_timeout')
}

function* case4Parallel(config) {
  yield* action('project_context')
  assert(config.case4Target?.bookId, 'case4_requires_formal_storyboard_target')
  const delegated = yield [
    { name: 'harness_delegate', args: { role: 'shot_observer', objective: 'FIXTURE_CASE4_SHOT：观察正式镜头，等待实际人工修改后重新读取版本；保留人工内容，仅交付对比说明。', dependsOn: [], targetRefs: [config.case4Target.bookId] } },
    { name: 'harness_delegate', args: { role: 'lost_response', objective: 'FIXTURE_CASE4_LOST：在真实原生 Chat 只提交一次文本生成，供应商完整响应丢失后只读取同一条执行身份，不重复提交。', dependsOn: [], targetRefs: [] } },
  ]
  const ids = delegated.map(receipt => receipt.workItemId)
  assert(ids.every(Boolean), 'case4_work_ids_missing')
  for (let index = 0; index < config.pollLimit; index++) {
    const receipt = yield* action('harness_work', { workIds: ids }), works = receipt.snapshot?.works ?? [], selected = ids.map(id => works.find(work => work.id === id))
    if (selected.every(work => work && ['succeeded', 'reconciliation_required', 'failed', 'waiting_user', 'paused'].includes(work.state))) return
  }
  throw new Error('creative_e2e_scenario:case4_parallel_wait_timeout')
}
function* case4ShotObserver(config) {
  const target = config.case4Target
  assert(target?.bookId && target.cellId, 'case4_shot_target_required')
  const initial = yield* result('storyboard_read', { bookId: target.bookId }), original = initial.cells.find(cell => cell.cellId === target.cellId)
  assert(original, 'case4_shot_cell_missing')
  const revision = config.case4ExpectedValueRevision ?? original.valueRevision
  for (let index = 0; index < config.pollLimit; index++) {
    const current = yield* result('storyboard_read', { bookId: target.bookId }), cell = current.cells.find(item => item.cellId === target.cellId)
    assert(cell, 'case4_shot_cell_deleted')
    if (cell.valueRevision > revision) {
      yield* action('project_document', { title: '人工接管后的镜头观察记录', expectedRevision: 0, text: `正式镜头 ${cell.cellId} 的人工内容保持原样。Agent 最初读取版本 ${revision}，人工编辑后的实际版本 ${cell.valueRevision}，重新读取内容为：${JSON.stringify(cell.value)}。此观察任务没有覆盖镜头。` })
      return
    }
  }
  throw new Error('creative_e2e_scenario:case4_waiting_for_real_human_edit_timeout')
}
function* animationFollowup(config) {
  yield* action('project_context')
  assert(config.animationId, 'case3_requires_actual_animation_id')
  const document = yield* result('animation_get', { animationId: config.animationId })
  assert(document.id === config.animationId && Number.isSafeInteger(document.revision), 'case3_actual_animation_missing')
  // Keep the human's actual source, originals, audio and layer identities. Make
  // a visible follow-up on the revision returned by Main, never a stale fixture
  // template or an unchanged round-trip presented as an Agent edit.
  const content = structuredClone(document.content), index = content.layers.findIndex(layer => layer.kind === 'text' && layer.visible)
  assert(index >= 0 && Number.isInteger(content.frameCount), 'case3_visible_text_layer_required')
  const layer = content.layers[index], suffix = ` · 场景展示（助手修订 ${document.revision + 1}）`
  assert(layer.text.length + suffix.length <= 8000, 'case3_text_capacity_exceeded')
  layer.text += suffix
  const finalFrame = Math.min(content.frameCount - 1, layer.endFrame - 1)
  assert(finalFrame > layer.startFrame, 'case3_requires_motion_frames')
  const oldX = layer.keyframes.x ?? [], previous = oldX.filter(key => key.frame <= finalFrame).at(-1)?.value ?? layer.transform.x
  const finalX = previous + (previous <= 35976 ? 24 : -24), keys = new Map(oldX.map(key => [key.frame, { ...key }]))
  if (!keys.size) keys.set(layer.startFrame, { frame: layer.startFrame, value: layer.transform.x, easing: 'ease-out' })
  keys.set(finalFrame, { frame: finalFrame, value: finalX, easing: 'ease-out' })
  layer.keyframes = { ...layer.keyframes, x: [...keys.values()].sort((a, b) => a.frame - b.frame) }
  const accent = content.parameters.find(parameter => parameter.type === 'color')
  if (accent) content.values[accent.key] = String(content.values[accent.key] ?? accent.default).toLowerCase() === '#ffb45b' ? '#59a9ff' : '#ffb45b'
  const saved = yield* result('animation_save', { animationId: document.id, expectedRevision: document.revision, content })
  assert(saved.id === document.id && saved.revision === document.revision + 1, 'case3_saved_version_identity_invalid')
  const current = yield* result('animation_get', { animationId: document.id })
  assert(current.revision === saved.revision && JSON.stringify(current.content) === JSON.stringify(saved.content), 'case3_saved_content_not_current')
  const edited = current.content.layers.find(item => item.id === layer.id)
  assert(edited?.text === layer.text && edited.keyframes.x?.some(key => key.frame === finalFrame && key.value === finalX), 'case3_actual_visible_edit_missing')
  assert(current.content.source === document.content.source && JSON.stringify(current.content.assets) === JSON.stringify(document.content.assets) && JSON.stringify(current.content.audio) === JSON.stringify(document.content.audio), 'case3_human_source_or_originals_changed')
  if (accent) assert(current.content.values[accent.key] === content.values[accent.key], 'case3_actual_parameter_edit_missing')
  const versions = yield* result('animation_versions', { animationId: document.id })
  assert(Array.isArray(versions) && versions.some(version => version.revision === document.revision) && versions.some(version => version.revision === saved.revision && version.content.layers.some(item => item.id === layer.id && item.text === layer.text)), 'case3_source_and_followup_versions_missing')
}

function* animationConflict(config) {
  yield* action('project_context')
  assert(config.animationId && config.case3ConflictHumanTitle && config.case3ConflictHumanSource && config.case3ConflictAgentSuffix, 'case3_conflict_configuration_required')
  const original = yield* result('animation_get', { animationId: config.animationId })
  assert(original.id === config.animationId && Number.isSafeInteger(original.revision), 'case3_conflict_original_identity_missing')
  const stale = structuredClone(original.content)
  stale.title = config.case3ConflictHumanTitle
  yield* action('animation_save', { animationId: original.id, expectedRevision: original.revision, content: stale }, { expectedError: 'animation_revision_conflict' })
  const latest = yield* result('animation_get', { animationId: original.id })
  assert(latest.id === original.id && latest.revision > original.revision, 'case3_conflict_human_revision_not_advanced')
  assert(latest.content.title === config.case3ConflictHumanTitle && latest.content.source === config.case3ConflictHumanSource, 'case3_conflict_human_content_missing')
  const content = structuredClone(latest.content), layer = content.layers.find(item => item.kind === 'text' && item.visible)
  assert(layer && typeof layer.text === 'string' && layer.text.length + config.case3ConflictAgentSuffix.length <= 8000, 'case3_conflict_visible_text_required')
  layer.text += config.case3ConflictAgentSuffix
  const saved = yield* result('animation_save', { animationId: latest.id, expectedRevision: latest.revision, content })
  assert(saved.id === latest.id && saved.revision === latest.revision + 1 && JSON.stringify(saved.content) === JSON.stringify(content), 'case3_conflict_merged_save_identity_invalid')
  const current = yield* result('animation_get', { animationId: original.id })
  assert(current.revision === saved.revision && JSON.stringify(current.content) === JSON.stringify(content), 'case3_conflict_merge_not_current')
  assert(current.content.title === latest.content.title && current.content.source === latest.content.source && JSON.stringify(current.content.assets) === JSON.stringify(latest.content.assets) && JSON.stringify(current.content.audio) === JSON.stringify(latest.content.audio), 'case3_conflict_merge_overwrote_human')
  const versions = yield* result('animation_versions', { animationId: original.id })
  assert(Array.isArray(versions) && [original, latest, saved].every(document => versions.some(version => version.animationId === document.id && version.revision === document.revision && JSON.stringify(version.content) === JSON.stringify(document.content))), 'case3_conflict_versions_missing')
}

export function createCreativeE2EScenario(configuration = {}) {
  const config = { pollLimit: 100, ...configuration }, states = new Map(), trace = []
  return {
    trace,
    configure: patch => { Object.assign(config, patch) },
    snapshot: () => ({ contexts: [...states].map(([key, state]) => ({ key, done: state.done, pending: state.pending?.map(call => call.function.name), failure: state.failure })), trace: [...trace] }),
    async selectCalls({ body, userText, call, requestIndex }) {
      const marker = /FIXTURE_CASE4_SHOT/u.test(userText) ? 'shot_observer' : /FIXTURE_CASE4_LOST/u.test(userText) ? 'lost' : /FIXTURE_FULL_ASSETS/u.test(userText) ? 'assets' : /FIXTURE_FULL_COPY/u.test(userText) ? 'copy' : /CREATIVE_CASE2_AFTER_HUMAN/u.test(userText) ? 'human' : /CREATIVE_CASE3_CONFLICT/u.test(userText) ? 'animation_conflict' : /CREATIVE_CASE3_AFTER/u.test(userText) ? 'animation' : /CREATIVE_CASE4_AFTER_RESTART/u.test(userText) ? 'lost_restart' : /CREATIVE_CASE4_SINGLE/u.test(userText) ? 'lost' : /CREATIVE_CASE4/u.test(userText) ? 'parallel_loss' : /CREATIVE_CASE1/u.test(userText) ? 'canvas' : /CREATIVE_CASE2/u.test(userText) ? 'chat' : undefined
      if (!marker) return undefined
      const contextId = userText.match(/Work item ([^.]+)\./u)?.[1] ?? createHash('sha256').update(userText).digest('hex').slice(0, 20), key = `${marker}:${contextId}`
      let state = states.get(key)
      if (!state) { const generator = marker === 'assets' ? assetWorker(config) : marker === 'copy' ? copyWorker() : marker === 'canvas' ? canvasCase(config) : marker === 'chat' ? chatCase(config) : marker === 'human' ? afterHuman() : marker === 'shot_observer' ? case4ShotObserver(config) : marker === 'parallel_loss' ? case4Parallel(config) : marker === 'animation' ? animationFollowup(config) : marker === 'animation_conflict' ? animationConflict(config) : lostResponseCase(config, marker === 'lost_restart'); state = { generator, done: false }; states.set(key, state) }
      if (state.failure) throw state.failureError ?? new Error(state.failure)
      if (state.done) return []
      try {
        let replies
        if (state.pending) {
          const available = creativeScenarioReplies(body)
          if (!state.pending.every(item => available.has(item.id))) return state.pending
          replies = state.pending.map(item => available.get(item.id))
          for (let index = 0; index < replies.length; index++) {
            const receipt = replies[index], tool = state.pending[index].function.name
            try { checkedToolReply(tool, receipt, state.pendingOptions?.[index]) }
            catch (error) { trace.push({ requestIndex, context: key, tool, callId: state.pending[index].id, status: 'Failed', error: String(error) }); throw error }
            const expectedRejection = state.pendingOptions?.[index]?.expectedError
            trace.push({ requestIndex, context: key, tool, callId: state.pending[index].id, operationId: receipt.operationId, phase: receipt.phase ?? receipt.state, ...(expectedRejection ? { status: 'Passed', expectedRejection, evidenceKind: 'native_expected_rejection', rejection: receipt.error ?? receipt.text ?? receipt } : {}) })
          }
          // A local model-response latency boundary lets the packaged UI case
          // edit a shot while both real runtime workers remain in execution.
          // It runs only after the original native generation tool returned;
          // neither the business operation nor its provider response is faked.
          if (marker === 'lost' && !state.originalSubmissionObserved && state.pending.some(item => item.function.name === 'chat_text_generate')) {
            state.originalSubmissionObserved = true
            await config.case4AfterOriginalSubmit?.({ context: key, receipts: replies })
          }
          if (marker === 'animation_conflict' && !state.conflictOriginalReadObserved && state.pending.some(item => item.function.name === 'animation_get')) {
            state.conflictOriginalReadObserved = true
            const index = state.pending.findIndex(item => item.function.name === 'animation_get')
            await config.case3ConflictAfterRead?.({ context: key, callId: state.pending[index].id, operationId: replies[index].operationId, document: structuredClone(value(replies[index])) })
          }
          state.pending = undefined
        }
        const next = state.generator.next(replies)
        if (next.done) { state.done = true; return [] }
        state.pendingOptions = next.value
        state.pending = next.value.map(item => call(item.name, item.args))
        return state.pending
      } catch (error) { state.failure = String(error); state.failureError = error; throw error }
    },
  }
}

const configFile = process.env.HOODMAGIC_CREATIVE_E2E_CONFIG
export default createCreativeE2EScenario(configFile ? JSON.parse(await fs.readFile(configFile, 'utf8')) : {})
