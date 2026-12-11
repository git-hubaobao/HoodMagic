import { readFileSync } from 'node:fs'
import type { WorkspaceItem } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'

import { APP_NAVIGATION, DEFAULT_VIEW, resolveRenderedView } from './appNavigation'
import { getCopy } from './i18n'

const appSource = ['./App.tsx', './app/AppActions.ts', './app/AppRuntimeState.ts', './app/AppWorkspace.tsx']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const settingsSource = readFileSync(new URL('./views/SettingsView.tsx', import.meta.url), 'utf8')
const overlaySource = readFileSync(new URL('./app/AppOverlays.tsx', import.meta.url), 'utf8')
const canonicalUsageSource = readFileSync(new URL('./features/usage/CanonicalUsagePanel.tsx', import.meta.url), 'utf8')
const canvasSource = readFileSync(new URL('./views/CanvasWorkbench.tsx', import.meta.url), 'utf8')
const canvasLoaderSource = readFileSync(new URL('./workflow/canvasWorkflowLoader.ts', import.meta.url), 'utf8')
const canvasWorkflowQuerySource = readFileSync(
  new URL('./features/canvas/hooks/useCanvasWorkflowQuery.ts', import.meta.url),
  'utf8',
)
const canvasQueryClientSource = readFileSync(
  new URL('./features/canvas/application/CanvasQueryClient.ts', import.meta.url),
  'utf8',
)

const workspaceItem = (kind: 'chat' | 'canvas'): WorkspaceItem =>
  kind === 'chat'
    ? {
        id: 'chat-active',
        kind,
        title: 'Active chat',
        createdAt: '2026-07-14T00:00:00.000Z',
        updatedAt: '2026-07-14T00:00:00.000Z',
        sortOrder: 0,
        taskIds: [],
      }
    : {
        id: 'canvas-active',
        kind,
        title: 'Active canvas',
        createdAt: '2026-07-14T00:00:00.000Z',
        updatedAt: '2026-07-14T00:00:00.000Z',
        sortOrder: 0,
        workflowOwnerId: 'private-owner',
      }

describe('Workspace App integration', () => {
  it('keeps a localized Workspace between the assistant and the object workspaces', () => {
    expect(DEFAULT_VIEW).toBe('workspace')
    expect(APP_NAVIGATION).toEqual([
      { key: 'assistant', labelKey: 'assistant' },
      { key: 'workspace', labelKey: 'workspace' },
      { key: 'storyboard', labelKey: 'storyboard' },
      { key: 'videoEditing', labelKey: 'videoEditing' },
      { key: 'director', labelKey: 'director' },
      { key: 'animation', labelKey: 'animation' },
      { key: 'assets', labelKey: 'assets' },
      { key: 'templates', labelKey: 'templates' },
    ])
    expect(getCopy('zh').navigation.workspace).toBe('工作台')
    expect(getCopy('zh').navigation.videoEditing).toBe('视频剪辑')
    expect(resolveRenderedView('videoEditing', undefined)).toBe('videoEditing')
    expect(APP_NAVIGATION.map((item) => getCopy('en').navigation[item.labelKey])).toEqual([
      'Creative Assistant',
      'Workbench',
      'Storyboard',
      'Video editing',
      'Director',
      'Animation',
      'Assets',
      'Templates',
    ])
  })

  it("returns from Assets or History to the persisted active item's kind without changing it", () => {
    const chat = workspaceItem('chat')
    const canvas = workspaceItem('canvas')
    expect(resolveRenderedView('assets', chat)).toBe('assets')
    expect(resolveRenderedView('templates', chat)).toBe('templates')
    expect(resolveRenderedView('director', chat)).toBe('director')
    expect(resolveRenderedView('director', canvas)).toBe('director')
    expect(resolveRenderedView('director', undefined)).toBe('director')
    expect(appSource).toContain('<DirectorWorkspace')
    expect(appSource).toContain('onSelectScene={openDirector}')
    expect(appSource).toContain('onOpenTarget={openDirectorReferenceTarget}')
    expect(appSource).toContain('navigateWorkspace(')
    // Legacy links do not replace the active document with a second history UI.
    expect(resolveRenderedView('tasks', chat)).toBe('generate')
    expect(resolveRenderedView('usage', chat)).toBe('generate')
    expect(resolveRenderedView('tasks', canvas)).toBe('canvas')
    expect(resolveRenderedView('workspace', chat)).toBe('generate')
    expect(resolveRenderedView('workspace', canvas)).toBe('canvas')
    expect(resolveRenderedView('workspace', undefined)).toBe('empty')
  })

  it('loads and refreshes the direct Workspace session without legacy active writes', () => {
    expect(appSource).toContain('useState<VideoToolSessionState>')
    expect(appSource).toMatch(/const loadSession = useCallback\(async \(\) => \{[\s\S]*?const next\s*=\s*await api\.getSessionState\(\)\s+setSession\(next\)/u)
    expect(appSource).not.toMatch(/ensureActiveProject|resolveProjectSelection|setActiveProject|setActiveConversation/u)
    expect(appSource).toContain('api.setActiveWorkspaceItem(itemId)')
  })

  it('strictly filters Quick Generate by the active Chat while Assets and History stay global', () => {
    expect(appSource).toMatch(
      /activeItem\?\.kind === ['"]chat['"][\s\S]*?filterQuickGenerateTasks\(tasks, activeItem\.id\)[\s\S]*?: \[\]/u,
    )
    expect(appSource).toContain("resolveRenderedView(legacySettingsSection ? 'workspace' : view, activeItem)")
    expect(appSource).toContain("setView('assets')")
    expect(appSource).toContain("renderedView === 'templates'")
    expect(appSource).toContain('<WorkbenchTemplatesView')
    expect(appSource).not.toContain('<PromptTemplateLibraryView')
    expect(overlaySource).toContain('mode="picker"')
    expect(overlaySource).toContain('target={promptTemplateRequest.target}')
    expect(overlaySource).not.toContain('onApply={promptTemplateRequest.onApply}')
    expect(appSource).toContain('openSettingsSection(nextView)')
    expect(appSource).not.toContain("setView('tasks')")
    expect(appSource).not.toContain("setView('usage')")
    expect(appSource).not.toContain('<UsageStatisticsView')
    expect(settingsSource).toMatch(/\(\['tasks'\] as const\)\.map\(\(section\) =>\s+visitedSections\.current\.has\(section\)/u)
    expect(settingsSource).toContain('mode={section}')
    expect(overlaySource).toContain('initialSection={settingsInitialSection}')
    expect(appSource).not.toContain('filterQuickGenerateTasks(tasks)')
  })

  it('queries canonical task records from Main without Renderer aggregation', () => {
    // The asynchronous Main call is a multiline chain; its query and cursor
    // contract must remain intact regardless of the source formatting.
    expect(canonicalUsageSource).toMatch(
      /api\s*\.\s*queryGenerationHistory\(\{\s*\.\.\.query,\s*\.\.\.\(cursor\s*\?\s*\{\s*cursor\s*\}\s*:\s*\{\s*\}\)\s*\}\)/u,
    )
    expect(canonicalUsageSource).toContain('setPage(result)')
    expect(canonicalUsageSource).toContain('const summary = page?.summary')
    expect(canonicalUsageSource).toContain('api.onCanonicalUsageChanged(')
    expect(canonicalUsageSource).not.toContain('summary?.confirmedTokens')
    expect(canonicalUsageSource).not.toContain('summary?.estimatedTokens')
    expect(canonicalUsageSource).toContain('taskOutputSummary(record, language)')
    expect(appSource).not.toContain('api.listUsageRecords()')
    expect(canonicalUsageSource).toContain('record.attemptId')
    expect(canonicalUsageSource).not.toMatch(/summarizeUsage|filterUsageRecords|listUsageRecords|filterQuickGenerateTasks/u)
    expect(settingsSource).toContain('...(onLocateSource ? { onLocateSource: locateSource } : {})')
    const locate = overlaySource.indexOf('await actions.locateGenerationSource(attemptId)')
    expect(locate).toBeGreaterThan(-1)
    expect(overlaySource.indexOf('requestClose()', locate)).toBeGreaterThan(locate)
  })

  it('loads Canvas initially and on Reload by Canvas Workspace item ID only', () => {
    expect(canvasWorkflowQuerySource).toContain('loadCanvasWorkflow({')
    expect(canvasQueryClientSource).toContain('api.getWorkflowForCanvasItem(itemId)')
    expect(canvasLoaderSource).toContain('queryClient.getWorkflow(itemId, queryOptions)')
    expect(canvasWorkflowQuerySource).not.toContain('api.getPrimaryWorkflow(')
    expect(canvasLoaderSource).not.toContain('api.getPrimaryWorkflow(')
    expect(canvasQueryClientSource).not.toContain('api.getPrimaryWorkflow(')
    expect(canvasWorkflowQuerySource).not.toContain('workflowOwnerId')
    expect(canvasLoaderSource).not.toContain('workflowOwnerId')
    expect(appSource).toContain('itemId={activeItem.id}')
    expect(appSource).not.toContain('projectId={activeProjectId}')
  })

  it('never commits a previously loaded Canvas workflow under a newly selected item ID', () => {
    expect(canvasWorkflowQuerySource).toContain('type LoadedCanvasWorkflow = Readonly<{')
    expect(canvasWorkflowQuerySource).toMatch(
      /const \[loadedWorkflow, setLoadedWorkflow\] = useState<LoadedCanvasWorkflow>\(\)/u,
    )
    expect(canvasWorkflowQuerySource).toMatch(
      /loadedWorkflow\?\.itemId === itemId && loadedWorkflow\.attempt === loadAttempt \? loadedWorkflow\.workflow : undefined/u,
    )
    expect(canvasWorkflowQuerySource).toMatch(
      /if \(!cancelled && loaded\) \{\s*setLoadedWorkflow\(\{ attempt: loadAttempt, itemId, workflow: loaded \}\)/u,
    )
    expect(canvasWorkflowQuerySource).toMatch(
      /const controller = new AbortController\(\)[\s\S]*?signal: controller\.signal/u,
    )
    expect(canvasWorkflowQuerySource).toMatch(/return \(\) => \{\s*cancelled = true\s*controller\.abort\(\)\s*\}/u)
    expect(canvasWorkflowQuerySource).not.toContain(
      'const [workflow, setWorkflow] = useState<WorkflowDocument | undefined>();',
    )
  })

  it('omits the global title banner while retaining the active editor identity', () => {
    expect(appSource).not.toMatch(/className=["'][^"']*\btopbar\b[^"']*["']/u)
    expect(appSource).toContain('className="workspace app-workspace" data-view={view}')
    expect(appSource).toContain('className="workspace-content"')
    expect(appSource).toMatch(/className="workbench-editor-pane"\s+hidden=\{view !== ['"]workspace['"]\}/u)
    expect(appSource).toMatch(/<CanvasWorkbench\b[^>]*\bkey=\{activeItem\.id\}/u)
    expect(appSource).toMatch(/<GenerateView\b[^>]*\bkey=\{`\$\{activeItem\.id\}:\$\{directorDraftRefreshes\[activeItem\.id\]/u)
    expect(appSource).not.toContain('<main className="view-stage" key={view}>')
    expect(canvasSource).toContain('key={workflow.id}')
  })
})
