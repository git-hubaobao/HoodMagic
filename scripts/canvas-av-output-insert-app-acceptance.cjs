'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { run, ffmpeg, managed, mediaLog, opKey, until } = require('./canvas-av-workflow-app-acceptance.cjs')
const { operationFiles } = require('./canvas-timeline-p1a-render.cjs')
const { sha } = require('./canvas-timeline-p0-fixtures.cjs')

const patch = 'canvas_sequence_patch'
const runRecipe = 'canvas_run_local_media_recipe'
const render = 'canvas_render_sequence'
const prompt = 'AV_OUTPUT_ACCEPTANCE: Separate the attached first video locally. Insert both exact outputs after the existing blue intro, leave its subtitle intact, and render it locally. Switch the separator to its second audio track, run it again, render the prior timeline, then explicitly adopt the new outputs and render again. Use no uploads or remote media.'
const cueText = 'LOCAL INTRO'
const ports = { video: 'silentVideo', audio: 'separatedAudio' }
const range = { startMs: 2000, inMs: 2000, outMs: 5000 }
const spec = { width: 640, height: 360, frameRate: { numerator: 30, denominator: 1 } }
const button = (where, name) => where.getByRole('button', { name })
const sequenceOf = (item, graph) => graph.nodes.find(node => node.id === item.timelineSeed).data.sequence
const findClip = (sequence, kind) => sequence.tracks.find(track => track.kind === kind)?.clips.find(clip => clip.source.output)
const cueTracks = sequence => sequence.tracks.filter(track => track.kind === 'subtitle')
const timing = ({ id, startMs, inMs, outMs, muted }) => ({ id, startMs, inMs, outMs, muted })
const withoutRevision = ({ revision, ...sequence }) => sequence
const contentFor = (receipt, kind) => receipt.artifacts.find(artifact => artifact.role === kind)

function assertBinding(clip, item, kind, receipt) {
  const { contentId } = contentFor(receipt, kind)
  assert(clip, `missing ${kind} output clip`)
  assert.equal(clip.source.nodeId, item.split)
  assert.deepEqual(clip.source.output, { port: ports[kind], operationId: receipt.operationId })
  assert.equal(clip.source.assetId, contentId)
  assert.equal(clip.source.contentHash, contentId.split('.')[0])
  assert(Number.isSafeInteger(clip.source.durationMs) && clip.source.durationMs >= clip.outMs)
  assert.equal(clip.muted, kind === 'video')
  assert.deepEqual(Object.keys(clip.source).sort(), ['assetId', 'contentHash', 'durationMs', 'nodeId', 'output'])
}

function preserveIntro(item, sequence) {
  assert.deepEqual(sequence.tracks.find(track => track.kind === 'video').clips.find(clip => clip.id === item.intro.id), item.intro)
  assert.deepEqual(cueTracks(sequence), item.subtitles)
}

function* nativeFlow(state) {
  const { item } = state
  assert(item, 'Agent fixture project has been staged')
  const { workflowId, timelineSeed: nodeId, split } = item
  const names = ['canvas_read', 'canvas_apply', patch, runRecipe, `${runRecipe}_read`, render, `${render}_read`]
  const loaded = yield ['native_load_modules', { modules: ['canvas'], toolNames: names }]
  const descriptor = loaded.tools.find(tool => tool.name === patch)
  assert(descriptor?.schemaHash, 'native sequence patch was advertised')
  let offset = 0, schemaText = ''
  for (;;) {
    const page = yield ['native_schema_read', { toolName: patch, schemaType: 'input', expectedSchemaHash: descriptor.schemaHash, offset, limit: 8_000 }]
    assert.equal(page.schemaHash, descriptor.schemaHash)
    assert.equal(page.offset, offset)
    schemaText += page.text
    if (!page.hasMore) break
    assert(page.nextOffset > offset)
    offset = page.nextOffset
  }
  const variants = JSON.parse(schemaText).properties.edits.oneOf
  for (const name of ['outputInsert', 'outputAdopt']) {
    const variant = variants.find(candidate => candidate.items?.properties?.[name])
    assert.equal(variant?.minItems, 1, `${name} singleton edits minimum`)
    assert.equal(variant?.maxItems, 1, `${name} singleton edits maximum`)
    const fields = variant.items.properties[name].items.required
    const expected = name === 'outputInsert' ? ['nodeId', 'port', 'operationId', 'clipId', 'trackId', 'startMs', 'inMs', 'outMs'] : ['clipId', 'operationId']
    assert.deepEqual([...fields].sort(), expected.sort())
  }
  const before = yield ['canvas_read', { workflowId }]
  const initial = sequenceOf(item, before)
  preserveIntro(item, initial)
  const splitTarget = { workflowId, nodeId: split, expectedGraphRevision: before.revision }
  function* complete(tool, args, terminal = 'succeeded') {
    const started = yield [tool, args]
    assert(started.operationId, JSON.stringify(started))
    const identity = { workflowId, operationId: started.operationId }
    yield { wait: () => state.waitJob(identity, terminal) }
    const receipt = yield [`${tool}_read`, identity, terminal]
    assert.equal(receipt.state, terminal, JSON.stringify(receipt))
    assert.equal(receipt.operationId, identity.operationId)
    return receipt
  }
  const first = yield* complete(runRecipe, splitTarget)
  const items = Object.entries(ports).map(([kind, port]) => ({ nodeId: split, port, operationId: first.operationId,
    clipId: `agent-${kind}`, trackId: kind === 'video' ? initial.tracks.find(track => track.kind === 'video').id : 'agent-audio-track',
    ...range }))
  const target = graph => ({ workflowId, nodeId, expectedGraphRevision: graph.revision, expectedSequenceRevision: sequenceOf(item, graph).revision })
  yield [patch, { ...target(before), edits: [{ outputInsert: items }] }]
  const insertedReply = yield ['canvas_read', { workflowId }]
  const inserted = yield { wait: state.readGraph }
  assert.equal(insertedReply.revision, inserted.revision)
  state.nativeProjection = sequenceOf(item, insertedReply)
  preserveIntro(item, sequenceOf(item, inserted))
  for (const [kind, entry] of ['video', 'audio'].map((kind, index) => [kind, items[index]])) {
    const clip = findClip(sequenceOf(item, inserted), kind)
    assertBinding(clip, item, kind, first)
    assert.deepEqual(timing(clip), { id: entry.clipId, startMs: entry.startMs, inMs: entry.inMs, outMs: entry.outMs, muted: kind === 'video' })
  }
  const initialFilm = yield* complete(render, { ...target(inserted), ...spec })
  const recipe = inserted.nodes.find(node => node.id === split)
  const changed = yield ['canvas_apply', { workflowId, expectedGraphRevision: inserted.revision,
    operations: [{ type: 'replace_nodes', nodes: [{ ...recipe, data: { ...recipe.data, recipe: { kind: 'separate_av', audioStreamIndex: 1 } } }] }] }]
  assert.notEqual(changed.ok, false, JSON.stringify(changed))
  const reroute = yield ['canvas_read', { workflowId }]
  assert.deepEqual(sequenceOf(item, yield { wait: state.readGraph }), sequenceOf(item, inserted))
  const second = yield* complete(runRecipe, { ...splitTarget, expectedGraphRevision: reroute.revision })
  assert.notEqual(second.operationId, first.operationId)
  const priorFilm = yield* complete(render, { ...target(reroute), ...spec })
  yield [patch, { ...target(reroute), edits: [{ outputAdopt: items.map(({ clipId }) => ({ clipId, operationId: second.operationId })) }] }]
  const adoptedReply = yield ['canvas_read', { workflowId }]
  const adopted = yield { wait: state.readGraph }
  assert.equal(adoptedReply.revision, adopted.revision)
  preserveIntro(item, sequenceOf(item, adopted))
  for (const kind of ['video', 'audio']) {
    const clip = findClip(sequenceOf(item, adopted), kind)
    assertBinding(clip, item, kind, second)
    assert.deepEqual(timing(clip), timing(findClip(sequenceOf(item, inserted), kind)))
  }
  const adoptedFilm = yield* complete(render, { ...target(adopted), ...spec })
  state.result = { first, second, inserted, adopted, initialFilm, priorFilm, adoptedFilm }
}

async function createModel(state) {
  const { creativeScenarioReplies } = await import('./creative-harness-e2e-scenario.mjs')
  let pending, flow
  const scenario = {
    async selectCalls({ body, userText, call }) {
      assert(userText.includes(prompt), 'unexpected model turn')
      assert(!body.messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type !== 'text')), 'text-only loopback fixture')
      flow ??= nativeFlow(state)
      let result
      if (pending) {
        const reply = creativeScenarioReplies(body).get(pending.id)
        assert(reply && !reply.isError && !reply.error && !['failed', 'unknown', 'rejected', 'blocked', 'outcome_unknown'].includes(reply.phase ?? reply.state),
          `${pending.name}: ${JSON.stringify(reply)}`)
        state.receipts.push({ ...pending, reply })
        result = reply.result ?? reply
        pending = undefined
      }
      let next = flow.next(result)
      while (!next.done && next.value.wait) next = flow.next(await next.value.wait())
      if (next.done) { state.done = true; return [] }
      const [name, args] = next.value
      const request = call(name, args)
      pending = { id: request.id, name, args }
      state.calls.push(pending)
      return [request]
    },
    finalText: () => 'The intro and subtitle are intact. I inserted the separated picture and audio, rendered the prior version, and rendered again after explicitly adopting the newer outputs.',
  }
  return { scenario, state }
}

async function frame(executable, file, seconds, size = '160:90') {
  const { stdout } = await ffmpeg(executable, ['-v', 'error', '-ss', String(seconds), '-protocol_whitelist', 'file', '-i', file,
    '-an', '-vf', `scale=${size},format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])
  return stdout
}

async function tone(executable, file, time, expected) {
  const { stdout } = await ffmpeg(executable, ['-v', 'error', '-ss', String(time), '-protocol_whitelist', 'file', '-i', file,
    '-map', '0:a:0', '-t', '0.25', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'])
  assert.equal(stdout.length, 24000)
  const samples = []
  for (let i = 0; i < stdout.length; i += 2) samples.push(stdout.readInt16LE(i))
  const hz = 4 * samples.filter((sample, index) => sample > 0 && (samples[index - 1] ?? 0) <= 0).length
  const peak = Math.max(...samples.map(Math.abs))
  assert(peak > 300 && Math.abs(hz - expected) <= 16, `At ${time}s expected ${expected} Hz, decoded ${hz} Hz at peak ${peak}`)
  const magnitude = frequency => {
    let real = 0, imaginary = 0
    for (const [index, value] of samples.entries()) {
      const phase = 2 * Math.PI * frequency * index / 48000
      real += value * Math.cos(phase)
      imaginary += value * Math.sin(phase)
    }
    return Math.hypot(real, imaginary) * 2 / samples.length
  }
  const amplitudes = Object.fromEntries([440, 880, 1320].map(frequency => [frequency, magnitude(frequency)]))
  for (const frequency of [440, 880, 1320].filter(candidate => candidate !== expected)) {
    assert(amplitudes[frequency] < 0.05 * amplitudes[expected], `unexpected ${frequency} Hz at ${time}s: ${JSON.stringify(amplitudes)}`)
  }
  return { time, hz, peak, amplitude: amplitudes[expected], amplitudes, sha256: createHash('sha256').update(stdout).digest('hex') }
}

async function verifyFilm(harness, receipt, label, expectedHz, exportedFile) {
  const { profile, output, media: { executable } } = harness
  assert.equal(receipt.state, 'succeeded')
  assert.equal(receipt.durationMs, 5000, JSON.stringify(receipt))
  const blob = await managed(profile, contentFor(receipt, 'video'))
  const file = exportedFile ?? path.join(output, `${label}.mp4`)
  if (!exportedFile) await fs.copyFile(blob, file)
  const digest = contentFor(receipt, 'video').contentId.split('.')[0]
  assert.equal(await sha(file), digest)
  const [pictures, introTone, mainTone, tailTone, captions, decodedFrames] = await Promise.all([
    Promise.all([0.45, 1.89, 2.03, 4.92].map(seconds => frame(executable, file, seconds))),
    tone(executable, file, 1.64, 1320), tone(executable, file, 2.2, expectedHz), tone(executable, file, 4.62, expectedHz),
    ffmpeg(executable, ['-v', 'error', '-protocol_whitelist', 'file', '-i', file, '-map', '0:s:0', '-f', 'srt', 'pipe:1']),
    ffmpeg(executable, ['-v', 'error', '-protocol_whitelist', 'file', '-i', file, '-map', '0:v:0',
      '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', 'pipe:1']),
  ])
  assert.equal(decodedFrames.stdout.length, 150, 'exactly five seconds at 30 fps')
  await assert.rejects(ffmpeg(executable, ['-v', 'error', '-protocol_whitelist', 'file', '-i', file,
    '-map', '0:a:1', '-f', 'null', '-']), /matches no streams/u)
  for (const sample of [mainTone, tailTone]) {
    // Both fixtures use the same sine amplitude and the two tracks share the mix gain.
    const relativeAmplitude = sample.amplitude / introTone.amplitude
    assert(relativeAmplitude > 0.8 && relativeAmplitude < 1.2, `expected one active tone at ${sample.time}s; relative amplitude ${relativeAmplitude}`)
  }
  const corners = pictures.map(bytes => [...bytes.subarray(0, 3)])
  for (const [r, g, b] of corners.slice(0, 2)) assert(b > 200 && r < 35 && g < 35, `blue intro ${r},${g},${b}`)
  for (const [r, g, b] of corners.slice(2)) assert(r > 200 && g < 35 && b < 35, `red source range ${r},${g},${b}`)
  const subtitle = captions.stdout.toString('utf8').replaceAll(/<[^>]+>/gu, '').replaceAll('\r', '').trim()
  assert.match(subtitle, /^1\n00:00:00,200 --> 00:00:00,700\nLOCAL INTRO$/u)
  return { file, blob, digest, operationId: receipt.operationId, contentId: contentFor(receipt, 'video').contentId,
    durationMs: receipt.durationMs, frames: decodedFrames.stdout.length, corners, subtitle, introTone, mainTone, tailTone }
}

async function verifyHistoricalFilm(film) {
  assert.equal(await sha(film.blob), film.digest)
  assert.equal(await sha(film.file), film.digest)
}

function timelineActions(h) {
  const { graphOf, after, node } = h
  const editor = () => h.page.locator('.canvas-sequence-editor')
  const seq = async item => sequenceOf(item, await graphOf(item))
  const closeEditor = () => button(editor(), /^(Close timeline|关闭时间轴)$/u).click()
  const openEditor = async item => {
    await h.fit()
    await button(node(item.timelineSeed), /^(Open timeline:|打开时间轴：)/u).click()
    await editor().waitFor()
  }
  const change = async (item, label, action) => {
    const before = await graphOf(item)
    await action()
    const updated = await after(item, before.revision, label, graph => sequenceOf(item, graph))
    assert(sequenceOf(item, before).revision !== updated.revision, `${label}: timeline revision changed`)
    return updated
  }
  function connect(pair) {
    const [sourceNodeId, sourceHandle, targetNodeId, targetHandle] = pair
    return { id: `av-output-fixture-${randomUUID()}`, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order: 0 }
  }
  async function seed(title, native) {
    const item = await h.stage(title, true)
    if (native) {
      const before = await graphOf(item)
      await h.apply(before, [{ type: 'add_nodes', nodes: [{ id: 'agent-separator', type: 'local_media_recipe',
        position: { x: 468, y: 105 }, data: { name: 'AV Agent Separator', recipe: { kind: 'separate_av' } } }] }])
      item.split = (await graphOf(item)).nodes.find(node => node.data.name === 'AV Agent Separator').id
    } else item.split = (await h.addSplit(item, item.source)).id
    const graph = await graphOf(item)
    const pairs = [[item.unusedSource, 'video', item.timelineSeed, 'sequenceMedia']]
    if (native) pairs.push([item.source, 'video', item.split, 'localMedia'])
    await h.apply(graph, [{ type: 'connect_edges', edges: pairs.map(pair => connect(pair)) }])
    await h.open(item)
    await openEditor(item)
    await editor().getByLabel(/^(Connected material|已连线素材)$/u).selectOption(item.unusedSource)
    const intro = await change(item, 'ordinary intro inserted', () => button(editor(), /^(Insert at playhead|插入到播放头)$/u).click())
    assert.equal(intro.tracks[0].clips[0].source.nodeId, item.unusedSource)
    const introElement = editor().locator('.canvas-sequence-editor__clip').filter({ has: button(h.page, /^AV unrelated source,/u) })
    await introElement.getByRole('button').click()
    const trim = introElement.locator('[data-trim=out]')
    await change(item, 'trim intro to two seconds', () => trim.press('Shift+ArrowLeft'))
    await button(editor(), /^(Add subtitle|添加字幕)$/u).click()
    await editor().locator('.canvas-sequence-subtitle input[maxlength="500"]').fill(cueText)
    await editor().getByLabel(/Start \(s\)|开始（秒）/u).fill('0.2')
    await editor().getByLabel(/End \(s\)|结束（秒）/u).fill('0.7')
    const seeded = await change(item, 'initial subtitle saved', () => button(editor(), /^(Save subtitle|保存字幕)$/u).click())
    item.intro = seeded.tracks.find(track => track.kind === 'video').clips[0]
    item.subtitles = cueTracks(seeded)
    assert.deepEqual(timing(item.intro), { id: item.intro.id, startMs: 0, inMs: 0, outMs: 2000, muted: false })
    assert.deepEqual(item.subtitles[0].cues.map(({ id, ...cue }) => cue), [{ text: cueText, startMs: 200, endMs: 700 }])
    await closeEditor()
    if (native) {
      const before = await graphOf(item)
      await h.apply(before, [{ type: 'connect_edges', edges: [
        [item.split, 'silentVideo', item.timelineSeed, 'sequencePicture'],
        [item.split, 'separatedAudio', item.timelineSeed, 'sequenceAudio'],
      ].map(pair => connect(pair)) }])
      await h.open(item)
    } else {
      await h.drag(item, [item.split, 'silentVideo', item.timelineSeed, 'sequencePicture'])
      await h.drag(item, [item.split, 'separatedAudio', item.timelineSeed, 'sequenceAudio'])
    }
    return item
  }

  const terminal = (identity, expected = 'succeeded') => until(`disk receipt ${identity.operationId} ${expected}`, async () => {
    const receipt = (await mediaLog(h.profile, identity))?.receipt
    if (!receipt || receipt.state === 'running') return undefined
    assert.equal(receipt.state, expected, JSON.stringify(receipt))
    return receipt
  }, 55_000)
  const pointer = (key) => h.page.evaluate(key => localStorage.getItem(key), key)
  async function runSplit(item) {
    const graph = await graphOf(item)
    const jobs = await h.showJobs(item.split)
    const prev = new Set(await operationFiles(h.profile))
    await button(jobs, /^(Run locally|本地执行)$/u).click()
    const receipt = await until('exactly one manual separator journal', async () => {
      const keys = (await operationFiles(h.profile)).filter(name => !prev.has(name))
      if (!keys.length) return undefined
      assert.equal(keys.length, 1)
      const { receipt } = JSON.parse(await fs.readFile(path.join(h.profile, 'video-tool/canvas-local-media', keys[0]), 'utf8'))
      assert.equal(receipt.nodeId, item.split)
      assert.equal(receipt.workflowId, item.workflowId)
      return receipt
    })
    const done = await terminal(receipt)
    await jobs.getByRole('status').filter({ hasText: /^(Completed|已完成)$/u }).waitFor()
    await button(node(item.split), /^(Jobs|任务)$/u).click()
    assert.deepEqual(await graphOf(item), graph, 'running a recipe does not edit the graph')
    return done
  }
  async function selectOutput(kind, item) {
    const track = editor().locator('.canvas-sequence-editor__row').filter({ hasText: kind === 'video' ? /^(Video|视频)\s*\d/u : /^(Audio|音频)\s*\d/u })
    const clip = track.locator('.canvas-sequence-editor__clip').filter({ has: h.page.getByRole('button', { name: new RegExp(`^${item.splitLabel.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')},`, 'u') }) })
    await clip.getByRole('button').click()
    return clip
  }
  const seek = value => editor().locator('.canvas-sequence-editor__scrub input[type=range]').fill(String(value))
  async function uiRender(item, expected = 'succeeded') {
    const graph = await graphOf(item)
    const sequence = sequenceOf(item, graph)
    const key = `hoodmagic.canvas.sequence.last-render:${JSON.stringify([item.workflowId, item.timelineSeed, sequence.id])}`
    const previous = await pointer(key)
    await button(editor(), /^(Render locally|本地渲染)$/u).click()
    const operationId = await until('new UI render operation', async () => {
      const next = await pointer(key)
      return next && next !== previous && next
    })
    const receipt = await terminal({ workflowId: item.workflowId, operationId }, expected)
    await editor().getByRole('status').filter({ hasText: expected === 'succeeded' ? /Rendered|渲染完成/u : /Render failed|渲染失败/u }).waitFor()
    assert.equal(receipt.sequenceRevision, sequence.revision)
    assert.deepEqual(await graphOf(item), graph, 'render does not edit the graph')
    return receipt
  }
  const playback = async item => {
    const graph = await graphOf(item)
    return h.page.evaluate(request => window.videoTool.getCanvasSequencePlayback(request), { workflowId: item.workflowId,
      sequenceNodeId: item.timelineSeed, expectedGraphRevision: graph.revision, expectedSequenceRevision: sequenceOf(item, graph).revision })
  }
  return { editor, seq, closeEditor, openEditor, change, seed, runSplit, selectOutput, seek, uiRender, playback }
}

async function exercise(h) {
  const { check, launched, profile, graphOf, after, node, capture } = h
  const { editor, seq, closeEditor, openEditor, change, seed, runSplit, selectOutput, seek, uiRender, playback } = timelineActions(h)
  const absent = !launched ? 'Windows App failed to launch' : undefined

  await check('04-cold-insert-commit-with-reply-withheld', async () => {
    const item = await seed('AV output lost reply Canvas', false)
    const separation = await runSplit(item)
    await openEditor(item)
    await seek(range.startMs)
    await editor().getByTestId('sequence-output-in-ms').fill(String(range.inMs))
    await editor().getByTestId('sequence-output-out-ms').fill(String(range.outMs))
    await editor().getByTestId('sequence-output-insert-pair').check()
    const insert = editor().getByTestId('sequence-output-insert')
    await until('cold-case insert armed', async () => await insert.isEnabled(), 6000)
    const beforeGraph = await graphOf(item)
    const beforeJobs = await operationFiles(profile)
    const pid = h.report.launches.at(-1).pid
    // Wrap the registered production handler in this process only. Let it finish
    // the actual write and publication. Hold only its IPC reply indefinitely.
    await h.app.evaluate(({ ipcMain }, { workflowId, timelineId }) => {
      const channel = 'video-tool:apply-canvas-command'
      const original = ipcMain._invokeHandlers.get(channel)
      if (typeof original !== 'function') throw Error('Canvas command invoke handler unavailable')
      const held = globalThis.__avHeldInsert = { deliveries: 0 }
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async (event, ...args) => {
        const command = args[0]
        const target = command?.workflowId === workflowId && command.operations?.some(operation => operation.nodeId === timelineId &&
          operation.type === 'sequence_patch' && operation.edits?.some(edit => edit.outputInsert))
        if (!target) return original(event, ...args)
        held.deliveries++
        held.command = command
        held.result = await original(event, ...args)
        held.replyWithheld = true
        return new Promise(() => {})
      })
    }, { workflowId: item.workflowId, timelineId: item.timelineSeed })
    await insert.click()
    const intercepted = await until('production Main committed and held the reply', async () => {
      const state = await h.app.evaluate(() => globalThis.__avHeldInsert)
      return state.replyWithheld && state
    })
    const { command, result: response, deliveries } = intercepted
    assert.equal(deliveries, 1)
    assert.equal(response.ok, true, JSON.stringify(response))
    assert.equal(response.result.duplicate, false)
    assert.equal(response.result.commandId, command.commandId)
    assert.equal(command.expectedGraphRevision, beforeGraph.revision)
    const intents = command.operations[0].edits[0].outputInsert
    assert.equal(intents.length, 2)
    const committed = await graphOf(item)
    assert.equal(committed.revision, beforeGraph.revision + 1)
    assert.equal(response.result.graphRevision, committed.revision)
    const committedSequence = sequenceOf(item, committed)
    for (const [kind, port] of Object.entries(ports)) {
      const intent = intents.find(entry => entry.port === port)
      assert.equal(intent.operationId, separation.operationId)
      const savedClip = findClip(committedSequence, kind)
      assertBinding(savedClip, item, kind, separation)
      assert.deepEqual(timing(savedClip), { id: intent.clipId, ...range, muted: kind === 'video' })
    }
    await h.close(true)

    await h.launch()
    const newPid = h.report.launches.at(-1).pid
    assert.notEqual(newPid, pid)
    await h.open(item)
    const reopened = await graphOf(item)
    assert.deepEqual(reopened, committed, 'cold read matches the graph committed behind the withheld reply')
    const records = reopened.appliedCanvasCommands.filter(record => record.commandId === command.commandId)
    assert.equal(records.length, 1)
    assert.equal(records[0].graphRevision, committed.revision)
    // The apply endpoint is also the exact-payload receipt lookup. Prove its
    // durable duplicate branch returns the original ack with the old revision.
    const replay = await h.page.evaluate(envelope => window.videoTool.applyCanvasCommand(envelope), command)
    assert(replay.ok, JSON.stringify(replay))
    assert.equal(replay.result.duplicate, true)
    assert.equal(replay.result.commandId, command.commandId)
    assert.equal(replay.result.graphRevision, committed.revision)
    assert.deepEqual(await graphOf(item), reopened)
    const sequence = sequenceOf(item, reopened)
    assert.deepEqual(sequence.tracks.flatMap(track => track.clips).filter(clip => clip.source.output).map(clip => clip.id).sort(),
      intents.map(intent => intent.clipId).sort())
    preserveIntro(item, sequence)
    assert.deepEqual(await operationFiles(profile), beforeJobs, 'no media jobs on commit, restart, or duplicate lookup')
    await openEditor(item)
    await capture('cold-insert-reply-recovery')
    await closeEditor()
    return { pid, newPid, taskkill: h.report.launches.find(launch => launch.pid === pid).taskkill,
      commandId: command.commandId, clipIds: intents.map(intent => intent.clipId), operationId: separation.operationId,
      beforeRevision: beforeGraph.revision, committedRevision: committed.revision, receipt: records[0],
      receiptLookup: { commandId: replay.result.commandId, duplicate: replay.result.duplicate },
      deliveriesBeforeKill: deliveries, mediaJobsBeforeAndAfter: beforeJobs }
  }, absent)

  await check('04b-agent-native-insert-adopt-and-render', async () => {
    const state = h.model.state
    state.item = await seed('AV output Agent Canvas', true)
    state.waitJob = terminal
    const item = state.item
    state.readGraph = () => graphOf(item)
    await h.page.locator('.creative-canvas-dock-toggle').click()
    const composer = h.page.locator(`[data-testid=creative-composer][data-session-id=${JSON.stringify(item.sessionId)}]`)
    await composer.waitFor()
    await h.fit()
    const selected = [item.source, item.timelineSeed, item.split]
    for (const [index, id] of selected.entries()) {
      const element = node(id)
      const content = element.locator('[data-canvas-node-interaction-region=content]')
      await (await content.count() ? content : element.locator('.workflow-node-title')).click({ modifiers: index ? ['Control'] : [] })
    }
    await button(h.page, /^(Attach selected nodes \(3\)|附加选中节点（3）)$/u).click()
    await until('native Agent attachments', async () => await composer.locator('.creative-input-reference:visible').count() === 3)
    await composer.locator('textarea').fill(prompt)
    await button(composer, /^(Send|发送)$/u).click()
    await until('real OpenCode completed the scenario', async () => {
      if (h.fixture.diagnostics.firstError) throw Error(JSON.stringify(h.fixture.diagnostics.firstError))
      const { run } = await h.creative({ type: 'readiness', sessionId: item.sessionId })
      assert(!['failed', 'failed_before_submit', 'reconciliation_required', 'waiting_user'].includes(run.state), JSON.stringify(run))
      if (!state.done) return false
      const { items } = await h.creative({ type: 'sessionMessages', sessionId: item.sessionId, limit: 40 })
      return items.some(row => row.role === 'assistant' && row.status === 'completed')
    }, 120_000)
    const { initialFilm, priorFilm, adoptedFilm, adopted } = state.result
    const files = []
    for (const [receipt, label, hz] of [[initialFilm, 'agent-insert', 440], [priorFilm, 'agent-prior', 440], [adoptedFilm, 'agent-adopted', 880]])
      files.push(await verifyFilm(h, receipt, label, hz))
    assert.equal(files[0].mainTone.sha256, files[1].mainTone.sha256)
    assert.notEqual(files[1].mainTone.sha256, files[2].mainTone.sha256)
    await Promise.all(files.slice(0, 2).map(verifyHistoricalFilm))
    assert.deepEqual(sequenceOf(item, await graphOf(item)), sequenceOf(item, adopted))
    await h.verifyOriginals(item)
    await capture('agent-receipts')
    return { files, item }
  }, absent)

  await check('04c-native-read-reports-frozen-output-identity', async () => {
    const { nativeProjection, item, receipts } = h.model.state
    const first = receipts.find(entry => entry.name === runRecipe + '_read').reply.result
    for (const kind of Object.keys(ports)) assertBinding(findClip(nativeProjection, kind), item, kind, first)
    return nativeProjection
  }, !h.model?.state.nativeProjection ? 'Native insert/read did not complete' : undefined)

  let manual
  await check('05-manual-ui-insert', async () => {
    manual = await seed('AV output manual Canvas', false)
    manual.splitLabel = (await graphOf(manual)).nodes.find(node => node.id === manual.split).data.name
    const first = await runSplit(manual)
    manual.first = first
    await openEditor(manual)
    await seek(range.startMs)
    const pair = editor().getByTestId('sequence-output-insert-pair')
    await pair.check()
    await editor().getByTestId('sequence-output-in-ms').fill(String(range.inMs))
    await editor().getByTestId('sequence-output-out-ms').fill(String(range.outMs))
    const insert = editor().getByTestId('sequence-output-insert')
    await capture('manual-paired-source-range')
    manual.initial = await change(manual, 'manual paired insertion', () => insert.click())
    for (const kind of Object.keys(ports)) {
      const clip = findClip(manual.initial, kind)
      assertBinding(clip, manual, kind, first)
      assert.deepEqual(timing(clip), { id: clip.id, ...range, muted: kind === 'video' })
    }
    preserveIntro(manual, manual.initial)
    await capture('manual-insert')
    return { range, initial: manual.initial, first }
  }, absent)

  await check('05b-manual-initial-visual-audio-export', async () => {
    const receipt = await uiRender(manual)
    manual.initialFilm = await verifyFilm(h, receipt, 'manual-insert', 440)
    return { receipt, evidence: manual.initialFilm }
  }, !manual?.initial ? 'Initial manual clips unavailable' : undefined)

  const moved = await check('06-manual-move-trim-and-undo', async () => {
    const picture = findClip(manual.initial, 'video')
    await selectOutput('video', manual)
    assert(await button(editor(), /^(Move clip earlier|将片段前移)$/u).isDisabled(), 'picture cannot overlap the intro')
    const moveLater = () => button(editor(), /^(Move clip later|将片段后移)$/u).click()
    const moved = await change(manual, 'move inserted picture later', moveLater)
    assert.deepEqual(findClip(moved, 'video'), { ...picture, startMs: 2100 })
    preserveIntro(manual, moved)
    assert.deepEqual(moved.tracks.filter(track => track.kind !== 'video'), manual.initial.tracks.filter(track => track.kind !== 'video'))
    const loc = await selectOutput('video', manual)
    const trimmed = await change(manual, 'trim inserted picture right edge', () => loc.locator('[data-trim=out]').press('ArrowLeft'))
    assert.deepEqual(findClip(trimmed, 'video'), { ...picture, startMs: 2100, outMs: picture.outMs - 100 })
    preserveIntro(manual, trimmed)
    assert.deepEqual(trimmed.tracks.filter(track => track.kind !== 'video'), moved.tracks.filter(track => track.kind !== 'video'))
    await selectOutput('audio', manual)
    const audioMoved = await change(manual, 'move inserted audio later', moveLater)
    assert.deepEqual(findClip(audioMoved, 'audio'), { ...findClip(trimmed, 'audio'), startMs: 2100 })
    assert.deepEqual(audioMoved.tracks.filter(track => track.kind !== 'audio'), trimmed.tracks.filter(track => track.kind !== 'audio'))
    const undo = () => button(editor(), /^(Undo timeline edit|撤销时间轴编辑)$/u).click()
    const undoAudio = await change(manual, 'undo audio move', undo)
    assert.deepEqual(withoutRevision(undoAudio), withoutRevision(trimmed))
    const undoTrim = await change(manual, 'undo trim', undo)
    assert.deepEqual(withoutRevision(undoTrim), withoutRevision(moved))
    const undoMove = await change(manual, 'undo move', undo)
    assert.deepEqual(withoutRevision(undoMove), withoutRevision(manual.initial))
    await closeEditor()
    return { moved, trimmed, audioMoved, undoAudio, undoTrim, undoMove }
  }, !manual?.initial ? 'Initial manual clips unavailable' : undefined)

  const adopted = await check('07-manual-new-run-retains-prior-until-adopted', async () => {
    const graph = await graphOf(manual)
    const jobs = await h.showJobs(manual.split)
    await button(jobs, /^(Settings|参数)$/u).click()
    const dialog = h.page.getByRole('dialog', { name: /^(Recipe settings|配方参数)$/u })
    await dialog.getByLabel(/^(Audio track number|音轨编号)$/u).fill('2')
    await button(dialog, /^(Save recipe|保存配方)$/u).click()
    await after(manual, graph.revision, 'persist audio stream two', candidate => candidate.nodes.find(node => node.id === manual.split).data.recipe.audioStreamIndex === 1)
    await dialog.waitFor({ state: 'hidden' })
    const second = await runSplit(manual)
    manual.second = second
    assert.notEqual(second.operationId, manual.first.operationId)
    const prior = await seq(manual)
    assert.deepEqual(withoutRevision(prior), withoutRevision(manual.initial))
    await openEditor(manual)
    const beforeAdopt = await playback(manual)
    for (const kind of Object.keys(ports)) {
      const clip = findClip(prior, kind)
      assert(beforeAdopt.sources.some(source => source.clipId === clip.id && source.url.endsWith(clip.source.assetId)))
    }
    const priorFilm = await verifyFilm(h, await uiRender(manual), 'manual-prior', 440)
    await selectOutput('video', manual)
    await editor().getByRole('checkbox', { name: /^(Include matching AV clip|同时采用匹配的音画片段)$/u }).check()
    const now = await change(manual, 'explicit paired adoption', () => editor().getByTestId('sequence-output-adopt').click())
    for (const kind of Object.keys(ports)) {
      assertBinding(findClip(now, kind), manual, kind, second)
      assert.deepEqual(timing(findClip(now, kind)), timing(findClip(prior, kind)))
    }
    assert.notEqual(findClip(now, 'audio').source.assetId, findClip(prior, 'audio').source.assetId)
    preserveIntro(manual, now)
    const newFilm = await verifyFilm(h, await uiRender(manual), 'manual-adopted', 880)
    assert.equal(priorFilm.mainTone.sha256, manual.initialFilm.mainTone.sha256)
    assert.notEqual(priorFilm.mainTone.sha256, newFilm.mainTone.sha256)
    await Promise.all([manual.initialFilm, priorFilm].map(verifyHistoricalFilm))
    await capture('manual-adopted')
    // Revert only adoption. The newer recipe job remains present on the next boot.
    const restored = await change(manual, 'undo paired adoption', () => button(editor(), /^(Undo timeline edit|撤销时间轴编辑)$/u).click())
    assert.deepEqual(withoutRevision(restored), withoutRevision(prior))
    await h.verifyOriginals(manual)
    return { beforeAdopt, priorFilm, newFilm, restored }
  }, !moved ? 'Manual move/trim/undo unavailable' : undefined)

  await check('08-cold-receipt-loss-denies-playback-and-render', async () => {
    const saved = await graphOf(manual)
    const gone = manual.first
    const journal = path.join(profile, 'video-tool/canvas-local-media', opKey(gone))
    const quarantine = path.join(path.dirname(profile), `withheld-${opKey(gone)}`)
    const before = await operationFiles(profile)
    const pid = h.report.launches.at(-1).pid
    await h.close()
    // Move a single verified file inside the isolated fixture after Electron exits.
    assert.equal((await mediaLog(profile, gone)).receipt.operationId, gone.operationId)
    const digest = await sha(journal)
    await fs.rename(journal, quarantine)
    assert.equal(await sha(quarantine), digest)
    try {
      await h.launch()
      assert.notEqual(h.report.launches.at(-1).pid, pid)
      await h.open(manual)
      assert.deepEqual(await graphOf(manual), saved)
      assert.deepEqual(await operationFiles(profile), before.filter(file => file !== opKey(gone)))
      for (const artifact of gone.artifacts) await managed(profile, artifact)
      assert.equal((await h.get(manual.second)).state, 'succeeded', 'newer receipt is still valid')
      assert.equal(await h.get(gone), undefined)
      const available = await playback(manual)
      assert.deepEqual(available.sources.map(source => source.clipId), [manual.intro.id], 'only the ordinary intro may play')
      await openEditor(manual)
      await selectOutput('video', manual)
      await button(editor(), /^(Play preview|播放预览)$/u).click()
      const monitor = editor().locator('.canvas-sequence-playback__monitor')
      const pictureUnavailable = monitor.getByRole('status').filter({ hasText: /^(Local original unavailable for preview.|此片段没有可预览的本地原件。)$/u })
      const audioUnavailable = editor().locator('.canvas-sequence-playback__actions').getByRole('status')
        .filter({ hasText: /^(Separate audio original unavailable.|独立音频原件不可用。)$/u })
      await pictureUnavailable.waitFor({ timeout: 6000 })
      await button(editor(), /^(Pause preview|暂停预览)$/u).click()
      await audioUnavailable.waitFor({ timeout: 6000 })
      assert.equal(await monitor.locator('video, canvas').count(), 0)
      assert.equal(await editor().locator('.canvas-sequence-playback audio').count(), 0)
      const preview = { picture: await pictureUnavailable.textContent(), audio: await audioUnavailable.textContent() }
      const failed = await uiRender(manual, 'failed')
      assert.equal(failed.errorCode, 'sequence_output_operation_unavailable')
      assert(!failed.artifacts?.length, 'no fallback render artifact')
      assert.deepEqual(await graphOf(manual), saved)
      assert.deepEqual(await operationFiles(profile), [...before.filter(file => file !== opKey(gone)), opKey(failed)].sort(), 'reopening did not replay the separator')
      await capture('cold-missing-receipt')
      return { pid, newPid: h.report.launches.at(-1).pid, withdrawnOperationId: gone.operationId, digest, available, preview, failed }
    } finally {
      await h.close()
      await fs.rename(quarantine, journal)
    }
  }, !adopted ? 'Manual adoption could not be verified' : undefined)
}

module.exports = { timelineActions, verifyFilm, contentFor, findClip, sequenceOf, withoutRevision, ports, range }

if (require.main === module) {
  const args = process.argv.slice(2)
  const flag = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  if (args.includes('--help')) {
    console.log('node scripts/canvas-av-output-insert-app-acceptance.cjs [--app-dir=<built app>] [--playwright-module=<path>] [--opencode-archive=<pinned ZIP>]')
  } else {
    const playwright = flag('playwright-module')
    const appDir = flag('app-dir')
    const { _electron } = require(playwright ? path.resolve(playwright) : 'playwright')
    const state = { calls: [], receipts: [], done: false }
    run(_electron, { appDir: appDir && path.resolve(appDir), archive: flag('opencode-archive'), packaged: false,
      suiteDirectory: 'canvas-av-output-insert', fixtureOptions: { dualTrackSeconds: 6, markOutsideCut: true }, createModel: () => createModel(state), exercise }).then(report => {
      console.log(JSON.stringify({ status: report.status, output: report.output, harnessError: report.harnessError, closeError: report.closeError,
        checks: Object.fromEntries(Object.entries(report.checks).map(([name, { status, error, reason }]) => [name, { status, error, reason }])) }, null, 2))
      process.exitCode = report.status === 'Passed' ? 0 : 1
    }).catch(error => { console.error(error); process.exitCode = 1 })
  }
}
