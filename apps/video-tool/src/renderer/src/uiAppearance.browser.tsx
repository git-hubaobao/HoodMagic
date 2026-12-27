import { createElement as h, useId, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { AssetItem } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../shared/video'
import { TemplateEditorDialog } from './features/templates/TemplateEditorDialog'
import { ArkPortraitPanel } from './features/library/ArkPortraitPanel'
import { ImageMaskEditor } from './components/generation/ImageMaskEditor'
import { ModalSurface } from './components/ModalSurface'
import { PopoverBoundaryProvider } from './components/PopoverBoundaryContext'
import { SelectMenu } from './components/SelectMenu'
import { MediaWindowEditToolbar } from './features/mediaWindow/MediaWindowPresentation'
import { NotificationHost, NotificationCard } from './app/NotificationHost'
import type { NotificationSource } from './app/NotificationOwnership'
import { activeModalRoot, modalNotificationId } from './hooks/modalBackground'
import { paintImageAnnotationCanvas, exportTransparentEditMask } from './components/generation/imageMaskModel'
import { auditBridge, assertAudit as check, waitForAudit as wait, nextPaint as paint, setAuditValue as setValue, auditButton as button, runRendererAudit, assertWithinViewport } from '../../test-support/rendererAuditClient'
import './styles/renderer.css'
import './features/templates/templates.css'
import './features/library/library.css'
import './features/director/director.css'
import './components/popover-controls.css'
import './components/generation/composer-parameters.css'
import './features/mediaWindow/mediaWindow.css'
import './features/mediaWorkspace/mediaWorkspace.css'

const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
const root = createRoot(host)
const scope = new URLSearchParams(location.hash.slice(1)).get('scope')
const checks: string[] = []
const css = (element: Element) => getComputedStyle(element)
const q = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const element = document.querySelector<T>(selector)
  check(element, `Missing ${selector}`)
  return element
}
async function key(keyCode: string, modifiers?: ('shift' | 'control')[]) {
  for (const type of ['keyDown', 'keyUp'] as const) await auditBridge().input({ type, keyCode, ...(modifiers ? { modifiers } : {}) })
  await paint()
}
async function click(element: HTMLElement) {
  const r = element.getBoundingClientRect()
  const x = r.x + r.width / 2, y = r.y + r.height / 2
  check(element.contains(document.elementFromPoint(x, y)), `Occluded: ${element.textContent}`)
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) await auditBridge().input({ type, x: x * zoom, y: y * zoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
  await paint()
}
let zoom: 1 | 1.25 | 1.5 = 1
async function viewport(width: number, height: number, scale: typeof zoom = 1) {
  zoom = scale
  await auditBridge().viewport({ width, height, zoom })
  await paint()
}
async function theme(value: string) {
  document.documentElement.dataset.theme = value
  // Read final styles, not interpolated transition colors.
  await new Promise((resolve) => setTimeout(resolve, 250))
  await paint()
}
function tokenColor(token: string) {
  const probe = document.createElement('div')
  probe.style.background = `var(${token})`
  document.body.append(probe)
  const value = css(probe).backgroundColor
  probe.remove()
  return value
}
function shell(content: ReturnType<typeof h>) {
  return h('div', { className: 'app-shell' },
    h('aside', { className: 'sidebar' }, h('div', { className: 'brand' },
      h('div', { className: 'brand-mark', role: 'img', 'aria-label': 'HoodMagic' }),
      h('div', null, h('strong', null, 'HoodMagic'), h('span', null, 'Creative workspace')))),
    h('main', { className: 'workspace' }, h('header', { className: 'topbar' }, 'HoodMagic'), h('div', { className: 'view-stage', style: { height: '100%' } }, content)))
}

async function portraitAudit() {
  let reads = 0
  const api = { arkPortraitOperation: async () => { reads++; return { snapshot: { connections: [], groups: [], registrations: [], models: [] } } } }
  flushSync(() => root.render(shell(h(ArkPortraitPanel, { api, language: 'en', entries: [], storage: [], onClose: () => {} }))))
  await wait(() => reads > 0 && !!document.querySelector('.ark-portrait-panel'), 'official portrait settings')
  check(document.body.textContent?.includes('Local imports never upload automatically'), 'Separate local import and provider upload')
  check(button('Upload selected originals').disabled, 'No selection must not upload')
  await auditBridge().capture('portrait-official-settings')
  checks.push('official-portrait-settings', 'local-import-separate-from-upload')
}

async function templateAudit() {
  let saves = 0
  flushSync(() => root.render(h(TemplateEditorDialog, {
    language: 'zh', folders: [{ id: 'folder', name: 'Folder', parentId: null, position: 0, revision: 1 }],
    seed: { key: 'fixture', title: 'Edit template', metadata: { title: 'Existing', description: '说明', tags: ['测试'], folderId: null, favorite: true }, prompt: '中文正文' },
    onSave: async () => { saves++; throw Object.assign(Error('save rejected'), { code: 'invalid_template_title' }) }, onClose: () => {},
  })))
  await paint()
  const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.template-editor-form input:not([type=checkbox]), .template-editor-form textarea')]
  check(fields.length === 4, 'Template field coverage incomplete')
  for (const theme of ['dark', 'light']) {
    await themeChange(theme)
    for (const field of fields) {
      field.blur()
      await paint()
      const before = [css(field).backgroundColor, css(field.parentElement!).backgroundColor]
      const box = field.getBoundingClientRect()
      await auditBridge().input({ type: 'mouseMove', x: (box.x + box.width / 2) * zoom, y: (box.y + box.height / 2) * zoom })
      await paint()
      check(css(field).backgroundColor === before[0] && css(field.parentElement!).backgroundColor === before[1], `Text hover changes surface: ${theme}/${field.tagName}`)
      await click(field)
      check(css(field).backgroundColor === before[0] && css(field.parentElement!).backgroundColor === before[1], `Text focus changes surface: ${theme}/${field.tagName}`)
      check(css(field).backgroundColor === tokenColor('--surface-control') && css(field).backgroundColor !== css(q('.template-editor-dialog')).backgroundColor, 'Template field needs a stable distinct neutral editing surface')
      check(css(field).outlineStyle === 'none' && parseFloat(css(field).borderTopWidth) === 0 && css(field).boxShadow === 'none', 'Text field has outline/border or simulated shadow border')
      check(css(field).caretColor !== 'rgba(0, 0, 0, 0)', 'Native caret hidden')
      const ime = new CompositionEvent('compositionstart', { bubbles: true, data: '中' })
      check(field.dispatchEvent(ime), 'Composition start blocked')
      await setValue(field, `${field.value} 中文输入`)
      check(field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文输入' })), 'Composition end blocked')
      field.setSelectionRange(0, 2)
      check(field.selectionStart === 0 && field.selectionEnd === 2, 'Native selection lost')
      await key('Tab')
      check(document.activeElement !== field, 'Tab trapped in text field')
    }
    await auditBridge().capture(`template-${theme}`)
  }
  const favorite = q<HTMLInputElement>('.template-checkbox input')
  check(favorite.checked, 'True checkbox selection lost')
  const folder = q<HTMLButtonElement>('.template-editor-fields .form-select button')
  await click(folder)
  await click(q<HTMLButtonElement>('[role="option"][data-value="folder"]'))
  await wait(() => folder.getAttribute('aria-expanded') === 'false' && document.activeElement === folder && folder.textContent?.includes('Folder'), 'folder selection closes and restores focus')
  await click(folder)
  check(q('[role="option"][aria-selected="true"]').textContent?.includes('Folder'), 'Actual folder choice is not selected')
  await wait(() => css(q('[role="option"][aria-selected="true"]')).color === tokenColor('--selection-fg'), 'actual folder selection semantic feedback after transition')
  await key('Escape')
  await click(button('保存'))
  await wait(() => document.querySelector('.template-error'), 'save failure')
  check(saves === 1 && !fields[0]!.readOnly, 'Save error does not leave draft editable')
  await setValue(fields[0]!, 'Continue editing after rejected save')
  check(fields[0]!.value === 'Continue editing after rejected save', 'Rejected save discards subsequent edits')
  const body = q<HTMLTextAreaElement>('.template-editor-body textarea')
  await setValue(body, '中文输入 Native text selection survives a rejected save.')
  body.setSelectionRange(0, 0)
  body.scrollTop = 0
  const bounds = body.getBoundingClientRect(), style = css(body)
  const start = bounds.x + parseFloat(style.paddingLeft) + 2
  const y = bounds.y + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2
  for (const [type, x] of [['mouseMove', start], ['mouseDown', start], ['mouseMove', start + 60], ['mouseMove', start + 180], ['mouseUp', start + 180]] as const) {
    await auditBridge().input({ type, x: x * zoom, y: y * zoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
  }
  await paint()
  check(body.selectionEnd > body.selectionStart, 'Trusted pointer drag no longer selects native textarea text')
  await auditBridge().capture('template-native-drag-after-save-failure')
  checks.push('template-stable-text-surfaces-native-selection-caret-tab-composition-events', 'template-failed-save-draft-editable-checkbox-and-folder-selected', 'template-trusted-pointer-native-text-drag')
}

const themeChange = theme
async function fieldsAudit() {
  flushSync(() => root.render(h('div', null,
    h('div', { className: 'settings-input-group' }, h('input', { defaultValue: 'Credentials draft', 'aria-label': 'Settings text' })),
    h('div', { className: 'canvas-workbench' }, h('input', { defaultValue: 'Canvas text' }), h('textarea', { defaultValue: 'Canvas prompt' })),
    h('div', { className: 'library-search' }, h('input', { defaultValue: 'Library search' })),
    h('div', { className: 'director-workspace', style: { height: 'auto' } }, h('div', { className: 'director-search-wrap' }, h('input', { defaultValue: 'Director search' }))),
    h('div', { className: 'video-parameter-popover' }, h('input', { defaultValue: 'Parameter text' })),
    h('input', { className: 'select-menu-search', defaultValue: 'Select search' }))))
  for (const value of ['light', 'dark']) {
    await themeChange(value)
    for (const field of host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea')) {
      field.blur()
      const before = [css(field).backgroundColor, css(field.parentElement!).backgroundColor]
      field.focus()
      await paint()
      check(css(field).backgroundColor === before[0] && css(field.parentElement!).backgroundColor === before[1], `Global/component text focus repaints ${field.parentElement?.className}`)
    }
  }
  checks.push('global-settings-canvas-library-director-parameter-select-search-stable-text-focus')
}
async function editorAudit() {
  const source = document.createElement('canvas')
  source.width = 160; source.height = 100
  const sourcePainter = source.getContext('2d')!
  sourcePainter.fillStyle = '#647896'; sourcePainter.fillRect(0, 0, 80, 100)
  const src = source.toDataURL()
  const copy = { toolbarLabel: 'Tools', brush: 'Brush', eraser: 'Eraser', brushSize: 'Size', undo: 'Undo', redo: 'Redo', clear: 'Clear', canvasLabel: 'Canvas', promptLabel: 'Prompt', promptPlaceholder: 'Edit image', cancel: 'Cancel', submit: 'Submit', submitting: 'Submitting', maskRequired: 'Mask required', promptRequired: 'Prompt required', imageLoadFailed: 'Image load failed', maskTooLarge: 'Too large', submitFailed: 'Failed' }
  let exported: string | undefined
  let annotated: string | undefined
  let dismissed = 0
  let showError = () => {}
  const savedMasks: string[] = []
  const strokes = [{ tool: 'brush' as const, size: 0.1, points: [{ x: 0.4, y: 0.5 }, { x: 0.6, y: 0.5 }] }]
  function EditorFixture({ presentation }: { presentation: 'modal' | 'embedded' }) {
    const [message, setMessage] = useState('')
    const [notificationSource, setNotificationSource] = useState<NotificationSource>({ kind: 'app' })
    const boundaryRef = useRef<HTMLDivElement | null>(null)
    const titleId = useId()
    showError = () => {
      const owner = activeModalRoot(document)
      check(owner, 'The editing operation must retain its physical modal owner')
      setNotificationSource({ kind: 'modal', instanceId: modalNotificationId(owner) })
      setMessage('Local editing failure; draft is preserved.')
    }
    const editor = h(ImageMaskEditor, {
      src, alt: 'Transparent fixture', copy, presentation, initialPrompt: 'Edit 中文',
      initialParameters: { providerProfileId: 'p', modelConfigId: 'm', size: 'auto', quality: 'auto', outputFormat: 'png' },
      modelChoice: { label: 'Editor model', value: 'alpha', onChange: () => {}, options: [{ value: 'alpha', label: 'Model Alpha' }, { value: 'beta', label: 'Model Beta' }] },
      parameterControls: h(SelectMenu, { appearance: 'text', ariaLabel: 'Editor quality', value: 'auto', onChange: () => {}, options: [{ value: 'auto', label: 'Auto quality' }, { value: 'high', label: 'High quality' }] }),
      onCancel: () => {}, onSubmit: async () => {},
      onSaveDraft: async (draft) => {
        check(draft.width === 160 && draft.height === 100 && draft.maskBytes, 'UI export lost dimensions or mask')
        savedMasks.push(Array.from(new Uint8Array(draft.maskBytes)).join(','))
      },
    })
    return h('div', { style: { width: '100%', height: '100dvh' } },
      presentation === 'embedded'
        ? h(ModalSurface, {
          open: true, portal: true, labelledBy: titleId,
          backdropClassName: 'media-workspace-backdrop', surfaceClassName: 'media-workspace-dialog', onClose: () => {},
        }, h('h2', { id: titleId, className: 'media-workspace-dialog__accessible-title' }, 'Edit image'),
        h('div', { ref: boundaryRef, className: 'media-workspace-dialog__body', onKeyDown: (event) => event.stopPropagation() },
          <PopoverBoundaryProvider boundaryRef={boundaryRef}>
            <main className="media-window">
              <MediaWindowEditToolbar
                kind="image"
                title="Transparent fixture"
                language="en"
                processing={false}
                downloadBusy={false}
                onLeave={() => {}}
                onClose={() => {}}
                onDownload={() => {}}
              />
              <div className="media-window__editor">{editor}</div>
            </main>
          </PopoverBoundaryProvider>))
        : editor,
      h(NotificationHost, { source: notificationSource, children: h(NotificationCard, { message, error: true, closeLabel: 'Dismiss editing error', onDismiss: () => { dismissed++; setMessage('') } }) }))
  }
  for (const presentation of ['modal', 'embedded'] as const) {
    flushSync(() => root.render(h(EditorFixture, { presentation })))
    await wait(() => q<HTMLImageElement>('.image-mask-editor__source').naturalWidth === 160 && q('.image-mask-editor__frame').getBoundingClientRect().height > 0, 'loaded canvas')
    await click(button('Clear'))
    await click(button('Brush'))
    const canvas = q<HTMLCanvasElement>('.image-mask-editor__mask-canvas'), r = canvas.getBoundingClientRect()
    for (const [type, fraction] of [['mouseMove', 0.4], ['mouseDown', 0.4], ['mouseMove', 0.6], ['mouseUp', 0.6]] as const) {
      await auditBridge().input({ type, x: (r.x + r.width * fraction) * zoom, y: (r.y + r.height * 0.5) * zoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
    }
    await paint()
    check(!button('Undo').disabled, 'Real brush stroke did not enter history')
    q('.image-mask-editor__stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, altKey: true, bubbles: true, cancelable: true }))
    await paint()
    const transform = q('.image-mask-editor__frame').style.transform
    for (const theme of ['light', 'dark']) {
      await themeChange(theme)
      check(css(q('.image-mask-editor__window')).backgroundColor === tokenColor('--surface-raised'), 'Editor window ignores theme')
      assertWithinViewport(q('.image-mask-editor__window'), 'Editor window')
      if (presentation === 'modal') {
        const window = q('.image-mask-editor__window').getBoundingClientRect()
        check(window.width < innerWidth && window.height < innerHeight, 'Modal editor unexpectedly became fullscreen')
        const close = q('.image-mask-editor__close').getBoundingClientRect()
        check(close.width >= 32 && close.height >= 32, 'Editor close target too small')
      }
      check(css(q('.image-mask-editor__stage')).backgroundColor === tokenColor('--surface-app'), 'Editor stage ignores theme')
      const tools = q('.image-mask-editor__tools')
      const composer = q('.image-mask-editor .media-composer')
      const prompt = q<HTMLTextAreaElement>('.image-mask-editor__prompt-field textarea')
      const parameters = q('.image-mask-editor__parameter-controls')
      const follows = (before: Element, after: Element) => Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING)
      check(css(tools).backgroundColor === 'rgba(0, 0, 0, 0)', 'Mask tools must not introduce a separate parameter surface')
      check(css(composer).backgroundColor === tokenColor('--surface-1'), 'Public image composer ignores theme')
      check(!document.querySelector('.image-mask-editor__parameter-dock'), 'Parameters still have an independent third dock')
      check(follows(q('.image-mask-editor__stage'), tools) && follows(tools, composer), 'Image DOM order must be media, mask tools, then composer')
      check(prompt.closest('.media-composer__prompt') && parameters.closest('.media-composer__toolbar') && follows(prompt, parameters), 'Prompt and parameters do not share the public composer order')
      check(!tools.contains(parameters) && button('Editor model').closest('.media-composer__toolbar') && button('Editor quality').closest('.media-composer__toolbar') && q('.image-mask-editor__save').closest('.media-composer__toolbar'), 'Model, parameters and Save must share the bottom composer row, not the mask tools')
      check(document.querySelectorAll('[aria-modal="true"][role="dialog"]').length === 1, 'Editor created duplicate modal ownership')
      if (presentation === 'embedded') {
        check(!document.querySelector('.image-mask-editor__header, .image-mask-editor__close') && q('.media-window__edit-toolbar').closest('.media-workspace-dialog'), 'Embedded title and close must remain owned by the parent Host')
      }
      const promptStyle = [css(prompt).backgroundColor, css(prompt).padding, prompt.getBoundingClientRect().width, prompt.getBoundingClientRect().height, css(composer).backgroundColor]
      prompt.focus()
      await paint()
      check(prompt === q('.image-mask-editor__prompt-field textarea') && JSON.stringify(promptStyle) === JSON.stringify([css(prompt).backgroundColor, css(prompt).padding, prompt.getBoundingClientRect().width, prompt.getBoundingClientRect().height, css(composer).backgroundColor]), 'Prompt focus changes DOM, geometry, padding or composer background')
      check(css(q('.image-mask-editor__tools button')).color === tokenColor('--selection-fg') || css(q('.image-mask-editor__tools button')).color === tokenColor('--text-primary'), 'Tools unreadable')
      assertWithinViewport(q('.image-mask-editor__tools'), 'Editor tools')
      check(q<HTMLTextAreaElement>('.image-mask-editor__prompt-field textarea').value === 'Edit 中文', 'Theme switch resets prompt')
      check(q('.image-mask-editor__frame').style.transform === transform && !button('Undo').disabled, 'Theme switch resets zoom or brush history')
      await click(button('Editor model'))
      await wait(() => document.querySelector('.select-menu-popover'), 'real editor model portal')
      check(css(q('.select-menu-popover')).backgroundColor === tokenColor('--surface-raised'), 'Editor body portal ignores theme')
      check(css(q('[role="option"][aria-selected="true"]')).color === tokenColor('--selection-fg'), 'True selection not readable in editor portal')
      assertWithinViewport(q('.select-menu-popover'), 'Editor model portal')
      if (presentation === 'embedded') {
        const menu = q('.select-menu-popover').getBoundingClientRect()
        const bounds = q('.media-workspace-dialog__body').getBoundingClientRect()
        check(menu.left >= bounds.left + 11 && menu.right <= bounds.right - 11 && menu.top >= bounds.top + 11 && menu.bottom <= bounds.bottom - 11, 'Editor model portal escapes its parent media boundary')
      }
      await key('Escape')
      check(button('Editor model').textContent?.includes('Model Alpha'), 'Focus changed actual model value')
      const count = savedMasks.length
      await click(q<HTMLButtonElement>('.image-mask-editor__save'))
      await wait(() => savedMasks.length === count + 1, 'actual UI local mask export')
      if (count % 2) check(savedMasks[count] === savedMasks[count - 1], 'Theme changed actual UI brush mask export')
      const bytes = new Uint8Array(await exportTransparentEditMask(160, 100, strokes))
      const signature = Array.from(bytes).join(',')
      if (exported) check(signature === exported, 'Theme changes exported mask pixels')
      exported = signature
      const mask = await createImageBitmap(new Blob([bytes.buffer], { type: 'image/png' }))
      const pixels = document.createElement('canvas'); pixels.width = 160; pixels.height = 100
      const painter = pixels.getContext('2d')!
      painter.drawImage(mask, 0, 0)
      check(painter.getImageData(80, 50, 1, 1).data[3] === 0 && painter.getImageData(0, 0, 1, 1).data[3] === 255, 'Mask alpha semantics changed')
      paintImageAnnotationCanvas(painter, 160, 100, [{ tool: 'arrow', size: 0.1, points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }] }])
      const annotationPixels = pixels.toDataURL()
      if (annotated) check(annotationPixels === annotated, 'Theme changes annotation pixels')
      annotated = annotationPixels
      check(source.toDataURL() === src, 'Display theme changed original pixels')
      flushSync(showError)
      await paint()
      const close = q<HTMLButtonElement>('.notification-dismiss')
      check(!close.closest('[inert],[aria-hidden="true"]'), 'Editor notification is inert')
      check(close.closest(presentation === 'modal' ? '.image-mask-editor__window' : '.media-workspace-dialog'), 'Notification not physically owned by the current editor modal')
      await auditBridge().capture(`editor-${presentation}-${theme}`)
      await click(close)
      check(!document.querySelector('.notification-card'), 'Trusted pointer failed to close editor error')
      check(q<HTMLTextAreaElement>('.image-mask-editor__prompt-field textarea').value === 'Edit 中文', 'Notification close cleared editor draft')
    }
    for (const scale of [1.25, 1.5] as const) {
      await viewport(scale === 1.25 ? 1100 : 880, 781, scale)
      for (const selector of ['.image-mask-editor__window', '.image-mask-editor__tools', '.image-mask-editor__prompt-dock', '.image-mask-editor .media-composer__toolbar', '.image-mask-editor__save']) {
        assertWithinViewport(q(selector), `Narrow ${presentation} ${selector}`)
      }
      check(q('.image-mask-editor__stage').clientHeight > 0, 'Narrow editor loses its media track')
      check(q<HTMLTextAreaElement>('.image-mask-editor__prompt-field textarea').value === 'Edit 中文' && !button('Undo').disabled, 'Editor zoomed viewport discards draft/history')
      await auditBridge().capture(`editor-${presentation}-${scale * 100}`)
    }
    await viewport(1264, 781)
  }
  check(dismissed === 4, 'Notification close coverage incomplete')
  checks.push('editor-modal-embedded-live-theme-and-geometry', 'editor-public-composer-dom-order-and-stable-prompt-focus', 'editor-real-model-body-portal-theme-and-true-selection', 'editor-embedded-parent-modal-and-popover-boundary', 'real-brush-history-zoom-draft-live-theme-persistence', 'actual-ui-local-mask-export-theme-invariance', 'local-raster-mask-alpha-annotation-and-source-theme-invariance', 'real-pointer-notification-dismiss-editor-modal-owned-layer')
}

async function brandAudit() {
  flushSync(() => root.render(shell(h('div', null, 'Workspace'))))
  await paint()
  const mark = q('.brand-mark')
  for (const theme of ['light', 'dark']) {
    await themeChange(theme)
    for (const scale of [1, 1.25, 1.5] as const) {
      await viewport(1264, 781, scale)
      const r = mark.getBoundingClientRect()
      check(Math.abs(r.width - 36) < 0.05 && Math.abs(r.height - 36) < 0.05, `Brand occupied size changed: ${r.width} x ${r.height}`)
      check(css(mark).backgroundColor === 'rgba(0, 0, 0, 0)' && css(mark).boxShadow === 'none', 'Brand retains dark tile or shadow')
      check(getComputedStyle(mark, '::before').maskImage !== 'none', 'Brand does not use transparent resource')
      await auditBridge().capture(`brand-${theme}-${scale * 100}`)
    }
  }
  checks.push('brand-sidebar-theme-resource-36px-stable-zoom')
}

runRendererAudit(async () => {
  if (scope === 'portrait') await portraitAudit()
  else if (scope === 'template') await templateAudit()
  else if (scope === 'fields') await fieldsAudit()
  else if (scope === 'editor') await editorAudit()
  else if (scope === 'brand') await brandAudit()
  else throw Error(`Unknown appearance scope ${scope}`)
  return { checks, viewport: { width: innerWidth, height: innerHeight, zoom }, composition: 'Synthetic composition events; physical Windows IME unrun', supplier: 'Unrun' }
})
