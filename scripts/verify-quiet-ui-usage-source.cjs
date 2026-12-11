'use strict'
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), { createRequire } = require('node:module'), { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool'), req = createRequire(path.join(applicationRoot, 'package.json'))
const sourceFile = process.argv[2]
if (!sourceFile) throw Error('Pass the data.json of an already finished isolated visual test profile')
const source = path.resolve(sourceFile), relative = path.relative(path.join(root, 'tmp'), source)
if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw Error('Only isolated tmp data may seed this audit')
const temp = fs.mkdtempSync(path.join(root, 'tmp/quiet-ui/usage-source-')), profile = path.join(temp, 'profile'), output = fs.mkdtempSync(path.join(root, 'output/quiet-ui/usage-source-production-'))
fs.mkdirSync(path.join(profile, 'video-tool'), { recursive: true })
const data = JSON.parse(fs.readFileSync(source, 'utf8')), chat = data.workspaceItems.find(i => i.kind === 'chat')
if (!chat) throw Error('Seed profile needs a saved Chat workspace')
data.activeWorkspaceItem = { id: chat.id, kind: 'chat' }; data.settings.appearanceTheme = 'dark'; data.settings.interfaceLanguage = 'en'
const messageId = 'quiet-usage-target-03'
data.tasks = Array.from({ length: 12 }, (_, i) => { const at = new Date(Date.now() - (12 - i) * 1000).toISOString(); return { id: i === 3 ? messageId : 'quiet-usage-other-' + i, conversationId: chat.id, provider: 'volcengine', status: 'failed', model: 'doubao-seedance-2-0-260128', prompt: 'Offline saved history ' + i + ': source navigation visual regression. No provider call.', error: { code: 'OFFLINE_FIXTURE', message: 'Offline validation history; no generation request.' }, createdAt: at, updatedAt: at } })
data.imageTasks = []; data.usageRecords = []
fs.writeFileSync(path.join(profile, 'video-tool/data.json'), JSON.stringify(data))
const attemptId = 'usage-' + createHash('sha256').update(JSON.stringify(['legacy-video', messageId])).digest('hex')
const config = { root, applicationRoot, profile, output, messageId, attemptId }, configFile = path.join(temp, 'config.json'); fs.writeFileSync(configFile, JSON.stringify(config))
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
const child = cp.spawn(req('electron'), [path.join(applicationRoot, 'src/test-support/quietUiUsageSourceAudit.cjs'), configFile, '--user-data-dir=' + profile], { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const fd = fs.openSync(path.join(output, 'process.log'), 'w'); child.stdout.on('data', b => fs.writeSync(fd, b)); child.stderr.on('data', b => fs.writeSync(fd, b)); child.on('error', e => { throw e }); child.on('close', code => { fs.closeSync(fd); console.log('USAGE_SOURCE_' + (code === 0 ? 'PASSED' : 'FAILED') + ' ' + output); process.exitCode = code || 0 })
