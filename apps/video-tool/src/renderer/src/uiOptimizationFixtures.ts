import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { VideoToolApi, VideoToolSessionState } from '../../shared/video'
import type { CanvasProjectExportInspection, PortableProjectInspection } from '../../shared/workbench/portableProject'
import type { WorkbenchTemplateDetail, WorkbenchTemplateSummary } from '../../shared/workbench/templates'
import type { LibraryPage } from '../../shared/workbench/libraryContracts'
import type { DiagnosticSnapshot } from '../../shared/ipc/diagnostics'
import type { DirectorScene } from '../../shared/workbench/director'
import { createDirectorSceneContent } from '../../shared/workbench/directorDefaults'
import { createChatAudioDraft } from '../../shared/workbench/chatAudioValidation'
import type { ChatAudioConfiguration, ChatAudioDraftRecord, ChatAudioMessageView } from '../../shared/workbench/chatAudio'
import { type OpenChatMediaWindowRequest, parseOpenChatMediaWindow } from '../../shared/ipc/chatMediaWindow'

export const fixtureTime = '2026-10-01T10:00:00.000Z'
const clone = <T,>(value: T): T => structuredClone(value)
export const fixtureSettings = createDefaultVideoToolSettings()
export const fixtureTasks: ImageTask[] = [0, 1, 2].map((index) => ({
  id: `ui-task-${index}`, type: 'image_generation', status: 'succeeded',
  request: { providerProfileId: 'fixture-profile', modelConfigId: 'fixture-image', upstreamModelSnapshot: 'fixture', configurationFingerprint: 'fixture', prompt: index === 1 ? '横幅构图，保留完整原图比例。' : index === 2 ? '完整的长提示词与文字应可以展开阅读。'.repeat(22) : '竖幅构图，主体居中，柔和的自然光。', size: index === 0 ? '1024x1536' : '1536x1024', quality: 'high', outputFormat: 'png', count: 1, origin: { kind: 'chat', workspaceItemId: 'ui-chat' } },
  result: { artifactIds: [`ui-image-${index}`], failedOutputCount: 0 },
  createdAt: `2026-10-01T10:0${index}:00.000Z`, updatedAt: fixtureTime,
}))
export const fixtureArtifacts: ImageArtifactPublicDto[] = fixtureTasks.map((task, index) => ({
  id: `ui-image-${index}`, taskId: task.id, outputId: `ui-output-${index}`, outputIndex: 0, fileUrl: `hoodmagic-image://artifact/ui-image-${index}`,
  width: index === 0 ? 240 : 640, height: index === 0 ? 320 : 360, mimeType: 'image/png', sizeBytes: 1024, source: 'provider_url',
  promotions: [], createdAt: task.createdAt,
}))
export const fixtureWorkflow: WorkflowDocument = {
  id: 'workflow-ui-canvas-primary', projectId: 'ui-canvas', name: 'UI 画板', version: 1, viewport: { x: 0, y: 0, zoom: 1 }, revision: 1, nodes: [], edges: [], createdAt: fixtureTime, updatedAt: fixtureTime,
}
export const fixtureSession: VideoToolSessionState = {
  projects: [], conversations: [], folders: [],
  workspaceItems: [
    { id: 'ui-chat', kind: 'chat', title: 'UI 对话', generationMode: 'image', taskIds: [], createdAt: fixtureTime, updatedAt: fixtureTime, sortOrder: 0 },
    { id: 'ui-canvas', kind: 'canvas', title: 'UI 画板', workflowOwnerId: 'ui-canvas', createdAt: fixtureTime, updatedAt: fixtureTime, sortOrder: 1 },
  ],
  activeWorkspaceItem: { id: 'ui-chat', kind: 'chat' },
}
const inspectedProjects = new Map<string, PortableProjectInspection>()
const cancelledProjects = new Set<string>()
const dependency = { id: 'ui-dependency', kind: 'remote_asset' as const, label: '需要重新绑定的参考素材 '.repeat(12), reason: '本地 fixture 未包含外部原件；不自动请求任何远端地址。'.repeat(12), references: [{ nodeId: 'ui-node', slot: 'reference' }] }
export const fixtureImport: PortableProjectInspection = {
  operationId: 'ui-import', packageId: 'ui-package', format: 'zip', title: '长工程名称 '.repeat(30), nodeCount: 6, edgeCount: 3, materialCount: 4, outputCount: 5, originalBytes: 5242880,
  externalDependencies: [dependency], runtimeBindingHints: [], state: 'inspected',
}
export const fixtureExport: CanvasProjectExportInspection = {
  operationId: 'ui-export', workspaceItemId: 'ui-canvas', graphRevision: 1, title: '长工程名称 '.repeat(30), format: 'zip', snapshotCreatedAt: fixtureTime,
  state: 'captured', nodeCount: 6, outputCount: 5, fileCount: 9, originalBytes: 5242880, totalBytes: 5250000,
  offlineComplete: false, externalDependencies: [dependency], runtimeBindingHints: [],
}
export const fixtureControl = { manyRecords: false, importFailure: false, listFailure: false, exportFailure: true, exportCancelled: false, diagnosticFailure: false, diagnosticCancelled: true, audioSaveFailure: false, releaseImport: undefined as (() => void) | undefined, holdImport: false, originalActions: [] as string[], mediaWindowIntents: [] as OpenChatMediaWindowRequest[], calls: [] as string[] }
const zero = { count: 0, totalMs: 0, minMs: 0, maxMs: 0, averageMs: 0 }
export const fixtureDiagnostics: DiagnosticSnapshot = {
  capturedAt: fixtureTime, application: { name: 'HoodMagic', version: '1.0.1', packaged: false }, system: { platform: 'win32', release: 'fixture', arch: 'x64' },
  versions: { dataSchema: 4, workflowContract: 1, providerContract: 'docs-fixture', catalogFingerprint: 'fixture', diagnosticsFormat: 'hoodmagic-diagnostics-v1' },
  storage: { generationMode: 'sqlite', writable: true, integrity: 'unavailable', lastCheckedAt: fixtureTime }, runtime: { recovery: 'not_started', circuit: 'not_exposed' },
  metrics: { scope: 'local_only', startedAt: fixtureTime, terminalRuns: [], latency: { queueWait: zero, submit: zero, provider: zero, materialization: zero, databaseQuery: zero }, reliability: { retryCount: 0, rateLimitCount: 0, circuitOpenCount: 0 }, recovery: { scannedCount: 0, resumedCount: 0, unknownOutcomeCount: 0 }, events: { gapCount: 0, resyncCount: 0 }, artifacts: { previewFailureCount: 0, localMissingCount: 0 }, registry: { current: { activeCount: 0, queuedCount: 0, runningCount: 0, orphanCount: 0, oldestAgeMs: 0, oldestQueuedWaitMs: 0, maximumObservedQueueWaitMs: 0 }, highWater: { activeCount: 0, queuedCount: 0, runningCount: 0, orphanCount: 0 } }, process: { heapUsedBytes: 5242880, rssBytes: 62914560 } },
  providers: [{ providerId: 'ui-fixture', name: '仅配置但未测试的长连接名称 '.repeat(6), enabled: true, credentialStatus: 'configured', modelCount: 2 }],
  crashMarker: { present: false }, privacy: { promptsIncludedByDefault: false, mediaIncludedByDefault: false, secretsIncluded: false },
}
const summary = (kind: 'prompt' | 'canvas', index: number): WorkbenchTemplateSummary => ({
  id: `ui-template-${kind}-${index}`, title: `${kind === 'prompt' ? '提示词' : '画板'}模板 ${index + 1}`, kind, legacyCompatibility: false, description: '可编辑的本地模拟模板', tags: ['示例'], favorite: false, folderId: null, revision: 1, version: kind === 'canvas' ? 2 : 0, createdAt: fixtureTime, updatedAt: fixtureTime,
  ...(kind === 'prompt' ? { previewText: '完整模板正文，{{subject}} 不执行。'.repeat(5) } : { nodeCount: 3, outputCount: 0, requiredSlotCount: 1 }),
})
export const fixtureTemplates = [...[0, 1, 2, 3].map((i) => summary('prompt', i)), ...[0, 1, 2, 3].map((i) => summary('canvas', i))]
const canvasVersion = (version: number, templateId: string, title: string) => ({ templateId, title, version, createdAt: fixtureTime, nodeCount: 3, edgeCount: 1, outputCount: 0, originalBytes: 0, includesExamples: false, requiredSlots: [], externalDependencies: [], runtimeBindingHints: [] })
export const fixtureLibrary: LibraryPage = {
  items: [
    { entry: { id: 'ui-local', title: '真实协议模拟图片', contentKind: 'image', source: { kind: 'managed_file', fileId: `${'1'.repeat(64)}.png` }, revision: 1, createdAt: fixtureTime, updatedAt: fixtureTime, availability: 'available', mimeType: 'image/png', previewUrl: `hoodmagic-workbench://content/${'1'.repeat(64)}.png` }, placement: { id: 'ui-placement', entryId: 'ui-local', scope: { kind: 'local' }, folderId: null, revision: 1 } },
    { entry: { id: 'ui-bad-preview', title: '坏预览，原件核实可用', contentKind: 'image', source: { kind: 'managed_file', fileId: `${'2'.repeat(64)}.png` }, revision: 1, createdAt: fixtureTime, updatedAt: fixtureTime, availability: 'available', mimeType: 'image/png', previewUrl: `hoodmagic-workbench://content/${'2'.repeat(64)}.png` }, placement: { id: 'ui-bad-placement', entryId: 'ui-bad-preview', scope: { kind: 'local' }, folderId: null, revision: 1 } },
    { entry: { id: 'ui-missing', title: '原件已确认缺失', contentKind: 'image', source: { kind: 'managed_file', fileId: `${'3'.repeat(64)}.png` }, revision: 1, createdAt: fixtureTime, updatedAt: fixtureTime, availability: 'missing' }, placement: { id: 'ui-missing-placement', entryId: 'ui-missing', scope: { kind: 'local' }, folderId: null, revision: 1 } },
  ], folders: [], total: 3, revision: 1, scope: { kind: 'local' }, searchScope: 'known-library',
}
let entity = 0
let scene: DirectorScene = { id: 'ui-scene', revision: 1, content: createDirectorSceneContent('UI 场景', () => `ui-entity-${++entity}`), createdAt: fixtureTime, updatedAt: fixtureTime }
let preferenceRevision = 0
let audioRecord: ChatAudioDraftRecord = { workspaceItemId: 'ui-chat', revision: 0, updatedAt: fixtureTime, draft: createChatAudioDraft() }
// Synthetic successful records. The owned native harness maps these controlled
// artifact URLs to test WAV bytes; this fixture never submits provider work.
export const fixtureAudioMessages: ChatAudioMessageView[] = [0, 1, 2].map((index) => {
  const messageId = `ui-audio-message-${index}`, runId = `ui-audio-run-${index}`, artifactId = `ui-audio-${index}`, workflowId = 'ui-chat-audio-scope'
  const artifact: ChatAudioMessageView['generation']['artifacts'][number] = {
    id: artifactId, runId, workflowId, nodeId: messageId, mediaKind: 'audio', role: 'primary', outputIndex: 0, isPrimary: true, availability: 'available',
    locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/${artifactId}` }, contentIdentity: `fixture-wav-${index}`, metadata: { mimeType: 'audio/wav' }, createdAt: fixtureTime,
  }
  return {
    message: { id: messageId, workspaceItemId: 'ui-chat', executionScopeId: workflowId, firstRunId: runId, latestRunId: runId, revision: 1, mode: 'speech', prompt: `普通折叠语音消息 ${index + 1}，保留原件与操作身份。`, lyrics: '', createdAt: fixtureTime, updatedAt: fixtureTime, attemptCount: 1 },
    generation: {
      runtimeV2Enabled: true,
      runs: [{ id: runId, commandId: `ui-audio-command-${index}`, commandFingerprint: 'fixture-only', workflowId, nodeId: messageId, mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId: 'ui-chat', messageId }, status: 'succeeded', revision: 3, submissionSequence: index + 1, inputSnapshot: {}, configurationSnapshot: { modelConfigId: 'ui-speech', upstreamModel: 'fixture-only' }, submittedBy: 'user', expectedNodeRevision: 1, artifactIds: [artifactId], acceptedAt: fixtureTime, updatedAt: fixtureTime, completedAt: fixtureTime }],
      artifacts: [artifact], activeArtifact: artifact,
      selection: { id: `ui-audio-selection-${index}`, workflowId, nodeId: messageId, policy: 'auto_latest_success', availability: 'available', revision: 1, hasNewerVersion: false, runId, artifactId, updatedAt: fixtureTime },
    },
  }
})
export const fixtureAudio: ChatAudioConfiguration = {
  enabled: true,
  models: (['speech', 'music'] as const).map((mode) => ({
    id: `ui-${mode}`, name: `${mode} 本地模拟`, providerConnectionId: 'ui-connection', upstreamModel: 'fixture-only', mode, maxInputChars: 2000,
    parameters: { modelConfigId: `ui-${mode}`, legacyDisplayBindings: [], schemaId: 'volcengine_seed_audio_v1', controls: [{ key: 'format', kind: 'select', label: 'Format', defaultValue: 'mp3', options: [{ value: 'mp3', label: 'MP3' }, { value: 'opus', label: 'Opus' }] }, { key: 'sampleRate', kind: 'select', label: 'Sample rate', defaultValue: 24000, options: [{ value: 24000, label: '24 kHz' }, { value: 48000, label: '48 kHz' }] }, { key: 'speed', kind: 'slider', label: 'Speed', defaultValue: 1, min: 0.5, max: 2, step: 0.1 }] },
    references: { acceptedMedia: [], maxAudio: 0, maxImage: 0, maxTotal: 0, allowsMixed: false }, supportsLyrics: mode === 'music', supportsLyricsGeneration: false, supportsCoverPreparation: false, requiresCoverPreparation: false, supportsVoiceClone: false,
    creation: { promptMax: 2000, promptMin: 1, lyricsMax: 3500, lyricsMin: 0, musicInputModes: mode === 'music' ? ['description', 'lyrics', 'auto_lyrics'] : [], supportsInstrumental: true, supportsSpeechInstruction: false, vocalLyricsRequired: false },
  })),
}

const implementation: Partial<VideoToolApi> = {
  // This is an intent/identity fixture, not an implementation of BrowserWindow.
  // Actual standalone-window behavior is covered by the formal Main/App runner.
  openChatMediaWindow: async (request) => {
    const intent = parseOpenChatMediaWindow(request)
    const source = intent.source
    const artifact = source.kind === 'image_artifact'
      ? fixtureArtifacts.find((item) => item.id === source.artifactId)
      : undefined
    const task = fixtureTasks.find((item) => item.id === artifact?.taskId)
    if (!artifact || task?.request.origin?.kind !== 'chat' || task.request.origin.workspaceItemId !== intent.workspaceItemId)
      throw new Error('Unregistered media fixture or incorrect source ownership.')
    fixtureControl.mediaWindowIntents.push(clone(intent))
    fixtureControl.originalActions.push(`window:${intent.initialMode}:${artifact.id}`)
    return { sessionId: `fixture-media-${artifact.id}` }
  },
  getSettings: async () => clone(fixtureSettings), saveSettings: async (next) => Object.assign(fixtureSettings, next),
  patchUserPreferences: async (request) => { Object.assign(fixtureSettings, request.patch); return { operationId: request.operationId, revision: ++preferenceRevision, preferences: { interfaceLanguage: fixtureSettings.interfaceLanguage, appearanceTheme: fixtureSettings.appearanceTheme } } },
  setChatVideoDraft: async () => {},
  getSessionState: async () => clone(fixtureSession),
  setActiveWorkspaceItem: async (id) => { const item = fixtureSession.workspaceItems.find((item) => item.id === id)!; fixtureSession.activeWorkspaceItem = { id, kind: item.kind }; return clone(fixtureSession) },
  setChatGenerationMode: async (id, mode) => { const item = fixtureSession.workspaceItems.find((item) => item.id === id); if (item?.kind === 'chat') item.generationMode = mode },
  listProviderRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], retiredModels: [], defaults: {} }),
  listVideoTasks: async () => [], listImageTasks: async () => clone(fixtureTasks), listImageArtifacts: async () => clone(fixtureArtifacts),
  listAssets: async () => ({ items: [], rejectedItems: [], pageNumber: 1, pageSize: 60, totalCount: 0 }),
  listAssetGroups: async (query) => { fixtureControl.calls.push(`listAssetGroups:${JSON.stringify(query)}`); return { groups: [], cache: { source: 'memory', offlineSnapshot: false, fetchedAt: fixtureTime, contractVersion: 'fixture' } } },
  getWorkbenchLibraryStatus: async () => ({ connections: [], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' }),
  listWorkbenchLibrary: async (query) => ({ ...clone(fixtureLibrary), scope: query.scope }),
  previewWorkbenchLibrary: async (id) => { const entry = fixtureLibrary.items.find((row) => row.entry.id === id)!.entry; return { entry: clone(entry), kind: entry.contentKind, ...(entry.availability === 'missing' ? { warning: 'missing-content' as const } : entry.previewUrl ? { mediaUrl: entry.previewUrl } : {}) } },
  exportWorkbenchLibrary: async () => ({ cancelled: true }),
  getWorkflowForCanvasItem: async () => clone(fixtureWorkflow),
  getPrimaryWorkflow: async () => clone(fixtureWorkflow),
  getWorkflowRuntimeSnapshot: async () => ({ runs: [], artifacts: [], selections: [], documentProjection: { id: fixtureWorkflow.id }, lastSequence: 0, workflowId: fixtureWorkflow.id }),
  getCanvasRuntimeViews: async () => ({ workflowId: fixtureWorkflow.id, workflowRuns: [], textViews: [], imageViews: [], videoViews: [] }),
  getAudioGenerationAvailability: async () => ({ available: false, runtimeV2Enabled: true, reason: 'configuration_required' }),
  listCanvasRecovery: async () => [],
  listCanvasProjectImports: async () => { if (fixtureControl.listFailure) throw new Error('fixture_list_read_failed'); return fixtureControl.manyRecords ? Array.from({ length: 32 }, (_, index) => ({ ...clone(fixtureImport), operationId: `ui-import-${index}`, ...(cancelledProjects.has(`ui-import-${index}`) ? { state: 'cancelled' as const } : {}) })) : [] },
  listCanvasProjectExports: async () => fixtureControl.manyRecords ? [clone(fixtureExport)] : [],
  getCanvasProjectImport: async (id) => { const value = inspectedProjects.get(id) ?? (id.startsWith('ui-import') ? { ...clone(fixtureImport), operationId: id } : undefined); return value ? { ...clone(value), ...(cancelledProjects.has(id) ? { state: 'cancelled' as const } : {}) } : undefined },
  getCanvasProjectExport: async () => clone(fixtureExport),
  inspectCanvasProject: async (request) => {
    if (fixtureControl.holdImport) await new Promise<void>((resolve) => { fixtureControl.releaseImport = resolve })
    if (fixtureControl.importFailure) throw new Error('fixture_import_failed')
    const value = { ...clone(fixtureImport), operationId: request.operationId, ...(cancelledProjects.has(request.operationId) ? { state: 'cancelled' as const } : {}) }; inspectedProjects.set(request.operationId, value); return clone(value)
  },
  cancelProjectTransfer: async (id) => { cancelledProjects.add(id); fixtureControl.calls.push('cancelProjectTransfer') },
  exportCanvasProject: async () => { if (fixtureControl.exportFailure) throw new Error('fixture_export_failed'); return { cancelled: fixtureControl.exportCancelled } },
  queryWorkbenchTemplates: async (query) => { const items = fixtureTemplates.filter((item) => item.kind === query.kind); return { items: clone(items), folders: [], total: items.length, revision: 1 } },
  getWorkbenchTemplate: async (id, version) => { const template = fixtureTemplates.find((item) => item.id === id)!; return { template: clone(template), versions: template.kind === 'canvas' ? [canvasVersion(2, id, template.title), canvasVersion(1, id, template.title)] : [], ...(template.kind === 'prompt' ? { prompt: '完整原文 {{subject}}，不执行任何代码。\n'.repeat(60) } : { canvas: canvasVersion(version ?? 2, id, template.title) }) } as WorkbenchTemplateDetail },
  listDirectorScenes: async () => ({ revision: 1, items: [{ id: scene.id, revision: scene.revision, title: scene.content.title, objectCount: scene.content.objects.length, cameraCount: 1, shotCount: 1, durationSeconds: 5, createdAt: fixtureTime, updatedAt: fixtureTime }], total: 1 }),
  getDirectorScene: async () => clone(scene),
  saveDirectorScene: async (request) => { scene = { ...scene, revision: scene.revision + 1, content: clone(request.content) }; return clone(scene) },
  checkpointDirectorScene: async (request) => ({ id: 'ui-director-recovery', sceneId: scene.id, clientId: request.clientId, revision: request.expectedRevision + 1, baseRevision: scene.revision, content: clone(request.content), createdAt: fixtureTime, updatedAt: fixtureTime }),
  listDirectorVersions: async () => [{ sceneId: scene.id, revision: scene.revision, content: clone(scene.content), savedAt: fixtureTime }],
  getDiagnosticSnapshot: async () => { if (fixtureControl.diagnosticFailure) throw new Error('fixture_diagnostics_failed'); return clone(fixtureDiagnostics) },
  exportDiagnosticBundle: async () => fixtureControl.diagnosticCancelled ? { cancelled: true } : { cancelled: false, path: 'fixture-diagnostic.zip', includedFiles: 1, excludedFiles: 0, findings: 0 },
  getChatAudioConfiguration: async () => clone(fixtureAudio),
  getChatAudioDraft: async () => clone(audioRecord),
  saveChatAudioDraft: async (request) => { fixtureControl.calls.push('saveChatAudioDraft'); if (fixtureControl.audioSaveFailure) throw new Error('fixture_audio_save_failed'); audioRecord = { ...audioRecord, draft: clone(request.draft), revision: audioRecord.revision + 1 }; return clone(audioRecord) },
  listChatTimeline: async (query) => {
    const items = [
      ...fixtureTasks.filter(task => task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === query.workspaceItemId).map(task => ({ kind: 'image' as const, id: task.id, createdAt: task.createdAt })),
      ...fixtureAudioMessages.filter(item => item.message.workspaceItemId === query.workspaceItemId).map(item => ({ kind: 'audio' as const, id: item.message.id, createdAt: item.message.createdAt })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.kind.localeCompare(a.kind) || b.id.localeCompare(a.id))
    return { workspaceItemId: query.workspaceItemId, items: clone(items), total: items.length, hasMore: false }
  },
  getChatAudioMessage: async (query) => {
    const item = fixtureAudioMessages.find(item => item.message.id === query.messageId && item.message.workspaceItemId === query.workspaceItemId)
    if (!item) throw new Error('Fixture Chat audio message not found')
    return clone(item)
  },
  listChatAudioMessages: async (query) => {
    const items = query.trash ? [] : fixtureAudioMessages.filter((item) => item.message.workspaceItemId === query.workspaceItemId)
    return { workspaceItemId: query.workspaceItemId, items: clone(items), total: items.length }
  },
  downloadImageArtifact: async (id) => { fixtureControl.originalActions.push(`download:${id}`); return { cancelled: true } },
}
export const fixtureApi = new Proxy(implementation, {
  get(target, key) {
    if (key in target) return target[key as keyof typeof target]
    if (typeof key === 'string' && key.startsWith('on')) return () => () => {}
    if (typeof key === 'string' && (key.startsWith('list') || key === 'readAudioGenerationEvents')) return async () => []
    return async () => { fixtureControl.calls.push(String(key)); throw new Error(`Unimplemented test bridge operation: ${String(key)}`) }
  },
}) as VideoToolApi
