import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { creativeConversationEventView } from './CreativeConversationEventView'
import { creativeToolActivity, creativeToolReviewSummary, safeCreativeReviewTitle } from './CreativeToolReviewSummary'

const proofs: Record<string, unknown>[] = [], scope = { projectId: 'authoritative-project', sessionId: 'authoritative-session', sequence: 31 }
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/conversation-view')
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 11 ? 'Passed' : 'Failed', expectedProofs: 11, actualProofs: proofs.length,
    boundary: 'Actual production Main event whitelist/artifact sanitizer and activity/review summary pure functions with deterministic records. No Renderer, live tool execution, model/runtime executable or actual packaged app was used.', proofs }, null, 2) + '\n', { flag: 'wx' })
})

describe('Autonomy R2 Main public conversation event whitelist', () => {
  it('pins scope to Main and discards raw runtime payloads, reasoning, tool args, credentials and arbitrary nested fields', () => {
    const value = { projectId: 'forged-project', sessionId: 'forged-session', sequence: 999, turnId: 'original-turn', type: 'tool_summary', tool: 'canvas_read', state: 'completed', final: true,
      messageId: 'original-message', partId: 'original-part', messageZh: '读取画板', messageEn: 'Read Canvas',
      activity: { action: { zh: '读取画板', en: 'Read Canvas', private: 'PRIVATE_ACTION_FIELD' }, object: { zh: '蓝色产品', en: 'Blue product' }, category: 'read', raw: 'PRIVATE_ACTIVITY_PAYLOAD' },
      raw: 'RAW_SDK_PAYLOAD', reasoning: 'PRIVATE_REASONING', apiKey: 'PRIVATE_CREDENTIAL', args: { prompt: 'PRIVATE_TOOL_PROMPT' }, result: { headers: { authorization: 'PRIVATE_AUTH_HEADER' } },
    }
    const view = creativeConversationEventView(value, scope)
    expect(view).toEqual({ ...scope, turnId: 'original-turn', type: 'tool_summary', tool: 'canvas_read', state: 'completed', final: true, messageId: 'original-message', partId: 'original-part', messageZh: '读取画板', messageEn: 'Read Canvas', activity: { action: { zh: '读取画板', en: 'Read Canvas' }, object: { zh: '蓝色产品', en: 'Blue product' }, category: 'read' } })
    expect(JSON.stringify(view)).not.toMatch(/PRIVATE_|RAW_|forged-|999/u)
    proofs.push({ id: 'authoritative-scope-and-deep-whitelist-no-runtime-payload', view })
  })
  it('refuses absent or malformed turn identity and unsupported event types without guessing ownership', () => {
    const invalid = [null, [], 'raw', {}, { type: 'assistant_text' }, { type: 'assistant_text', turnId: '' }, { type: 'assistant_text', turnId: 'C:\\private\\turn' }, { type: 'assistant_text', turnId: 'turn/other' }, { type: 'assistant_text', turnId: 'a'.repeat(601) }, { type: 'reasoning', turnId: 'turn' }, { type: 'tool_args', turnId: 'turn' }]
    for (const value of invalid) expect(creativeConversationEventView(value, scope)).toBeUndefined()
    proofs.push({ id: 'invalid-event-and-turn-ownership-refused', refusedCases: invalid.length })
  })
  it('omits invalid optional types or oversized fields while preserving valid independently owned public content', () => {
    const view = creativeConversationEventView({ turnId: 'turn', type: 'status', text: 'x'.repeat(200001), state: 'remote_unknown_state', tool: 'raw.tool/path', final: 'yes', messageId: 'C:\\secret', partId: 17, messageZh: '中'.repeat(1001), messageEn: ['raw'], activity: { action: { zh: 'only Chinese' }, object: { zh: '标题', en: 'title' }, category: 'arbitrary' }, targetRefs: 'raw' }, scope)
    expect(view).toEqual({ ...scope, turnId: 'turn', type: 'status' })
    const valid = creativeConversationEventView({ turnId: 't'.repeat(600), type: 'assistant_text', text: 'x'.repeat(200000), tool: 'a'.repeat(100), messageZh: '中'.repeat(1000), messageEn: 'e'.repeat(1000), final: false, state: 'failed_before_submit' }, scope)
    expect(valid?.text).toHaveLength(200000); expect(valid?.messageZh).toHaveLength(1000); expect(valid?.tool).toHaveLength(100); expect(valid?.final).toBe(false); expect(valid?.state).toBe('failed_before_submit')
    proofs.push({ id: 'optional-type-and-size-bounds', strippedView: view, validBoundaryLengths: { text: valid!.text!.length, messageZh: valid!.messageZh!.length, tool: valid!.tool!.length } })
  })
  it('retains exact native parents and versions, removes invalid artifact refs and deduplicates only identical identities', () => {
    const refs = [{ kind: 'canvas_node', id: 'node', parentId: 'canvas-a', revision: 2, raw: 'PRIVATE_REF' }, { kind: 'canvas_node', id: 'node', parentId: 'canvas-a', revision: 2 }, { kind: 'canvas_node', id: 'node', parentId: 'canvas-b', revision: 2 }, { kind: 'canvas_node', id: 'node', parentId: 'canvas-a', revision: 3 }, { kind: 'unknown', id: 'value' }, { kind: 'document', id: 'C:\\private.txt' }, { kind: 'document', id: 'bad-revision', revision: -1 }, { kind: 'document', id: 'bad-parent', parentId: '../elsewhere' }]
    const view = creativeConversationEventView({ turnId: 'turn', type: 'tool_summary', targetRefs: refs }, scope)
    expect(view?.targetRefs).toEqual([{ kind: 'canvas_node', id: 'node', parentId: 'canvas-a', revision: 2 }, { kind: 'canvas_node', id: 'node', parentId: 'canvas-b', revision: 2 }, { kind: 'canvas_node', id: 'node', parentId: 'canvas-a', revision: 3 }])
    expect(JSON.stringify(view)).not.toContain('PRIVATE_REF')
    proofs.push({ id: 'native-ref-identity-parent-version-and-invalid-filter', view })
  })
  it('only projects fully bilingual bounded activity fields and recognized business categories', () => {
    const view = creativeConversationEventView({ turnId: 'turn', type: 'tool_summary', activity: { action: { zh: '观察媒体', en: 'Observe media' }, object: { zh: '中'.repeat(501), en: 'too long' }, detail: { zh: '缺英文' }, result: { zh: '原件已读取', en: 'Original was read' }, category: 'observe', secret: 'PRIVATE_ACTIVITY' } }, scope)
    expect(view?.activity).toEqual({ action: { zh: '观察媒体', en: 'Observe media' }, result: { zh: '原件已读取', en: 'Original was read' }, category: 'observe' })
    expect(creativeConversationEventView({ turnId: 'turn', type: 'status', activity: { action: { zh: '动作', en: 'Action' }, category: 'remote_magic' } }, scope)?.activity).toEqual({ action: { zh: '动作', en: 'Action' } })
    proofs.push({ id: 'bilingual-activity-field-and-category-whitelist', view })
  })
  it('covers every declared public run-state without accepting execution-only transport states', () => {
    const states = ['idle', 'submitting', 'queued', 'running', 'waiting_tool', 'waiting_media', 'waiting_user', 'paused', 'stopping', 'interrupted', 'reconciliation_required', 'completed', 'failed', 'failed_before_submit']
    for (const state of states) expect(creativeConversationEventView({ type: 'status', turnId: 'turn', state }, scope)?.state).toBe(state)
    for (const state of ['executing', 'accepted', 'outcome_unknown', 'succeeded']) expect(creativeConversationEventView({ type: 'status', turnId: 'turn', state }, scope)).not.toHaveProperty('state')
    proofs.push({ id: 'public-run-state-whitelist-without-transport-enum-leak', states })
  })
})

describe('Autonomy R2 exact, safe business activity summaries', () => {
  it('distinguishes trusted native read from edit, generation and discovery without projecting the raw prompt or payload', () => {
    const args = { prompt: 'PRIVATE_RAW_PROMPT', objective: 'PRIVATE_OBJECTIVE', apiKey: 'PRIVATE_KEY', operations: [{ secret: 'PRIVATE_EDIT_PAYLOAD' }, {}] }
    const read = creativeToolActivity('canvas_read', args, true, 'Blue product'), write = creativeToolActivity('canvas_apply', args, false, 'Blue product'), generate = creativeToolActivity('canvas_generate', args, false, 'Blue product')
    expect(read).toEqual({ action: { zh: '读取画板', en: 'Read Canvas' }, object: { zh: 'Blue product', en: 'Blue product' }, category: 'read' })
    expect(write.category).toBe('write'); expect(write.action.en).toContain('Edit a Canvas workflow'); expect(write.action.en).toContain('(2 edits)')
    expect(generate.category).toBe('generate'); expect(generate.action.en).toContain('Submit Canvas media generation')
    expect(JSON.stringify([read, write, generate])).not.toContain('PRIVATE_')
    proofs.push({ id: 'read-write-generation-actions-and-no-raw-payload', read, write, generate })
  })
  it('uses explicit discovery actions and trusted readOnly semantics rather than inferring extension effects from names', () => {
    const actions = ['native_modules', 'native_load_modules', 'native_schema_read'].map(tool => creativeToolActivity(tool, {}, true))
    expect(actions.map(activity => activity.action.en)).toEqual(['Discover authorized capabilities', 'Load tools for this step', 'Read the complete tool schema'])
    const extensionRead = creativeToolActivity('ext_delete_in_name_only', { command: 'PRIVATE_COMMAND' }, true), extensionWrite = creativeToolActivity('ext_read_in_name_only', {}, false)
    expect(extensionRead.category).toBe('read'); expect(extensionWrite.category).toBe('write'); expect(extensionWrite.action.en).toBe('Run an authorized extension action.')
    proofs.push({ id: 'explicit-discovery-and-trusted-extension-effect-facts', actions, extensionRead, extensionWrite })
  })
  it('reports native media observation as observation even though reading an original has read-only authorization', () => {
    const activity = creativeToolActivity('native_observe', { source: { id: 'original-media' }, mimeType: 'video/mp4' }, true, 'Product preview')
    expect(activity.category).toBe('observe')
    expect(activity.action.en).toMatch(/Observe/u)
    expect(activity.action.zh).toMatch(/观察/u)
    proofs.push({ id: 'media-observation-distinct-from-native-object-read', activity })
  })
  it('rejects local paths, URLs and credential-shaped titles, limits legitimate titles and never falls back to arbitrary existing-object args', () => {
    const invalid = ['', '   ', 'a'.repeat(201), 'C:\\private\\image.png', '\\\\private-server\\folder', 'https://private.example/a', 'Bearer actual-secret', 'api_key=secret', 'sk-1234567890abcdef']
    for (const title of invalid) { expect(safeCreativeReviewTitle(title)).toBeUndefined(); expect(JSON.stringify(creativeToolActivity('canvas_apply', { title }, false, title))).not.toContain(title || 'never-match') }
    expect(safeCreativeReviewTitle(' A\n  valid\t title ')).toBe('A valid title')
    expect(safeCreativeReviewTitle('a'.repeat(150))).toHaveLength(80)
    const update = creativeToolReviewSummary('project_document', { documentId: 'existing-document', title: 'PRIVATE_FALLBACK_TITLE', text: 'PRIVATE_DOCUMENT_BODY' })
    expect(JSON.stringify(update)).not.toContain('PRIVATE_')
    proofs.push({ id: 'safe-title-and-no-arbitrary-update-argument-fallback', refusedCases: invalid.length, update })
  })
  it('keeps known creation title and charging meaning while excluding prompts and private fields', () => {
    const summary = creativeToolReviewSummary('project_create_task', { kind: 'canvas', title: 'Reference image draft', prompt: 'PRIVATE_PROMPT' }, { mayCharge: true })
    expect(summary.en).toContain('Create a Canvas “Reference image draft”'); expect(summary.en).toContain('current model configuration for a media job')
    expect(summary.zh).toContain('创建画板「Reference image draft」'); expect(JSON.stringify(summary)).not.toContain('PRIVATE_PROMPT')
    proofs.push({ id: 'known-create-title-and-current-media-charge-summary', summary })
  })
})
