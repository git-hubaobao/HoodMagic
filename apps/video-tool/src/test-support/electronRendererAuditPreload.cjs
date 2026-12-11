'use strict'
const { contextBridge, ipcRenderer } = require('electron')
const token = process.argv.find((value) => value.startsWith('--hoodmagic-audit-token='))?.slice('--hoodmagic-audit-token='.length)
const messages = []
const pushMessage = (level, args) => {
  const value = `[${level}] ${args.map((item) => typeof item === 'string' ? item.slice(0, 300) : JSON.stringify(item)?.slice(0, 300)).join(' ')}`
  messages.push(value); if (messages.length > 80) messages.shift()
}
for (const level of ['warn', 'error']) {
  const original = console[level]
  console[level] = (...args) => { pushMessage(level, args); original(...args) }
}
// Passive capture-phase evidence distinguishes dispatched input from DOM delivery.
// Only bounded fixture element identities are recorded, never text or field values.
for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu']) {
  window.addEventListener(type, event => {
    const target = event.composedPath()[0]
    ipcRenderer.send('hoodmagic-test:input-received', token, {
      type: event.type, trusted: event.isTrusted,
      x: event.clientX, y: event.clientY, button: event.button,
      target: target instanceof Element ? {
        tag: target.tagName, id: target.id.slice(0, 100),
        classes: target.getAttribute('class')?.slice(0, 200),
      } : null,
      visibility: document.visibilityState, focus: document.hasFocus(),
    })
  }, { capture: true, passive: true })
}
contextBridge.exposeInMainWorld('__hoodmagicAudit', Object.freeze({
  report: (result) => ipcRenderer.invoke('hoodmagic-test:report', token, { ...result, messages }),
  capture: (name) => ipcRenderer.invoke('hoodmagic-test:capture', token, name),
  viewport: (size) => ipcRenderer.invoke('hoodmagic-test:viewport', token, size),
  input: (input) => ipcRenderer.invoke('hoodmagic-test:input', token, input),
}))
