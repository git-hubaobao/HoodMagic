import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))

describe('Video results and player controls in Electron', () => {
  it('plays local MP4s in the complete assistant App and verifies edit, preview and download identities', async ({
    onTestFinished,
  }) => {
    const parent = join(projectRoot, 'tmp', 'ui-optimization')
    await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'video-density-'))
    onTestFinished(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))
    const mediaFixtures: Record<string, { filePath: string; mimeType: string }> = {}
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const sizes = ['360x640', '640x360', '320x320']
    const sources = sizes.map((size, index) => {
      const path = join(directory, `video-${index}.mp4`)
      const output = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=c=steelblue:s=${size}:r=12`,
          '-t',
          '10',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          path,
        ],
        { windowsHide: true },
      )
      if (output.status !== 0) throw new Error(`Local fixture video failed: ${output.stderr.toString()}`)
      const url = `hoodmagic-media://artifact/ui-video-${index}`
      mediaFixtures[url] = { filePath: path, mimeType: 'video/mp4' }
      return url
    })
    const module = `
import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import App from '/src/renderer/src/App.tsx'
import { fixtureApi, fixtureSettings, fixtureWorkflow, fixtureTime } from '/src/renderer/src/uiOptimizationFixtures.ts'
import { realClick, viewport, key } from '/src/renderer/src/uiOptimizationAuditHelpers.ts'
import { InlineChatVideoPlayer } from '/src/renderer/src/components/generation/InlineChatVideoPlayer.tsx'
import { CanvasMediaViewerPreview } from '/src/renderer/src/components/workflow/CanvasMediaViewerPreview.tsx'
import { CanvasMediaWindowEntryProvider } from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx'
import { TaskHistoryVideoRow } from '/src/renderer/src/views/TaskHistoryVideoRow.tsx'
import { getCopy } from '/src/renderer/src/i18n/index.ts'
import {
  auditBridge,
  assertAudit as check,
  waitForAudit as wait,
  visibleAuditElement as visible,
  auditButton as button,
  nextPaint as paint,
  runRendererAudit,
} from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/renderer.css'
import '@xyflow/react/dist/style.css'

const sources = ${JSON.stringify(sources)}
const scenarios = [
  [1264, 781, 1, 'zh', 'dark'],
  [1536, 864, 1, 'en', 'light'],
  [1920, 1080, 1, 'en', 'dark'],
  [1264, 781, 1.25, 'zh', 'dark'],
  [1264, 781, 1.5, 'en', 'light'],
]
const base = { revision: 1, createdAt: fixtureTime, updatedAt: fixtureTime }
const project = {
  ...base,
  kind: 'project',
  id: 'p',
  value: { title: 'Video project', creationMode: 'mixed', brief: '', lifecycle: 'active' },
}
const session = {
  ...base,
  kind: 'session',
  id: 's',
  projectId: 'p',
  value: {
    title: 'Video edits',
    workspaceId: 'w',
    role: 'primary',
    messages: [],
    draft: 'Use the selected clip',
    draftContext: [],
  },
}
const board = {
  ...base,
  kind: 'task',
  id: 'task',
  projectId: 'p',
  value: {
    sessionId: 's',
    phase: 'committed',
    taskKind: 'canvas',
    sortOrder: 0,
    workspaceItemId: fixtureWorkflow.projectId,
    title: 'Board',
  },
}
const snapshot = {
  projects: [project],
  sessions: [session],
  tasks: [board],
  documents: [],
  work: [],
  links: [],
  events: [],
  lastSequence: 0,
}
const scope = { projectId: 'p', sessionId: 's', selectionRevision: 1 }
const context = {
  ...scope,
  boardId: board.value.workspaceItemId,
  workflowId: fixtureWorkflow.id,
  workflowRevision: fixtureWorkflow.revision,
}
const receipts = sources.map((previewUrl, i) => ({
  ...context,
  scopeId: 'scope',
  nodeId: 'node-' + i,
  operationId: 'operation-' + i,
  runId: 'run-' + i,
  kind: 'video',
  videoMode: 'reference',
  state: 'succeeded',
  modelLabel: 'Fixture',
  prompt: 'Video ' + i,
  sourceNodeIds: [],
  diagnostics: [],
  outputRefs: [{ runId: 'run-' + i, artifactId: 'artifact-' + i, outputIndex: 0, previewUrl }],
}))
const edits = [],
  unexpected = [],
  playback = [],
  listeners = new Set(),
  windows = [],
  downloads = [],
  previews = []
let releaseEdit,
  releasePreview,
  subscribed = 0,
  unsubscribed = 0
const emit = (event) => {
  for (const callback of listeners) callback(event)
}
async function creative(request) {
  if (request.type === 'snapshot') return { snapshot: structuredClone(snapshot) }
  if (request.type === 'readiness')
    return {
      result: {
        runtime: { state: 'ready', version: '1.19.5' },
        model: { state: 'ready' },
        run: { state: 'idle' },
        models: [],
        canSubmit: true,
        blockers: [],
        queue: [],
      },
    }
  if (request.type === 'conversationEvents') return { result: { events: [], lastSequence: 0 } }
  if (request.type === 'reviewLocations') return { result: { items: [] } }
  if (request.type === 'canvasIntent') {
    check(
      request.projectId === scope.projectId && request.sessionId === scope.sessionId,
      'Incorrect video conversation',
    )
    if (request.action === 'selection')
      return {
        result: { ...scope, target: { boardId: context.boardId, taskId: board.id, taskRevision: board.revision } },
      }
    if (request.action === 'list') return { result: { ...context, receipts } }
    if (request.action === 'prepare') {
      edits.push(structuredClone(request))
      await new Promise((resolve) => (releaseEdit = resolve))
      const draft = {
        ...context,
        scopeId: 'scope',
        nodeId: 'draft',
        operationId: request.operationId,
        kind: 'video',
        videoMode: 'edit',
        state: 'ready',
        modelLabel: 'Fixture',
        prompt: request.prompt,
        sourceNodeIds: request.sourceNodeIds,
        fingerprint: 'fixture',
        diagnostics: [],
        outputRefs: [],
      }
      return { result: { ...context, receipts: [...receipts, draft] } }
    }
  }
  if (request.type === 'canvasIntent' || 'operationId' in request) unexpected.push(request)
  return { result: [] }
}
const api = new Proxy(fixtureApi, {
  get(target, name) {
    if (name === 'projectFileWindow') return false
    if (name === 'getSessionState')
      return async () => ({ projects: [], conversations: [], folders: [], workspaceItems: [] })
    if (name === 'creative') return creative
    if (name === 'notifyChatMediaPlayback')
      return async (event) => {
        playback.push(event)
        if (event.playing) emit(event)
      }
    if (name === 'onChatMediaPlayback')
      return (callback) => {
        subscribed++
        listeners.add(callback)
        return () => {
          unsubscribed++
          listeners.delete(callback)
        }
      }
    if (name === 'openCanvasMediaWindow')
      return async (intent) => {
        windows.push(intent)
        await new Promise((resolve) => (releasePreview = resolve))
        return { sessionId: 'test-session' }
      }
    return target[name]
  },
})
window.videoTool = api
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
const root = createRoot(host)
const render = (element) => flushSync(() => root.render(h(StrictMode, null, element)))
const show = async (el) => {
  el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: true })
  await paint()
}
const decoded = (video) => video.readyState >= 1 && video.videoWidth > 0
const dimensions = [
  [360, 640],
  [640, 360],
  [320, 320],
]

async function assistantResults() {
  const matrix = []
  for (const [width, height, zoom, language, theme] of scenarios) {
    await viewport(width, height, zoom)
    fixtureSettings.interfaceLanguage = language
    fixtureSettings.appearanceTheme = theme
    render(h(App, { key: 'app-' + matrix.length }))
    const cards = await wait(() => {
      const results = [...document.querySelectorAll('.creative-messages [data-canvas-intent]')]
      return (
        results.length === 3 &&
        results.every((c) => c.querySelector('video') && decoded(c.querySelector('video'))) &&
        results
      )
    }, 'three decoded assistant result cards')
    await paint()
    const zh = language === 'zh',
      messages = visible('.creative-messages'),
      composer = visible('.creative-composer')
    check(
      document.documentElement.dataset.theme === theme &&
        composer.querySelector('textarea').value === session.value.draft,
      'App preferences or draft lost',
    )
    check(
      messages.scrollWidth <= messages.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
      'Video results caused horizontal overflow',
    )
    for (const [i, card] of cards.entries()) {
      const video = card.querySelector('video'),
        r = video.getBoundingClientRect(),
        box = card.getBoundingClientRect()
      check(
        card.dataset.nodeId === receipts[i].nodeId &&
          card.dataset.runId === receipts[i].runId &&
          video.src === sources[i],
        'Result linked to wrong video',
      )
      check(
        video.controls &&
          video.paused &&
          video.videoWidth === dimensions[i][0] &&
          video.videoHeight === dimensions[i][1],
        'Autoplay or incorrect media dimensions',
      )
      check(
        r.width > 0 &&
          r.height > 0 &&
          r.height <= 321 &&
          r.left >= box.left &&
          r.right <= box.right + 1 &&
          Math.abs(r.width / r.height - video.videoWidth / video.videoHeight) < 0.01,
        'Result video clipped or stretched: ' + JSON.stringify(r),
      )
      check(
        card.querySelector('strong').getBoundingClientRect().bottom <= r.top + 1 &&
          card.querySelector('.creative-intent-actions').getBoundingClientRect().top >= r.bottom - 1,
        'Result controls overlap video',
      )
      check(
        button(zh ? '在画板定位' : 'Show on canvas', card) && !card.querySelector('[data-confirm-intent]'),
        'Completed video should locate its node without resubmission',
      )
    }
    const index = matrix.length % 3,
      card = cards[index],
      video = card.querySelector('video')
    await show(video)
    await video.play()
    await wait(() => video.currentTime > 0, 'App video playback')
    video.currentTime = 5
    await wait(() => !video.seeking && video.currentTime >= 4.9, 'App seek')
    video.pause()
    const edit = button(zh ? '编辑此视频' : 'Edit this video', card)
    await show(edit)
    await auditBridge().capture('assistant-video-' + matrix.length)
    await realClick(edit)
    await wait(() => edits.length === matrix.length + 1 && edit.disabled, 'Pending video edit')
    edit.click()
    await paint()
    const request = edits.at(-1)
    check(
      edits.length === matrix.length + 1 &&
        request.kind === 'video' &&
        request.videoMode === 'edit' &&
        request.sourceNodeIds.join() === receipts[index].nodeId &&
        request.prompt === session.value.draft &&
        request.boardId === context.boardId &&
        request.selectionRevision === scope.selectionRevision &&
        request.expectedWorkflowRevision === context.workflowRevision,
      'Duplicate or misdirected edit',
    )
    releaseEdit()
    const confirm = await wait(() => visible('[data-confirm-intent]'), 'Edit requires separate confirmation')
    check(
      confirm.closest('[data-canvas-intent]').dataset.canvasIntent === request.operationId &&
        confirm.closest('[data-canvas-intent]').textContent.includes(receipts[index].prompt) &&
        !unexpected.length,
      'Lost edit identity or automatic submission',
    )
    matrix.push({ width, height, zoom, language, theme, source: request.sourceNodeIds[0] })
  }
  render(null)
  return matrix
}
const controlLayout = (card) => {
  const player = card.querySelector('.chat-inline-video'),
    mediaBox = player.querySelector('.chat-inline-video__media').getBoundingClientRect(),
    controlBox = player.querySelector('.chat-inline-video__controls').getBoundingClientRect(),
    rows = [...player.querySelectorAll('.chat-inline-video__control-row')]
  check(rows.length === 2, 'Inline video does not have exactly two control rows')
  const transport = [...rows[0].children],
    seek = [...rows[1].children],
    row = rows[0].getBoundingClientRect()
  check(
    transport.map((el) => el.tagName).join(',') === 'BUTTON,SPAN,BUTTON,BUTTON',
    'Play/time/preview/volume do not share the first row',
  )
  check(
    seek.length === 1 && seek[0].matches('input.chat-inline-video__progress'),
    'The second row contains controls other than progress',
  )
  const rects = transport.map((el) => el.getBoundingClientRect())
  for (let index = 0; index < rects.length; index++) {
    const rect = rects[index]
    check(rect.left >= row.left - 1 && rect.right <= row.right + 1, 'Transport overflowed its own media width')
    if (index) check(rects[index - 1].right <= rect.left + 1, 'Transport controls overlap')
  }
  check(
    Math.max(...[0, 2, 3].map((index) => rects[index].top)) - Math.min(...[0, 2, 3].map((index) => rects[index].top)) <=
      1,
    'Volume wrapped onto a third row',
  )
  check(rows[1].getBoundingClientRect().top >= row.bottom - 1, 'Progress overlaps transport')
  check(Math.abs(controlBox.width - mediaBox.width) <= 1, 'Controls widened the portrait media')
  check(transport[1].title.includes(' / '), 'Full playback time is not available when compact text overflows')
  return { rows: rows.length, width: controlBox.width, mediaWidth: mediaBox.width }
}

// The assistant now owns result cards. Exercise the retained inline player,
// Canvas preview entry and history download in their own production components.
async function playerControls() {
  const geometry = []
  for (const [width, height, zoom, language, theme] of scenarios) {
    await viewport(width, height, zoom)
    document.documentElement.dataset.theme = theme
    const zh = language === 'zh'
    render(
      h(
        'section',
        { key: 'players-' + geometry.length, style: { height: '100vh', overflow: 'auto', padding: '24px' } },
        sources.map((src, i) =>
          h(
            'article',
            { key: src, className: 'generation-message-entry', 'data-compact-message': 'video' },
            h(InlineChatVideoPlayer, {
              src,
              taskId: 'ui-video-' + i,
              language,
              requestedRatio: i === 2 ? '1:1' : '16:9',
              onOpenPreview: () => previews.push(i),
            }),
          ),
        ),
      ),
    )
    const cards = [...host.querySelectorAll('[data-compact-message=video]')]
    await wait(
      () =>
        cards.length === 3 &&
        cards.every((card) => decoded(card.querySelector('video')) && !card.querySelector('input').disabled),
      'Inline players ready',
    )
    await paint()
    const sizes = cards.map((card) => {
      const v = card.querySelector('video'),
        r = card.querySelector('.chat-inline-video__media').getBoundingClientRect(),
        i = v.getBoundingClientRect()
      check(
        v.paused && Math.abs(r.width / r.height - v.videoWidth / v.videoHeight) < 0.005,
        'Autoplay or requested ratio replaced actual media',
      )
      check(
        Math.abs(r.width - i.width) + Math.abs(r.height - i.height) < 1 &&
          Math.abs(r.left - card.getBoundingClientRect().left) <= 1,
        'Empty backing or centered media',
      )
      return [Math.round(r.width), Math.round(r.height), v.videoWidth, v.videoHeight]
    })
    const first = cards[0],
      video = first.querySelector('video'),
      playLabel = zh ? '播放视频' : 'Play video'
    const play = button(playLabel, first)
    await show(play)
    await realClick(play)
    await wait(() => !video.paused && video.currentTime > 0, 'Inline portrait playback')
    const progress = first.querySelector('input[type=range]')
    await show(progress)
    await realClick(progress)
    await wait(() => video.currentTime > 4 && video.currentTime < 7, 'Real progress seek')
    const volumeButton = button(zh ? '视频音量' : 'Video volume', first)
    await realClick(volumeButton)
    const volume = await wait(() => visible('.chat-inline-video__volume'), 'Volume controls')
    await realClick(volume.querySelector('input'))
    await wait(() => video.volume > 0.35 && video.volume < 0.65, 'Volume change')
    await realClick(button(zh ? '静音视频' : 'Mute video', volume))
    check(video.muted, 'Mute did not affect original video')
    await key('Escape')
    check(!volume.isConnected && document.activeElement === volumeButton, 'Volume did not close and restore focus')
    await auditBridge().capture('portrait-inline-playing-' + geometry.length)
    const preview = button(zh ? '打开预览' : 'Open preview', first)
    await realClick(preview)
    check(
      video.paused && previews.length === geometry.length + 1 && previews.at(-1) === 0,
      'Preview lost player identity or left playback active',
    )
    await realClick(button(playLabel, first))
    await wait(() => !video.paused, 'Resume playback')
    const next = button(playLabel, cards[1])
    await show(next)
    await realClick(next)
    await wait(() => !cards[1].querySelector('video').paused && video.paused, 'Same-window playback exclusivity')
    emit({ playerId: 'different-desktop-window', webContentsId: 99 })
    await wait(() => cards.every((card) => card.querySelector('video').paused), 'Cross-window playback pause')
    check(listeners.size === 3, 'Renderer playback subscriptions leaked on remount')
    geometry.push({ dimensions: sizes, controls: cards.map(controlLayout), subscriptions: listeners.size })
  }
  render(null)
  await paint()
  check(
    listeners.size === 0 && subscribed === unsubscribed && playback.some((e) => e.playing),
    'Playback notifications or cleanup failed',
  )
  return geometry
}

async function verifyResultActions() {
  await viewport(1264, 781, 1)
  const workflow = {
    ...fixtureWorkflow,
    nodes: receipts.map((r) => ({ id: r.nodeId, type: 'video_result', data: {} })),
  }
  const copy = getCopy('en')
  render(
    h(
      'main',
      { style: { padding: '40px' } },
      h(
        CanvasMediaWindowEntryProvider,
        { workflow, api, language: 'en', readWorkflow: () => workflow, flushWorkflow: async () => workflow },
        h(
          'div',
          { style: { width: '420px', height: '245px' } },
          h(CanvasMediaViewerPreview, {
            actionLabel: 'Open video preview',
            nodeId: receipts[1].nodeId,
            source: { kind: 'video_task', taskId: 'ui-video-1' },
            label: 'Fixture video',
            language: 'en',
            locator: { kind: 'url', url: sources[1] },
            mediaType: 'video',
          }),
        ),
      ),
      h(
        'table',
        null,
        h(
          'tbody',
          null,
          sources.map((url, i) =>
            h(TaskHistoryVideoRow, {
              key: url,
              task: {
                id: 'ui-video-' + i,
                provider: 'hoodmagic',
                model: 'Fixture',
                status: 'succeeded',
                createdAt: fixtureTime,
                updatedAt: fixtureTime,
                videoUrl: url,
                localFileUrl: url,
              },
              language: 'en',
              copy: copy.tasks,
              localSaveCopy: copy.generate,
              run: (action) => action(),
              onDownloadTask: (id) => downloads.push(id),
            }),
          ),
        ),
      ),
    ),
  )
  await paint()
  const trigger = button('Open video preview')
  await show(trigger)
  await realClick(trigger)
  await wait(() => windows.length === 1 && trigger.disabled, 'Canvas preview pending')
  trigger.click()
  await paint()
  check(windows.length === 1, 'Duplicate preview intent')
  releasePreview()
  await wait(() => !trigger.disabled, 'Canvas preview settled')
  const actions = host.querySelectorAll('button[title="Download video"]')
  check(actions.length === 3, 'Missing history downloads')
  for (const action of actions) await realClick(action)
}

runRendererAudit(async () => {
  const matrix = await assistantResults()
  const geometry = await playerControls()
  await verifyResultActions()
  root.unmount()
  return { matrix, geometry, windows, downloads, subscribed, unsubscribed, unexpected }
})
`
    const { result } = await runElectronRendererAudit<{
      matrix: { source: string }[]
      geometry: Array<{
        dimensions: number[][]
        controls: Array<{ rows: number; width: number; mediaWidth: number }>
        subscriptions: number
      }>
      windows: unknown[]
      downloads: string[]
      subscribed: number
      unsubscribed: number
      unexpected: unknown[]
    }>({
      label: 'chat-video-three-fullapp',
      module,
      mediaFixtures,
      graphics: 'software',
      evidenceDirectory: 'ui-optimization',
      width: 1264,
      height: 781,
      timeoutMs: 100_000,
    })
    expect(result.matrix.map((row) => row.source)).toEqual(['node-0', 'node-1', 'node-2', 'node-0', 'node-1'])
    expect(result.unexpected).toEqual([])
    expect(result.geometry).toHaveLength(5)
    for (const scenario of result.geometry) {
      expect(scenario.dimensions[0]).toEqual([180, 320, 360, 640])
      expect(scenario.dimensions[1]).toEqual([480, 270, 640, 360])
      expect(scenario.dimensions[2]).toEqual([288, 288, 320, 320])
      expect(scenario.controls).toHaveLength(3)
      for (const controls of scenario.controls) {
        expect(controls.rows).toBe(2)
        expect(Math.abs(controls.width - controls.mediaWidth)).toBeLessThanOrEqual(1)
      }
      expect(scenario.subscriptions).toBe(3)
    }
    expect(result.downloads).toEqual(['ui-video-0', 'ui-video-1', 'ui-video-2'])
    expect(result.windows).toEqual([
      {
        workspaceItemId: 'ui-canvas',
        workflowId: 'workflow-ui-canvas-primary',
        nodeId: 'node-1',
        source: { kind: 'video_task', taskId: 'ui-video-1' },
        target: { kind: 'derived' },
        initialMode: 'preview',
      },
    ])
    expect(result.subscribed).toBe(result.unsubscribed)
  }, 120_000)
})
