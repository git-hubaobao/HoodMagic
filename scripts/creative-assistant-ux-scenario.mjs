/** Local MODEL choices only. The official runtime executes every tool in production Main. */
import { createHash } from 'node:crypto'
import { creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

const requireFact = (condition, message) => { if (!condition) throw Error('assistant_ux_fixture:' + message) }
const value = receipt => receipt.result ?? receipt
const rows = document => document.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
const target = cell => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
export function isAssistantUxCompactionRequest(body) {
  const noTools = !Array.isArray(body?.tools) || body.tools.length === 0
  const systems = (body?.messages ?? []).filter(message => message.role === 'system').map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n')
  return noTools && /context summarization agent|summariz(?:ing|e) conversations|conversation summarization|compaction/u.test(systems)
}
function checked(name, receipt) {
  requireFact(receipt && !receipt.error && !receipt.isError && !receipt.result?.error && !['failed', 'outcome_unknown', 'submission_unknown', 'reconciliation_required'].includes(receipt.phase ?? receipt.state), `tool_rejected:${name}:${JSON.stringify(receipt)}`)
  requireFact(receipt.operationId || receipt.phase || receipt.state || receipt.snapshot || receipt.result, `unreadable_tool_receipt:${name}`)
  return receipt
}
function* action(name, args = {}) { return checked(name, (yield [{ name, args }])?.[0]) }
function* read(name, args = {}) { return value(yield* action(name, args)) }
function* delivery(operation, limit = 80) {
  requireFact(operation.operationId, 'missing_original_operation')
  for (let i = 0; i < limit; i++) {
    const proof = yield* action('delivery_collect', { sourceOperationId: operation.operationId })
    if ((proof.phase ?? proof.state) === 'completed') {
      requireFact((proof.artifacts ?? proof.targetRefs)?.length > 0, 'completed_without_artifacts')
      return proof
    }
    requireFact(!value(proof).proofs?.some(item => item.state === 'unavailable'), 'original_unavailable')
  }
  throw Error('assistant_ux_fixture:delivery_timeout:' + operation.operationId)
}
function* documentCase() {
  yield* action('project_document', { title: '20 秒产品脚本', text: '# 产品短片\n\n1. 发现产品。\n2. 展示细节。\n3. 使用与体验。\n4. 价值与品牌收束。\n\n由本地模型夹具写作，正式文档可人工续改。', expectedRevision: 0 })
}
function* canvasCase(config) {
  const task = yield* read('project_create_task', { kind: 'canvas', title: 'UX 四媒体画板' })
  let graph = yield* read('canvas_read', { workflowId: task.workflowId })
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: ['text', 'image', 'video', 'audio'].map((kind, index) => ({ id: `ux-${kind}`, type: `${kind}_generation`, position: { x: 120 + index * 450, y: 100 }, data: { ...config.canvasNodeData[kind], label: `UX ${kind}` } })) }] })
  for (const kind of ['text', 'image', 'video', 'audio']) {
    graph = yield* read('canvas_read', { workflowId: task.workflowId })
    const node = graph.nodes.find(node => node.data.label === `UX ${kind}`)
    requireFact(node, 'canvas_identity_missing:' + kind)
    const input = { workflowId: graph.id, nodeId: node.id, expectedWorkflowRevision: graph.revision }
    const preflight = yield* read('canvas_preflight', input)
    requireFact(preflight.ok, 'canvas_preflight:' + JSON.stringify(preflight.diagnostics))
    yield* delivery(yield* action('canvas_generate', input))
  }
}
function* referenceCase(config) {
  requireFact(config.sourceImage, 'explicit_source_image_required')
  const source = yield* read('library_prepare_asset', config.sourceImage)
  const task = yield* read('project_create_task', { kind: 'canvas', title: 'UX 图生图画板' })
  let graph = yield* read('canvas_read', { workflowId: task.workflowId })
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
    { id: 'ux-reference-source', type: 'image_asset', position: { x: 60, y: 100 }, data: { assetId: source.id, assetUrl: source.assetUrl ?? source.url, name: 'UX 实际参考图', status: source.status, namespace: source.namespace ?? 'hoodmagic' } },
    { id: 'ux-reference-image', type: 'image_generation', position: { x: 500, y: 100 }, data: { ...config.canvasNodeData.image, label: 'UX 图生图' } },
  ] }] })
  graph = yield* read('canvas_read', { workflowId: task.workflowId })
  const from = graph.nodes.find(n => n.type === 'image_asset'), to = graph.nodes.find(n => n.data.label === 'UX 图生图')
  requireFact(from && to, 'remapped_reference_nodes_missing')
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'connect_edges', edges: [{ id: 'ux-reference-edge', sourceNodeId: from.id, sourceHandle: 'image', targetNodeId: to.id, targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: from.id, assetId: source.id } }] }] })
  graph = yield* read('canvas_read', { workflowId: task.workflowId })
  const input = { workflowId: graph.id, nodeId: to.id, expectedWorkflowRevision: graph.revision }, preflight = yield* read('canvas_preflight', input)
  requireFact(preflight.ok, 'reference_preflight:' + JSON.stringify(preflight.diagnostics))
  yield* delivery(yield* action('canvas_generate', input))
}
function* storyboardCase(config) {
  let book = yield* read('storyboard_create', { title: 'UX 六镜分镜' })
  const bookId = book.book.bookId
  if (rows(book).length < 6) yield* action('storyboard_apply', { bookId, guard: { structureRevision: book.book.structureRevision }, operation: { kind: 'insertRows', count: 6 - rows(book).length } })
  book = yield* read('storyboard_read', { bookId })
  const shots = rows(book), textColumn = book.columns.find(column => column.kind === 'text')
  const cells = shots.slice(0, 6).map(row => book.cells.find(cell => cell.rowId === row.rowId && cell.columnId === textColumn.columnId))
  yield* action('storyboard_apply', { bookId, guard: { cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision })) }, operation: { kind: 'batchSetValues', values: cells.map((cell, index) => ({ cellId: cell.cellId, value: { kind: 'text', text: `第 ${index + 1} 镜：产品细节与使用体验。` } })) } })
  for (const kind of ['image', 'audio']) {
    book = yield* read('storyboard_read', { bookId })
    const column = book.columns.find(column => column.kind === kind && !column.deletedAt), cell = book.cells.find(cell => cell.rowId === shots[0].rowId && cell.columnId === column?.columnId)
    requireFact(cell, 'storyboard_cell_missing:' + kind)
    const draft = { prompt: kind === 'audio' ? '呈现真实产品的细节与体验。' : 'A product studio still.', modelConfigId: config.models[kind], parameters: {}, contextSelections: [], mediaSelections: [], ...(kind === 'audio' ? { mode: 'speech', audioParameterState: config.audioDraftPatch.parameterState } : {}) }
    yield* action('storyboard_apply', { bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft } })
    book = yield* read('storyboard_read', { bookId })
    const current = book.cells.find(item => item.cellId === cell.cellId), preflight = yield* read('storyboard_preflight', target(current))
    requireFact(preflight.contextToken && !(preflight.diagnostics ?? []).some(item => item.severity === 'error'), 'storyboard_preflight:' + JSON.stringify(preflight))
    yield* delivery(yield* action('storyboard_generate', { target: target(current), expectedValueRevision: current.valueRevision, expectedDraftRevision: current.draftRevision, expectedContextToken: preflight.contextToken }))
  }
}
function* directorCase() {
  let scene = yield* read('director_create', { title: 'UX 导演机位' })
  const editable = scene.content.objects[0]
  requireFact(editable && scene.content.shots[0], 'director_default_objects_missing')
  scene = yield* read('director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'change_object', objectId: editable.id, patch: { name: 'UX 产品展示台' } }] })
  yield* delivery(yield* action('director_render', { sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.shots[0].id, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }))
}
function* animationCase(config) {
  let document = yield* read('animation_create', { title: 'UX 动画片头', template: 'title' })
  if (config.animationAudio) {
    document = yield* read('animation_import_asset', { animationId: document.id, expectedRevision: document.revision, ...config.animationAudio })
  }
  const content = structuredClone(document.content)
  content.frameCount = Math.min(content.frameCount, content.fps * 2)
  for (const layer of content.layers) {
    layer.startFrame = Math.min(layer.startFrame, content.frameCount - 1)
    layer.endFrame = Math.min(layer.endFrame, content.frameCount)
    for (const key of Object.keys(layer.keyframes)) layer.keyframes[key] = layer.keyframes[key].filter(item => item.frame < content.frameCount)
  }
  if (config.animationAudio) {
    const audio = content.assets.find(asset => asset.mimeType.startsWith('audio/'))
    requireFact(audio, 'animation_audio_asset_missing')
    content.audio.push({ id: 'ux-narration', assetId: audio.id, startFrame: 0, trimStartSeconds: 0, durationFrames: content.frameCount, volume: 0.4 })
  }
  document = yield* read('animation_save', { animationId: document.id, expectedRevision: document.revision, content })
  yield* action('animation_preview', { animationId: document.id, expectedRevision: document.revision })
  const renderOperation = yield* action('animation_render', { animationId: document.id, expectedRevision: document.revision, format: 'mp4' })
  yield* delivery(renderOperation, 160)
  const task = yield* read('project_create_task', { kind: 'canvas', title: 'UX 动画采用画板' })
  const graph = yield* read('canvas_read', { workflowId: task.workflowId })
  yield* action('animation_adopt', { animationId: document.id, renderId: value(renderOperation).id, target: { kind: 'canvas', workspaceItemId: task.workspaceItemId, expectedGraphRevision: graph.revision } })
}

export function createAssistantUxScenario(configuration = {}) {
  const config = { ...configuration }, states = new Map(), trace = []
  const factories = { DOCUMENT: documentCase, CANVAS: canvasCase, REFERENCE: referenceCase, STORYBOARD: storyboardCase, DIRECTOR: directorCase, ANIMATION: animationCase }
  return {
    trace, configure: patch => Object.assign(config, patch),
    snapshot: () => [...states].map(([key, state]) => ({ key, done: state.done, failure: state.failure })),
    finalText: ({ body, context }) => isAssistantUxCompactionRequest(body) ? 'UX_INTERNAL_COMPACTION_SUMMARY. Conversation summary: the user is discussing a product script. Text discussions do not create native objects. An earlier explicitly requested project document may exist; reread its exact ID and current revision through Main before any edit. Preserve prior operation receipts and never repeat an unknown submission.' : /UX_REFERENCE_MISSING/u.test(context) ? '请添加需要用于图生图的参考图。' : /UX_TEXT/u.test(context) ? '# 20 秒产品脚本\n\n开场呈现产品，随后展示细节、使用与体验，最后用一句清楚的品牌表达收束。\n\n可以继续细化，或明确要求我保存、建立分镜与制作媒体。' : '已返回正式对象与原件的 Main 回执。请在成果卡打开对应作品继续编辑。',
    async selectCalls({ body, userText, call, requestIndex }) {
      if (!Array.isArray(body.tools) || body.tools.length === 0) return []
      if (/UX_CONTROL_HOLD/u.test(userText)) { await config.controlHold?.({ userText, requestIndex }); return [] }
      if (/UX_TEXT|UX_REFERENCE_MISSING/u.test(userText)) return []
      const kind = userText.match(/UX_(DOCUMENT|CANVAS|REFERENCE|STORYBOARD|DIRECTOR|ANIMATION)\b/u)?.[1]
      if (!kind) return undefined
      const key = kind + ':' + createHash('sha256').update(userText).digest('hex').slice(0, 16)
      let state = states.get(key)
      if (!state) { state = { iterator: factories[kind](config), done: false }; states.set(key, state) }
      if (state.failure) throw Error(state.failure)
      if (state.done) return []
      try {
        let replies
        if (state.pending) {
          const available = creativeScenarioReplies(body)
          if (!state.pending.every(item => available.has(item.id))) return state.pending
          replies = state.pending.map(item => checked(item.function.name, available.get(item.id)))
          state.pending.forEach((item, index) => trace.push({ requestIndex, key, tool: item.function.name, operationId: replies[index].operationId, phase: replies[index].phase ?? replies[index].state, result: value(replies[index]) }))
        }
        const step = state.iterator.next(replies)
        if (step.done) { state.done = true; state.pending = undefined; return [] }
        state.pending = step.value.map(item => call(item.name, item.args))
        return state.pending
      } catch (error) { state.failure = String(error); throw error }
    },
  }
}
