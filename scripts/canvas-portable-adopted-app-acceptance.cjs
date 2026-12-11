'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { run, managed, opKey, pcm, until } = require('./canvas-av-workflow-app-acceptance.cjs')
const { timelineActions, verifyFilm, contentFor, findClip, withoutRevision, ports, range } = require('./canvas-av-output-insert-app-acceptance.cjs')
const { operationFiles } = require('./canvas-timeline-p1a-render.cjs')
const { sha } = require('./canvas-timeline-p0-fixtures.cjs')

const button = (where, name) => where.getByRole('button', { name })
const dialog = h => h.page.getByRole('dialog', { name: /^(Export Canvas project|导出画板工程|Open Canvas project|打开画板工程)$/u })
const closeDialog = h => dialog(h).locator('header .project-transfer-close').click()
const imports = h => h.page.evaluate(() => window.videoTool.listCanvasProjectImports())
const workspace = h => h.page.evaluate(async () => (await window.videoTool.getSessionState()).workspaceItems.map(item => item.id).sort())
const showProject = async (h, name) => {
  await h.page.locator('.canvas-project-menu > button').click()
  await h.page.getByRole('menuitem', { name }).click()
  await dialog(h).waitFor()
}

async function nativePath(h, kind, target, expectedTitle) {
  await h.app.evaluate(({ dialog: electronDialog }, { kind, target, expectedTitle }) => {
    const method = kind === 'open' ? 'showOpenDialog' : 'showSaveDialog'
    const original = electronDialog[method]
    electronDialog[method] = async (...args) => {
      if (!args.at(-1)?.title?.includes(expectedTitle)) return original.apply(electronDialog, args)
      electronDialog[method] = original
      return kind === 'open' ? { canceled: false, filePaths: [target] } : { canceled: false, filePath: target }
    }
  }, { kind, target, expectedTitle })
}

async function choosePackage(h, folder) {
  await showProject(h, /^(Open Canvas project|打开画板工程)$/u)
  await dialog(h).locator('summary').filter({ hasText: /^(More|更多)$/u }).click()
  await nativePath(h, 'open', folder, 'Import Canvas project')
  await button(dialog(h), /^(Choose project folder|选择工程文件夹)$/u).click()
}

// Deny reads of the A fixture from this Windows account, including the child App.
// Restored in finally. No production profile participates.
function isolateProfile(profile) {
  assert.equal(path.basename(profile), 'profile')
  assert.match(path.basename(path.dirname(profile)), /^run-[A-Za-z0-9]+$/u)
  assert.equal(path.basename(path.dirname(path.dirname(profile))), 'canvas-portable-adopted')
  const sid = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }).match(/S-1-[\d-]+/u)?.[0]
  assert(sid, 'current Windows user SID')
  const acl = (...args) => execFileSync('icacls.exe', [profile, ...args], { encoding: 'utf8', windowsHide: true })
  acl('/deny', `*${sid}:(OI)(CI)(RD,REA,RA,X)`)
  return () => acl('/remove:d', `*${sid}`)
}

async function exercise(h) {
  const a = timelineActions(h)
  const blocked = h.launched ? undefined : 'Windows App failed to launch'
  const source = await h.check('04-A-freeze-actual-440-adoption', async () => {
    const item = await a.seed('Portable adopted originals', false)
    item.splitLabel = (await h.graphOf(item)).nodes.find(node => node.id === item.split).data.name
    const first = await a.runSplit(item)
    await a.openEditor(item)
    await a.seek(range.startMs)
    await a.editor().getByTestId('sequence-output-insert-pair').check()
    await a.editor().getByTestId('sequence-output-in-ms').fill(String(range.inMs))
    await a.editor().getByTestId('sequence-output-out-ms').fill(String(range.outMs))
    const sequence = await a.change(item, 'insert adopted pair', () => a.editor().getByTestId('sequence-output-insert').click())
    await a.closeEditor()
    const previous = await h.graphOf(item)
    const jobs = await h.showJobs(item.split)
    await button(jobs, /^(Settings|参数)$/u).click()
    const settings = h.page.getByRole('dialog', { name: /^(Recipe settings|配方参数)$/u })
    await settings.getByLabel(/^(Audio track number|音轨编号)$/u).fill('2')
    await button(settings, /^(Save recipe|保存配方)$/u).click()
    await h.after(item, previous.revision, 'persist stream two', graph => graph.nodes.find(node => node.id === item.split).data.recipe.audioStreamIndex === 1)
    await settings.waitFor({ state: 'hidden' })
    const second = await a.runSplit(item)
    assert.notEqual(contentFor(second, 'audio').contentId, contentFor(first, 'audio').contentId)
    assert.deepEqual(await a.seq(item), sequence)
    const originals = Object.fromEntries(await Promise.all(Object.keys(ports).map(async kind => {
      const artifact = contentFor(first, kind)
      assert.equal(findClip(sequence, kind).source.output.operationId, first.operationId)
      return [kind, { artifact, file: await managed(h.profile, artifact), sha256: artifact.contentId.split('.')[0] }]
    })))
    const newAudio = await managed(h.profile, contentFor(second, 'audio'))
    const originalTone = await pcm(h.media.executable, originals.audio.file, 0, 440)
    const newerTone = await pcm(h.media.executable, newAudio, 0, 880)
    return { item, first, second, sequence, originals, originalTone, newerTone, profile: h.profile, graph: await h.graphOf(item) }
  }, blocked)
  const exported = await h.check('05-A-dependency-list-and-project-export', async () => {
    await showProject(h, /^(Export Canvas project|导出画板工程)$/u)
    await dialog(h).locator('summary').filter({ hasText: /^(More|更多)$/u }).click()
    await button(dialog(h), /^(Standalone folder|独立文件夹)$/u).click()
    await button(dialog(h), /^(Export|导出)$/u).click()
    const list = dialog(h).locator('summary').filter({ hasText: /Original dependencies|原件依赖清单/u })
    await list.click()
    const inspection = (await h.page.evaluate(() => window.videoTool.listCanvasProjectExports())).find(entry => entry.state === 'captured')
    assert(inspection.offlineComplete, JSON.stringify(inspection.externalDependencies))
    const aHashes = Object.values(source.originals).map(({ sha256 }) => sha256)
    const listing = await list.locator('..').innerText()
    for (const [kind, { artifact, sha256 }] of Object.entries(source.originals)) {
      assert(listing.includes(sha256))
      assert.deepEqual(inspection.originals.find(entry => entry.contentId === artifact.contentId).adoptedPorts, [ports[kind]])
    }
    const intro = source.item.originals.find(entry => entry.assetId === source.item.intro.source.assetId)
    assert(listing.includes(intro.sha256), 'intro is listed as an offline original')
    const unusedAudio = contentFor(source.second, 'audio').contentId
    assert(!listing.includes(unusedAudio.split('.')[0]))
    await h.capture('export-originals')
    await nativePath(h, 'open', h.output, 'Choose parent folder')
    await button(dialog(h), /^(Export|导出)$/u).click()
    await until('completed project export', async () => (await h.page.evaluate(id => window.videoTool.getCanvasProjectExport(id), inspection.operationId))?.state === 'completed')
    const [packageName] = (await fs.readdir(h.output)).filter(name => name.endsWith('.hoodproject'))
    const folder = path.join(h.output, packageName)
    const manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'))
    assert.equal(manifest.format, 'hoodmagic-project')
    for (const { artifact, sha256 } of Object.values(source.originals)) {
      const entry = manifest.files.find(file => file.path === `blobs/${artifact.contentId}`)
      assert.equal(entry.sha256, sha256)
      assert.equal(await sha(path.join(folder, entry.path)), sha256)
    }
    assert(manifest.files.some(file => file.sha256 === intro.sha256))
    assert(manifest.files.every(file => file.path !== `blobs/${unusedAudio}`))
    const serialized = await Promise.all(['manifest.json', ...Object.values(manifest.documents)].map(name => fs.readFile(path.join(folder, name), 'utf8')))
    assert(!serialized.join('').includes(JSON.stringify(source.profile).slice(1, -1)))
    assert(!serialized.some(text => /"(?:apiKey|clientToken|appliedCanvasCommands|approvedOperations)"\s*:/iu.test(text)))
    return { folder, manifest, inspection, aHashes, intro }
  }, !source ? 'A fixture failed' : undefined)
  if (!exported) return

  const profileB = path.join(path.dirname(source.profile), 'profile-b')
  await h.close()
  const restore = isolateProfile(source.profile)
  try {
    const imported = await h.check('06-B-isolated-import-mapping-and-originals', async () => {
      const denied = [exported.intro.file, ...Object.values(source.originals).map(entry => entry.file),
        path.join(source.profile, 'video-tool/canvas-local-media', opKey(source.first))]
      for (const file of denied) await assert.rejects(fs.readFile(file), error => ['EACCES', 'EPERM'].includes(error.code))
      const launch = await h.launch(profileB)
      assert.notEqual(launch.profile, source.profile)
      const home = await h.stage('B import host')
      await h.open(home)
      assert.deepEqual(await operationFiles(profileB), [])
      await choosePackage(h, exported.folder)
      const open = button(dialog(h), /^(Open|打开)$/u)
      await until('validated import is ready', () => open.isEnabled())
      await open.click()
      const published = await until('separate Canvas publication', async () => (await imports(h)).find(entry => entry.state === 'published'))
      const item = { itemId: published.published.workspaceItemId, workflowId: published.published.workflowId }
      const graph = await h.graphOf(item)
      item.source = graph.nodes.find(node => node.type === 'video_asset' && node.data.name === source.graph.nodes.find(node => node.id === source.item.source).data.name).id
      item.split = graph.nodes.find(node => node.type === 'local_media_recipe').id
      item.timelineSeed = graph.nodes.find(node => node.type === 'edit_sequence').id
      item.splitLabel = source.item.splitLabel
      assert.notEqual(item.itemId, source.item.itemId)
      assert.notEqual(item.workflowId, source.item.workflowId)
      assert.notEqual(item.split, source.item.split)
      assert.equal(graph.nodes.find(node => node.id === item.split).data.recipe.audioStreamIndex, 1)
      for (const [kind, port] of Object.entries(ports)) {
        assert(graph.edges.some(edge => edge.sourceNodeId === item.split && edge.targetNodeId === item.timelineSeed &&
          edge.sourceHandle === port && edge.targetHandle === (kind === 'video' ? 'sequencePicture' : 'sequenceAudio')))
      }
      const sequence = await a.seq(item)
      assert.notEqual(sequence.id, source.sequence.id)
      assert.deepEqual(sequence.tracks.map(track => track.kind), source.sequence.tracks.map(track => track.kind))
      assert(sequence.tracks.every((track, index) => track.id !== source.sequence.tracks[index].id))
      const intro = sequence.tracks.find(track => track.kind === 'video').clips[0]
      assert.notEqual(intro.id, source.item.intro.id)
      assert.equal(intro.source.contentHash, exported.intro.sha256)
      assert.deepEqual([intro.startMs, intro.inMs, intro.outMs], [0, 0, 2000])
      const adopted = {}
      for (const [kind, port] of Object.entries(ports)) {
        const clip = findClip(sequence, kind), prior = findClip(source.sequence, kind)
        assert.notEqual(clip.id, prior.id)
        assert.equal(clip.source.nodeId, item.split)
        assert.deepEqual(clip.source.output, { port, operationId: source.first.operationId })
        assert.deepEqual(clip.source.archive, { packageId: exported.manifest.packageId, projectId: source.item.itemId, workflowId: source.item.workflowId, nodeId: source.item.split })
        assert.equal(clip.source.assetId, prior.source.assetId)
        assert.equal(clip.source.contentHash, prior.source.contentHash)
        assert.deepEqual({ startMs: clip.startMs, inMs: clip.inMs, outMs: clip.outMs }, range)
        assert.equal(clip.muted, kind === 'video')
        adopted[kind] = { clip, file: await managed(profileB, source.originals[kind].artifact) }
      }
      assert.deepEqual(sequence.tracks.filter(track => track.kind === 'subtitle').flatMap(track => track.cues.map(({ id, ...cue }) => cue)),
        source.sequence.tracks.filter(track => track.kind === 'subtitle').flatMap(track => track.cues.map(({ id, ...cue }) => cue)))
      assert.equal(await h.get({ workflowId: item.workflowId, operationId: source.first.operationId }), undefined)
      assert.deepEqual(await operationFiles(profileB), [])
      await h.node(item.timelineSeed).waitFor()
      await dialog(h).waitFor({ state: 'hidden' })
      await a.openEditor(item)
      await h.capture('B-editable-time-line')
      return { item, graph, sequence, adopted, denied }
    })
    const edited = await h.check('07-B-local-trim-undo-and-cold-reopen', async () => {
      const { item, sequence } = imported
      const picture = findClip(sequence, 'video')
      const locator = await a.selectOutput('video', item)
      const trimmed = await a.change(item, 'trim imported adopted picture', () => locator.locator('[data-trim=out]').press('ArrowLeft'))
      const expected = structuredClone(sequence)
      findClip(expected, 'video').outMs = picture.outMs - 100
      assert.deepEqual(withoutRevision(trimmed), withoutRevision(expected))
      const restored = await a.change(item, 'undo only imported picture trim', () => button(a.editor(), /^(Undo timeline edit|撤销时间轴编辑)$/u).click())
      assert.deepEqual(withoutRevision(restored), withoutRevision(sequence))
      const persisted = await h.graphOf(item)
      assert.deepEqual(await operationFiles(profileB), [])
      await h.close()
      await h.launch()
      await h.open(item)
      assert.deepEqual(await h.graphOf(item), persisted)
      assert.deepEqual(await operationFiles(profileB), [])
      await a.openEditor(item)
      const playback = await a.playback(item)
      assert.equal(playback.sources.length, 3, 'intro and both adopted originals readable on cold reopen')
      return { trimmed, restored, playback }
    }, !imported ? 'isolated import failed' : undefined)
    await h.check('08-B-real-render-and-film-export', async () => {
      const receipt = await a.uiRender(imported.item)
      const film = await verifyFilm(h, receipt, 'B-decoded-validation', 440)
      const exportedFilm = path.join(h.output, 'B-exported-film.mp4')
      await nativePath(h, 'save', exportedFilm, 'Export film')
      await button(a.editor(), /^(Export rendered film|导出已渲染成片)$/u).click()
      await until('rendered film written by Main', () => fs.stat(exportedFilm).catch(() => undefined))
      assert.equal(await sha(exportedFilm), await sha(film.file), 'B Save dialog copied the verified B render')
      assert.deepEqual(await operationFiles(profileB), [opKey(receipt)])
      assert.equal((await fs.readdir(path.dirname(imported.adopted.audio.file))).includes(contentFor(source.second, 'audio').contentId), false)
      for (const file of imported.denied) await assert.rejects(fs.readFile(file), error => ['EACCES', 'EPERM'].includes(error.code))
      await a.closeEditor()
      return { ...film, exportedFilm, jobs: await operationFiles(profileB) }
    }, !edited ? 'edit/cold reopen failed' : undefined)
    for (const bad of ['missing', 'corrupt']) {
      await h.check(`09-B-reject-${bad}-adopted-WAV`, async () => {
        const before = await imports(h), items = await workspace(h), jobs = await operationFiles(profileB)
        const copy = path.join(path.dirname(profileB), `${bad}.hoodproject`)
        await fs.cp(exported.folder, copy, { recursive: true, force: false, errorOnExist: true })
        const name = `blobs/${source.originals.audio.artifact.contentId}`
        const audio = path.join(copy, name)
        if (bad === 'missing') await fs.unlink(audio)
        else {
          const bytes = await fs.readFile(audio)
          bytes[bytes.length - 1] ^= 1
          await fs.writeFile(audio, bytes)
        }
        await choosePackage(h, copy)
        const alert = dialog(h).getByRole('alert')
        await alert.waitFor()
        const message = await alert.innerText()
        assert(message.includes(source.originals.audio.artifact.contentId), message)
        assert((bad === 'missing' ? /missing|缺少/iu : /SHA-256/u).test(message), message)
        assert.equal(await button(dialog(h), /^(Open|打开)$/u).isEnabled(), false)
        assert.deepEqual(await imports(h), before)
        assert.deepEqual(await workspace(h), items)
        assert.deepEqual(await operationFiles(profileB), jobs)
        await h.capture(`B-${bad}-original`)
        await closeDialog(h)
        return { name, message, publishedCanvases: items.length, jobs }
      }, !imported ? 'isolated import failed' : undefined)
    }
  } finally {
    try { await h.close() } finally { restore() }
  }
}

const args = process.argv.slice(2)
const flag = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const { _electron } = require(flag('playwright-module') ? path.resolve(flag('playwright-module')) : 'playwright')
run(_electron, { packaged: false, noModel: true, modelLabel: 'No model used', appDir: flag('app-dir') && path.resolve(flag('app-dir')),
  suiteDirectory: 'canvas-portable-adopted', fixtureOptions: { dualTrackSeconds: 6, markOutsideCut: true }, exercise }).then(report => {
  console.log(JSON.stringify({ status: report.status, output: report.output, harnessError: report.harnessError, closeError: report.closeError,
    checks: Object.fromEntries(Object.entries(report.checks).map(([name, { status, error, reason }]) => [name, { status, error, reason }])) }, null, 2))
  process.exitCode = report.status === 'Passed' ? 0 : 1
}).catch(error => { console.error(error); process.exitCode = 1 })
