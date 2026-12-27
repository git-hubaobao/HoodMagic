const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const base = process.cwd()
const fixture = path.resolve(__dirname, '../../../../../../../tmp/f-opencut')
if (path.dirname(base) !== fixture || !/^run-[a-z0-9]{6}$/i.test(path.basename(base))) throw Error('Expected isolated fixture')
const profile = path.join(base, 'profile')
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('crashDumps', path.join(profile, 'crashes'))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.enableSandbox()
app.whenReady().then(async () => {
  const s = session.fromPartition('persist:isolated-opencut')
  s.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  s.setPermissionCheckHandler(() => false)
  const origin = 'https://classic.invalid'
  const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; img-src blob: data:; media-src blob:; connect-src blob:;"
  const denied = []
  s.webRequest.onBeforeRequest((d, cb) => {
    const ok = [origin + '/', origin + '/classic.js'].includes(d.url) || d.url.startsWith('blob:' + origin + '/')
    if (!ok) denied.push(d.url)
    cb({ cancel: !ok })
  })
  s.protocol.handle('https', req => {
    if (req.url === origin + '/') return new Response('<!doctype html><script src="/classic.js"></script>',
      { headers: { 'content-type': 'text/html', 'content-security-policy': csp } })
    if (req.url === origin + '/classic.js') return new Response(fs.readFileSync('../classic.js'), { headers: { 'content-type': 'text/javascript' } })
    return new Response(null, { status: 403 })
  })
  const w = new BrowserWindow({ show: false, webPreferences: { session: s, sandbox: true, nodeIntegration: false,
    contextIsolation: true, backgroundThrottling: false } })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', e => e.preventDefault())
  w.webContents.on('console-message', (_, details) => console.error('browser', details.message?.slice(0, 290)))
  await w.loadURL(origin + '/')
  // Negative control: CSP blocks before the session allowlist or DNS is reached.
  const blocked = await w.webContents.executeJavaScript(`fetch('https://blocked.invalid/').then(() => false, () => true)`)
  const input = JSON.parse(fs.readFileSync('input.json', 'utf8'))
  const value = await w.webContents.executeJavaScript(`globalThis.probe(JSON.parse(${JSON.stringify(JSON.stringify(input))})).catch(e => ({ failure: String(e), stack: e?.stack }))`)
  if (value.failure) throw Error(value.failure + '\n' + value.stack)
  const { webm, mutedWebm, ...output } = value
  if (mutedWebm) fs.writeFileSync('muted.webm', Buffer.from(mutedWebm, 'base64'))
  if (webm) fs.writeFileSync('classic.webm', Buffer.from(webm, 'base64'))
  fs.writeFileSync(input.document ? 'edited.json' : 'cold.json', JSON.stringify({ ...output, blocked, denied }, null, 2))
  s.flushStorageData()
  w.destroy()
  app.quit()
}).catch(e => { console.error(e); app.exit(1) })
setTimeout(() => app.exit(2), 40000).unref()
