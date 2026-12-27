import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, runRendererAudit } from '../../test-support/rendererAuditClient'
import { saveFixturePreferences } from './uiOptimizationAppFixture'
import { fixtureApi } from './uiOptimizationFixtures'
import { realClick, bounds, viewport, bounded, key, settle, setTaskPanelOpen, dismissTaskPanelOverlay, applyLightEnglishPreferences } from './uiOptimizationAuditHelpers'
import './styles/renderer.css'
import '@xyflow/react/dist/style.css'

let creativeMutationCalls = 0, animationManagementCalls = 0, supplierCalls = 0
// Read-only shell fixtures: rendering Settings must not install or submit work.
const creative = async (request: { type: string }) => {
  if (request.type === 'snapshot') return { snapshot: { projects: [], sessions: [], tasks: [], documents: [], work: [], links: [], events: [] } }
  if (request.type === 'recentProjectFiles' || request.type === 'listImportedChatHistory' || request.type === 'extensions') return { result: [] }
  if (request.type === 'settings') return { result: { revision: 0, settings: { modelId: '', providerId: '', runtimeExecutable: '', inferenceConcurrency: 2, mediaConcurrency: 2, generationBudget: 20, renderConcurrency: 1, creationMode: 'canvas' } } }
  if (request.type === 'readiness') return { result: { runtime: { state: 'ready' }, model: { state: 'ready' }, run: { state: 'idle' }, models: [], canSubmit: true, blockers: [], queue: [] } }
  if (request.type === 'reviewLocations') return { result: { items: [] } }
  if (request.type === 'conversationEvents') return { result: { events: [], lastSequence: 0 } }
  creativeMutationCalls++
  throw new Error(`Forbidden creative action in shell fixture: ${request.type}`)
}
const animation = {
  environment: async () => ({ available: false, compiler: 'Layout-only TypeScript fixture', renderer: 'Layout-only Chromium sandbox fixture', encoder: 'Layout-only FFmpeg fixture', fonts: [], libraries: [], components: [], cache: { compiles: 0, previews: 0 }, maxDimension: 1920, maxSeconds: 60, error: 'animation_environment_reinstall_required' }),
  manageEnvironment: async () => { animationManagementCalls++; throw new Error('Forbidden animation maintenance in shell fixture') },
}
const api = new Proxy(fixtureApi, {
  get(target, key) {
    if (key === 'projectFileWindow') return false
    if (key === 'listCanvasPlugins') return async () => ({ plugins: [], statuses: [] })
    if (key === 'subscribeWorkflowEvents') return async (request: object) => ({ ...request, subscriptionToken: 'ui-settings' })
    if (key === 'unsubscribeWorkflowEvents') return async () => ({})
    if (key === 'patchUserPreferences') return saveFixturePreferences
    if (key === 'creative') return creative
    if (key === 'animation') return animation
    if (typeof key === 'string' && /^(test|generate|submit|sync|previewProvider)/u.test(key)) return async () => { supplierCalls++; throw new Error(`Forbidden supplier operation: ${key}`) }
    return Reflect.get(target, key)
  },
})
const pageKeys = ['general', 'creation', 'api', 'models', 'assistant', 'storage', 'shortcuts', 'extensions', 'animation', 'network', 'diagnostics'] as const
const navigation = {
  zh: ['通用', '创作偏好', '供应商', '模型管理', '创作助手', '对象存储', '快捷键', '扩展', '动画环境', '网络', '关于与诊断'],
  en: ['General', 'Creation defaults', 'Providers', 'Model management', 'Creative Assistant', 'Object storage', 'Shortcuts', 'Extensions', 'Animation environment', 'Network', 'About & diagnostics'],
}
const settingsPages = (modal: HTMLElement, language: 'zh' | 'en') => {
  const pages = [...modal.querySelectorAll<HTMLButtonElement>('.settings-nav > button')]
  const labels = pages.map(page => page.querySelector('.selection-label')!.textContent!.trim())
  check(pages.length === pageKeys.length && JSON.stringify(labels) === JSON.stringify(navigation[language]), `Settings lost its eleven-page ${language} order: ${JSON.stringify(labels)}`)
  check(pages.every((page, index) => page.dataset.settingsSection === pageKeys[index]), 'Wrong settings section behind label')
  return Object.fromEntries(pageKeys.map((key, index) => [key, pages[index]!])) as Record<typeof pageKeys[number], HTMLButtonElement>
}
Object.assign(window, { videoTool: api })
const host = document.createElement('div'); host.id = 'root'; document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content') && !visible('.loading-pane'), 'complete App')
  await settle()
  const geometry: unknown[] = []
  for (const size of [{ width: 1264, height: 781, zoom: 1 as const }, { width: 980, height: 640, zoom: 1 as const }, { width: 1264, height: 781, zoom: 1.5 as const }]) {
    await viewport(size.width, size.height, size.zoom)
    const opener = button('设置', visible('.app-navigation-rail')), before = bounds(visible('.workspace')!)
    await realClick(opener)
    const modal = await wait(() => visible<HTMLElement>('.settings-modal'), 'real Settings modal')
    const pages = settingsPages(modal, 'zh')
    await realClick(pages.general)
    const general = await wait(() => visible<HTMLElement>('.general-settings-fields'), 'General settings section')
    bounded(modal, 'Settings modal')
    check(JSON.stringify(before) === JSON.stringify(bounds(visible('.workspace')!)), 'Settings moved App')
    check(!modal.querySelector('.diagnostics-settings'), 'Settings mounted Diagnostics in the background')
    const controls = general.querySelectorAll<HTMLButtonElement>('.select-menu-button')
    check(controls.length >= 4, 'Theme, language, zoom and startup selectors must be present')
    for (const control of controls) {
      control.scrollIntoView({block: 'nearest'})
      await settle()
      bounded(control, 'General setting selector')
      const box = control.getBoundingClientRect()
      check(control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)), 'General setting selector clipped')
    }
    geometry.push({ ...size, modal: bounds(modal), general: bounds(general) })
    await auditBridge().capture(`settings-eleven-pages-shell-${size.width}-${Math.round(size.zoom * 100)}`)
    await realClick(button('关闭', modal))
    await wait(() => document.activeElement === opener, 'Settings opener focus')
  }
  await viewport(1264, 781)
  await realClick(button('画板', visible('.app-navigation-rail')))
  await realClick(await wait(() => visible<HTMLElement>('.workspace-item-row[data-kind="canvas"] .workspace-item-select'), 'Canvas item'))
  await wait(() => visible('.canvas-toolbar'), 'real Canvas toolbar')
  await settle()
  for (const size of [{ width: 1264, height: 781, zoom: 1 as const }, { width: 980, height: 640, zoom: 1 as const }, { width: 1264, height: 781, zoom: 1.25 as const }, { width: 1264, height: 781, zoom: 1.5 as const }]) {
    await viewport(size.width, size.height, size.zoom)
    const projects = visible<HTMLElement>('.canvas-project-menu > button')!
    const saved = visible<HTMLElement>('.canvas-save-indicator')!
    check(!visible('.canvas-recovery-toolbar-button') && !visible('.canvas-recovery-notice'), 'Zero pending drafts exposed a recovery entry')
    check(projects.closest('.canvas-workbench .canvas-toolbar') && [...document.querySelectorAll('.app-shell .canvas-project-menu')].every(menu => menu.closest('.canvas-workbench .canvas-toolbar')), 'Project operations escaped the Canvas toolbar')
    bounded(projects, 'Canvas project menu'); bounded(saved, 'Canvas saved indicator')
    const rail = visible<HTMLElement>('.app-navigation-rail')!
    check(rail.getBoundingClientRect().width === 56 && rail.scrollWidth <= rail.clientWidth + 1, 'Fixed icon rail has horizontal overflow or changed width')
    await setTaskPanelOpen(true)
    const sidebar = visible<HTMLElement>('.workbench-task-panel')!
    check(sidebar.scrollWidth <= sidebar.clientWidth + 1 && sidebar.querySelector<HTMLElement>('.workspace-folder-list')!.scrollWidth <= sidebar.querySelector<HTMLElement>('.workspace-folder-list')!.clientWidth + 1, 'Narrow task panel has horizontal overflow: ' + JSON.stringify({ panel: [sidebar.scrollWidth, sidebar.clientWidth], tree: [sidebar.querySelector<HTMLElement>('.workspace-folder-list')!.scrollWidth, sidebar.querySelector<HTMLElement>('.workspace-folder-list')!.clientWidth] }))
    bounded(visible('.workspace-item-row[data-kind="canvas"] .workspace-item-select')!, 'Canvas item in narrow sidebar')
    check(!visible('.error-toast'), 'Settings left an error after closing')
    geometry.push({ ...size, projects: bounds(projects), saved: bounds(saved) })
    await auditBridge().capture(`canvas-recovery-shell-${size.width}-${Math.round(size.zoom * 100)}`)
    await dismissTaskPanelOverlay()
    await realClick(projects)
    const menu = visible<HTMLElement>('.project-command-menu')!
    await settle(); bounded(menu, 'Canvas project choices')
    check(!menu.innerText.includes('未保存内容'), 'Zero drafts left a recovery menu item')
    await realClick(button('打开画板工程', menu))
    const transfer = await wait(() => visible<HTMLElement>('.project-transfer-panel'), 'Canvas import dialog')
    check(button('打开', transfer).disabled, 'Open without a selected project became actionable')
    await realClick(button('取消操作', transfer))
    await wait(() => !visible('.project-transfer-panel') && document.activeElement === projects, 'return to current Canvas and project menu focus')

  }
  await viewport(1264, 781)
  await applyLightEnglishPreferences()
  const opener = button('Settings', visible('.app-navigation-rail'))
  await realClick(opener)
  const settings = await wait(() => visible<HTMLElement>('.settings-modal'), 'English Settings')
  const pages = settingsPages(settings, 'en')
  await realClick(pages.general)
  await wait(() => visible('.general-settings-fields'), 'English General settings')
  check(!settings.querySelector('.diagnostics-settings'), 'English Settings mounted Diagnostics')
  await viewport(1264, 781, 1.25)
  bounded(settings, 'English light Settings')
  await auditBridge().capture('settings-eleven-pages-shell-light-en-125')
  await key('Escape')
  await wait(() => !visible('.settings-modal'), 'native Escape closes Settings')
  check(document.activeElement === opener, 'Native Escape failed to restore Settings focus')
  check(creativeMutationCalls === 0 && animationManagementCalls === 0 && supplierCalls === 0, `Unexpected actions: creative=${creativeMutationCalls}, animation=${animationManagementCalls}, supplier=${supplierCalls}`)
  return { checks: ['complete-app-eleven-page-settings', 'complete-app-recovery-toolbar'], navigation, pageKeys, creativeMutationCalls, animationManagementCalls, supplierCalls, geometry, bridge: 'in-memory, no production profile or provider calls' }
})
