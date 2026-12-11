'use strict'
// Explicit live video acceptance plus local-only audio preflight. No fallback model or retry.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { createRequire } = require('node:module'), { spawnSync } = require('node:child_process')
const live = require('./gpt61-multimodal-app-acceptance.cjs')
const { configure } = require('./text-generation-second-repair-live.cjs')
const { safeError } = require('./text-generation-live-acceptance.cjs')
const root = path.resolve(__dirname, '..'), appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
async function audioPreflight(session, route, surface, wav) {
  const spec = { input: 'audio-preflight', files: [{ file: wav, mimeType: 'audio/wav', bytes: fs.statSync(wav).size, sha256: live.digest(fs.readFileSync(wav)) }], prompt: '请描述所选测试音频。', expected: [] }
  const result = await live.stage(session, route, spec, surface, 0)
  if (surface === 'storyboard') {
    await session.page.getByRole('button', { name: '文本设置', exact: true }).click()
    await session.page.getByRole('button', { name: '音频理解方式', exact: true }).click()
    await session.page.getByRole('option', { name: '保留素材（等待转写）', exact: true }).click()
    await session.page.getByRole('button', { name: '文本设置', exact: true }).click()
  }
  await session.page.keyboard.press('Control+s')
  const before = await session.app.evaluate(() => globalThis.__gpt61Acceptance.requests.length)
  const facts = await session.page.evaluate(async setup => {
    const api = window.videoTool; let code, diagnostics
    try {
      if (setup.surface === 'canvas') {
        const graph = await api.getWorkflowForCanvasItem(setup.itemId)
        await api.startCanvasNodeGeneration({ commandId: crypto.randomUUID(), workflowId: graph.id, nodeId: setup.nodeId, expectedWorkflowRevision: graph.revision })
      } else {
        const doc = await api.getStoryboardBook(setup.target.bookId), cell = doc.cells.find(value => value.cellId === setup.target.cellId)
        try { diagnostics = await api.previewStoryboardCellGeneration(setup.target) } catch (error) { throw error }
        await api.startStoryboardCellGeneration({ commandId: crypto.randomUUID(), target: setup.target, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision, expectedContextToken: diagnostics.contextToken })
      }
    } catch (error) { code = error.code || (String(error.message).includes('text_audio_transcription_required') ? 'text_audio_transcription_required' : 'preflight_rejected') }
    return { code, diagnostics: diagnostics?.diagnostics }
  }, result.setup)
  const posts = await session.app.evaluate(() => globalThis.__gpt61Acceptance.requests.length) - before
  Object.assign(result, { status: 'Blocked', reason: 'No configured executable transcription path; raw audio is not silently sent or omitted.', localPreflight: facts, generationPosts: posts, preflightCheck: posts === 0 && Boolean(facts.code || facts.diagnostics?.some(value => value.severity === 'error')) ? 'Passed' : 'Failed' })
  assert.equal(result.preflightCheck, 'Passed'); session.save()
  await session.page.screenshot({ path: path.join(session.output, surface + '-audio-preflight.png') })
}
async function run(electronLauncher, options = {}) {
  const session = await live.launch(electronLauncher)
  try {
    const f = await live.createFixtures(path.join(session.temporary, 'fixtures')), video = path.join(session.temporary, 'two-scene-reference.mp4')
    const encoded = spawnSync(appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-loop', '1', '-t', '2', '-i', f.first.file, '-loop', '1', '-t', '2', '-i', f.second.file, '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-an', '-r', '4', '-c:v', 'libx264', '-n', video], { windowsHide: true, timeout: 30000 })
    assert.equal(encoded.status, 0, 'Video fixture encoding failed')
    const route = await configure(session, 'gpt', live.MODEL); session.report.configuration = route
    const spec = { input: 'video-frames', files: [{ file: video, mimeType: 'video/mp4', bytes: fs.statSync(video).size, sha256: live.digest(fs.readFileSync(video)) }], prompt: '按时间顺序列出这份视频参考画面中出现的两个不同英文代码，并说明每个代码对应的图形。', expected: ['IMG-K7Q9', 'IMG-V4R8'], ordered: true }
    for (const surface of options.audioOnly ? [] : ['canvas', 'storyboard']) {
      const result = await live.stage(session, route, spec, surface, 0); result.processing = 'timestamped-frame-analysis-without-audio'
      if (surface === 'storyboard') {
        await session.page.getByRole('button', { name: '文本设置', exact: true }).click()
        await session.page.locator('.canvas-text-video-sampling').getByLabel('结束秒', { exact: true }).fill('4')
        await session.page.getByRole('button', { name: '应用区间', exact: true }).click()
        await session.page.getByRole('button', { name: '文本设置', exact: true }).click()
      }
      await live.runCase(session, result, spec); console.log(JSON.stringify({ caseId: result.id, status: result.status }))
    }
    const wav = path.join(session.temporary, 'non-sensitive-tone.wav'), bytes = Buffer.alloc(32044)
    bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(32000, 40)
    for (let index = 0; index < 16000; index++) bytes.writeInt16LE(Math.round(Math.sin(index * Math.PI * 2 * 440 / 16000) * 6000), 44 + index * 2)
    fs.writeFileSync(wav, bytes)
    for (const surface of ['canvas', 'storyboard']) await audioPreflight(session, route, surface, wav)
    await live.verifyPersistence(session, electronLauncher)
    session.report.status = session.report.cases.filter(value => value.state).every(value => value.status === 'Passed') && session.report.persistence.status === 'Passed' ? 'Passed-with-audio-blocked' : 'Failed'
  } catch (error) { session.report.status = 'Failed'; session.report.error = safeError(error) }
  finally {
    await session.app.close().catch(() => {})
    const credential = path.join(session.profile, 'video-tool/image-credentials.json'); assert(credential.startsWith(path.join(root, 'tmp/gpt61-multimodal-2026-10-21') + path.sep)); if (fs.existsSync(credential)) fs.unlinkSync(credential)
    session.report.finishedAt = new Date().toISOString(); session.save()
  }
  return session.report
}
module.exports = { run }
if (require.main === module) {
  const modulePath = process.argv.find(value => value.startsWith('--playwright-module='))?.slice('--playwright-module='.length)
  run(require(modulePath || 'playwright')._electron, { audioOnly: process.argv.includes('--audio-only') }).then(report => { console.log(JSON.stringify({ status: report.status, output: report.output, cases: report.cases.map(value => ({ id: value.id, status: value.status, preflight: value.preflightCheck })), error: report.error })); process.exitCode = report.status.startsWith('Passed') ? 0 : 1 }).catch(error => { console.error(safeError(error)); process.exitCode = 1 })
}
