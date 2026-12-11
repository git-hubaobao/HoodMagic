import { ipcRenderer } from 'electron'

// Deliberately does not import or expose the normal videoTool bridge.
const token = process.argv.find((value) => value.startsWith('--hoodmagic-recovery-token='))?.split('=')[1]
const allowed = new Set(['retry', 'open-logs', 'export-diagnostics', 'restore-backup'])
let pending: string | undefined
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-recovery-action]')]
const setMessage = (message: string) => { const status = document.getElementById('recovery-status'); if (status) status.textContent = message }
const result = (_event: unknown, value: unknown) => {
  if (!value || typeof value !== 'object' || !('id' in value) || !('message' in value) || value.id !== pending || typeof value.message !== 'string') return
  pending = undefined
  buttons().forEach((button) => { button.disabled = false })
  setMessage(value.message)
}
ipcRenderer.on('hoodmagic:startup-recovery:result', result)
window.addEventListener('DOMContentLoaded', () => {
  buttons().forEach((button) => button.addEventListener('click', () => {
    const action = button.dataset.recoveryAction
    if (!token || pending || !action || !allowed.has(action)) return
    pending = crypto.randomUUID()
    buttons().forEach((entry) => { entry.disabled = true })
    setMessage('正在处理…')
    ipcRenderer.send('hoodmagic:startup-recovery:action', { token, id: pending, action })
  }))
  buttons()[0]?.focus()
})
window.addEventListener('unload', () => ipcRenderer.removeListener('hoodmagic:startup-recovery:result', result))
