import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { CreativeReadiness } from '../../../shared/creative/contracts'
import App from '../App'
import { WORKBENCH_PANEL_PREFERENCE_KEY } from '../components/workspace/WorkbenchPanelPreferences'
import { diagnosticsUiFixture } from '../components/settings/DiagnosticsSettingsPanel.test-support'
import {
  auditBridge, assertAudit as check, nextPaint as paint, waitForAudit as wait,
  auditButton as button, visibleAuditElement as visible, setAuditValue as fill, runRendererAudit,
} from '../../../test-support/rendererAuditClient'
import '../styles/renderer.css'
import '@xyflow/react/dist/style.css'

const options = new URLSearchParams(location.hash.slice(1))
const language = options.get('language') === 'en' ? 'en' : 'zh'
const theme = options.get('theme') === 'light' ? 'light' : 'dark'
const zoom = Number(options.get('zoom') ?? 1) as 1 | 1.25 | 1.5
const settings = createDefaultVideoToolSettings()
settings.interfaceLanguage = language
settings.appearanceTheme = theme
const chat = { id: 'settings-layout-chat', kind: 'chat', title: 'Preserved editor', sortOrder: 0, createdAt: '2026-10-15T00:00:00Z', updatedAt: '2026-10-15T00:00:00Z' }
const session = { projects: [], conversations: [], folders: [], workspaceItems: [chat], activeWorkspaceItem: chat }
let networkSaves = 0, networkSaveAttempts = 0, storageSaves = 0, supplierCalls = 0, diagnosticReads = 0
let creativeMutationCalls = 0, animationManagementCalls = 0, animationEnvironmentReads = 0
let localMcpStatusReads = 0, localMcpControlsSafe = false
let networkRevision = 1, preferenceRevision = 0
const definition = {
  id: 'openai-compatible', displayNameKey: 'provider.openaiCompatible.label',
  vendorGroupId: 'openai', vendorGroupLabelKey: 'provider.openaiCompatible.label',
  classification: 'custom', mediaKinds: ['text'], officialUrlPreset: 'https://layout.invalid/v1',
  setupFields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true }, { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text', required: true }],
  manualTemplates: [{ id: 'openai-compatible-text-v1', version: 1, mediaKind: 'text', labelKey: 'template', upstreamModelIds: ['layout-model'] }],
}
const installation = {
  id: 'layout-provider', providerDefinitionId: definition.id, displayName: 'Layout provider',
  vendorGroupId: 'openai', connectionKind: 'custom', mediaKinds: ['text'], enabled: true,
  modelCount: 1, configurationRevision: '1', configurationStatus: { state: 'ready' },
  fieldStatuses: [{ key: 'baseUrl', configured: true }, { key: 'apiKey', configured: true }],
}
const assistantReadiness: CreativeReadiness = {
  runtime: { state: 'missing', version: '1.19.5', compatibleVersion: '1.19.5', updateAvailable: true },
  model: { state: 'missing' }, models: [], canSubmit: false, blockers: [], run: { state: 'idle' }, queue: [],
}
const api = new Proxy({
  getSettings: async () => structuredClone(settings),
  getSessionState: async () => structuredClone(session),
  // Layout-only read fixtures. Opening settings must never install a runtime,
  // run a model/tool, change extension scope or maintain animation resources.
  creative: async (request: { type: string }) => {
    if (request.type === 'snapshot') return { snapshot: { projects: [], sessions: [], tasks: [], documents: [], work: [], links: [], events: [] } }
    if (request.type === 'listImportedChatHistory' || request.type === 'extensions') return { result: [] }
    if (request.type === 'settings') return { result: { revision: 0, settings: { modelId: '', providerId: '', runtimeExecutable: '', inferenceConcurrency: 2, mediaConcurrency: 2, generationBudget: 20, renderConcurrency: 1, creationMode: 'canvas' } } }
    if (request.type === 'readiness') return { result: structuredClone(assistantReadiness) }
    if (request.type === 'localMcpStatus') { localMcpStatusReads++; return { result: { enabled: false, listening: false, revision: 0, port: 32177, protocolVersion: '2025-11-25', authentication: 'hoodmagic-local-token', clients: [] } } }
    creativeMutationCalls++
    throw new Error(`Forbidden creative action in layout fixture: ${request.type}`)
  },
  animation: {
    environment: async () => {
      animationEnvironmentReads++
      return { available: false, compiler: 'Layout-only TypeScript fixture', renderer: 'Layout-only Chromium sandbox fixture', encoder: 'Layout-only FFmpeg fixture', fonts: [], libraries: [], components: [], cache: { compiles: 0, previews: 0 }, maxDimension: 1920, maxSeconds: 60, error: 'animation_environment_reinstall_required' }
    },
    manageEnvironment: async () => { animationManagementCalls++; throw new Error('Forbidden animation maintenance in layout fixture') },
  },
  listProviderRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], retiredModels: [], defaults: {} }),
  listAssets: async () => ({ items: [], rejectedItems: [], pageNumber: 1, pageSize: 60, totalCount: 0 }),
  listAssetGroups: async () => ({ groups: [] }),
  listChatTimeline: async () => ({ workspaceItemId: chat.id, items: [], total: 0 }),
  getChatAudioConfiguration: async () => ({ schemaVersion: 1, models: [], voices: [], defaults: {} }),
  setChatVideoDraft: async (_id: string, draft: unknown) => structuredClone(draft),
  listProviderInstallationDefinitions: async () => ({ registryFingerprint: 'settings-layout-fixture', definitions: [definition] }),
  listProviderInstallations: async () => [installation],
  getProviderInstallationEditorData: async () => ({ id: installation.id, displayName: installation.displayName, editableValues: { baseUrl: 'https://layout.invalid/v1' }, fieldStatuses: installation.fieldStatuses }),
  listManagedProviderModels: async () => [{ id: 'layout-model', providerInstallationId: installation.id, mediaKind: 'text', displayName: 'Layout text model', upstreamModel: 'layout-model', enabled: true, runtimeReadiness: 'ready', availability: 'available', catalogSource: 'manual', supportState: 'supported', lifecycle: 'managed', isDefault: false }],
  getNetworkConfiguration: async () => ({ version: 1, mode: 'manual', revision: networkRevision, manualProxy: { protocol: 'http', host: 'saved.proxy', port: 8080, authEnabled: false, hasSavedPassword: false } }),
  saveNetworkConfiguration: async () => {
    networkSaveAttempts++
    if (networkSaveAttempts === 1) throw new Error('network_configuration_unavailable')
    networkSaves++; networkRevision++
    return { version: 1, mode: 'manual', revision: networkRevision, manualProxy: { protocol: 'http', host: 'saved-via-header.proxy', port: 8080, authEnabled: false, hasSavedPassword: false } }
  },
  listObjectStorageConnections: async () => [],
  getObjectStorageConfig: async () => structuredClone(settings.objectStorage),
  saveObjectStorageConnection: async (config: typeof settings.objectStorage) => { storageSaves++; return { ...config, connectionId: 'settings-layout-storage' } },
  getGenerationStorageMaintenanceSnapshot: async () => ({ available: false, backups: [], orphanPlans: [] }),
  getDiagnosticSnapshot: async () => { diagnosticReads++; return diagnosticsUiFixture() },
  exportDiagnosticBundle: async () => ({ cancelled: true }),
  queryGenerationHistory: async () => ({ revision: 1, items: [], summary: { totalAttempts: 0, succeededAttempts: 0, failedAttempts: 0, cancelledAttempts: 0, interruptedAttempts: 0, activeAttempts: 0, confirmedTokens: 0, estimatedTokens: 0, reportedAttempts: 0, estimatedAttempts: 0, partialAttempts: 0, unavailableAttempts: 0 } }),
  patchUserPreferences: async (request: { operationId: string; patch: Partial<typeof settings> }) => {
    Object.assign(settings, request.patch)
    return { operationId: request.operationId, revision: ++preferenceRevision, preferences: { appearanceTheme: settings.appearanceTheme, interfaceLanguage: settings.interfaceLanguage } }
  },
}, {
  get(target, key) {
    if (key in target) return target[key as keyof typeof target]
    if (typeof key === 'string' && key.startsWith('on')) return () => () => {}
    if (typeof key === 'string' && /^(test|generate|submit|sync|previewProvider)/u.test(key)) return async () => { supplierCalls++; throw new Error(`Forbidden supplier operation: ${key}`) }
    if (typeof key === 'string' && key.startsWith('list')) return async () => []
    return async () => { throw new Error(`Unimplemented isolated settings operation: ${String(key)}`) }
  },
})
Object.assign(window, { videoTool: api })
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
const root = createRoot(host)
flushSync(() => root.render(h(App)))
const nav = (label: string) => button(label, document.querySelector('.app-navigation-rail')!)
const workbench = () => nav(language === 'zh' ? '工作台' : 'Workbench')
const nativeKey = async (keyCode: string) => {
  for (const type of ['keyDown', 'keyUp'] as const) await auditBridge().input({ type, keyCode })
  await paint()
}
const realClick = async (element: HTMLElement) => {
  element.scrollIntoView({ block: 'nearest' })
  await paint()
  const box = element.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2
  check(box.width > 0 && box.height > 0 && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight, 'Settings click escaped the viewport')
  check(element.contains(document.elementFromPoint(x, y)), `Settings click occluded: ${element.textContent}`)
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const)
    await auditBridge().input({ type, x: x * zoom, y: y * zoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
  await paint()
}
const assertDensity = (owner: HTMLElement, label: string): number => {
  const controls = [...owner.querySelectorAll<HTMLElement>('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),select,.select-menu-button')].filter((element) => element.getBoundingClientRect().height > 0)
  for (const control of controls) {
    const style = getComputedStyle(control)
    check(Math.abs(control.getBoundingClientRect().height - 32) < 1 && style.fontSize === '13px', `${label}: field must be 32px with 13px text: ${control.outerHTML.slice(0, 160)} / ${JSON.stringify({ height: control.getBoundingClientRect().height, font: style.fontSize })}`)
    check([style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].every((width) => width === '0px'), `${label}: field gained a border`)
  }
  for (const action of owner.querySelectorAll<HTMLElement>('.primary-button,.secondary-button,.settings-save-button,.icon-button')) {
    if (!action.getBoundingClientRect().height) continue
    check(action.getBoundingClientRect().height >= 32 && getComputedStyle(action).minHeight === '32px', `${label}: action lost its compact click target`)
  }
  for (const help of owner.querySelectorAll<HTMLElement>('.settings-field-help,.notice,.diagnostics-note')) {
    if (help.getBoundingClientRect().height) check(getComputedStyle(help).fontSize === '12px' && parseFloat(getComputedStyle(help).lineHeight) <= 20, `${label}: helper text is too large or loose`)
  }
  return controls.length
}

runRendererAudit(async () => {
  await wait(() => visible<HTMLTextAreaElement>('.media-composer textarea') && document.documentElement.lang === (language === 'zh' ? 'zh-CN' : 'en-US'), 'configured full App')
  await auditBridge().viewport({ width: Number(options.get('width')), height: Number(options.get('height')), zoom })
  await paint()
  check(document.querySelectorAll('.app-navigation-footer button').length === 1 && !document.querySelector('.workbench-task-panel-toggle'), 'Redundant permanent panel toggle remains')
  const editor = visible<HTMLElement>('.workbench-editor-pane')!
  const prompt = visible<HTMLTextAreaElement>('.media-composer textarea')!
  await fill(prompt, '保留的布局草稿 / retained layout draft')
  if (!visible('.workbench-task-panel')) await realClick(workbench())
  const collapse = visible<HTMLButtonElement>('.workbench-task-panel-collapse')!
  await auditBridge().input({ type: 'mouseMove', x: 10, y: 10 })
  workbench().focus()
  await paint()
  check(getComputedStyle(collapse).backgroundColor === 'rgba(0, 0, 0, 0)', 'Panel collapse action has a filled idle surface')
  await auditBridge().capture('workbench-collapse-idle')
  const collapseBox = collapse.getBoundingClientRect()
  await auditBridge().input({ type: 'mouseMove', x: (collapseBox.x + collapseBox.width / 2) * zoom, y: (collapseBox.y + collapseBox.height / 2) * zoom })
  await wait(() => collapse.matches(':hover') && getComputedStyle(collapse).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Collapse hover is discoverable after the native move')
  await realClick(collapse)
  check(!visible('.workbench-task-panel') && document.activeElement === workbench() && workbench().hasAttribute('data-task-panel-reopen'), 'Collapse lost the only contextual reopen target or its focus')
  check(JSON.parse(localStorage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY)!).collapsed === true, 'Explicit collapse preference was not persisted')
  await auditBridge().capture('workbench-contextual-reopen')
  await nativeKey('Enter')
  check(visible('.workbench-task-panel') && !workbench().hasAttribute('data-task-panel-reopen'), 'Keyboard reopen failed or left a redundant entry')
  await auditBridge().input({ type: 'mouseMove', x: 10, y: 10 })
  collapse.focus()
  await paint()
  check(collapse.matches(':focus-visible') && getComputedStyle(collapse).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Collapse keyboard focus has no neutral feedback')
  await auditBridge().capture('workbench-collapse-focus')
  await nativeKey('Enter')
  check(visible('.workbench-editor-pane') === editor && visible<HTMLTextAreaElement>('.media-composer textarea') === prompt, 'Panel layout remounted the editor')
  await realClick(nav(language === 'zh' ? '设置' : 'Settings'))
  await wait(() => visible('.settings-nav'), 'Settings hub')
  await Promise.all(visible<HTMLElement>('.settings-modal')!.getAnimations().map((animation) => animation.finished))
  await paint()
  const content = visible<HTMLElement>('.settings-content')!
  const modalHeader = visible<HTMLElement>('.settings-modal-header')!
  check(Math.abs(modalHeader.getBoundingClientRect().height - 52) < 1 && getComputedStyle(modalHeader.querySelector('h2')!).fontSize === '18px', 'Settings modal header is not compact')
  check(getComputedStyle(content).paddingLeft === '16px' && getComputedStyle(content).paddingRight === '16px' && getComputedStyle(content).scrollbarGutter === 'stable', 'Settings density changed safe horizontal bounds or scrollbar gutter')
  const pages = [...document.querySelectorAll<HTMLButtonElement>('.settings-nav > button')]
  const pageKeys = ['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks'] as const
  type PageKey = typeof pageKeys[number]
  const navigation = pages.map((page) => page.querySelector('.selection-label')!.textContent!.trim())
  const expectedNavigation = language === 'zh'
    ? ['通用', '供应商', '模型管理', '对象存储', '创作助手', '扩展', '动画环境', '网络', '任务']
    : ['General', 'Providers', 'Model management', 'Object storage', 'Creative Assistant', 'Extensions', 'Animation environment', 'Network', 'Tasks']
  check(pages.length === pageKeys.length && JSON.stringify(navigation) === JSON.stringify(expectedNavigation), 'Settings must retain nine correctly ordered, localized pages including Assistant, Skills/MCP and animation environment')
  check(!pages.some((page) => /诊断|Diagnostics/u.test(page.textContent ?? '')) && !document.querySelector('.diagnostics-settings'), 'Diagnostics remains in settings navigation or mounts in the background')
  for (const page of pages) {
    const style = getComputedStyle(page), label = page.querySelector<HTMLElement>('.selection-label')!
    check(style.minHeight === '32px' && style.fontSize === '13px' && style.lineHeight === '20px', 'Settings navigation must retain 32px minimum targets with 13px text')
    check(Math.abs(page.getBoundingClientRect().height - Math.max(32, label.getBoundingClientRect().height + 12)) < 1, 'Settings navigation added excess space or clipped a localized label')
  }
  const select = async (page: PageKey) => {
    await realClick(pages[pageKeys.indexOf(page)]!)
    content.scrollTop = 0
    await paint()
    return visible<HTMLElement>('.settings-content > .settings-retained-section')!
  }
  const sections = []
  let densityControls = 0, nestedDensity = false, providerMenuBounded = false, creativePagesChecked = 0
  for (const [page, key] of pageKeys.entries()) {
    const owner = await select(key)
    await wait(() => !owner.querySelector('[aria-busy="true"]'), 'settings page settled')
    const creative = key === 'assistant' || key === 'extensions' || key === 'animation'
    const panel = owner.querySelector<HTMLElement>(':scope > .settings-panel, :scope > .canonical-usage-panel, :scope > .creative-settings')!
    check(panel, `Page ${key} did not mount its real settings panel`)
    const header = panel.querySelector<HTMLElement>(':scope > .settings-panel-heading, :scope > .canonical-usage-heading, :scope > h2')!
    const title = header.matches('h2') ? header : header.querySelector<HTMLElement>('h2,h3')!
    if (!creative) {
      check(getComputedStyle(title).fontSize === '18px' && getComputedStyle(title).lineHeight === '26px', `Page ${page} heading is not compact`)
      densityControls += assertDensity(owner, `Page ${page}`)
    } else {
      const expectedTitle = expectedNavigation[pageKeys.indexOf(key)]
      check(title.textContent === expectedTitle && !panel.textContent?.includes('\uFFFD'), `Page ${key} lost readable localized content`)
      const requiredActions = key === 'assistant'
        ? (language === 'zh' ? ['检查更新', '安装助手环境', '测试模型工具能力'] : ['Check updates', 'Install assistant environment', 'Test model tools'])
        : key === 'extensions'
          ? (language === 'zh' ? ['从目录安装 Skill', '刷新扩展'] : ['Install Skill from folder', 'Refresh extensions'])
          : (language === 'zh' ? ['检查动画环境', '修复内置动画环境', '查看环境日志'] : ['Check animation environment', 'Repair bundled environment', 'View environment logs'])
      for (const label of requiredActions) check(button(label, panel), `Page ${key} lost its owned control ${label}`)
      if (key === 'assistant') {
        check(!panel.querySelector<HTMLDetailsElement>('.creative-advanced')?.open, 'Assistant advanced configuration must start collapsed')
        check(panel.querySelectorAll('.creative-runtime-actions button').length === 2, 'A missing assistant environment must retain one update check and one install action')
        check(button(language === 'zh' ? '测试模型工具能力' : 'Test model tools', panel).disabled, 'A missing environment must not permit a real model probe')
        check(panel.querySelector('.creative-model-test')?.textContent?.includes(language === 'zh' ? '可能产生费用' : 'may incur charges'), 'Explicit model testing must retain its adjacent fee notice')
      }
      if (key === 'extensions') {
        const advanced = [...panel.querySelectorAll<HTMLDetailsElement>(':scope > .creative-advanced')]
        const expectedSummaries = language === 'zh' ? ['从仓库添加 Skill', '新增 MCP'] : ['Add Skill from repository', 'Add MCP']
        check(advanced.length === 2 && advanced.every((details, index) => !details.open && details.querySelector(':scope > summary')?.textContent === expectedSummaries[index]), 'Repository Skill and MCP forms must each start collapsed with their original controls')
        for (const details of advanced) await realClick(details.querySelector<HTMLElement>('summary')!)
        for (const label of language === 'zh' ? ['安装指定版本 Skill', '保存 MCP 配置'] : ['Install pinned Skill', 'Save MCP configuration']) check(button(label, panel), `Extensions lost its on-demand control ${label}`)
        for (const details of advanced) await realClick(details.querySelector<HTMLElement>('summary')!)
        check(advanced.every(details => !details.open), 'Repository Skill and external MCP forms failed to close after inspection')
        const local = panel.querySelector<HTMLElement>(':scope > .creative-local-native-mcp')!
        check(local, 'Extensions lost the existing local native MCP section')
        const enable = button(language === 'zh' ? '启用本机接口' : 'Enable local endpoint', local)
        await wait(() => !enable.disabled && local.querySelector('[data-native-mcp-state="disabled"]'), 'read-only default-closed native MCP state')
        const grants = local.querySelector<HTMLDetailsElement>(':scope > .creative-advanced')!
        check(grants && !grants.open && grants.querySelector('summary')?.textContent === (language === 'zh' ? '客户端授权' : 'Client grants'), 'Local client grants must be a distinct initially collapsed form')
        const readsBefore = localMcpStatusReads
        await realClick(button(language === 'zh' ? '读取接口状态' : 'Read endpoint status', local))
        await wait(() => localMcpStatusReads > readsBefore && !enable.disabled, 'explicit local MCP status read')
        check(local.querySelector('[data-native-mcp-state="disabled"]') && !local.querySelector('.creative-native-mcp-credential'), 'Reading local MCP status enabled the endpoint or disclosed a credential')
        await realClick(grants.querySelector<HTMLElement>('summary')!)
        check(grants.open && grants.querySelector('input') && grants.querySelector('select,button[aria-haspopup="listbox"]'), 'Local client grant controls did not open')
        check(button(language === 'zh' ? '创建客户端及独立会话' : 'Create client and independent conversation', grants).disabled, 'An unnamed, unbound local client must not be created')
        await realClick(grants.querySelector<HTMLElement>('summary')!)
        check(!grants.open && !enable.disabled, 'Local grant inspection changed the endpoint controls')
        localMcpControlsSafe = true
      }
      check(!panel.querySelector<HTMLDetailsElement>('.creative-diagnostics')?.open, 'Creative diagnostics must start collapsed')
      if (key === 'animation') await wait(() => panel.querySelector('output')?.textContent?.includes('Layout-only TypeScript fixture'), 'read-only animation environment fixture')
      const contentBounds = content.getBoundingClientRect()
      for (const control of panel.querySelectorAll<HTMLElement>('input,textarea,button')) {
        const box = control.getBoundingClientRect()
        if (!box.width || !box.height) continue
        check(box.left >= contentBounds.left + 15 && box.right <= contentBounds.left + content.clientWidth - 15, `Page ${key} control escapes safe content width`)
      }
      creativePagesChecked++
    }
    if (key === 'general') {
      check(getComputedStyle(owner.querySelector('.general-settings-fields')!).gap === '12px' && getComputedStyle(owner.querySelector('.general-settings-fields')!).marginTop === '0px', 'General settings retained its oversized field spacing')
    }
    if (key === 'api') {
      await wait(() => owner.querySelector<HTMLInputElement>('input[name="baseUrl"]')?.value.includes('layout.invalid'), 'real provider editor fields')
      densityControls += assertDensity(owner, 'Loaded provider editor')
      await realClick(owner.querySelector<HTMLButtonElement>('.settings-provider-sidebar > button')!)
      const dialog = await wait(() => visible<HTMLElement>('.settings-dialog'), 'nested provider editor')
      await Promise.all(dialog.getAnimations().map((animation) => animation.finished))
      await paint()
      check(dialog.querySelectorAll('input').length >= 3, 'Nested provider fixture has no editable fields')
      check(getComputedStyle(dialog.querySelector('.settings-dialog-header h3')!).fontSize === '18px', 'Nested settings title retained oversized text')
      check(getComputedStyle(dialog.querySelector('.settings-dialog-body')!).paddingLeft === '16px' && getComputedStyle(dialog.querySelector('.settings-dialog-body')!).paddingRight === '16px', 'Nested settings lost shared horizontal bounds')
      densityControls += assertDensity(dialog, 'Nested provider editor')
      nestedDensity = true
      await realClick(dialog.querySelector<HTMLButtonElement>('.settings-dialog-header .icon-button')!)
      await wait(() => !visible('.settings-dialog'), 'nested provider editor closed')
      content.scrollTop = 0
      await paint()
    }
    if (key === 'models') {
      await realClick(owner.querySelector<HTMLButtonElement>('.media-model-filter-provider .select-menu-button')!)
      const menu = await wait(() => visible<HTMLElement>('.select-menu-popover'), 'model provider filter menu')
      const menuBounds = menu.getBoundingClientRect(), contentBounds = content.getBoundingClientRect()
      check(menuBounds.top >= contentBounds.top + 11 && menuBounds.bottom <= contentBounds.bottom - 11,
        `Provider filter escaped the Settings content margin: ${JSON.stringify({ menu: menuBounds.toJSON(), content: contentBounds.toJSON() })}`)
      providerMenuBounded = true
      await auditBridge().capture(`settings-provider-filter-${language}-${Math.round(zoom * 100)}`)
      await nativeKey('Escape')
      content.scrollTop = 0
      await paint()
    }
    if (key === 'tasks') check(owner.querySelector('.canonical-usage-panel'), 'The final navigation item no longer opens Tasks')
    const bounds = content.getBoundingClientRect(), box = panel.getBoundingClientRect(), heading = header.getBoundingClientRect()
    const style = getComputedStyle(content)
    const left = bounds.left + parseFloat(style.paddingLeft)
    const right = bounds.left + content.clientWidth - parseFloat(style.paddingRight)
    check(Math.abs(box.left - left) < 1 && (creative ? box.right <= right + 1 : Math.abs(box.right - right) < 1), `Page ${page} has inconsistent content padding: ${JSON.stringify({ box: box.toJSON(), left, right })}`)
    check(Math.abs(heading.left - left) < 1 && (creative ? heading.right <= right + 1 : Math.abs(heading.right - right) < 1), `Page ${page} header escapes the shared content width`)
    check(content.scrollWidth <= content.clientWidth + 1 && document.body.scrollWidth <= innerWidth + 1, `Page ${page} has horizontal overflow`)
    const modelHeader = panel.querySelector<HTMLElement>('.settings-provider-header:has(> .media-catalog-actions)')
    if (modelHeader && modelHeader.clientWidth >= 500) {
      const title = modelHeader.querySelector<HTMLElement>(':scope > h3')!.getBoundingClientRect()
      const actions = [...modelHeader.querySelectorAll<HTMLButtonElement>('.media-catalog-actions > button')]
        .map((action) => action.getBoundingClientRect())
      check(actions.length === 2 && actions.every((action) => action.top < title.bottom && action.bottom > title.top),
        'Wide provider model heading must keep Fetch/Add actions on the same row')
    }
    for (const action of header.querySelectorAll<HTMLButtonElement>('button')) {
      const actionBox = action.getBoundingClientRect(), x = actionBox.x + actionBox.width / 2, y = actionBox.y + actionBox.height / 2
      check(bounds.right - actionBox.right >= 15, `Page ${page} header action touches the scrollbar`)
      check(action.contains(document.elementFromPoint(x, y)), `Page ${page} header action fails the actual hit-test`)
    }
    sections.push({ page, key, left: box.left, right: box.right, safeEnd: bounds.right - box.right })
    await auditBridge().capture(`settings-page-${page}-${language}-${theme}-${Math.round(zoom * 100)}`)
  }
  const network = await select('network')
  const proxyHost = network.querySelector<HTMLInputElement>('.network-settings-panel input:not([type])')!
  await fill(proxyHost, 'saved-via-header.proxy')
  await realClick(network.querySelector<HTMLButtonElement>('.settings-panel-heading .settings-save-button')!)
  await wait(() => network.querySelector('[role="alert"]') && network.querySelector('.save-button-error'), 'visible network save failure with retry action')
  check(String(proxyHost.value) === 'saved-via-header.proxy', 'Compact layout lost the failed-save draft')
  // Shared fixed feedback may cover the header action until it is dismissed.
  // Exercise the public dismissal before retrying through the real pointer.
  for (let attempt = 0; attempt < 8 && visible('.notification-dismiss'); attempt++)
    await realClick(visible<HTMLButtonElement>('.notification-dismiss')!)
  await realClick(network.querySelector<HTMLButtonElement>('.settings-panel-heading .settings-save-button')!)
  await wait(() => networkSaves === 1, 'real network save header click')
  await fill(proxyHost, 'retained-unsaved.proxy')
  const storage = await select('storage')
  const connectionName = storage.querySelector<HTMLInputElement>('.object-storage-panel > label.field input')!
  await fill(connectionName, 'Saved via safe header')
  await realClick(storage.querySelector<HTMLButtonElement>('.object-storage-panel .settings-panel-heading .settings-save-button')!)
  await wait(() => storageSaves === 1, 'real storage save header click')
  await fill(connectionName, 'Retained unsaved storage name')
  await select('tasks')
  check(diagnosticReads === 0 && !document.querySelector('.diagnostics-settings'), 'Visiting the nine settings pages mounted Diagnostics or read a diagnostic snapshot')
  // Dismiss the deliberately failed save before inspecting the public selector.
  for (let attempt = 0; attempt < 8 && visible('.notification-dismiss'); attempt++)
    await realClick(visible<HTMLButtonElement>('.notification-dismiss')!)
  await select('general')
  const themeSelector = visible<HTMLButtonElement>('.general-settings-select .select-menu-button')!
  await realClick(themeSelector)
  const menu = await wait(() => visible<HTMLElement>('.select-menu-popover--compact [role="listbox"]'), 'public compact General selector')
  await realClick(menu.querySelector<HTMLButtonElement>(`[role="option"][data-value="${theme}"]`)!)
  check(visible('.select-menu-popover--compact [role="listbox"]'), 'Layout change altered public Select keep-open behavior')
  await nativeKey('Escape')
  check(document.activeElement === themeSelector, 'Public selector did not return focus')
  await select('network')
  check(proxyHost.value === 'retained-unsaved.proxy' && network.contains(proxyHost), 'Page switching destroyed the Network draft')
  await select('storage')
  check(connectionName.value === 'Retained unsaved storage name' && storage.contains(connectionName), 'Page switching destroyed the storage draft')
  check(!visible('.error-toast') && !visible('[role="alert"]', content), 'Unexpected fixture error replaced real settings content')
  await realClick(button(language === 'zh' ? '关闭' : 'Close', visible('.settings-modal')!))
  const discard = await wait(() => visible<HTMLElement>('.settings-discard-panel'), 'unsaved draft close barrier')
  await realClick(button(language === 'zh' ? '继续编辑' : 'Continue editing', discard))
  check(connectionName.value === 'Retained unsaved storage name', 'Close barrier discarded the storage draft')
  await realClick(button(language === 'zh' ? '关闭' : 'Close', visible('.settings-modal')!))
  await realClick(button(language === 'zh' ? '放弃未保存修改' : 'Discard unsaved changes', visible('.settings-discard-panel')!))
  await wait(() => !visible('.settings-modal'), 'settings closed')
  check(visible('.workbench-editor-pane') === editor && visible<HTMLTextAreaElement>('.media-composer textarea') === prompt && prompt.value.includes('retained layout draft'), 'Settings layout lost the editor identity or its draft')
  check(creativePagesChecked === 3 && creativeMutationCalls === 0 && animationManagementCalls === 0 && supplierCalls === 0, 'Viewing settings triggered an install, model, extension mutation or animation maintenance action')
  flushSync(() => root.unmount())
  return { sections, navigation, creativePagesSafe: creativePagesChecked === 3, creativeMutationCalls, localMcpStatusReads, localMcpControlsSafe, animationManagementCalls, animationEnvironmentReads, densityControls, nestedDensity, providerMenuBounded, diagnosticReads, failureRetry: networkSaveAttempts === 2, draftsRetained: true, nativeClicks: true, editorRetained: true, networkSaves, storageSaves, supplierCalls }
})
