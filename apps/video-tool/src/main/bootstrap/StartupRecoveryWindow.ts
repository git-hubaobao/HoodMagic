import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { StartupBackupRestore } from './StartupBackupRestore'

const CHANNEL = 'hoodmagic:startup-recovery:action'
const RESULT = 'hoodmagic:startup-recovery:result'
const ACTIONS = new Set(['retry', 'open-logs', 'export-diagnostics', 'restore-backup'])
const REASONS = new Set(['invalid_json', 'unsupported_version', 'invalid_v1_source', 'invalid_v1_backup', 'invalid_v2_source', 'invalid_v2_backup', 'invalid_v3_source', 'invalid_v4_source', 'credential_migration_failed', 'credential_hydration_failed', 'backup_source_mismatch', 'source_changed_during_migration'])

/** Never use raw error messages, stacks, paths, request payloads, or configuration in this DTO. */
export function startupRecoveryDiagnostics(error: unknown, version: string) {
  const reason = error && typeof error === 'object' && 'reason' in error && typeof error.reason === 'string' && REASONS.has(error.reason) ? error.reason : 'startup_initialization_failed'
  return {
    format: 'hoodmagic-startup-diagnostics-v1', createdAt: new Date().toISOString(),
    appVersion: version, platform: process.platform, architecture: process.arch,
    runtime: { electron: process.versions.electron ?? 'test', node: process.versions.node },
    stage: 'application_startup', reason,
    dataPolicy: 'No settings, credentials, prompt text, media, local paths, or raw error payloads are included.',
  }
}

export async function createStartupRecoveryWindow(options: { mainModuleDirectory: string; dataDirectory: string; error: unknown }): Promise<BrowserWindow> {
  const token = randomBytes(24).toString('hex')
  const nonce = randomBytes(16).toString('hex')
  const window = new BrowserWindow({
    width: 780, height: 590, minWidth: 540, minHeight: 470, show: false, title: 'HoodMagic · 启动恢复',
    backgroundColor: '#111510', autoHideMenuBar: true,
    webPreferences: { preload: join(options.mainModuleDirectory, '../preload/startupRecovery.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, additionalArguments: [`--hoodmagic-recovery-token=${token}`] },
  })
  window.removeMenu()
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  const restore = new StartupBackupRestore(options.dataDirectory)
  let busy = false
  const onAction = (event: Electron.IpcMainEvent, value: unknown) => {
    if (window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !value || typeof value !== 'object') return
    const request = value as { token?: unknown; id?: unknown; action?: unknown }
    if (request.token !== token || typeof request.id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/u.test(request.id) || typeof request.action !== 'string' || !ACTIONS.has(request.action)) return
    const answer = (ok: boolean, message: string) => { if (!window.isDestroyed()) window.webContents.send(RESULT, { id: request.id, ok, message }) }
    if (busy) { answer(false, '已有恢复操作正在进行，请保留当前窗口。'); return }
    busy = true
    const action = request.action
    void (async () => {
      if (action === 'retry') {
        await restore.recoverInterrupted()
        busy = false
        app.relaunch()
        app.quit()
        return
      }
      if (action === 'open-logs') {
        const directory = join(options.dataDirectory, 'diagnostics', 'logs')
        await mkdir(directory, { recursive: true })
        const error = await shell.openPath(directory)
        if (error) throw new Error('open_logs_failed')
        answer(true, '已打开本机日志目录。日志可能包含创作信息，请勿直接公开分享。')
      } else if (action === 'export-diagnostics') {
        const destination = await dialog.showSaveDialog(window, { title: '导出脱敏启动诊断', defaultPath: 'HoodMagic-startup-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
        if (destination.canceled || !destination.filePath) { answer(true, '已取消导出。'); return }
        await writeFile(destination.filePath, JSON.stringify(startupRecoveryDiagnostics(options.error, app.getVersion()), null, 2), { encoding: 'utf8', mode: 0o600 })
        answer(true, '诊断已导出，不含密钥、提示词、媒体文件或本机路径。')
      } else {
        const selected = await dialog.showOpenDialog(window, { title: '选择经过验证的 HoodMagic 备份', properties: ['openFile'], filters: [{ name: 'HoodMagic backup', extensions: ['json', 'sqlite', 'db'] }] })
        const source = selected.filePaths[0]
        if (selected.canceled || !source) { answer(true, '已取消恢复。'); return }
        const inspection = await restore.inspect(source)
        const confirmation = await dialog.showMessageBox(window, {
          type: 'warning', title: '恢复 HoodMagic 备份', defaultId: 0, cancelId: 0, buttons: ['取消', '备份当前数据并恢复'],
          message: inspection.kind === 'data' ? '将恢复工作区索引与设置。' : '将恢复生成任务数据库。',
          detail: `备份已通过结构与完整性检查。当前数据会先独立备份，恢复中断时可回滚；不会清空素材，也不会自动提交生成任务。\n\n此操作只替换所选类型的数据，其他数据文件保持不变。请使用来自同一工作区、相互匹配的备份。\nSHA-256: ${inspection.sha256}`,
        })
        if (confirmation.response !== 1) { answer(true, '已取消恢复，当前数据未改变。'); return }
        await restore.recoverInterrupted()
        await restore.restore(source, inspection)
        answer(true, '备份已恢复，原数据已另外保留。点击“重新启动”重新检查。')
      }
    })().catch(() => {
      answer(false, '操作未完成。未验证的备份不会替换现有数据；已有恢复副本将保留。请导出诊断并检查本机日志。')
    }).finally(() => { busy = false })
  }
  ipcMain.on(CHANNEL, onAction)
  window.on('close', (event) => { if (busy) event.preventDefault() })
  window.on('closed', () => ipcMain.removeListener(CHANNEL, onAction))
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'"><title>HoodMagic · 启动恢复</title><style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#111510;color:#edf4ea;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif}main{max-width:720px;margin:auto;padding:46px 44px}small{font-size:12px;letter-spacing:.15em;color:#a7b7a3}h1{font-size:29px;font-weight:600;margin:16px 0 12px;letter-spacing:-.03em}p{color:#bec8b9;margin:0 0 22px}.actions{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:28px 0}button{padding:14px 16px;border:1px solid #43533e;border-radius:10px;background:#1e281c;color:inherit;text-align:left;font:inherit;cursor:pointer}button:first-child{background:#286737;border-color:#3d884d}button:hover{filter:brightness(1.15)}button:focus-visible{outline:3px solid #87d397;outline-offset:3px}button:disabled{opacity:.5;cursor:wait}output{display:block;min-height:54px;color:#d1dacd;font-size:13px}.note{font-size:12px;color:#94a58e;border-top:1px solid #303d2c;padding-top:18px}@media(max-width:560px){main{padding:30px 24px}.actions{grid-template-columns:1fr}}</style></head><body><main><small>HOODMAGIC / RECOVERY</small><h1>启动需要处理一项问题</h1><p>工作区尚未通过启动检查。创作界面暂未打开，原数据没有被重置，也不会自动提交新的生成任务。</p><div class="actions"><button type="button" data-recovery-action="retry">重新启动</button><button type="button" data-recovery-action="export-diagnostics">导出脱敏诊断</button><button type="button" data-recovery-action="open-logs">打开本机日志</button><button type="button" data-recovery-action="restore-backup">恢复已验证的备份</button></div><output id="recovery-status" role="status" aria-live="polite"></output><p class="note">此窗口仅提供恢复操作，不能访问模型密钥、执行工作流或发送生成请求。恢复前会另存当前数据。</p></main></body></html>`
  try { await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`); window.show(); return window }
  catch (error) { if (!window.isDestroyed()) window.destroy(); throw error }
}
