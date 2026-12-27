import { createPrimaryWorkflow, reduceCanvasOperations, validateWorkflowArchiveDocument, type CanvasCommandEnvelope, type WorkflowDocument } from '@hoodmagic/video-core'
import { assertAudit as check, auditButton as button, visibleAuditElement as visible, waitForAudit as wait } from '../../test-support/rendererAuditClient'
import { fixtureApi, fixtureArtifacts, fixtureAudio, fixtureAudioMessages, fixtureControl, fixtureLibrary, fixtureSession, fixtureTasks, fixtureTime, fixtureWorkflow } from './uiOptimizationFixtures'
import { realClick, settle, dismissTaskPanelOverlay, key } from './uiOptimizationAuditHelpers'

// Selecting a theme also changes followSystem. Acknowledge the complete patch.
export async function saveFixturePreferences(request: Parameters<typeof fixtureApi.patchUserPreferences>[0]) {
  const receipt = await fixtureApi.patchUserPreferences(request)
  const { desktopPreferences } = await fixtureApi.getSettings()
  return { ...receipt, preferences: { ...receipt.preferences, desktopPreferences } }
}

export type Medium = 'image' | 'video' | 'speech' | 'music'
type Ref = { kind: string; id: string; parentId?: string }
function mediaWorkflow(): WorkflowDocument {
  const video = createPrimaryWorkflow('ui-canvas', fixtureTime).nodes.find(node => node.type === 'video_generation')
  if (!video || video.type !== 'video_generation') throw Error('Missing video fixture')
  return { ...fixtureWorkflow, viewport: { x: 25, y: 105, zoom: 0.32 }, nodes: [
    { id: 'image', type: 'image_generation', position: { x: 0, y: 0 }, data: { label: '图片', prompt: '静物', providerProfileId: 'fixture', modelConfigId: 'ui-image', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1 } },
    { ...video, id: 'video', position: { x: 420, y: 0 }, data: { ...video.data, label: '视频', modelConfigId: 'ui-video', prompt: '慢推镜头' } },
    ...(['speech','music'] as const).map((audioIntent, index) => ({
      id: audioIntent, type: 'audio_generation' as const, position: { x: 840 + index * 420, y: 0 },
      data: { label: audioIntent, prompt: '', modelConfigId: 'ui-' + audioIntent, model: audioIntent + ' 本地模拟', providerId: 'fixture', audioIntent, audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' as const } },
    })),
  ] }
}

export function appFixture(mode: 'images' | 'audio' | 'pair') {
  const base = { revision: 1, createdAt: fixtureTime, updatedAt: fixtureTime }
  const project = { ...base, kind: 'project', id: 'p', value: { title: '媒体验收', creationMode: 'mixed', brief: '', lifecycle: 'active' } }
  const presentations = new Map<string, object>()
  const messages = fixtureTasks.slice(0, mode === 'pair' ? 1 : 3).map((task, index) => {
    const audio = fixtureAudioMessages[index]!
    const refs: Ref[] = mode === 'audio' ? [{ kind: 'generation_run', id: audio.message.latestRunId }] : [{ kind: 'image_task', id: task.id, parentId: 'ui-chat' }]
    const originals = fixtureArtifacts.slice(index, index + (mode === 'pair' ? 2 : 1)).map((artifact, outputIndex) => ({ id: artifact.id, mediaUrl: artifact.fileUrl, outputIndex }))
    presentations.set(refs[0]!.id, mode === 'audio'
      ? { mediaKind: 'audio', mediaUrl: 'hoodmagic-media://artifact/' + audio.generation.artifacts[0]!.id }
      : { mediaKind: 'image', imageDelivery: { requestedCount: originals.length, originals } })
    if (mode === 'images' && index === 2) {
      refs.push({ kind: 'project_document', id: 'long-prompt', parentId: project.id })
      presentations.set('long-prompt', { text: task.request.prompt })
    }
    return { id: 'reply-' + index, role: 'assistant', status: 'completed', turnId: 'turn-' + index, text: mode === 'audio' ? audio.message.prompt : task.request.prompt, createdAt: task.createdAt, refs }
  })
  const session = { ...base, kind: 'session', id: 's', projectId: project.id, value: { title: '模拟作品', workspaceId: 'w', role: 'primary', messages, messageCount: messages.length, draft: '', draftContext: [] } }
  const snapshot = { projects: [project], sessions: [session], tasks: [], documents: [], work: [], links: [], events: [], lastSequence: 0 }
  const canvas = fixtureSession.workspaceItems.find(item => item.kind === 'canvas')!
  const native = { ...fixtureSession, workspaceItems: [canvas], activeWorkspaceItem: { id: canvas.id, kind: canvas.kind } }
  const libraryItem = structuredClone(fixtureLibrary.items[0]!)
  const entry = { ...libraryItem.entry, previewUrl: fixtureArtifacts[0]!.fileUrl }
  const state = {
    workflow: mode === 'images' ? fixtureWorkflow : mediaWorkflow(), attempts: 0,
    hold: false, release: undefined as (() => void) | undefined, fail: false,
    forbidden: [] as string[], libraryActions: [] as string[],
  }
  const deny = (key: string) => { state.forbidden.push(key); throw Error('Unexpected operation: ' + key) }
  const local = {
    projectFileWindow: false,
    patchUserPreferences: saveFixturePreferences,
    getSessionState: async () => structuredClone(native),
    setActiveWorkspaceItem: async (id: string) => { check(id === canvas.id, 'Wrong canvas'); return structuredClone(native) },
    creative: async (request: { type: string; refs: Ref[]; projectId: string }) => {
      switch (request.type) {
        case 'snapshot': return { snapshot: structuredClone(snapshot) }
        case 'inspectCanvasOriginal': case 'nativeContinuations':
        case 'recentProjectFiles': case 'listImportedChatHistory': case 'extensions': return { result: [] }
        case 'readiness': return { result: { runtime: { state: 'ready' }, model: { state: 'ready' }, run: { state: 'idle' }, models: [], canSubmit: true, blockers: [], queue: [] } }
        case 'conversationEvents': return { result: { events: [], lastSequence: 0 } }
        case 'reviewLocations': return { result: { items: [] } }
        case 'artifactPresentation':
          check(request.projectId === project.id, 'Wrong project')
          return { result: request.refs.map(ref => ({ ref, title: ref.id, state: 'available', readOnly: true, openable: true, ...presentations.get(ref.id) })) }
        default: return deny(request.type)
      }
    },
    listWorkbenchLibrary: async () => ({ ...fixtureLibrary, total: 1, items: [{ ...libraryItem, entry }] }),
    previewWorkbenchLibrary: async (id: string, placement: string) => {
      state.libraryActions.push(['preview', id, placement].join(':'))
      return { entry, kind: 'image', mediaUrl: entry.previewUrl }
    },
    exportWorkbenchLibrary: async (id: string, placement: string) => {
      state.libraryActions.push(['export', id, placement].join(':'))
      return { cancelled: false }
    },
    listCanvasPlugins: async () => ({ plugins: [], statuses: [] }),
    getWorkflowForCanvasItem: async () => structuredClone(state.workflow),
    subscribeWorkflowEvents: async (request: object) => ({ ...request, subscriptionToken: 'ui-media' }),
    unsubscribeWorkflowEvents: async () => ({}),
    getAudioGenerationAvailability: async () => ({ available: true, runtimeV2Enabled: true }),
    getAudioGenerationNodeView: async () => ({ runtimeV2Enabled: true, runs: [], artifacts: [] }),
    listProviderRuntimeCatalog: async () => ({
      schemaVersion: 1, defaults: { speech: 'ui-speech', music: 'ui-music' }, retiredModels: [],
      models: fixtureAudio.models.map(model => ({
        modelConfigId: model.id, mediaKind: 'audio', readiness: 'ready', surfaces: { chat: 'ready', canvas: 'ready' },
        display: { groupLabel: 'Fixture', modelLabel: model.name },
        capabilities: { ...model.creation, audioIntent: model.mode, maxInputChars: model.maxInputChars, parameterSchema: model.parameters, referencePolicy: model.references },
      })),
    }),
    applyCanvasCommand: async (command: CanvasCommandEnvelope) => {
      check(command.expectedGraphRevision === state.workflow.revision, 'Stale workflow')
      state.attempts++
      if (state.hold) await new Promise<void>(resolve => { state.release = resolve })
      if (state.fail) return { ok: false, rejected: { code: 'canvas_persistence_failed', stage: 'persistence', committed: false, retryable: true } }
      const next = reduceCanvasOperations(state.workflow, command.operations)
      const workflow = { ...next.workflow, revision: state.workflow.revision + 1 }
      const validation = validateWorkflowArchiveDocument(workflow)
      check(validation.ok, 'Invalid workflow ' + JSON.stringify(validation))
      state.workflow = workflow
      return { ok: true, result: { ...next, commandId: command.commandId, graphRevision: workflow.revision, workflow: structuredClone(workflow), duplicate: false } }
    },
  }
  const videoTool = new Proxy(fixtureApi, { get(target, property) {
    if (property in local) return Reflect.get(local, property)
    if (typeof property === 'string' && /^(test|generate|submit|sync|previewProvider|runWorkflow)/u.test(property)) return async () => deny(property)
    return Reflect.get(target, property)
  } })
  Object.assign(window, { videoTool })
  return { state, assertReadOnlyProviders() {
    const forbidden = [...state.forbidden, ...fixtureControl.calls.filter(value => /submit|generate|runWorkflow/i.test(value))]
    check(!forbidden.length, 'Unexpected operations: ' + forbidden.join(', '))
    return forbidden.length
  } }
}

export async function openCanvas() {
  await realClick(button('画板', visible('.app-navigation-rail')))
  await realClick(await wait(() => visible<HTMLElement>('.workspace-item-row[data-kind="canvas"] .workspace-item-select'), 'Canvas item'))
  await wait(() => visible('.canvas-toolbar'), 'Canvas toolbar')
  await dismissTaskPanelOverlay()
  await settle()
}

export async function openComposer(mode: Medium, input: 'pointer' | 'keyboard' = 'pointer') {
  if (visible('.canvas-node-composer')) {
    await key('Escape')
    await wait(() => !visible('.canvas-node-composer'), 'Close composer')
  }
  await settle()
  const selector = '.react-flow__node[data-id="' + mode + '"] '
  if (input === 'keyboard') {
    const activator = await wait(() => visible<HTMLButtonElement>(selector + '.workflow-node-keyboard-activation'), 'Keyboard control ' + mode)
    activator.focus({ preventScroll: true })
    check(document.activeElement === activator, 'Node control failed to take focus')
    await key('Enter')
  } else {
    await realClick(await wait(() => visible<HTMLElement>(selector + '.workflow-generator-preview'), 'Node ' + mode))
  }
  const composer = await wait(() => visible<HTMLElement>('.canvas-node-composer[data-node-id="' + mode + '"]'), 'Composer ' + mode)
  await settle()
  return composer
}
