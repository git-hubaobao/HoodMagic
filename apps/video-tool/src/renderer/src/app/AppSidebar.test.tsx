import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchTaskPanelController } from '../components/workspace/useWorkbenchTaskPanel'
import { getCopy } from '../i18n'
import type { AppActions } from './AppActions'
import type { AppRuntimeState } from './AppRuntimeState'
import { AppSidebar } from './AppSidebar'

type Props = {
  children?: ReactNode
  onClick?: () => void
  ref?: unknown
  'aria-label'?: string
  'aria-expanded'?: boolean
}
const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}

describe('Workbench panel navigation ownership', () => {
  it.each(['zh', 'en'] as const)('reuses only the existing Workbench button to reopen in %s', (language) => {
    const copy = getCopy(language)
    const navigate = vi.fn()
    const expand = vi.fn()
    const toggleRef = { current: null }
    const runtime = {
      appCopy: copy,
      t: copy.app,
      view: 'workspace',
      providerConfigured: false,
      settingsDialogTriggerRef: { current: null },
    } as unknown as AppRuntimeState
    const actions = { selectNavigationView: navigate, openSettings: vi.fn() } as unknown as AppActions
    const panel = {
      visible: false,
      id: 'task-panel',
      toggleRef,
      toggle: expand,
    } as unknown as WorkbenchTaskPanelController
    const tree = AppSidebar({ runtime, actions, taskPanel: panel })
    const markup = renderToStaticMarkup(tree)
    const buttons = elements(tree).filter((element) => element.type === 'button')
    const workbench = buttons.find((element) => element.props['aria-label'] === copy.navigation.workspace)
    if (!workbench) throw new Error('Workbench navigation is missing')
    const workbenchMarkup = renderToStaticMarkup(workbench)
    expect(workbenchMarkup).toContain('lucide-panel-left-open')
    expect(workbenchMarkup).not.toContain('lucide-clapperboard')
    const director = buttons.find((element) => element.props['aria-label'] === copy.navigation.director)
    if (!director) throw new Error('Director navigation is missing')
    expect(renderToStaticMarkup(director)).toContain('lucide-director-camera')
    expect(renderToStaticMarkup(director)).not.toContain('lucide-clapperboard')
    const navigation = elements(tree).find((element) => element.type === 'nav')
    if (!navigation) throw new Error('Primary navigation is missing')
    expect(elements(navigation).filter((element) => element.type === 'button').map((element) => element.props['aria-label'])).toEqual(
      language === 'zh'
        ? ['创作助手', '工作台', '分镜本', '导演台', '动画制作', '素材库', '模板库']
        : ['Creative Assistant', 'Workbench', 'Storyboard', 'Director', 'Animation', 'Assets', 'Templates'],
    )
    expect(buttons).toHaveLength(8)
    expect(markup).not.toContain('workbench-task-panel-toggle')
    expect(markup).toContain('data-task-panel-reopen="true"')
    expect(markup).toContain(copy.app.expandTaskPanel)
    expect(workbench.props.ref).toBe(toggleRef)
    expect(workbench.props['aria-expanded']).toBe(false)
    workbench.props.onClick?.()
    expect(expand).toHaveBeenCalledExactlyOnceWith()
    expect(navigate).not.toHaveBeenCalled()

    panel.visible = true
    const openTree = AppSidebar({ runtime, actions, taskPanel: panel })
    const openWorkbench = elements(openTree).find(
      (element) => element.props['aria-label'] === copy.navigation.workspace,
    )
    if (!openWorkbench) throw new Error('Expanded Workbench navigation is missing')
    expect(renderToStaticMarkup(openWorkbench)).toContain('lucide-panels-top-left')
    expect(renderToStaticMarkup(openWorkbench)).not.toContain('lucide-clapperboard')
    expect(renderToStaticMarkup(openTree)).not.toContain('data-task-panel-reopen')
    openWorkbench.props.onClick?.()
    expect(navigate).toHaveBeenCalledExactlyOnceWith('workspace')

    runtime.view = 'assets'
    panel.visible = false
    navigate.mockClear()
    const awayTree = AppSidebar({ runtime, actions, taskPanel: panel })
    const awayWorkbench = elements(awayTree).find(
      (element) => element.props['aria-label'] === copy.navigation.workspace,
    )
    if (!awayWorkbench) throw new Error('Workbench navigation from another page is missing')
    expect(renderToStaticMarkup(awayTree)).not.toContain('data-task-panel-reopen')
    awayWorkbench.props.onClick?.()
    expect(navigate).toHaveBeenCalledExactlyOnceWith('workspace')
    expect(expand).toHaveBeenCalledTimes(1)

    const assistant = buttons.find((element) => element.props['aria-label'] === copy.navigation.assistant)
    const animation = buttons.find((element) => element.props['aria-label'] === copy.navigation.animation)
    if (!assistant || !animation) throw new Error('Creative Assistant or Animation navigation is missing')
    expect(renderToStaticMarkup(assistant)).toContain('lucide-sparkles')
    expect(renderToStaticMarkup(animation)).toContain('lucide-clapperboard')
    navigate.mockClear()
    assistant.props.onClick?.()
    animation.props.onClick?.()
    expect(navigate.mock.calls).toEqual([['assistant'], ['animation']])
    expect(expand).toHaveBeenCalledTimes(1)
  })
})
