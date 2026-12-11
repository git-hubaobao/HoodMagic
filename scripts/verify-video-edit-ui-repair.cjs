'use strict'

// Runs an existing production build. Never builds, packages, edits the product,
// substitutes Renderer APIs, or reads the user's normal profile.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { readReferenceImages } = require('./lib/audit-reference-inputs.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const evidenceRoot = path.join(root, 'output/video-edit-ui-repair-2026-10-11')
const temporaryRoot = path.join(root, 'tmp/video-edit-ui-repair-2026-10-11')
const argument = key => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3)
const inside = (parent, target) => {
  const relative = path.relative(parent, target)
  return Boolean(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
}
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const git = args => {
  const result = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw Error(`git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}
const matrix = [
  '新来源空态', '空描述有标记', '描述保存重开和最后字符', '竖视频居中与单播放控制',
  '三比例媒体几何', '未 Add 不回填宿主', '单帧 Add 与焦点', '双帧行内描述',
  '重编局部取消', '重编 Add 更新身份', '未确认副本的 Save/播放/换帧',
  '连点和失败重试', '文字位置/重编/切工具', '原生 Windows 中文 IME',
  '空文字/换行/完成/取消', '清空/删除/撤销', '删除最后旧条目',
  'Chat 输入器及结果入口往返', 'Canvas 编辑节点往返', 'Canvas 派生入口',
  '正常及失效来源恢复', '已有范围和附件', '外部描述立即 Generate flush',
  '模拟 native 请求与引用去重', '目标切换/删除/冲突', '双主题中英文尺寸缩放',
  '图片/延长/普通视频兼容', 'Add/Save/Generate 调用计数',
].map((title, index) => ({ id: `U${String(index + 1).padStart(2, '0')}`, title }))
const coverageGaps = [
  { id: 'U02', reason: 'Empty-description Add/Save is covered; empty-description Generate rejection/compiler cases are not executed.' },
  { id: 'U11', reason: 'Unconfirmed Save is covered; unconfirmed playback/seek continuation is not separately exercised.' },
  { id: 'U12', reason: 'Rapid Add/Save is covered; persistence-failure injection and retry are not implemented.' },
  { id: 'U13', reason: 'Text-tool single click and select double click are covered; text-tool double click and pixel contrast review are incomplete.' },
  { id: 'U14', reason: 'Native Windows IME is Unrun. insertText/newline events do not prove composition/candidate behavior.' },
  { id: 'U16', reason: 'Description clear, tag deletion, and description/tag undo are not implemented in this harness.' },
  { id: 'U17', reason: 'Deleting the final previously saved entry and preserving other inputs is not implemented.' },
  { id: 'U18', reason: 'Result source has two-frame Generate; source-asset input has a modal one-frame Save/reopen, without an additional Generate.' },
  { id: 'U19', reason: 'Existing editor has one-frame Add/Save/reopen and metadata/edge checks. Historical run IDs are checked when present; complete history payload/undo is not asserted.' },
  { id: 'U20', reason: 'Asset-source derived Save is covered; pinned generation-artifact/result-source derivation is not seeded.' },
  { id: 'U21', reason: 'Normal-source presentation is covered; invalid-source recovery/rebind is not implemented.' },
  { id: 'U22', reason: 'Existing editRange/attachments preservation, view, modification and clearing are not seeded/exercised.' },
  { id: 'U23', reason: 'Immediate latest-description Generate is covered; a persistence failure blocking stale Generate is not injected.' },
  { id: 'U25', reason: 'Owner switching during Save, target deletion and revision-conflict injection are not implemented.' },
  { id: 'U26', reason: 'Size/theme/language/zoom geometry is covered for empty/drawing; all multi-frame/external states and native OS 125% DPI remain incomplete.' },
  { id: 'U27', reason: 'Image editing, video extension and ordinary generation compatibility belong to separate regression suites.' },
  { id: 'visual', reason: 'Screenshot/reference comparison is an explicit manual review; screenshots alone do not mark it Passed.' },
  { id: 'generation', reason: 'Native synthetic request submission is asserted; generated task/run terminal success and real supplier effects are not awaited/proven.' },
]

function writeReport(output, report) {
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const rows = report.matrix.map(row => `| ${row.id} | ${row.title} | ${row.status} | ${(row.reason || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ')} |`)
  fs.writeFileSync(path.join(output, 'ACCEPTANCE.md'), [
    '# HoodMagic 视频编辑实际 Electron 验收',
    '',
    `状态：${report.status}。运行身份：${report.buildIdentity.label}。`,
    `已执行自动断言：${report.automatedChecksStatus || 'Unrun'}；观测计数：${JSON.stringify(report.observationCounts || {})}。`,
    '',
    `HEAD：${report.sourceIdentity.head}；分支：${report.sourceIdentity.branch}。`,
    `证据目录：${output}`,
    `隔离 profile：${report.profile}`,
    '',
    '此脚本不 build、不 package。旧构建报告只能用于缺陷基线，不能证明并行修改的源码通过。',
    '使用 production Main/preload/renderer；只启用已有 ProviderChainTestTransport/localObjectStorage。',
    '所有 pointer/key 输入通过 Electron sendInputEvent；文字经 webContents.insertText。seek 使用真实 HTMLMediaElement。',
    '应用 zoom=1.25 与 devicePixelRatio 仅作记录，原生 Windows IME 和 OS 125% DPI 均 Unrun。',
    '',
    '| 编号 | 场景 | 状态 | 实际证据与限制 |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    `原生 IME：Unrun。原生 Windows DPI：Unrun。真实供应商：Unrun。`,
    `程序包：未更新。${report.error ? `运行问题：${report.error}` : ''}`,
    '',
    report.references.length
      ? '可选参考图对应：empty/annotating 对 R1，single/double 对 R2，saved-chat/saved-canvas 对 R3。'
      : '未提供参考图；本次截图仍可采集，参考图对照与人工视觉审查保持 Unrun。',
    '布局 Passed 必须有几何断言；截图存在不等于人工视觉审查通过。visualReview 中待审查项仍为 Unrun。',
    'initial-window-bounds.json 记录手动 setSurface 前的真实独立窗口尺寸；预期为 900×700，按父窗口所在 workArea 钳制。',
    'saved-* 截图前关闭真实 Select 下拉；Chat 素材输入使用主窗口 modal，不调用不支持 asset 的 openChatMediaWindow。',
    'provider-requests.ndjson 包含仅使用合成凭据的 native body；计数从 fixture setup 完成后开始。',
    '',
    '未覆盖或仅部分覆盖的具体范围：',
    ...coverageGaps.map(gap => `- ${gap.id}: ${gap.reason}`),
    '',
    '复测命令：node scripts/verify-video-edit-ui-repair.cjs',
    '旧包基线：node scripts/verify-video-edit-ui-repair.cjs --baseline-package',
    '',
  ].join('\n'))
}

async function run() {
  if (process.argv.includes('--help')) {
    console.log('Usage: node scripts/verify-video-edit-ui-repair.cjs [--reference-dir=PATH] [--baseline|--baseline-package] [--build-directory=PATH] [--text-only|--flow-only] [--native-description-typing] [--timeout-ms=N]')
    console.log('Reference images are optional, must stay within the repository, and are used only for separate manual comparison. This runner never builds or packages.')
    return
  }
  const references = readReferenceImages(root, argument('reference-dir'))
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  fs.mkdirSync(evidenceRoot, { recursive: true })
  fs.mkdirSync(temporaryRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, `run-${stamp}-`))
  const output = path.join(evidenceRoot, path.basename(temporary))
  fs.mkdirSync(output)
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile)
  const baselinePackage = process.argv.includes('--baseline-package')
  const baseline = baselinePackage || process.argv.includes('--baseline')
  const archive = path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
  const override = argument('build-directory')
  const buildDirectory = baselinePackage ? path.join(archive, 'out')
    : override ? path.resolve(override) : path.join(applicationRoot, 'out')
  if (override && !inside(path.join(root, 'tmp'), buildDirectory) && buildDirectory !== path.join(applicationRoot, 'out')) {
    throw Error('Alternate builds must stay inside workspace tmp/')
  }
  const buildIdentity = { label: baseline ? 'OLD BUILD BASELINE / 旧构建基线' : 'existing out / 待核验构建',
    buildDirectory, baseline, packaged: baselinePackage, entries: [] }
  const report = {
    status: 'Blocked', startedAt: new Date().toISOString(), output, profile, buildIdentity,
    sourceIdentity: { branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']),
      status: git(['status', '--short']), diffStat: git(['diff', '--stat']) },
    harnessIdentity: { runner: { file: __filename, sha256: digest(__filename) },
      applicationAudit: { file: path.join(applicationRoot, 'src/test-support/videoEditUiRepairApplicationAudit.cjs'),
        sha256: digest(path.join(applicationRoot, 'src/test-support/videoEditUiRepairApplicationAudit.cjs')) } },
    coverageGaps, references,
    matrix: matrix.map(row => ({ ...row, status: 'Unrun', reason: '实际 Electron 流程尚未执行' })),
    nativeIme: 'Unrun', nativeWindowsDpi: 'Unrun', realSupplier: 'Unrun',
  }
  const manifest = directory => {
    const rows = []
    const visit = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) visit(file)
        else if (/\.(js|cjs|css|html)$/.test(file)) rows.push({
          file: path.relative(directory, file), sha256: digest(file), bytes: fs.statSync(file).size,
          modifiedAt: fs.statSync(file).mtime.toISOString(),
        })
      }
    }
    visit(directory)
    return rows.sort((a, b) => a.file.localeCompare(b.file))
  }
  if (baselinePackage ? !fs.existsSync(archive) : !fs.existsSync(path.join(buildDirectory, 'main/index.js'))) {
    report.error = 'No existing production build. Harness does not build; wait for main to finish build.'
    report.matrix.forEach(row => { row.status = 'Blocked'; row.reason = report.error })
    writeReport(output, report)
    console.log(`VIDEO_EDIT_UI_REPAIR_BLOCKED ${output}`)
    process.exitCode = 2
    return
  }
  if (baselinePackage) {
    buildIdentity.archive = { file: archive, sha256: digest(archive), modifiedAt: fs.statSync(archive).mtime.toISOString() }
  } else {
    buildIdentity.entries = manifest(buildDirectory)
    const checkedSources = ['src/renderer/src/components/generation/VideoAdvancedEditor.tsx',
      'src/renderer/src/components/generation/VideoAnnotationMaterials.tsx',
      'src/renderer/src/components/generation/VideoAnnotationSessionInput.tsx',
      'src/renderer/src/components/generation/videoAnnotationInlineSelection.ts',
      'src/renderer/src/components/generation/videoAnnotationDescriptionController.ts',
      'src/renderer/src/components/generation/useVideoAnnotations.ts',
      'src/renderer/src/components/generation/video-annotation-editor.css',
      'src/renderer/src/views/generation/ChatVideoOperationComposer.tsx',
      'src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx',
      'src/main/media/windows/chatMediaWindowBounds.ts',
      'src/main/media/windows/ChatMediaWindowRuntime.ts',
      'src/main/media/windows/CanvasMediaWindowRuntime.ts'].filter(file => fs.existsSync(path.join(applicationRoot, file)))
    buildIdentity.checkedSources = checkedSources.map(file => ({
      file, sha256: digest(path.join(applicationRoot, file)), modifiedAt: fs.statSync(path.join(applicationRoot, file)).mtime.toISOString(),
    }))
    const newestSource = checkedSources.map(file => fs.statSync(path.join(applicationRoot, file)).mtimeMs)
    buildIdentity.sourceNewerThanMain = Math.max(...newestSource) > fs.statSync(path.join(buildDirectory, 'main/index.js')).mtimeMs
    if (buildIdentity.sourceNewerThanMain && !baseline) buildIdentity.label = 'existing out, source newer / 可能过期构建'
  }
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const media = {}
  // High contrast, nonuniform, animated fixtures. Distinct output bytes are
  // required by production materialization's source/output identity guard.
  for (const [name, size] of [['portrait', '540x960'], ['landscape', '960x540'], ['square', '640x640'], ['edited', '960x540']]) {
    const file = path.join(temporary, `${name}.mp4`)
    const encoded = cp.spawnSync(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', `testsrc2=size=${size}:rate=24:duration=5`, '-vf', name === 'edited' ? 'hflip' : 'null',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-n', file,
    ], { windowsHide: true, timeout: 30000, encoding: 'utf8' })
    if (encoded.status !== 0) throw Error(`ffmpeg ${name}: ${encoded.stderr}`)
    media[name] = { file, base64: fs.readFileSync(file).toString('base64'), sha256: digest(file), size }
  }
  const requestLog = path.join(output, 'provider-requests.ndjson')
  const taskPath = '/api/v3/contents/generations/tasks'
  const routes = []
  for (const [index, name] of ['portrait', 'landscape', 'square'].entries()) {
    const id = `fixture-source-${name}`
    routes.push({ host: 'ark.cn-beijing.volces.com', method: 'POST', path: taskPath, requestIndex: index + 1, json: { id } },
      { host: 'ark.cn-beijing.volces.com', method: 'GET', path: `${taskPath}/${id}`,
        json: { id, status: 'succeeded', model: 'doubao-seedance-2-5-260628',
          content: { video_url: `https://video-edit-ui-fixture.invalid/${name}.mp4` } } },
      { host: 'video-edit-ui-fixture.invalid', method: 'GET', path: `/${name}.mp4`, base64: media[name].base64, contentType: 'video/mp4' })
  }
  // Chat and Canvas each must dispatch exactly one request after explicit Generate.
  routes.push({ host: 'ark.cn-beijing.volces.com', method: 'POST', path: taskPath, json: { id: 'fixture-edit-result' } },
    { host: 'ark.cn-beijing.volces.com', method: 'GET', path: `${taskPath}/fixture-edit-result`,
      json: { id: 'fixture-edit-result', status: 'succeeded', model: 'doubao-seedance-2-5-260628',
        content: { video_url: 'https://video-edit-ui-fixture.invalid/edited.mp4' } } },
    { host: 'video-edit-ui-fixture.invalid', method: 'GET', path: '/edited.mp4', base64: media.edited.base64, contentType: 'video/mp4' })
  const fixturePath = path.join(temporary, 'transport.json')
  fs.writeFileSync(fixturePath, JSON.stringify({ localObjectStorage: true, captureNativeRequests: true, logPath: requestLog, routes }))
  const configFile = path.join(temporary, 'audit.json')
  fs.writeFileSync(configFile, JSON.stringify({
    root, applicationRoot: baselinePackage ? archive : applicationRoot, buildDirectory, profile, output,
    requestLog, media, report, matrix, baseline, textOnly: process.argv.includes('--text-only'),
    flowOnly: process.argv.includes('--flow-only'),
    nativeDescriptionTyping: process.argv.includes('--native-description-typing'),
  }))
  fs.writeFileSync(path.join(output, 'run-manifest.json'), JSON.stringify({
    ...report, media: Object.fromEntries(Object.entries(media).map(([name, value]) => [name, { file: value.file, sha256: value.sha256, size: value.size }])),
    command: process.argv, electron: req('electron'),
  }, null, 2))
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const child = cp.spawn(req('electron'), [
    path.join(applicationRoot, 'src/test-support/videoEditUiRepairApplicationAudit.cjs'), configFile,
    `--user-data-dir=${profile}`, '--provider-chain-test',
  ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const log = fs.createWriteStream(path.join(output, 'electron-process.log'))
  child.stdout.on('data', data => { log.write(data); process.stdout.write(data) })
  child.stderr.on('data', data => log.write(data))
  const timeoutMs = Math.max(30000, Number(argument('timeout-ms') || 600000))
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; child.kill() }, timeoutMs)
  const exit = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  clearTimeout(timer)
  await new Promise(resolve => log.end(resolve))
  const auditFile = path.join(output, 'application-result.json')
  if (fs.existsSync(auditFile)) Object.assign(report, JSON.parse(fs.readFileSync(auditFile, 'utf8')))
  else {
    report.status = 'Blocked'
    report.error = timedOut ? 'Electron audit timeout; inspect process log.' : `Electron exited ${exit} without a report.`
    report.matrix.forEach(row => { row.status = 'Blocked'; row.reason = report.error })
  }
  if (baselinePackage ? digest(archive) !== buildIdentity.archive.sha256
    : JSON.stringify(manifest(buildDirectory)) !== JSON.stringify(buildIdentity.entries)) {
    report.status = 'Blocked'
    report.error = 'Production build changed during audit; do not combine evidence from different builds.'
  }
  report.finishedAt = new Date().toISOString()
  writeReport(output, report)
  console.log(`VIDEO_EDIT_UI_REPAIR_${report.status.toUpperCase()} ${output}`)
  process.exitCode = report.status === 'Passed' ? 0 : report.status === 'Failed' ? 1 : 2
}
run().catch(error => { console.error(error); process.exitCode = 1 })
