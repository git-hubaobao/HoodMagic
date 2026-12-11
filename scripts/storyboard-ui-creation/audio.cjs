'use strict'

// Invoked by the root's current-source isolated Electron runner. All UI actions
// go through the real driver. Renderer evaluation only observes or uses public
// Main-owned fixture/readback APIs; it never sets React state or dispatches DOM events.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const SYNTHETIC_VIDEO_A = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM1bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAD6AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAl90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAFAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAA+gAAAAAAABAAAAAAHXbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABgm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUJzdGJsAAAAunN0c2QAAAAAAAAAAQAAAKphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUABQABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBQsAV/+EAGGdCwBXZAUCmwEQAAAMABAAAAwAIPFi5IAEABWjLg8sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAB6wAAAesAAAAGHN0dHMAAAAAAAAAAQAAAAQAAEAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAQAAAABAAAAJHN0c3oAAAAAAAAAAAAAAAQAAAO0AAAACwAAAAwAAAALAAAAFHN0Y28AAAAAAAAAAQAAA2UAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAAD3m1kYXQAAAJxBgX//23cRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgxOjB4MTExIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MTAgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAATtliIQF/JigACCLJycnJycnJycnJycnJycnJycnJ111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111114AAAAAHQZo4C/gGRgAAAAhBmlQC3gGRgAAAAAdBmmAV8AyM'
const SYNTHETIC_VIDEO_B = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM1bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAD6AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAl90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAFAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAA+gAAAAAAABAAAAAAHXbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABgm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUJzdGJsAAAAunN0c2QAAAAAAAAAAQAAAKphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUABQABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBQsAV/+EAGGdCwBXZAUCmwEQAAAMABAAAAwAIPFi5IAEABWjLg8sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAB8QAAAfEAAAAGHN0dHMAAAAAAAAAAQAAAAQAAEAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAQAAAABAAAAJHN0c3oAAAAAAAAAAAAAAAQAAAPAAAAACwAAAAwAAAALAAAAFHN0Y28AAAAAAAAAAQAAA2UAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAAD6m1kYXQAAAJxBgX//23cRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgxOjB4MTExIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MTAgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAUdliIQF////BFFAAFNHxwABVsjgACFzJycnJycnJycnJycnJycnJycnJ111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111114AAAAAHQZo4C/gGRgAAAAhBmlQC3gGRgAAAAAdBmmAV8AyM'

// Third original is intentionally absent from seeded assets/nodes, so native
// upload must allocate its own source identity instead of content-deduplicating A.
const SYNTHETIC_VIDEO_C = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM1bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAD6AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAl90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAFAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAA+gAAAAAAABAAAAAAHXbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABgm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUJzdGJsAAAAunN0c2QAAAAAAAAAAQAAAKphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUABQABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBQsAV/+EAGGdCwBXZAUCmwEQAAAMABAAAAwAIPFi5IAEABWjLg8sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAB74AAAe+AAAAGHN0dHMAAAAAAAAAAQAAAAQAAEAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAQAAAABAAAAJHN0c3oAAAAAAAAAAAAAAAQAAAO9AAAACwAAAAwAAAALAAAAFHN0Y28AAAAAAAAAAQAAA2UAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAAD521kYXQAAAJxBgX//23cRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgxOjB4MTExIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MTAgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAURliIQF/EYoAAsJRwABc5jgACk9JycnJycnJycnJycnJycnJycnJ111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111114AAAAAHQZo4C/gGRgAAAAhBmlQC3gGRgAAAAAdBmmAV8AyM'

async function runAudioCases({ driver, config, report, wait, assert }) {
  const observe = driver.evaluate
  const until = wait || driver.wait
  const check = assert || ((value, message) => { if (!value) throw Error(message) })
  report.observations ||= []
  report.readbacks ||= []
  report.audio ||= { cases: [], pickerReceipts: [], coldReopen: { status: 'Unrun', reason: 'Root runner owns actual process restart.' } }
  const state = report.audio
  check(config.profile && config.temporary && config.output, 'Audio runner requires explicit isolated profile, temporary and output paths')
  check(report.runtime?.profile && path.resolve(report.runtime.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Connect the actual isolated Electron driver before invoking audio cases')
  driver.useWindow(report.runtime.windowId)
  state.runtimeBoundary = await driver.main(windowId => {
    const { app, BrowserWindow } = globalThis.__mediaInAppAudit.electron
    const window = BrowserWindow.fromId(windowId)
    if (!window || window.isDestroyed()) throw Error('The isolated App window is unavailable')
    return { profile: app.getPath('userData'), executable: process.execPath, appPath: app.getAppPath(), isPackaged: app.isPackaged, windowId }
  }, report.runtime.windowId)
  check(path.resolve(state.runtimeBoundary.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Live audio App profile no longer matches this isolated run')
  const temporary = path.join(config.temporary, 'audio')
  fs.mkdirSync(temporary, { recursive: true })
  const files = ['audio-original-a.mp4', 'audio-original-b.mp4', 'audio-original-c.mp4'].map((name, index) => {
    const file = path.join(temporary, name), bytes = Buffer.from([SYNTHETIC_VIDEO_A, SYNTHETIC_VIDEO_B, SYNTHETIC_VIDEO_C][index], 'base64')
    fs.writeFileSync(file, bytes, { flag: 'wx' })
    return { file, name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }
  })
  state.fixtures = files
  const reason = failure => String(failure?.stack || failure)
  const record = (id, ux, status, detail) => {
    const row = { id, ux, status, reason: typeof detail === 'string' ? detail : detail.reason || id,
      ...(typeof detail === 'string' ? {} : { detail }), evidenceClass: 'Current isolated Electron App; synthetic media; no real provider' }
    report.observations.push(row); state.cases.push(row)
    return row
  }
  const run = async (id, ux, action) => {
    try {
      const detail = await action()
      record(id, ux, 'Passed', detail || id)
      return true
    } catch (failure) {
      let capture, dom, cleanup
      try { capture = await driver.capture(`${id}-failure`) } catch { /* Preserve the original failure. */ }
      try {
        const snapshot = await observe(() => ({
          text: document.body.innerText,
          active: document.activeElement ? { tag: document.activeElement.tagName, className: document.activeElement.className, label: document.activeElement.getAttribute('aria-label') } : null,
          inputs: [...document.querySelectorAll('input,textarea,[contenteditable="true"]')].filter(element => element.getClientRects().length).map(element => ({
            tag: element.tagName, className: element.className, label: element.getAttribute('aria-label'), type: element.type,
            value: element.type === 'password' ? '[redacted]' : element.value ?? element.textContent,
          })),
          dialogs: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')].filter(element => element.getClientRects().length).map(element => ({ className: element.className, text: element.innerText, canvasOwned: element.closest('[data-canvas-composer-portal="true"]') !== null })),
          buttons: [...document.querySelectorAll('button,[role="menuitem"],[role="option"]')].filter(element => element.getClientRects().length).map(element => ({ className: element.className, text: element.textContent, label: element.getAttribute('aria-label'), disabled: Boolean(element.disabled) })),
        }))
        dom = path.join(config.output, `${id}-failure-dom.json`)
        fs.writeFileSync(dom, JSON.stringify(snapshot, null, 2), { flag: 'wx' })
      } catch { /* Do not replace a product/action failure with diagnostic failure. */ }
      try { cleanup = await cleanOwnedLayers(id) } catch (error) { cleanup = { failed: reason(error) } }
      record(id, ux, 'Failed', { reason: reason(failure), ...(capture ? { capture } : {}), ...(dom ? { dom } : {}), cleanup })
      if (config.failFast) throw failure
      return false
    }
  }
  const missing = (id, ux, why) => record(id, ux, 'Blocked', why)
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length), selector)
  const clickName = async (selector, expressions, { exact = false, index = 0 } = {}) => {
    const found = await until(() => observe((selector, expressions, exact, wanted) => {
      const eligible = [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && !element.disabled)
      const matches = eligible.map((element, index) => ({ element, index })).filter(({ element }) => {
        const names = [element.getAttribute('aria-label'), element.getAttribute('title'), element.textContent].filter(Boolean).map(value => value.trim())
        return names.some(name => expressions.some(expression => new RegExp(exact ? `^(?:${expression})$` : expression, 'iu').test(name)))
      })
      const match = matches[wanted]
      return match ? { index: match.index, name: match.element.getAttribute('aria-label') || match.element.textContent.trim() } : null
    }, selector, expressions, exact, index), `${selector}: ${expressions.join(' / ')}`)
    await driver.click(selector, undefined, found.index)
    return found.name
  }
  const clickMenu = names => clickName('[role="menu"] button,[role="listbox"] button,[role="option"],[role="menuitem"],[role="menuitemradio"]', names, { exact: true })
  const replaceText = async (selector, text) => {
    await driver.click(selector)
    await driver.key('A', ['control'])
    await driver.paste(text)
    await until(() => observe((selector, text) => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && !element.disabled)
      .some(element => (element.value ?? element.textContent) === text), selector, text), `Native text edit reached ${selector}`)
  }
  // Case failures retain their evidence/status, then release only this module's
  // observed dialogs through real controls so later independent App cases can run.
  const cleanOwnedLayers = async origin => {
    const steps = []
    for (let attempt = 0; attempt < 5; attempt++) {
      const layer = await observe(() => {
        const shown = selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length)
        if (shown('.canvas-audio-video-dialog')) return 'canvas-audio-video-dialog'
        if (shown('.chat-audio-reference-dialog')) return 'chat-audio-reference-dialog'
        if (shown('.settings-hub')) return 'settings-hub'
        return null
      })
      if (!layer) return { origin, steps, closed: true }
      if (layer === 'settings-hub' && await driver.find('.settings-provider-form .settings-form-actions button[type="button"]')) {
        await driver.click('.settings-provider-form .settings-form-actions button[type="button"]')
        steps.push('Actual cancel of this run\'s provider form')
      }
      const previewClose = layer === 'canvas-audio-video-dialog' && await driver.find('.canvas-audio-video-dialog button', ['关闭预览', 'Close preview'])
      if (previewClose) {
        await driver.click('.canvas-audio-video-dialog button', ['关闭预览', 'Close preview'])
        steps.push('Actual close of this run\'s original preview')
      } else {
        await driver.key('Escape')
        steps.push(`Native Escape: ${layer}`)
      }
    }
    check(!await visible('.canvas-audio-video-dialog,.chat-audio-reference-dialog,.settings-hub'), 'An owned audio/settings dialog remains after cleanup; preserve it as a blocker')
    return { origin, steps, closed: true }
  }
  const readChat = id => observe(id => window.videoTool.getChatAudioDraft(id), id)
  const readCanvas = id => observe(id => window.videoTool.getWorkflowForCanvasItem(id), id)
  const readback = (id, value) => { report.readbacks.push({ id, at: new Date().toISOString(), value }); return value }

  // Respond to the actual Chat Main native-picker request only in this run's
  // own process/window. This verifies the App/import chain, not OS picker keys.
  const withChatPicker = async (pickedFiles, action, { hold = false } = {}) => {
    const windowId = driver.getWindowId(), token = crypto.randomUUID()
    await driver.main((windowId, token, files, hold) => {
      const audit = globalThis.__mediaInAppAudit, { dialog, BrowserWindow } = audit.electron
      if (audit.storyboardAudioDialog) throw Error('An audio native picker fixture is already active')
      const original = dialog.showOpenDialog
      audit.storyboardAudioDialog = { token, original, consumed: 0, resolved: 0, windowId }
      dialog.showOpenDialog = function (...args) {
        const owner = args[0]?.webContents ? args[0] : BrowserWindow.getFocusedWindow()
        if (owner?.id !== windowId) return original.apply(dialog, args)
        const session = audit.storyboardAudioDialog
        if (!session || session.token !== token || session.consumed) return original.apply(dialog, args)
        session.consumed++
        if (hold) return new Promise(resolve => {
          session.release = selected => {
            if (session.resolved) return
            session.resolved++
            resolve({ canceled: selected.length === 0, filePaths: selected })
          }
        })
        session.resolved++
        return Promise.resolve({ canceled: files.length === 0, filePaths: files })
      }
    }, windowId, token, pickedFiles, hold)
    const invoked = () => until(() => driver.main(token => {
      const session = globalThis.__mediaInAppAudit.storyboardAudioDialog
      return session?.token === token && session.consumed ? { token, windowId: session.windowId, consumed: session.consumed, resolved: session.resolved } : null
    }, token), 'Chat actual native-picker invocation')
    const release = () => driver.main((token, files) => {
      const session = globalThis.__mediaInAppAudit.storyboardAudioDialog
      if (session?.token !== token || !session.release || !session.consumed || session.resolved) throw Error('No matching held native selection remains')
      session.release(files)
    }, token, pickedFiles)
    try {
      await action({ invoked, release })
      const receipt = await invoked()
      state.pickerReceipts.push({ ...receipt, transport: 'Actual App click + run-local Main dialog response', nativeWindowsPickerKeys: 'Unrun' })
      return receipt
    } finally {
      await driver.main(token => {
        const audit = globalThis.__mediaInAppAudit, session = audit.storyboardAudioDialog
        if (session?.token === token) {
          if (session.release && !session.resolved) session.release([])
          audit.electron.dialog.showOpenDialog = session.original
          delete audit.storyboardAudioDialog
        }
      }, token)
    }
  }

  // The trusted click opens Chromium's real file input. CDP answers that exact
  // chooser using its backend node, without assigning input.files or firing events.
  const withCanvasPicker = async (pickedFiles, action) => {
    const windowId = driver.getWindowId(), token = crypto.randomUUID()
    await driver.main(async (windowId, token, files) => {
      const audit = globalThis.__mediaInAppAudit, window = audit.electron.BrowserWindow.fromId(windowId)
      if (!window || window.isDestroyed()) throw Error('The isolated Canvas window closed')
      if (audit.storyboardAudioChooser) throw Error('An audio Chromium chooser fixture is already active')
      const debuggerClient = window.webContents.debugger, attachedHere = !debuggerClient.isAttached()
      if (attachedHere) debuggerClient.attach('1.3')
      const session = { token, windowId, attachedHere, consumed: 0, pending: false, error: undefined }
      const handler = (_event, method, parameters) => {
        if (method !== 'Page.fileChooserOpened' || session.pending || session.consumed) return
        session.pending = true
        if (!parameters.backendNodeId) { session.error = 'Chromium did not expose its real file chooser backend node'; return }
        debuggerClient.sendCommand('DOM.setFileInputFiles', { backendNodeId: parameters.backendNodeId, files }).then(() => {
          session.backendNodeId = parameters.backendNodeId; session.mode = parameters.mode; session.consumed++
        }, error => { session.error = String(error?.stack || error) })
      }
      audit.storyboardAudioChooser = { session, handler, debuggerClient }
      debuggerClient.on('message', handler)
      try {
        await debuggerClient.sendCommand('Page.enable')
        await debuggerClient.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
      } catch (error) {
        debuggerClient.removeListener('message', handler)
        if (attachedHere) debuggerClient.detach()
        delete audit.storyboardAudioChooser
        throw error
      }
    }, windowId, token, pickedFiles)
    try {
      await action()
      const receipt = await until(() => driver.main(token => {
        const session = globalThis.__mediaInAppAudit.storyboardAudioChooser?.session
        if (session?.token !== token) return null
        if (session.error) throw Error(session.error)
        return session.consumed ? { token, windowId: session.windowId, backendNodeId: session.backendNodeId, consumed: session.consumed, mode: session.mode } : null
      }, token), 'Canvas real Chromium file-input chooser response')
      state.pickerReceipts.push({ ...receipt, transport: 'Actual App click + CDP real file chooser response', nativeWindowsPickerKeys: 'Unrun' })
      return receipt
    } finally {
      await driver.main(async token => {
        const audit = globalThis.__mediaInAppAudit, fixture = audit.storyboardAudioChooser
        if (fixture?.session.token !== token) return
        try { await fixture.debuggerClient.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }) }
        finally {
          fixture.debuggerClient.removeListener('message', fixture.handler)
          if (fixture.session.attachedHere && fixture.debuggerClient.isAttached()) fixture.debuggerClient.detach()
          delete audit.storyboardAudioChooser
        }
      }, token)
    }
  }

  await until(() => observe(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'Audio: production App ready')
  const initialAppearance = await observe(() => ({ theme: document.documentElement.dataset.theme, language: document.documentElement.lang }))
  const suffix = crypto.randomUUID().slice(0, 8)
  let setup
  const seeded = await run('audio-isolated-fixture', [], async () => {
    setup = await observe(async (suffix, videoA, videoB) => {
      const api = window.videoTool, title = { chat: `Audio audit Chat ${suffix}`, canvas: `Audio audit Canvas ${suffix}` }
      await api.createWorkspaceItem({ kind: 'chat', title: title.chat })
      await api.createWorkspaceItem({ kind: 'canvas', title: title.canvas })
      const session = await api.getSessionState()
      const chat = session.workspaceItems.find(item => item.kind === 'chat' && item.title === title.chat)
      const canvas = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === title.canvas)
      if (!chat || !canvas) throw Error('Public workspace seeding did not return both isolated scopes')
      await api.setChatGenerationMode(chat.id, 'audio')
      const assets = []
      for (const [index, bytes] of [videoA, videoB].entries()) {
        const result = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video',
          name: `Audio audit ${index ? 'B' : 'A'} ${suffix}`, fileName: `audio-original-${index ? 'b' : 'a'}.mp4`,
          mimeType: 'video/mp4', bytes: Uint8Array.from(atob(bytes), character => character.charCodeAt(0)).buffer })
        if (!result.asset || result.cancelled) throw Error(`Public local asset seed failed: ${result.errorMessage || index}`)
        assets.push(result.asset)
      }
      const graph = await api.getWorkflowForCanvasItem(canvas.id), soundLabel = `Audio target ${suffix}`
      const result = await api.applyCanvasCommand({ commandId: `audio-seed-${suffix}`, workflowId: graph.id,
        expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
          { id: `audio-target-${suffix}`, type: 'audio_generation', position: { x: 480, y: 140 }, data: {
            label: soundLabel, labelMode: 'custom', prompt: '', providerId: '', model: '', audioIntent: 'speech',
          } },
          ...assets.map((asset, index) => ({ id: `audio-source-${suffix}-${index}`, type: 'video_asset',
            position: { x: 50, y: 50 + index * 300 }, data: { assetId: asset.id, assetUrl: asset.assetUrl,
              name: asset.name, status: asset.status, namespace: asset.namespace || 'hoodmagic' } })),
        ] }] })
      if (!result.ok) throw Error(`Canvas audio seed was rejected: ${JSON.stringify(result)}`)
      const saved = await api.getWorkflowForCanvasItem(canvas.id)
      const audioNode = saved.nodes.find(node => node.type === 'audio_generation' && node.data.label === soundLabel)
      if (!audioNode) throw Error('Saved Canvas lost the isolated audio node')
      const sourceNodeIds = assets.map(asset => saved.nodes.find(node => node.type === 'video_asset' && node.data.assetId === asset.id)?.id)
      if (sourceNodeIds.some(id => !id)) throw Error('Saved Canvas lost a synthetic video source')
      return { chat: { id: chat.id, title: chat.title }, canvas: { id: canvas.id, title: canvas.title }, assets,
        workflowId: saved.id, nodeId: audioNode.id, sourceNodeIds, initialGraph: saved }
    }, suffix, SYNTHETIC_VIDEO_A, SYNTHETIC_VIDEO_B)
    state.setup = setup
    check(setup.assets[0].id !== setup.assets[1].id, 'Different synthetic originals must not resolve to one asset identity')
    return { reason: 'Two independent workspaces and two distinct local video originals seeded via public Main APIs; no audio model or supplier call', workspaceIds: [setup.chat.id, setup.canvas.id] }
  })
  if (!seeded) {
    for (const id of ['UX-41', 'UX-42', 'UX-43', 'UX-44', 'UX-45', 'UX-46', 'UX-47']) missing(`audio-${id}-fixture-blocked`, [id], 'The isolated audio fixture did not finish; see audio-isolated-fixture.')
  }

  const activate = async scope => {
    driver.useWindow(report.runtime.windowId)
    const item = setup[scope]
    if (!await driver.find('.workspace-item-select', [item.title])) {
      // A public seed may not yet be present in the App's cached sidebar. Reload
      // only projects that persisted fixture; the subsequent navigation is real.
      await observe(id => window.videoTool.setActiveWorkspaceItem(id), item.id)
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
      await until(() => observe(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'Audio fixture sidebar reload')
    }
    await driver.click('.workspace-item-select', [item.title])
    await until(() => visible(scope === 'chat' ? '.chat-audio-composer-dock' : '.react-flow'), `${scope} audio workspace mounted`)
  }
  const audioModeNames = { speech: ['语音', 'Speech'], music: ['音乐', 'Music'], video_to_sound: ['视频生音效', 'Video.to.(?:sound|audio)'], text_to_sound: ['文生音效', 'Text.to.sound'] }
  const chooseChatMode = async mode => {
    if (await visible(`[data-audio-editor-mode="${mode}"]`)) return
    await clickName('.chat-audio-toolbar button', Object.values(audioModeNames).flat(), { exact: true })
    const dataOption = `.select-menu-option[data-value="${mode}"]`
    if (await visible(dataOption)) await driver.click(dataOption)
    else await clickMenu(audioModeNames[mode])
    if (await visible('[role="listbox"]')) await driver.key('Escape')
    await until(() => visible(`[data-audio-editor-mode="${mode}"]`), `Chat switched to ${mode}`)
  }
  const closeDialog = async (selector, { waitForLoading = true } = {}) => {
    await until(() => visible(selector), 'Owned dialog is mounted before closing')
    if (waitForLoading) await until(() => observe(selector => {
      const dialog = document.querySelector(selector)
      return dialog && !dialog.querySelector('[aria-busy="true"]')
    }, selector), 'Owned dialog content finished its initial loading layout')
    await driver.paint()
    await clickName(`${selector} button`, ['关闭', 'Close', '取消', 'Cancel', '完成选择', 'Done'], { exact: true })
    await until(async () => !await visible(selector), `${selector} closed`)
  }
  const chatMenu = async kind => {
    await driver.click('.chat-audio-toolbar button', ['添加视频', 'Add video', '替换视频', 'Replace video'])
    await clickMenu(kind === 'upload' ? ['上传本地视频', 'Upload local video'] : ['从素材库选择', 'Choose from library'])
  }
  const waitChatReference = async predicate => until(async () => {
    const saved = await readChat(setup.chat.id)
    return predicate(saved) ? saved : null
  }, 'Main saved exact Chat video reference')
  let chatReady = false, chatFirst
  if (seeded) chatReady = await run('audio-chat-no-model-menu', ['UX-41', 'UX-46', 'UX-47'], async () => {
    await activate('chat')
    await chooseChatMode('video_to_sound')
    await until(() => driver.find('.chat-audio-toolbar button', ['添加视频', 'Add video']), 'Enabled Chat Add video without a selected model')
    const draft = await waitChatReference(value => value.draft.mode === 'video_to_sound')
    check(draft.draft.video_to_sound.modelConfigId === null, 'First video-to-sound mode entry silently selected a model')
    const ui = await observe(() => ({
      footer: document.querySelector('.chat-audio-status-area')?.innerText || '',
      model: [...document.querySelectorAll('.chat-audio-toolbar button')].map(button => button.textContent.trim()).filter(text => /模型|model/iu.test(text)),
      submit: [...document.querySelectorAll('.chat-audio-composer-dock .media-composer__send[data-action="run"]')].filter(button => button.getClientRects().length).map(button => ({ disabled: button.disabled, label: button.getAttribute('aria-label') })),
    }))
    check(!/尚未配置|没有适用于此模式的音频模型|没有可用的音频|No ready model for this mode|No (?:audio )?model|Configure.*audio model/iu.test(ui.footer), 'Redundant no-model paragraph remains below Chat')
    check(ui.model.some(text => /选择(?:音频)?模型|暂无可用模型|Choose (?:an audio )?model|No available models/iu.test(text)), 'Model selection has no explicit empty state')
    check(ui.submit.length === 1 && ui.submit.every(button => button.disabled && ['生成音频', 'Generate audio'].includes(button.label)), 'Unconfigured audio generation is enabled or missing its actual submit control')
    await driver.click('.chat-audio-toolbar button', ['添加视频', 'Add video'])
    const menus = await observe(() => [...document.querySelectorAll('[role="menu"]')].filter(element => element.getClientRects().length).map(element => element.innerText))
    check(menus.some(text => /上传本地视频|Upload local video/u.test(text) && /从素材库选择|Choose from library/u.test(text)), 'Chat Add video has no complete two-action menu')
    await driver.key('Escape')
    return { reason: 'Real mode switch, enabled two-action material menu, no auto-selected model, disabled Generate and non-redundant footer', ui, capture: await driver.capture('audio-chat-unselected-menu') }
  })
  if (chatReady) await run('audio-chat-upload-draft-preview', ['UX-41', 'UX-42'], async () => {
    await withChatPicker([files[0].file], () => chatMenu('upload'))
    chatFirst = await waitChatReference(value => value.draft.video_to_sound.references.length === 1)
    check(chatFirst.draft.video_to_sound.modelConfigId === null, 'Import selected an audio model')
    const selected = chatFirst.draft.video_to_sound.references[0]
    const preview = await observe(selection => window.videoTool.previewWorkbenchLibrary(selection.entryId, selection.placementId), selected)
    check(preview.entry.id === selected.entryId && preview.entry.revision === selected.expectedRevision && preview.kind === 'video', 'Chat imported a different placement, revision or media type')
    check(preview.entry.source.kind === 'managed_file' && preview.entry.source.fileId.startsWith(files[0].sha256), 'Chat native import did not return the selected original hash')
    const thumbnail = await until(() => observe(() => {
      const image = document.querySelector('.chat-audio-reference-open img')
      if (image?.complete && image.naturalWidth) return { kind: 'decoded-thumbnail', width: image.naturalWidth, height: image.naturalHeight }
      const video = document.querySelector('.chat-audio-reference-open video')
      return video && video.videoWidth === 320 && video.readyState >= 2 ? { kind: 'decoded-first-frame', width: video.videoWidth, height: video.videoHeight } : null
    }), 'Chat decoded thumbnail or real first video frame')
    await replaceText('[data-audio-editor-mode="video_to_sound"] textarea', 'Footsteps on a quiet street. ')
    await driver.type('A')
    await driver.paste(' 雨声草稿')
    const saved = await waitChatReference(value => value.draft.video_to_sound.prompt === 'Footsteps on a quiet street. A 雨声草稿')
    check(saved.draft.video_to_sound.references.length === 1, 'Typing changed the Chat input original')
    await driver.click('.chat-audio-reference-open')
    const metadata = await until(() => observe(() => { const video = document.querySelector('.chat-audio-original-preview'); return video && Number.isFinite(video.duration) && video.videoWidth ? { duration: video.duration, width: video.videoWidth, height: video.videoHeight } : null }), 'Chat original video preview metadata')
    check(metadata.width === 320 && Math.abs(metadata.duration - 4) < 0.15, 'Chat preview did not play the actual four-second original')
    const capture = await driver.capture('audio-chat-original-preview')
    await closeDialog('.chat-audio-reference-preview')
    readback('audio-chat-original-draft', saved)
    return { reason: 'Real native-upload entry bound its exact Main receipt; decoded thumbnail/first frame, duration, editable prompt and original preview verified', selected, thumbnail, metadata, capture }
  })
  if (chatReady && chatFirst) await run('audio-chat-replacement-cancel-library-remove', ['UX-42', 'UX-44'], async () => {
    const before = await readChat(setup.chat.id)
    await withChatPicker([], () => chatMenu('upload'))
    await until(async () => !await visible('.chat-audio-reference-dialog'), 'Cancelled Chat native selection closed')
    check(JSON.stringify((await readChat(setup.chat.id)).draft.video_to_sound.references) === JSON.stringify(before.draft.video_to_sound.references), 'Cancelled Chat replacement changed the previous original')
    await chatMenu('library')
    await closeDialog('.chat-audio-reference-dialog')
    check(JSON.stringify((await readChat(setup.chat.id)).draft.video_to_sound.references) === JSON.stringify(before.draft.video_to_sound.references), 'Closing the library replaced the previous original')
    await chatMenu('library')
    await replaceText('.chat-audio-picker-search input', setup.assets[1].name)
    await clickName('.chat-audio-reference-choice', [setup.assets[1].name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')])
    const replacement = await waitChatReference(value => value.draft.video_to_sound.references.length === 1 && value.draft.video_to_sound.references[0].entryId !== before.draft.video_to_sound.references[0].entryId)
    const selected = replacement.draft.video_to_sound.references[0]
    const preview = await observe(selection => window.videoTool.previewWorkbenchLibrary(selection.entryId, selection.placementId), selected)
    check(preview.kind === 'video' && preview.entry.title === setup.assets[1].name, 'Chat library replacement chose a different original')
    await clickName('.chat-audio-reference-chip > .icon-button', ['移除', 'Remove'])
    await waitChatReference(value => value.draft.video_to_sound.references.length === 0)
    const retained = await observe(selection => window.videoTool.previewWorkbenchLibrary(selection.entryId, selection.placementId), selected)
    check(retained.entry.id === selected.entryId && retained.entry.availability === 'available', 'Remove reference deleted the local original')
    await chatMenu('library')
    await replaceText('.chat-audio-picker-search input', setup.assets[1].name)
    await clickName('.chat-audio-reference-choice', [setup.assets[1].name])
    const restored = await waitChatReference(value => value.draft.video_to_sound.references.length === 1)
    state.expectedChat = restored
    readback('audio-chat-library-replacement', restored)
    return { reason: 'Native cancel and library close retained the old input; actual library replacement and removal affected only this Chat reference', selected, capture: await driver.capture('audio-chat-library-replaced') }
  })
  if (chatReady) await run('audio-chat-mode-retention-main-required-model', ['UX-41', 'UX-45', 'UX-47'], async () => {
    const before = await readChat(setup.chat.id)
    for (const mode of ['speech', 'music', 'text_to_sound']) {
      await chooseChatMode(mode)
      const value = await waitChatReference(record => record.draft.mode === mode)
      check(value.draft[mode].modelConfigId === null, `${mode} silently selected its first available model`)
      check(!await visible('.chat-audio-toolbar button[aria-label="添加视频"],.chat-audio-toolbar button[aria-label="Add video"]'), `${mode} inherited the unconfigured video draft policy`)
    }
    await chooseChatMode('video_to_sound')
    const returned = await waitChatReference(record => record.draft.mode === 'video_to_sound')
    check(JSON.stringify(returned.draft.video_to_sound) === JSON.stringify(before.draft.video_to_sound), 'Mode round trip lost the video prompt or reference draft')
    check(returned.draft.video_to_sound.modelConfigId === null, 'No-model precondition changed; refusing to invoke submit')
    const result = await observe(async ({ id, revision, commandId }) => {
      const api = window.videoTool, before = await api.listChatAudioMessages({ workspaceItemId: id })
      try { await api.submitChatAudio({ workspaceItemId: id, expectedDraftRevision: revision, commandId }); return { rejected: false } }
      catch (error) { return { rejected: true, error: String(error?.message || error), before: before.total,
        after: (await api.listChatAudioMessages({ workspaceItemId: id })).total } }
    }, { id: setup.chat.id, revision: returned.revision, commandId: `audio-no-model-${suffix}` })
    check(result.rejected && /chat_audio_model_required|model|模型/iu.test(result.error) && result.before === result.after, 'Main did not reject unconfigured audio before generating a message')
    state.expectedChat = await readChat(setup.chat.id)
    return { reason: 'Real speech/music/text-to-sound mode round trip preserved independent drafts; public Main submit refused the confirmed model-less draft without a new message', result }
  })
  if (chatReady && chatFirst) await run('audio-chat-late-picker-workspace-mode-ownership', ['UX-44'], async () => {
    await activate('chat')
    await chooseChatMode('video_to_sound')
    const before = await readChat(setup.chat.id), canvasBefore = await readCanvas(setup.canvas.id)
    const previousBatches = await observe(async () => (await window.videoTool.listWorkbenchImports()).map(batch => batch.id))
    const lateName = `audio-late-receipt-${suffix}.mp4`, lateFile = path.join(temporary, lateName)
    fs.copyFileSync(files[0].file, lateFile, fs.constants.COPYFILE_EXCL)
    let receipt
    await withChatPicker([lateFile], async ({ invoked, release }) => {
      await chatMenu('upload')
      await invoked()
      await closeDialog('.chat-audio-reference-dialog', { waitForLoading: false })
      await chooseChatMode('music')
      await waitChatReference(value => value.draft.mode === 'music')
      await activate('canvas')
      await release()
      receipt = await until(() => observe(async ({ before, name }) => {
        const batches = await window.videoTool.listWorkbenchImports()
        const matches = batches.filter(batch => !before.includes(batch.id) && batch.items.some(item => item.name === name))
        if (matches.length > 1) throw Error('The late native-picker fixture produced ambiguous import batches')
        const own = matches[0]
        return own && own.state !== 'running' ? own : null
      }, { before: previousBatches, name: lateName }), 'Exact late native-picker batch reached a terminal receipt')
      check(receipt.state === 'completed' && receipt.items.length === 1 && receipt.items[0].state === 'succeeded', 'Late-ownership case requires a successful real import receipt')
    }, { hold: true })
    const returned = await readChat(setup.chat.id), canvasAfter = await readCanvas(setup.canvas.id)
    check(returned.draft.mode === 'music', 'Late material receipt changed the active Chat mode')
    check(JSON.stringify(returned.draft.video_to_sound) === JSON.stringify(before.draft.video_to_sound) &&
      JSON.stringify(returned.draft.music) === JSON.stringify(before.draft.music), 'Late native material receipt overwrote a different Chat mode draft')
    check(JSON.stringify(canvasAfter.nodes) === JSON.stringify(canvasBefore.nodes) && JSON.stringify(canvasAfter.edges) === JSON.stringify(canvasBefore.edges), 'Late Chat import changed the active Canvas graph')
    await activate('chat')
    await chooseChatMode('video_to_sound')
    const restored = await waitChatReference(value => value.draft.mode === 'video_to_sound')
    check(JSON.stringify(restored.draft.video_to_sound) === JSON.stringify(before.draft.video_to_sound), 'Returning to the originating mode adopted an expired picker receipt')
    state.expectedChat = restored
    return { reason: 'Real upload clicked, then modal closed and mode/workspace switched before a successful Main import receipt; neither mode nor active Canvas adopted the expired selection', batch: receipt, capture: await driver.capture('audio-chat-late-receipt-preserved') }
  })

  const composer = seeded ? `.canvas-node-composer[data-node-id="${setup.nodeId}"]` : '.canvas-node-composer'
  const openCanvas = async () => {
    await activate('canvas')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await driver.click(`.react-flow__node[data-id="${setup.nodeId}"] .workflow-node-audio-generator`)
    await until(() => visible(composer), 'Actual audio node click opened its own composer')
  }
  const canvasMenu = async kind => {
    await driver.click(`${composer} .canvas-composer-audio-video-add button`)
    await clickMenu(kind === 'upload' ? ['上传本地视频', 'Upload local video'] : kind === 'canvas' ? ['从画板选择', 'Choose from Canvas'] : ['从素材库选择', 'Choose from library'])
  }
  const waitCanvas = async predicate => until(async () => {
    const graph = await readCanvas(setup.canvas.id)
    return predicate(graph) ? graph : null
  }, 'Main saved exact Canvas audio graph')
  const inputs = graph => graph.edges.filter(edge => edge.targetNodeId === setup.nodeId && edge.sourceHandle !== 'text')
  const fixedVideo = graph => {
    const target = graph.nodes.find(node => node.id === setup.nodeId), references = inputs(graph)
    check(target?.type === 'audio_generation' && target.data.audioIntent === 'video_to_sound', 'Audio target identity or mode was converted')
    check(!target.data.modelConfigId, 'A video material silently selected an audio model')
    check(references.length === 1, 'Canvas audio requires one non-text reference')
    const edge = references[0], source = graph.nodes.find(node => node.id === edge.sourceNodeId)
    check(edge.sourceHandle === 'video' && edge.targetHandle === 'referenceVideos' && edge.binding?.mode === 'asset', 'Audio input is not a fixed video asset edge')
    check(source?.type === 'video_asset' && edge.binding.sourceNodeId === source.id && edge.binding.assetId === source.data.assetId && source.id !== setup.nodeId, 'Fixed video binding does not identify its real source node')
    return { target, edge, source }
  }
  const clickCanvasBlank = async () => {
    const point = await observe(() => {
      const pane = document.querySelector('.react-flow__pane')
      if (!pane) return null
      const r = pane.getBoundingClientRect()
      for (const ry of [0.1, 0.9, 0.2, 0.8, 0.5]) for (const rx of [0.1, 0.9, 0.2, 0.8, 0.5]) {
        const x = r.x + r.width * rx, y = r.y + r.height * ry
        const hit = document.elementFromPoint(x, y)
        if (hit === pane) return { x, y }
      }
      return null
    })
    check(point, 'No visible blank Canvas point is available for trusted shortcut focus')
    await driver.point(point.x, point.y)
  }
  let canvasReady = false, canvasUploadReady = false, canvasUploaded
  if (seeded) canvasReady = await run('audio-canvas-no-model-menu', ['UX-41', 'UX-47'], async () => {
    await openCanvas()
    await driver.click(`${composer} button.audio-mode-control,${composer} .audio-mode-control button`)
    if (await visible('.select-menu-option[data-value="video_to_sound"]')) await driver.click('.select-menu-option[data-value="video_to_sound"]')
    else await clickMenu(audioModeNames.video_to_sound)
    if (await visible('[role="listbox"]')) await driver.key('Escape')
    await until(() => visible(`${composer}[data-audio-intent="video_to_sound"]`), 'Canvas video-to-sound editor mode')
    const graph = await waitCanvas(value => value.nodes.find(node => node.id === setup.nodeId)?.data.audioIntent === 'video_to_sound')
    check(!graph.nodes.find(node => node.id === setup.nodeId).data.modelConfigId, 'First Canvas mode switch selected a model')
    check(inputs(graph).length === 0, 'Canvas mode switch fabricated a material')
    await until(() => driver.find(`${composer} .canvas-composer-audio-video-add button`), 'Enabled Canvas Add video without model')
    await driver.click(`${composer} .canvas-composer-audio-video-add button`)
    const menu = await observe(() => [...document.querySelectorAll('[role="menu"]')].filter(element => element.getClientRects().length).map(element => element.innerText).join('\n'))
    check(/上传本地视频|Upload local video/u.test(menu) && /从素材库选择|Choose from library/u.test(menu) && /从画板选择|Choose from Canvas/u.test(menu), 'Canvas material menu is incomplete')
    await driver.key('Escape')
    return { reason: 'Actual audio-card mode switch left its model unselected and exposed upload/library/Canvas material actions', capture: await driver.capture('audio-canvas-no-model') }
  })
  if (canvasReady) canvasUploadReady = await run('audio-canvas-upload-fixed-source-preview', ['UX-41', 'UX-42', 'UX-44'], async () => {
    const before = await readCanvas(setup.canvas.id)
    // A/B are deliberately already on the Canvas. C is a new original; using
    // A here would correctly reuse its existing source after content dedupe.
    await withCanvasPicker([files[2].file], () => canvasMenu('upload'))
    canvasUploaded = await waitCanvas(graph => inputs(graph).length === 1)
    const selected = fixedVideo(canvasUploaded)
    readback('audio-canvas-upload-main-receipt', canvasUploaded)
    check(canvasUploaded.nodes.length === before.nodes.length + 1 && !before.nodes.some(node => node.id === selected.source.id), 'Upload did not add its video source in the same graph command')
    check(!setup.assets.some(asset => asset.id === selected.edge.binding.assetId), 'The unseeded C original deduplicated to a pre-existing A/B asset')
    const receipt = (canvasUploaded.appliedCanvasCommands || []).find(command =>
      command.graphRevision > before.revision && command.changedNodeIds.includes(selected.source.id) && command.changedEdgeIds.includes(selected.edge.id) &&
      command.nodeIdentityAssignments.some(assignment => assignment.permanentNodeId === selected.source.id))
    check(receipt?.commandId.startsWith('canvas-pick:'), 'Main did not acknowledge new source identity and fixed input edge in the same audio selection command')
    await until(async () => !await visible('.canvas-audio-video-dialog'), 'Canvas upload picker closed after commit')
    await driver.click(`${composer} .composer-material__preview`)
    const metadata = await until(() => observe(() => { const video = document.querySelector('.canvas-audio-video-original'); return video && Number.isFinite(video.duration) && video.videoWidth ? { duration: video.duration, width: video.videoWidth, height: video.videoHeight } : null }), 'Canvas original video preview metadata')
    check(metadata.width === 320 && Math.abs(metadata.duration - 4) < 0.15, 'Canvas preview does not match the synthetic original')
    const playTarget = await until(() => observe(() => {
      const video = document.querySelector('.canvas-audio-video-original')
      if (!video?.controls) return null
      const rect = video.getBoundingClientRect(), point = { x: rect.left + 24, y: rect.bottom - 48 }
      return document.elementFromPoint(point.x, point.y) === video ? { ...point, rect: rect.toJSON() } : null
    }), 'Actual original video native control hit target')
    await driver.point(playTarget.x, playTarget.y)
    const playback = await until(() => observe(() => {
      const video = document.querySelector('.canvas-audio-video-original')
      if (video?.error) throw Error('Original video playback failed: ' + video.error.code)
      return video && !video.paused && video.readyState >= 2 && video.currentTime > 0.2
        ? { currentTime: video.currentTime, duration: video.duration, readyState: video.readyState, currentSrc: video.currentSrc } : null
    }), 'Native original video play advances decoded frames')
    await driver.point(playTarget.x, playTarget.y)
    await until(() => observe(() => document.querySelector('.canvas-audio-video-original')?.paused), 'Native original video pause')
    report.readbacks.push({ id: 'audio-canvas-native-original-playback', playTarget, playback })
    const capture = await driver.capture('audio-canvas-original-preview')
    await clickName('.canvas-audio-video-dialog button', ['关闭预览', 'Close preview'], { exact: true })
    await until(async () => !await visible('.canvas-audio-video-dialog'), 'Canvas original preview closed')
    check(await visible(composer), 'Closing the owned original-preview dialog dismissed the audio composer')
    // The first command receipt above deliberately records any transient
    // availability projection. Once the original has decoded, compare undo
    // against this same fixed input's settled Main state, not an earlier
    // Unknown status from the still-refreshing library list.
    canvasUploaded = await waitCanvas(graph => {
      const currentInputs = inputs(graph)
      const source = graph.nodes.find(node => node.id === selected.source.id)
      return currentInputs.length === 1 && JSON.stringify(currentInputs[0]) === JSON.stringify(selected.edge) &&
        source?.type === 'video_asset' && source.data.assetId === selected.edge.binding.assetId && source.data.status === 'Active'
    })
    readback('audio-canvas-upload-preview-ready', canvasUploaded)
    await clickCanvasBlank()
    await driver.key('Z', ['control'])
    const undone = await waitCanvas(graph => JSON.stringify(inputs(graph)) === JSON.stringify(inputs(before)) && graph.nodes.length === before.nodes.length)
    check(JSON.stringify(undone.nodes) === JSON.stringify(before.nodes), 'One undo did not remove the newly allocated source and input as one operation')
    await driver.key('Z', ['control', 'shift'])
    const redone = await waitCanvas(graph => JSON.stringify(inputs(graph)) === JSON.stringify(inputs(canvasUploaded)) && graph.nodes.length === canvasUploaded.nodes.length)
    check(JSON.stringify(redone.nodes) === JSON.stringify(canvasUploaded.nodes), 'Redo did not restore the exact Main-reserved source identity')
    canvasUploaded = redone
    await openCanvas()
    readback('audio-canvas-upload-graph', canvasUploaded)
    return { reason: 'Real file input created the unseeded C source plus fixed edge in one Main receipt, original preview loaded without dismissing composer, and one native undo/redo restored permanent identity', receipt, edge: selected.edge, sourceNodeId: selected.source.id, metadata, capture }
  })
  if (canvasReady && canvasUploadReady) await run('audio-canvas-replacement-failure-preserves-original', ['UX-44'], async () => {
    const before = await readCanvas(setup.canvas.id)
    await canvasMenu('library')
    await closeDialog('.canvas-audio-video-dialog')
    check(await visible(composer), 'Canceling the owned library dialog dismissed the audio composer')
    check(JSON.stringify(inputs(await readCanvas(setup.canvas.id))) === JSON.stringify(inputs(before)), 'Cancel library changed the existing video edge')
    const invalidFile = path.join(temporary, 'unreadable-synthetic-video.mp4')
    fs.writeFileSync(invalidFile, 'Synthetic invalid video content for current-run rejection only.', { flag: 'wx' })
    await withCanvasPicker([invalidFile], () => canvasMenu('upload'))
    const error = await until(() => observe(() => [...document.querySelectorAll('.canvas-audio-video-error,[role="alert"]')].filter(element => element.getClientRects().length).map(element => element.innerText).find(Boolean)), 'Real invalid-video import rejection surfaced')
    const after = await readCanvas(setup.canvas.id)
    check(JSON.stringify(inputs(after)) === JSON.stringify(inputs(before)) && JSON.stringify(after.nodes) === JSON.stringify(before.nodes), 'Failed replacement altered the original graph')
    fixedVideo(after)
    const capture = await driver.capture('audio-canvas-replacement-rejected')
    if (await visible('.canvas-audio-video-dialog')) await closeDialog('.canvas-audio-video-dialog')
    return { reason: 'Actual library cancellation and invalid-video upload kept the exact old source/edge and surfaced a real error', error, capture }
  })
  else if (canvasReady) missing('audio-canvas-replacement-failure-preserves-original', ['UX-44'], 'The required C upload/original-preview/undo fixture did not complete; see its failure evidence.')
  if (canvasReady && canvasUploadReady) await run('audio-canvas-library-replacement-undo-redo', ['UX-42', 'UX-44'], async () => {
    if (!await visible(composer)) await openCanvas()
    const before = await readCanvas(setup.canvas.id), old = fixedVideo(before)
    await canvasMenu('library')
    await replaceText('.canvas-audio-video-search', setup.assets[1].name)
    await clickName('.canvas-audio-video-choice', [setup.assets[1].name])
    const replaced = await waitCanvas(graph => inputs(graph).length === 1 &&
      inputs(graph)[0].binding?.mode === 'asset' && inputs(graph)[0].binding.assetId === setup.assets[1].id &&
      inputs(graph)[0].sourceNodeId === setup.sourceNodeIds[1])
    const selected = fixedVideo(replaced)
    check(selected.edge.binding.assetId === setup.assets[1].id, 'Canvas library did not choose the clicked B asset')
    check(replaced.nodes.some(node => node.id === old.source.id), 'Replacement deleted the old source node')
    await until(async () => !await visible('.canvas-audio-video-dialog'), 'Replacement picker closed')
    await clickCanvasBlank()
    await driver.key('Z', ['control'])
    const undone = await waitCanvas(graph => JSON.stringify(inputs(graph)) === JSON.stringify(inputs(before)))
    check(JSON.stringify(undone.nodes) === JSON.stringify(before.nodes), 'One undo did not revert the entire replacement command')
    await driver.key('Z', ['control', 'shift'])
    const redone = await waitCanvas(graph => JSON.stringify(inputs(graph)) === JSON.stringify(inputs(replaced)))
    check(JSON.stringify(redone.nodes) === JSON.stringify(replaced.nodes), 'Redo changed the source identities')
    state.expectedCanvas = redone
    readback('audio-canvas-library-redone', redone)
    return { reason: 'Real library replacement retained old source; one native Ctrl+Z and Ctrl+Shift+Z restored exact graph identities', oldEdge: old.edge, newEdge: selected.edge, capture: await driver.capture('audio-canvas-replacement-redone') }
  })
  else if (canvasReady) missing('audio-canvas-library-replacement-undo-redo', ['UX-42', 'UX-44'], 'The required C upload/original-preview/undo fixture did not complete; the independent Canvas single-pick case still runs.')
  if (canvasReady) await run('audio-canvas-single-pick-remove-history', ['UX-43', 'UX-44'], async () => {
    await openCanvas()
    const before = await readCanvas(setup.canvas.id)
    await canvasMenu('canvas')
    await driver.click(`.react-flow__node[data-id="${setup.sourceNodeIds[0]}"]`)
    const picked = await waitCanvas(graph => inputs(graph).length === 1 && inputs(graph)[0].sourceNodeId === setup.sourceNodeIds[0])
    const selected = fixedVideo(picked)
    check(selected.edge.binding.assetId === setup.assets[0].id, 'Canvas pick followed a different video asset')
    // A second source click without reopening Add must be ordinary selection.
    // Prove the semantic result instead of relying on a guessed picker CSS flag.
    await driver.click(`.react-flow__node[data-id="${setup.sourceNodeIds[1]}"]`)
    const picking = { followupSourceId: setup.sourceNodeIds[1], expectedInput: selected.edge, observations: [] }
    const observedUntil = Date.now() + 1200
    await until(async () => {
      const current = await readCanvas(setup.canvas.id)
      picking.observations.push({ revision: current.revision, edges: inputs(current) })
      check(JSON.stringify(inputs(current)) === JSON.stringify(inputs(picked)), 'Single video pick remained active and a second ordinary source click replaced its input')
      return Date.now() >= observedUntil
    }, 'Single picker exited: subsequent real source click leaves the fixed input unchanged')
    check(picked.nodes.length === before.nodes.length, 'Picking an existing source created a duplicate material node')
    await openCanvas()
    await driver.click(`${composer} .canvas-composer-reference-remove`)
    const removed = await waitCanvas(graph => inputs(graph).length === 0)
    check(JSON.stringify(removed.nodes) === JSON.stringify(picked.nodes), 'Removing an input deleted a source node')
    const original = await observe(id => window.videoTool.getAsset(id), setup.assets[0].id)
    check(original.id === setup.assets[0].id, 'Remove input deleted the source asset')
    await clickCanvasBlank()
    await driver.key('Z', ['control'])
    const restored = await waitCanvas(graph => JSON.stringify(inputs(graph)) === JSON.stringify(inputs(picked)))
    fixedVideo(restored)
    state.expectedCanvas = restored
    readback('audio-canvas-fixed-pick-restored', restored)
    return { reason: 'Actual Canvas source click fixed the clicked asset and exited selection; remove preserved nodes/original, and undo restored the exact edge', picking, edge: selected.edge, capture: await driver.capture('audio-canvas-single-pick-restored') }
  })

  const setTheme = async theme => {
    const before = await observe(() => document.documentElement.dataset.theme)
    if (before !== theme) {
      // SettingsView retains both sections; change the real GeneralSettings
      // control and return to the provider page with its selected row intact.
      await driver.click('.settings-nav > button:nth-of-type(1)')
      await until(async () => await visible('.settings-nav > button:nth-of-type(1)[aria-pressed="true"]') && await visible('.general-settings-panel'), 'Actual general settings navigation selected')
      await driver.click('.general-settings-select.select-menu-button,.general-settings-select .select-menu-button', ['选择界面主题', 'Select appearance theme'])
      await driver.click(`.select-menu-option[data-value="${theme}"]`)
      if (await visible('[role="listbox"]')) await driver.key('Escape')
    }
    await until(() => observe(async theme => document.documentElement.dataset.theme === theme && (await window.videoTool.getSettings()).appearanceTheme === theme, theme), `App and Main ${theme} theme`)
    if (before !== theme) {
      await driver.click('.settings-nav > button:nth-of-type(2)')
      await until(async () => await visible('.settings-nav > button:nth-of-type(2)[aria-pressed="true"]') && await visible('.settings-provider-workspace'), 'Return to actual provider settings after theme change')
    }
  }
  const logoAt = async (selector, label) => {
    const values = await until(() => observe((selector, label) => {
      const roots = [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && (!label || element.textContent.includes(label)))
      const matches = roots.flatMap(root => [...root.querySelectorAll('img.official-provider-logo')].map(img => ({ root, img })))
      if (!matches.length || matches.some(({ img }) => !img.complete || !img.naturalWidth)) return null
      return matches.map(({ root, img }) => {
        const rect = img.getBoundingClientRect(), style = getComputedStyle(img.parentElement), parent = img.parentElement.getBoundingClientRect()
        return { label: root.innerText, srcScheme: img.currentSrc.split(':')[0], width: rect.width, height: rect.height,
          naturalWidth: img.naturalWidth, alt: img.alt, hidden: img.getAttribute('aria-hidden'), gap: style.columnGap,
          alignment: style.alignItems, inside: rect.left >= parent.left - 1 && rect.right <= parent.right + 1,
          src: img.currentSrc.startsWith('data:') ? 'bundled-data-svg' : img.currentSrc }
      })
    }, selector, label), `Loaded local Kling logo at ${selector}`)
    check(values.every(value => Math.abs(value.width - 18) < 0.5 && Math.abs(value.height - 18) < 0.5 && value.alt === '' && value.hidden === 'true' && value.inside), 'Kling mark has wrong geometry or decorative semantics')
    check(values.every(value => !['http', 'https'].includes(value.srcScheme)), 'Kling mark requires runtime network')
    check(values.every(value => Math.abs(parseFloat(value.gap) - 8) < 0.5), 'Kling icon/text gap differs from the shared 8px rule')
    return values
  }
  await run('audio-kling-three-locations-two-themes', ['UX-48'], async () => {
    if (seeded) await activate('chat')
    await clickName('button', ['设置', 'Settings'], { exact: true })
    if (!await visible('.settings-provider-workspace')) {
      // SettingsView's second direct navigation button selects section "api".
      // Use that verified control rather than guessing translated tab labels.
      await driver.click('.settings-nav > button:nth-of-type(2)')
      await until(() => visible('.settings-nav > button:nth-of-type(2)[aria-pressed="true"]'), 'Actual provider settings navigation selected')
    }
    await until(() => visible('.settings-provider-workspace'), 'Actual provider settings workspace')
    const definition = await observe(async () => {
      const response = await window.videoTool.listProviderInstallationDefinitions()
      const definitions = response.definitions.filter(item => item.vendorGroupId === 'kling' &&
        (response.setupTemplates?.some(template => template.id === item.id) ?? item.classification === 'official'))
      if (definitions.length !== 1) throw Error('Expected one Main-reviewed official Kling definition')
      const settings = await window.videoTool.getSettings(), item = definitions[0]
      return { id: item.id, vendorGroupId: item.vendorGroupId, displayNameKey: item.displayNameKey,
        language: settings.interfaceLanguage, registryFingerprint: response.registryFingerprint }
    })
    // Verified providerInstallationLabels.ts maps this public key to 可灵/Kling;
    // the actual sidebar searches its localized label, not the vendor ID.
    check(definition.displayNameKey === 'provider.kling.label' && ['zh', 'en'].includes(definition.language), 'Official Kling presentation metadata changed; inspect its current localized row')
    const officialLabel = definition.language === 'zh' ? '可灵' : 'Kling'
    readback('audio-kling-official-definition', definition)
    await replaceText('.settings-provider-sidebar > input', officialLabel)
    await until(() => visible('.settings-provider-group'), 'Official Kling provider row')
    const official = await logoAt('.settings-provider-group > button:first-child .settings-provider-brand-name', officialLabel)
    await clickName('.settings-provider-group-add', [officialLabel])
    await until(() => visible('.settings-provider-form'), 'New official Kling connection form')
    const fresh = await logoAt('.settings-provider-header h3', officialLabel)
    const newCapture = await driver.capture('audio-kling-new-connection')
    const label = `Kling audio audit ${suffix}`
    await replaceText('.settings-provider-form input', label)
    if (await visible('.settings-more-options > summary')) await driver.click('.settings-more-options > summary')
    const fields = await observe(() => [...document.querySelectorAll('.settings-provider-form input')].filter(input => input.getClientRects().length && !input.disabled && input.required && !input.value).map(input => ({ id: input.id, type: input.type, label: input.getAttribute('aria-label') || document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent || '' })))
    for (const [index, field] of fields.entries()) {
      check(field.type === 'password', `Unexpected required non-secret Kling field ${field.label}; fixture must not guess its value`)
      check(field.id, 'Kling secret input has no stable DOM identity')
      await replaceText(`.settings-provider-form input[id=${JSON.stringify(field.id)}]`, `synthetic-audio-logo-${suffix}-${index}`)
    }
    await driver.click('.settings-provider-form button[type="submit"]')
    await until(() => observe(label => document.querySelector('.settings-provider-header h3')?.innerText.includes(label), label), 'Main persisted synthetic Kling connection')
    const installation = await until(() => observe(async (label, definitionId) => {
      const saved = (await window.videoTool.listProviderInstallations()).find(item => item.displayName === label && item.providerDefinitionId === definitionId && item.vendorGroupId === 'kling')
      return saved ? { id: saved.id, providerDefinitionId: saved.providerDefinitionId, vendorGroupId: saved.vendorGroupId, displayName: saved.displayName, enabled: saved.enabled } : null
    }, label, definition.id), 'Exact Main Kling installation saved from the actual form')
    const existing = await logoAt('.settings-provider-header h3', label)
    const enabled = '.settings-provider-header > button[aria-pressed="true"]'
    if (await visible(enabled)) await driver.click(enabled)
    const disabledInstallation = await until(() => observe(async id => {
      const saved = (await window.videoTool.listProviderInstallations()).find(item => item.id === id)
      return saved?.enabled === false ? { id: saved.id, providerDefinitionId: saved.providerDefinitionId, vendorGroupId: saved.vendorGroupId, displayName: saved.displayName, enabled: saved.enabled } : null
    }, installation.id), 'Synthetic Kling installation disabled after its display fixture is saved')
    readback('audio-kling-synthetic-disabled-installation', disabledInstallation)
    const captures = [newCapture], appearances = []
    for (const theme of ['dark', 'light']) {
      await setTheme(theme)
      await clickName('.settings-provider-instance', [label], { exact: true })
      const list = await logoAt('.settings-provider-group > button:first-child .settings-provider-brand-name', officialLabel)
      const saved = await logoAt('.settings-provider-header h3', label)
      captures.push(await driver.capture(`audio-kling-${theme}-existing`))
      await clickName('.settings-provider-group-add', [officialLabel])
      const draft = await logoAt('.settings-provider-header h3', officialLabel)
      captures.push(await driver.capture(`audio-kling-${theme}-new`))
      appearances.push({ theme, official: list, existing: saved, new: draft })
      await driver.click('.settings-provider-form .settings-form-actions button[type="button"]')
    }
    state.logo = { definition, installation: disabledInstallation, official, fresh, existing, appearances, captures }
    if (initialAppearance.theme === 'dark' || initialAppearance.theme === 'light') await setTheme(initialAppearance.theme)
    const cleanup = await cleanOwnedLayers('audio-kling-complete')
    return { reason: 'Actual settings official row, saved synthetic connection and new connection headers loaded local original Kling marks in both themes; 18px/8px/decorative geometry checked offline', appearances, captures, cleanup }
  })
  if (seeded) {
    state.expectedChat = await readChat(setup.chat.id)
    state.expectedCanvas = await readCanvas(setup.canvas.id)
    readback('audio-final-chat-for-cold-reopen', state.expectedChat)
    readback('audio-final-canvas-for-cold-reopen', state.expectedCanvas)
  }
  record('audio-native-ime-dpi-provider', [], 'Unrun', 'Native Windows IME, native OS DPI, OS file-dialog keyboard navigation and real suppliers are outside this isolated driver run. File chooser response methods are explicitly recorded; no real credentials or paid calls.')
  state.coverageLimits = [
    { ux: ['UX-41'], status: 'Unrun', reason: 'Actual cold process reopen is delegated to the root runner, using expectedChat and expectedCanvas from this module.' },
    { ux: ['UX-42'], status: 'Unrun', reason: 'Media-file drop and media-file paste are covered by owned policy/receipt unit tests, but this module exercises real upload and library selection. Prompt text paste is separately exercised.' },
    { ux: ['UX-44'], status: 'Unrun', reason: 'This module exercises Chat late upload after modal/mode/workspace changes, plus Canvas cancel/invalid replacement and undo/redo. Late Canvas upload during target change is covered by owned command/selection tests; no equivalent real App case is claimed.' },
    { ux: ['UX-45'], status: 'Unrun', reason: 'The real App case verifies model-less Main submission rejection; configured positive generation and the full mixed/type/version/duration matrix are independently covered by owned Main tests with synthetic resolvers. No real supplier request is made.' },
    { ux: ['UX-47'], status: 'Unrun', reason: 'Real mode round trips cover unselected-model drafts. Restoring previously selected/unavailable historical model IDs is independently unit tested, not claimed as a real App case here.' },
  ]
  // This status summarizes executed cases only; coverageLimits and coldReopen
  // must be preserved when the root produces the final per-UX acceptance matrix.
  state.derivedStatus = state.cases.some(row => row.status === 'Failed') ? 'Failed' : state.cases.some(row => row.status === 'Blocked') ? 'Blocked' : 'Passed'
  return state
}

module.exports = { runAudioCases }
