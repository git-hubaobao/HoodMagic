'use strict'

const { stats, interactionTarget, REPETITIONS } = require('../measure-creative-workbench.cjs')
const { types } = require('./heavy-board.cjs')

// Same timing, event source, sampling point and frame clock as perform('canvas')
// in measure-creative-workbench. Keep the raw samples as well as nearest ranks.
const protocol = Object.freeze({ count: 24, intervalMs: 40, settleMs: 160, delta: 95, width: 1320, height: 940, zoom: 1 })

function surface() {
  const board = document.querySelector('.workbench-editor-pane:not([hidden]):not([inert]) .canvas-workbench')
  const pane = board?.querySelector('.canvas-stage .react-flow__pane')
  if (!pane) return null
  const rect = pane.getBoundingClientRect()
  const point = { x: Math.round(rect.left + 60), y: Math.round(rect.top + 100) }
  const images = [...pane.querySelectorAll('.workflow-node-asset img')]
  return { boardId: board.dataset.workspaceId, workflowId: board.dataset.workflowId, revision: Number(board.dataset.workflowRevision),
    width: rect.width, height: rect.height, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
    theme: document.documentElement.dataset.theme, point, hit: pane.contains(document.elementFromPoint(point.x, point.y)),
    mounted: pane.querySelectorAll('.react-flow__node').length,
    decoded: images.filter(img => img.complete && img.naturalWidth > 0).length,
    visible: document.visibilityState === 'visible' && getComputedStyle(pane).visibility === 'visible', focused: document.hasFocus() }
}

function startProbe(point) {
  const pane = document.querySelector('.workbench-editor-pane:not([hidden]):not([inert]) .canvas-stage .react-flow__pane')
  const viewport = pane.querySelector('.react-flow__viewport')
  const frames = [], wheels = [], changes = [], interruptions = []
  let last, running = true
  const interrupt = e => interruptions.push(e.type)
  const wheel = event => {
    if (!event.isTrusted || !pane.contains(event.target)) return
    const at = performance.now()
    const sample = { at, deltaY: event.deltaY, x: event.clientX, y: event.clientY }
    wheels.push(sample)
    requestAnimationFrame(() => requestAnimationFrame(() => { if (running) sample.ms = performance.now() - at }))
  }
  const frame = time => {
    if (!running) return
    if (last !== undefined && time > last) frames.push(time - last)
    last = time
    const transform = viewport.style.transform
    if (changes.at(-1)?.transform !== transform) changes.push({ time, transform })
    requestAnimationFrame(frame)
  }
  window.addEventListener('wheel', wheel, { capture: true, passive: true })
  window.addEventListener('blur', interrupt)
  document.addEventListener('visibilitychange', interrupt)
  requestAnimationFrame(frame)
  window.__heavyProbe = {
    snapshot() {
      const ids = [...pane.querySelectorAll('.react-flow__node')].map(n => n.dataset.id)
      return { ids, edges: pane.querySelectorAll('.react-flow__edge').length,
        decoded: [...pane.querySelectorAll('.workflow-node-asset img')].filter(img => img.complete && img.naturalWidth > 0).length }
    },
    stop() {
      running = false
      window.removeEventListener('wheel', wheel, true)
      window.removeEventListener('blur', interrupt)
      document.removeEventListener('visibilitychange', interrupt)
      delete window.__heavyProbe
      return { frames, wheels, changes, interruptions, point, connected: viewport.isConnected && pane.isConnected }
    },
  }
}

// Do not use driver.input: its extra two frames after every event would change
// the workload under contention. Drive the original cadence inside Electron Main.
async function sendWheels(id, point, protocol) {
  const { app, BrowserWindow } = globalThis.__mediaInAppAudit.electron
  const win = BrowserWindow.fromId(id)
  const pause = ms => new Promise(r => setTimeout(r, ms))
  const sent = [], snapshots = []
  await pause(protocol.settleMs)
  for (let i = 0; i < protocol.count; i++) {
    const deltaY = i < protocol.count / 2 ? -protocol.delta : protocol.delta
    sent.push({ at: performance.now(), deltaY, focused: win.isFocused() })
    win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY, canScroll: true })
    if (i % 4 === 0) {
      const memory = app.getAppMetrics().filter(m => ['Browser','Tab'].includes(m.type))
        .map(m => ({ type: m.type, pid: m.pid, workingSetKiB: m.memory?.workingSetSize }))
      snapshots.push({ event: i + 1, memory, ...await win.webContents.executeJavaScript('window.__heavyProbe.snapshot()', true) })
    }
    await pause(protocol.intervalMs)
  }
  await pause(protocol.settleMs)
  return { sent, snapshots, ...await win.webContents.executeJavaScript('window.__heavyProbe.stop()', true) }
}

function summarize(stage, raw, graph) {
  const { frames, wheels, sent, changes, snapshots } = raw
  const nodes = new Map(graph.nodes.map(n => [n.id, n.type]))
  const seen = new Set(snapshots.flatMap(s => s.ids))
  const mountedTypes = [...new Set([...seen].map(id => nodes.get(id)))]
  const peak = key => Math.max(0, ...snapshots.map(s => s[key]))
  const peakMemory = kind => Math.max(0, ...snapshots.flatMap(s => s.memory.filter(m => m.type === kind).map(m => m.workingSetKiB || 0)))
  const input = wheels.filter(w => Number.isFinite(w.ms)).map(w => w.ms)
  const zooms = changes.map(c => Number(/scale\(([\d.]+)\)/.exec(c.transform)?.[1]))
  const invalid = []
  if (sent.length !== protocol.count || snapshots.length !== 6 || sent.some((s,i) => s.deltaY !== (i < 12 ? -95 : 95))) invalid.push('incomplete input train')
  if (!raw.connected || raw.interruptions.length || sent.some(s => !s.focused)) invalid.push('lost focus or surface')
  if (frames.length < 10 || input.length < 6 || frames.some(t => t <= 0) || input.some(t => t <= 0)) invalid.push('missing actual samples')
  if (input.length !== wheels.length) invalid.push('unfinished double-rAF samples')
  if (!wheels.some(w => w.deltaY > 0) || !wheels.some(w => w.deltaY < 0)) invalid.push('missing wheel direction')
  if (wheels.some(w => Math.abs(w.x - raw.point.x) > 1 || Math.abs(w.y - raw.point.y) > 1)) invalid.push('unrelated wheel input')
  if (!zooms.every(Number.isFinite) || !(Math.min(...zooms) < Math.min(zooms[0], zooms.at(-1)))) invalid.push('no zoom out and back')
  if (seen.size === 0 || mountedTypes.includes(undefined) || !types.every(t => mountedTypes.includes(t)) || !peak('decoded') || !peak('edges')) invalid.push('missing mixed nodes, decoded media or edges')
  const row = { stage, frameIntervalMs: stats(frames), wheelHandlerToPaintOpportunityMs: stats(input),
    trustedWheels: wheels.length, peakMountedNodes: Math.max(...snapshots.map(s => s.ids.length)), mountedTypes,
    peakMountedEdges: peak('edges'), peakDecodedImages: peak('decoded'), peakMainWorkingSetKiB: peakMemory('Browser'),
    peakRendererWorkingSetKiB: peakMemory('Tab'), invalid }
  return { ...row, ...interactionTarget(row) }
}

function verdict(rows) {
  const valid = rows.length === REPETITIONS && rows.every((row,i) => row.stage === `canvas-${i+1}` && !row.invalid.length)
  const met = valid && rows.every(row => row.frameP95Within32ms && row.wheelPaintOpportunityP95Within100ms)
  return { sampling: valid ? 'Passed' : 'Failed', budget: !valid ? 'Unverified' : met ? 'Passed' : 'Failed', status: met ? 'Passed' : 'Failed' }
}

module.exports = { protocol, surface, startProbe, sendWheels, summarize, verdict }
