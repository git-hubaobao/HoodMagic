import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: {}, BrowserWindow: class {}, dialog: {}, ipcMain: {}, shell: {} }))
import { startupRecoveryDiagnostics } from './StartupRecoveryWindow'
import { createWorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'

describe('restricted startup recovery surface', () => {
  it('exports only allowlisted diagnostic metadata, even for malicious error payloads', () => {
    const error = Object.assign(new Error('secret-url:https://private.invalid/key?api_key=do-not-export'), { reason: 'invalid_json', apiKey: 'private', dataPath: 'C:/private/project', prompt: 'private prompt' })
    const dto = startupRecoveryDiagnostics(error, 'test-version')
    expect(dto.reason).toBe('invalid_json')
    expect(JSON.stringify(dto)).not.toMatch(/private|do-not-export|secret-url/)
    expect(startupRecoveryDiagnostics({ reason: 'arbitrary-secret-reason' }, 'test').reason).toBe('startup_initialization_failed')
  })
  it('cannot use normal generation IPC and has no normal API bridge in its preload', () => {
    const frame = { url: 'data:text/html;charset=utf-8,recovery', parent: null }
    const policy = createWorkflowRuntimeSenderTrustPolicy({ packagedRendererPath: '/app/renderer/index.html', isApplicationWebContents: () => true })
    expect(policy({ sender: { id: 1, mainFrame: frame }, senderFrame: frame })).toBe(false)
    const preload = readFileSync(new URL('../../preload/startupRecovery.ts', import.meta.url), 'utf8')
    expect(preload).not.toContain('contextBridge')
    expect(preload).not.toContain('ipcRenderer.invoke')
    expect(preload).not.toContain('createVideoTask')
    const source = readFileSync(new URL('./StartupRecoveryWindow.ts', import.meta.url), 'utf8')
    expect(source).toContain("event.senderFrame !== window.webContents.mainFrame")
    expect(source).toContain('request.token !== token')
    expect(source).toContain("script-src 'none'")
  })
})
