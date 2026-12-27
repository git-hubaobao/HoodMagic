import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { CreativeReadiness } from '../../../shared/creative/contracts'
import App from '../App'
import { getCopy } from '../i18n'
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
const session = { projects: [], conversations: [], folders: [], workspaceItems: [] }
const createdAt = '2026-10-15T00:00:00Z'
const base = { createdAt, updatedAt: createdAt, revision: 1 }
const project = { ...base, kind: 'project', id: 'layout-project', value: { title: 'Layout', creationMode: 'mixed', brief: '', lifecycle: 'active' } }
const draftText = '保留的布局草稿 / retained layout draft'
const skills = [
  ["project-planning","内容创作","围绕创作目标完成选题、文案、脚本和创意策划，按需组织素材与制作任务。"],
  ["canvas","画布助手","理解当前画布、节点与连接关系，协助整理布局、调整参数和修改工作流。"],
  ["photocraft","图片编辑","在图片编辑器中处理图层、构图、素材组合与视觉细节，保留可编辑结构。"],
  ["editing","视频剪辑","完成素材编排、时间轴剪辑、音画节奏调整、预览审阅与视频导出。"],
  ["director","3D 导演运镜","搭建可编辑的三维场景，设计模型、机位、镜头构图与相机运动。"],
  ["storyboard","分镜本","创作和修改分镜本，组织镜头内容、景别、运镜、时长及画面参考。"],
  ["animation","VibeMotion","通过 Remotion 代码创作可编辑动画，设计动态排版、转场、节奏与音画配合。"],
].map(([slug,name,description])=>({id:'builtin-'+slug,revision:1,value:{kind:'skill',name,description,enabled:true,source:'hoodmagic:builtin',version:'1',projectIds:['*']}}))
const conversation = { ...base, kind: 'session', id: 'layout-session', projectId: project.id,
  value: { title: 'Layout session', workspaceId: 'layout-workspace', role: 'primary', messages: [], draft: 'Layout draft', draftContext: [] } }
let draftSaves = 0
let networkSaves = 0, networkSaveAttempts = 0, storageSaves = 0, storageSaveAttempts = 0
let supplierCalls = 0, diagnosticReads = 0, diagnosticExports = 0
const unexpectedOperations: string[] = []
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
  projectFileWindow: false,
  getSettings: async () => structuredClone(settings),
  getSessionState: async () => structuredClone(session),
  // Layout-only read fixtures. Opening settings must never install a runtime,
  // run a model/tool, change extension scope or maintain animation resources.
  creative: async (request: { type: string; sessionId?: string; expectedRevision?: number; draft?: string }) => {
    if (request.type === 'snapshot') return { snapshot: { projects: [project], sessions: [structuredClone(conversation)], tasks: [], documents: [], work: [], links: [], events: [], lastSequence: 0 } }
    if (request.type === 'saveSessionDraft') {
      check(request.sessionId === conversation.id && request.expectedRevision === conversation.revision && request.draft === draftText, 'Unexpected assistant draft mutation')
      draftSaves++
      conversation.value.draft = draftText
      return { result: { sessionId: conversation.id, revision: ++conversation.revision } }
    }
    if (request.type === 'conversationEvents') return { result: { events: [], lastSequence: 0 } }
    if (request.type === 'reviewLocations') return { result: { items: [] } }
    if(request.type==='extensions')return {result:skills}
    if (['listImportedChatHistory', 'recentProjectFolders', 'recentProjectFiles', 'inspectCanvasOriginal', 'nativeContinuations'].includes(request.type)) return { result: [] }
    if (request.type === 'settings') return { result: { revision: 0, settings: { modelId: '', providerId: '', runtimeExecutable: '', inferenceConcurrency: 2, mediaConcurrency: 2, generationBudget: 20, renderConcurrency: 1, creationMode: 'canvas' } } }
    if (request.type === 'readiness') return { result: structuredClone(assistantReadiness) }
    if (request.type === 'localMcpStatus') { localMcpStatusReads++; return { result: { enabled: false, listening: false, revision: 0, port: 32177, protocolVersion: '2025-11-25', authentication: 'hoodmagic-local-token', clients: [] } } }
    unexpectedOperations.push(request.type)
    creativeMutationCalls++
    throw new Error(`Forbidden creative action in layout fixture: ${request.type}`)
  },
  listCanvasPlugins: async () => ({ statuses: [] }),
  animation: {
    motionTools: async () => ({ phase: 'idle', python: '3.14.11' }),
    installBlender: async () => { animationManagementCalls++; throw new Error('Unexpected Blender installation') },
    environment: async () => {
      animationEnvironmentReads++
      return { available: false, compiler: 'Layout-only TypeScript fixture', renderer: 'Layout-only Chromium sandbox fixture', encoder: 'Layout-only FFmpeg fixture', fonts: [], libraries: [], components: [{ id: 'compiler', status: 'available', version: 'Layout-only TypeScript fixture' }], cache: { compiles: 0, previews: 0 }, maxDimension: 1920, maxSeconds: 60, error: 'animation_environment_reinstall_required' }
    },
    manageEnvironment: async () => { animationManagementCalls++; throw new Error('Forbidden animation maintenance in layout fixture') },
  },
  listProviderRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], retiredModels: [], defaults: {} }),
  listAssets: async () => ({ items: [], rejectedItems: [], pageNumber: 1, pageSize: 60, totalCount: 0 }),
  listAssetGroups: async () => ({ groups: [] }),
  getChatAudioConfiguration: async () => ({ schemaVersion: 1, models: [], voices: [], defaults: {} }),
  setChatVideoDraft: async (_id: string, draft: unknown) => structuredClone(draft),
  listProviderInstallationDefinitions: async () => ({ registryFingerprint: 'settings-layout-fixture', definitions: [definition] }),
  listProviderInstallations: async () => [installation],
  getProviderInstallationEditorData: async () => ({ id: installation.id, displayName: installation.displayName, editableValues: { baseUrl: 'https://layout.invalid/v1' }, fieldStatuses: installation.fieldStatuses }),
  listManagedProviderModels: async () => [{ id: 'layout-model', providerInstallationId: installation.id, mediaKind: 'text', displayName: 'Layout text model', upstreamModel: 'layout-model', enabled: true, runtimeReadiness: 'ready', availability: 'available', catalogSource: 'manual', supportState: 'supported', lifecycle: 'managed', isDefault: false }],
  getNetworkConfiguration: async () => ({ version: 1, mode: 'manual', revision: networkRevision, manualProxy: { protocol: 'http', host: 'saved.proxy', port: 8080, authEnabled: false, hasSavedPassword: false } }),
  saveNetworkConfiguration: async (config: { manualProxy?: { host: string } }) => {
    check(config.manualProxy?.host === 'saved-via-header.proxy', 'Wrong network draft reached the save handler')
    networkSaveAttempts++
    if (networkSaveAttempts === 1) throw new Error('network_configuration_unavailable')
    networkSaves++; networkRevision++
    return { version: 1, mode: 'manual', revision: networkRevision, manualProxy: { protocol: 'http', host: 'saved-via-header.proxy', port: 8080, authEnabled: false, hasSavedPassword: false } }
  },
  listObjectStorageConnections: async () => [],
  getObjectStorageConfig: async () => structuredClone(settings.objectStorage),
  saveObjectStorageConnection: async (config: typeof settings.objectStorage) => {
    check(config.name === 'Saved via safe header', 'Wrong storage draft reached the save handler')
    storageSaveAttempts++
    if (storageSaveAttempts === 1) throw new Error('storage_operation_failed')
    storageSaves++
    return { ...config, connectionId: 'settings-layout-storage' }
  },
  getGenerationStorageMaintenanceSnapshot: async () => ({ available: false, backups: [], orphanPlans: [] }),
  getDiagnosticSnapshot: async () => { diagnosticReads++; return diagnosticsUiFixture() },
  exportDiagnosticBundle: async () => { diagnosticExports++; return { cancelled: true } },
  queryGenerationHistory: async () => ({ revision: 1, items: [], summary: { totalAttempts: 0, succeededAttempts: 0, failedAttempts: 0, cancelledAttempts: 0, interruptedAttempts: 0, activeAttempts: 0, confirmedTokens: 0, estimatedTokens: 0, reportedAttempts: 0, estimatedAttempts: 0, partialAttempts: 0, unavailableAttempts: 0 } }),
  patchUserPreferences: async (request: { operationId: string; patch: Partial<typeof settings> }) => {
    Object.assign(settings, request.patch)
    return { operationId: request.operationId, revision: ++preferenceRevision, preferences: { ...request.patch, appearanceTheme: settings.appearanceTheme, interfaceLanguage: settings.interfaceLanguage } }
  },
}, {
  get(target, key) {
    if (key in target) return target[key as keyof typeof target]
    if (typeof key === 'string' && key.startsWith('on')) return () => () => {}
    if (typeof key === 'string' && /^(test|generate|submit|sync|previewProvider)/u.test(key)) return async () => { unexpectedOperations.push(key); supplierCalls++; throw new Error(`Forbidden supplier operation: ${key}`) }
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
const nativeKey = async (keyCode: string) => {
  for (const type of ['keyDown', 'keyUp'] as const) await auditBridge().input({ type, keyCode })
  await paint()
}
const realClick = async (element: HTMLElement) => {
  check(element, 'Missing native settings click target')
  element.scrollIntoView({ block: 'nearest' })
  await paint()
  const box = element.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2
  check(box.width > 0 && box.height > 0 && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight, 'Settings click escaped the viewport')
  check(element.contains(document.elementFromPoint(x, y)), `Settings click occluded: ${element.textContent}`)
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const)
    await auditBridge().input({ type, x: x * zoom, y: y * zoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
  await paint()
}
const dismissNotifications = async () => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const dismiss = visible<HTMLButtonElement>('.notification-dismiss')
    if (!dismiss) return
    await realClick(dismiss)
  }
  check(!visible('.notification-dismiss'), 'Notifications could not be dismissed')
}
const retryFailedSave = async (owner: HTMLElement, name: 'network' | 'storage') => {
  await wait(() => visible('.notification-card.error-toast'), name + ' save error notification')
  await paint() // Two animation frames for the notification host to reposition.
  const notice = visible('.notification-card.error-toast')
  const save = visible<HTMLButtonElement>('.settings-panel-heading .save-button-error', owner)
  check(notice && save && !save.disabled, name + ' error notification and enabled retry must coexist')
  const dismiss = visible<HTMLButtonElement>('.notification-dismiss', notice)
  check(dismiss && !dismiss.disabled, name + ' error notification must be dismissible')
  const centerHit = (element: HTMLElement) => {
    const box = element.getBoundingClientRect()
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
  }
  const box = save.getBoundingClientRect(), card = notice.getBoundingClientRect()
  const hit = centerHit(save)
  const evidence = {
    name, centerCovered: !save.contains(hit), hitClass: hit?.getAttribute('class'),
    notificationHit: notice.contains(centerHit(notice)), dismissHit: dismiss.contains(centerHit(dismiss)),
    overlap: box.left < card.right && box.right > card.left && box.top < card.bottom && box.bottom > card.top,
  }
  await auditBridge().capture('settings-' + name + '-save-error')
  check(evidence.notificationHit && evidence.dismissHit && !evidence.centerCovered && !evidence.overlap,
    'Error notification and retry must remain independently clickable: ' + JSON.stringify({ evidence, box, card }))
  await realClick(save)
  await dismissNotifications()
  return evidence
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
    if (!help.getBoundingClientRect().height) continue
    const style = getComputedStyle(help)
    const diagnostics = help.matches('.diagnostics-note')
    check(style.fontSize === (diagnostics ? '13px' : '12px') && parseFloat(style.lineHeight) <= (diagnostics ? 21 : 20), `${label}: unexpected helper typography ${style.fontSize}/${style.lineHeight}`)
  }
  return controls.length
}

runRendererAudit(async () => {
  const prompt = await wait(() => {
    const input = visible<HTMLTextAreaElement>('.creative-composer textarea')
    return input?.value === conversation.value.draft && document.documentElement.lang === (language === 'zh' ? 'zh-CN' : 'en-US') && input
  }, 'hydrated Creative Assistant draft')
  const editor = visible('.creative-workspace')!
  await auditBridge().viewport({ width: Number(options.get('width')), height: Number(options.get('height')), zoom })
  await paint()
  check(document.documentElement.dataset.theme === theme, 'Configured theme was not applied')
  check(nav(language === 'zh' ? '创作助手' : 'Creative Assistant').getAttribute('aria-current') === 'page', 'Assistant must own the active workspace')
  check(document.querySelectorAll('.app-navigation-footer button').length === 1 && !document.querySelector('.workbench-task-panel-toggle'), 'Redundant permanent panel toggle remains')
  await fill(prompt, draftText)
  check(visible('.creative-project-question h2')?.textContent===(language==='zh'?'我们在 Layout 中创作什么？':'What should we create in Layout?'),'Missing project title in empty conversation')
  await wait(() => draftSaves === 1 && prompt.value === draftText, 'edited draft saved to the fixture session')
  await auditBridge().capture('assistant-before-settings')
  await realClick(nav(language === 'zh' ? '设置' : 'Settings'))
  await wait(() => visible('.settings-nav'), 'Settings hub')
  await Promise.all(visible<HTMLElement>('.settings-modal')!.getAnimations().map((animation) => animation.finished))
  await paint()
  const content = document.querySelector<HTMLElement>('.settings-content')!
  const modalHeader = visible<HTMLElement>('.settings-modal-header')!
  check(Math.abs(modalHeader.getBoundingClientRect().height - 52) < 1 && getComputedStyle(modalHeader.querySelector('h2')!).fontSize === '18px', 'Settings modal header is not compact')
  check(getComputedStyle(content).paddingLeft === '16px' && getComputedStyle(content).paddingRight === '16px' && getComputedStyle(content).scrollbarGutter === 'stable', 'Settings density changed safe horizontal bounds or scrollbar gutter')
  const pages = [...document.querySelectorAll<HTMLButtonElement>('.settings-nav > button')]
  const pageKeys = ['general', 'creation', 'api', 'models', 'storage', 'shortcuts', 'extensions', 'animation', 'network', 'diagnostics'] as const
  type PageKey = typeof pageKeys[number]
  const navigation = pages.map(page => page.querySelector('.selection-label')!.textContent!.trim())
  const t = getCopy(language).settings
  const expectedNavigation = [t.general.title, t.creationDefaults, t.providers, t.modelManagement, t.storage, t.shortcutTitle, t.extensions, t.animationEnvironment, t.network.nav, t.aboutTitle]
  check(pages.length === pageKeys.length && pages.every((page, index) =>
    page.dataset.settingsSection === pageKeys[index] && navigation[index] === expectedNavigation[index]), 'Incorrect settings categories: ' + navigation.join(' / '))
  for (const page of pages) {
    const style = getComputedStyle(page), label = page.querySelector<HTMLElement>('.selection-label')!
    check(style.minHeight === '36px' && style.fontSize === '14px' && style.lineHeight === '20px', 'Settings navigation must retain 36px minimum targets with 14px text')
    check(page.getBoundingClientRect().height >= Math.max(36, label.getBoundingClientRect().height + 12) - 1 && label.scrollWidth <= label.clientWidth + 1, 'Clipped settings label: ' + label.textContent)
  }
  const compact = matchMedia('(max-width: 860px)').matches
  check(!!visible('.settings-content') === !compact, 'Compact settings must start on the category list')
  await auditBridge().capture('settings-categories')
  const select = async (page: PageKey) => {
    if (compact && !visible('.settings-nav')) await realClick(visible('.settings-categories')!)
    const navButton = pages[pageKeys.indexOf(page)]!
    await realClick(navButton)
    const owner = await wait(() => visible<HTMLElement>('.settings-content > .settings-retained-section:not([hidden])'), 'settings detail ' + page)
    check(navButton.getAttribute('aria-pressed') === 'true' && !!visible('.settings-nav') === !compact, 'Incorrect settings selection: ' + page)
    check(content.querySelectorAll(':scope > .settings-retained-section:not([hidden])').length === 1, 'Ambiguous settings detail')
    content.scrollTop = 0
    await paint()
    return owner
  }
  const sections = []
  let densityControls = 0, nestedDensity = false, providerMenuBounded = false, creativePagesChecked = 0
  for (const [page, key] of pageKeys.entries()) {
    check(diagnosticReads === 0 && !document.querySelector('.diagnostics-settings'), 'Diagnostics mounted before active navigation')
    const owner = await select(key)
    if (key === 'diagnostics') {
      await wait(() => visible('.diagnostics-status-grid', owner), 'local diagnostic snapshot')
      check(Number(diagnosticReads) === 1 && diagnosticExports === 0 && owner.textContent?.includes(t.license), 'About must read local diagnostics once without exporting')
    }
    await wait(() => !owner.querySelector('[aria-busy="true"]'), 'settings page settled')
    const creative = key === 'creation' || key === 'extensions' || key === 'animation'
    const panel = owner.querySelector<HTMLElement>(key === 'diagnostics' ? '.diagnostics-settings' : ':scope > .settings-panel, :scope > .creative-settings')!
    check(panel, `Page ${key} did not mount its real settings panel`)
    const header = panel.querySelector<HTMLElement>(':scope > .settings-panel-heading, :scope > h2')!
    const title = header.matches('h2') ? header : header.querySelector<HTMLElement>('h2,h3')!
    if (!creative) {
      check(getComputedStyle(title).fontSize === '18px' && getComputedStyle(title).lineHeight === '26px', `Page ${page} heading is not compact`)
      densityControls += assertDensity(owner, `Page ${page}`)
    } else {
      const expectedTitle = key==='creation'?t.assistant:expectedNavigation[pageKeys.indexOf(key)]
      check(title.textContent === expectedTitle && !panel.textContent?.includes('\uFFFD'), `Page ${key} lost readable localized content`)
      const requiredActions = key === 'creation'
        ? (language === 'zh' ? ['检查更新', '安装助手环境', '测试模型工具能力'] : ['Check updates', 'Install assistant environment', 'Test model tools'])
        : key === 'extensions'
          ? (language === 'zh' ? ['刷新扩展'] : ['Refresh extensions'])
          : (language === 'zh' ? ['检查动画环境', '修复内置动画环境', '查看环境日志'] : ['Check animation environment', 'Repair bundled environment', 'View environment logs'])
      for (const label of requiredActions) check(button(label, panel), `Page ${key} lost its owned control ${label}`)
      if (key === 'creation') {
        check(owner.querySelector(':scope > h2')?.textContent===t.creationDefaults && owner.querySelector('.settings-panel'),'Missing creation defaults')
        check(!panel.querySelector<HTMLDetailsElement>('.creative-advanced')?.open, 'Assistant advanced configuration must start collapsed')
        check(panel.querySelectorAll('.creative-runtime-actions button').length === 2, 'A missing assistant environment must retain one update check and one install action')
        check(button(language === 'zh' ? '测试模型工具能力' : 'Test model tools', panel).disabled, 'A missing environment must not permit a real model probe')
        check(panel.querySelector('.creative-model-test')?.textContent?.includes(language === 'zh' ? '可能产生费用' : 'may incur charges'), 'Explicit model testing must retain its adjacent fee notice')
      }
      if (key === 'extensions') {
        const group = (name: string, parent: HTMLElement = panel) => {
          const details = [...parent.querySelectorAll<HTMLDetailsElement>(':scope > details')]
            .find(item => item.querySelector(':scope > summary')?.textContent === name)
          check(details && !details.open, 'Expected collapsed group ' + name)
          return details
        }
        const toggle = async (details: HTMLDetailsElement) => {
          const wasOpen = details.open
          await realClick(details.querySelector<HTMLElement>(':scope > summary')!)
          await wait(() => details.open !== wasOpen, 'disclosure changed')
        }
        const skill = group(language === 'zh' ? '安装 Skill' : 'Install Skill')
        await wait(()=>panel.querySelectorAll('.addon-toggle[aria-checked="true"]').length===7,'seven enabled skills')
        check(!panel.querySelector('.extension-entry[open]'),'Skill details must start collapsed')
        await auditBridge().capture('skills')
        const search=panel.querySelector<HTMLInputElement>('.addon-bar input')!
        await fill(search,'vibemotion')
        check(panel.querySelectorAll('.addon-row').length===1,'Skill search did not narrow results')
        await fill(search,'')
        await toggle(skill)
        button(language === 'zh' ? '从目录安装 Skill' : 'Install Skill from folder', skill)
        const repository = group(language === 'zh' ? '从仓库添加 Skill' : 'Add Skill from repository', skill)
        await toggle(repository)
        check(button(language === 'zh' ? '安装指定版本 Skill' : 'Install pinned Skill', repository).disabled, 'Blank repository is installable')
        await toggle(repository)
        await toggle(skill)
        await realClick(button(language==='zh'?'工具':'Tools',panel))
        await wait(()=>button(language==='zh'?'安装 Blender':'Install Blender',panel),'motion tools')
        await realClick(button('MCP 0',panel))
        const mcp = group(language === 'zh' ? '新增 MCP' : 'Add MCP')
        const localGroup = group(language === 'zh' ? '本机 MCP 接口' : 'Local MCP endpoint')
        await toggle(mcp)
        check(button(language === 'zh' ? '保存 MCP 配置' : 'Save MCP configuration', mcp).disabled, 'Blank MCP is saveable')
        await toggle(mcp)
        await toggle(localGroup)
        const local = localGroup.querySelector<HTMLElement>('.creative-local-native-mcp')!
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
        await toggle(localGroup)
        localMcpControlsSafe = true
        await realClick(button('Skill 7',panel))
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
      check(getComputedStyle(owner.querySelector('.general-settings-fields')!).gap === '8px' && getComputedStyle(owner.querySelector('.general-settings-fields')!).marginTop === '0px', 'General settings retained its oversized field spacing')
    }
    if (key === 'api') {
      if (!visible('.settings-provider-detail', owner)) {
        await realClick(button(installation.displayName, owner))
        await wait(() => visible('.settings-provider-detail', owner), 'selected provider detail')
      }
      await wait(() => visible<HTMLInputElement>('input[name="baseUrl"]', owner)?.value.includes('layout.invalid'), 'real provider editor fields')
      densityControls += assertDensity(owner, 'Loaded provider editor')
      const back = visible<HTMLButtonElement>('.provider-back', owner)
      if (back) await realClick(back)
      await realClick(visible<HTMLButtonElement>('.settings-provider-sidebar > button', owner)!)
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
    content.scrollTop = 0
    await paint()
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
  const proxyHost = await wait(() => visible<HTMLInputElement>('.network-settings-panel input[id$="-host"]:enabled', network), 'editable proxy host')
  await fill(proxyHost, 'saved-via-header.proxy')
  await realClick(network.querySelector<HTMLButtonElement>('.settings-panel-heading .settings-save-button')!)
  await wait(() => network.querySelector('[role="alert"]') && network.querySelector('.save-button-error'), 'visible network save failure with retry action')
  check(String(proxyHost.value) === 'saved-via-header.proxy', 'Compact layout lost the failed-save draft')
  const networkFailure = await retryFailedSave(network, 'network')
  await wait(() => networkSaves === 1 && network.querySelector('.save-button-idle') && !proxyHost.disabled, 'real network save header retry')
  await fill(proxyHost, 'retained-unsaved.proxy')
  const storage = await select('storage')
  const connectionName = storage.querySelector<HTMLInputElement>('.object-storage-panel > label.field input')!
  await fill(connectionName, 'Saved via safe header')
  await realClick(storage.querySelector<HTMLButtonElement>('.object-storage-panel .settings-panel-heading .settings-save-button')!)
  await wait(() => storage.querySelector('.save-button-error') && !connectionName.disabled, 'visible storage save failure with retry action')
  check(String(connectionName.value) === 'Saved via safe header', 'Storage failure lost the connection name')
  const storageFailure = await retryFailedSave(storage, 'storage')
  await wait(() => storageSaves === 1 && storage.querySelector('.save-button-idle') && !connectionName.disabled, 'real storage save header retry')
  await fill(connectionName, 'Retained unsaved storage name')
  await select('shortcuts')
  check(diagnosticReads === 1 && diagnosticExports === 0 && !document.querySelector('.diagnostics-settings'), 'Inactive diagnostics performed unexpected work')
  await select('general')
  const themeSelector = visible<HTMLButtonElement>('.general-settings-select .select-menu-button')!
  await realClick(themeSelector)
  const menu = await wait(() => visible<HTMLElement>('.select-menu-popover--compact [role="listbox"]'), 'public compact General selector')
  await realClick(menu.querySelector<HTMLButtonElement>(`[role="option"][data-value="${theme}"]`)!)
  await wait(() => !visible('.select-menu-popover--compact [role="listbox"]'), 'Theme choice closes the single-select menu')
  check(document.activeElement === themeSelector, 'Public selector did not return focus')
  await select('network')
  check(proxyHost.value === 'retained-unsaved.proxy' && network.contains(proxyHost), 'Page switching destroyed the Network draft')
  await select('storage')
  check(connectionName.value === 'Retained unsaved storage name' && storage.contains(connectionName), 'Page switching destroyed the storage draft')
  const error = visible('.error-toast') ?? visible('[role="alert"]', content)
  check(!error, 'Unexpected settings error: ' + error?.textContent)
  await realClick(button(language === 'zh' ? '关闭' : 'Close', visible('.settings-modal')!))
  const discard = await wait(() => visible<HTMLElement>('.settings-discard-panel'), 'unsaved draft close barrier')
  await auditBridge().capture('settings-unsaved-drafts')
  await realClick(button(language === 'zh' ? '继续编辑' : 'Continue editing', discard))
  check(connectionName.value === 'Retained unsaved storage name', 'Close barrier discarded the storage draft')
  await realClick(button(language === 'zh' ? '关闭' : 'Close', visible('.settings-modal')!))
  await realClick(button(language === 'zh' ? '放弃未保存修改' : 'Discard unsaved changes', visible('.settings-discard-panel')!))
  await wait(() => !visible('.settings-modal'), 'settings closed')
  check(draftSaves === 1 && visible('.creative-workspace') === editor && visible<HTMLTextAreaElement>('.creative-composer textarea') === prompt && prompt.value === draftText, 'Settings layout lost the editor identity or its draft')
  check(creativePagesChecked === 3 && creativeMutationCalls === 0 && animationManagementCalls === 0 && supplierCalls === 0,
    'Unexpected settings activity: ' + JSON.stringify({ creativePagesChecked, creativeMutationCalls, animationManagementCalls, supplierCalls, unexpectedOperations }))
  flushSync(() => root.unmount())
  return {
    sections, navigation, compact, draftSaves, creativePagesSafe: creativePagesChecked === 3, creativeMutationCalls,
    localMcpStatusReads, localMcpControlsSafe, animationManagementCalls, animationEnvironmentReads, densityControls,
    nestedDensity, providerMenuBounded, diagnosticReads, diagnosticExports, storageSaveAttempts, networkSaveAttempts,
    failureRetry: networkSaveAttempts === 2 && storageSaveAttempts === 2, failures: [networkFailure, storageFailure],
    draftsRetained: true, nativeClicks: true, editorRetained: true, networkSaves, storageSaves, supplierCalls,
  }
})
