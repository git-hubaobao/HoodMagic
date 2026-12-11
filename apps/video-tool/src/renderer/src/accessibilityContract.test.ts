import { readFileSync } from 'node:fs'
import type { ImageArtifactPublicDto, ImageProviderProfilePublicDto, ImageTask } from '@hoodmagic/image-core'
import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { VideoToolApi } from '../../shared/video'
import { AssetLibraryView, createGeneratedImageActionController, GeneratedImageSection } from './views/AssetLibraryView'
import { GenerateView } from './views/GenerateView'
import { TaskHistoryView } from './views/TaskHistoryView'
import { NotificationCard } from './app/NotificationHost'
import { NewTaskDialog } from './components/workspace/NewTaskDialog'
import { WorkspaceItemRow } from './components/workspace/WorkspaceItemRow'

const readRendererFile = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const appSource = [
  './App.tsx',
  './app/AppRuntimeState.ts',
  './app/AppView.tsx',
  './app/AppWorkspace.tsx',
  './app/AppOverlays.tsx',
]
  .map((path) => readRendererFile(path))
  .join('\n')
const canvasFoundationSource = readRendererFile('./features/canvas/hooks/useCanvasSurfaceFoundation.ts')
const canvasDerivedStateSource = readRendererFile('./features/canvas/hooks/useCanvasWorkbenchDerivedState.ts')
const canvasPanelStateSource = readRendererFile('./features/canvas/hooks/useCanvasWorkbenchPanelState.ts')
const canvasAssetBindingActionsSource = readRendererFile('./features/canvas/hooks/useCanvasAssetBindingActions.ts')
const canvasConnectionActionsSource = readRendererFile('./features/canvas/hooks/useCanvasConnectionActions.ts')
const canvasFlowStagePropsSource = readRendererFile('./features/canvas/hooks/useCanvasFlowStageProps.ts')
const canvasFlowStageEventPropsSource = readRendererFile('./features/canvas/hooks/createCanvasFlowStageEventProps.ts')
const canvasStageOverlaysSource = readRendererFile('./features/canvas/components/CanvasStageOverlays.tsx')
const canvasToolbarSource = readRendererFile('./features/canvas/components/CanvasToolbar.tsx')
const pickerSource = readRendererFile('./components/workflow/CanvasReferencePicker.tsx')
const portCreateMenuSource = readRendererFile('./components/workflow/CanvasPortCreateMenu.tsx')
const inputBindingsSource = readRendererFile('./components/workflow/InputBindingsPanel.tsx')
const workflowNodesSource = readRendererFile('./components/workflow/WorkflowNodes.tsx')
const generationSourceFiles = [
  './views/GenerateView.tsx',
  './views/generation/GenerateViewLayout.tsx',
  './views/generation/GenerationComposerDock.tsx',
  './views/generation/GenerationTimelinePane.tsx',
  './views/generation/ImageGenerationComposer.tsx',
  './views/generation/VideoGenerationComposer.tsx',
  './views/generation/AssetReferenceDialog.tsx',
  './views/generation/useGenerateViewController.tsx',
  './views/generation/useGenerationTimeline.ts',
  './views/generation/imageComposerRuntimeContracts.ts',
  './views/generation/useImageComposerRuntime.ts',
  './views/generation/useImageComposerRuntimeEffects.ts',
  './views/generation/useImageComposerRuntimeSelection.ts',
  './views/generation/useImageComposerState.ts',
  './views/generation/useVideoComposerState.ts',
  './views/generation/generationDerivedState.ts',
  './views/generation/generationInputActions.ts',
  './views/generation/imageComposerActions.ts',
  './views/generation/imageGenerationActions.ts',
  './views/generation/imageGenerationModel.ts',
  './views/generation/imageSubmitLifecycle.ts',
  './views/generation/videoGenerationActions.ts',
  './views/generation/videoGenerationModel.ts',
  './views/generation/generateViewContracts.ts',
] as const
const generateSource = generationSourceFiles.map((path) => readRendererFile(path)).join('\n')
const taskHistorySource = readRendererFile('./views/TaskHistoryView.tsx')
const assetLibrarySourceFiles = [
  './views/AssetLibraryView.tsx',
  './views/AssetLibraryControls.tsx',
  './views/AssetLibraryGrid.tsx',
  './views/AssetLibraryMain.tsx',
  './views/AssetLibrarySidebar.tsx',
  './views/AssetUploadDialog.tsx',
  './views/assetLibraryActions.ts',
  './views/assetLibraryContracts.ts',
  './views/assetLibraryOperations.ts',
  './views/assetLibraryViewModel.ts',
  './views/useAssetLibraryController.ts',
  './views/useAssetLibraryState.ts',
] as const
const assetLibrarySource = assetLibrarySourceFiles.map((path) => readRendererFile(path)).join('\n')
const canvasStyles = readRendererFile('./canvas.css')
const canvasAssetStyles = readRendererFile('./components/workflow/canvas-assets.css')
const newTaskSource = readRendererFile('./components/workspace/NewTaskDialog.tsx')
const workspaceSidebarSource = [
  './components/workspace/WorkspaceSidebar.tsx',
  './components/workspace/useWorkspaceSidebarController.ts',
  './components/workspace/WorkspaceSidebarDialog.tsx',
]
  .map((path) => readRendererFile(path))
  .join('\n')
const settingsViewSource = readRendererFile('./views/SettingsView.tsx')
const mediaCatalogSettingsSource = [
  './components/settings/MediaCatalogSettings.tsx',
  './components/settings/ProviderInstallationEditor.tsx',
]
  .map((path) => readRendererFile(path))
  .join('\n')
const providerInstallationSettingsSource = readRendererFile('./components/settings/useProviderInstallationSettings.ts')
const objectStorageSettingsSource = readRendererFile('./components/settings/ObjectStorageSettings.tsx')
const stylesCss = readRendererFile('./styles.css')
const polishStyles = readRendererFile('./polish.css')
const styles = `${stylesCss}\n${polishStyles}`
const rendererIndexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const api = {} as VideoToolApi
const noop = (): void => undefined
const asyncNoop = async (): Promise<void> => undefined
const imageProfile: ImageProviderProfilePublicDto = {
  id: 'profile-image',
  name: 'Image provider',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example.test',
  defaultModelConfigId: 'model-image',
  modelConfigs: [
    {
      id: 'model-image',
      label: 'Image model',
      upstreamModel: 'upstream-image',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    },
  ],
  timeoutMs: 30_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: true,
  hasApiKey: true,
}
const imageTask: ImageTask = {
  id: 'image-task',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'profile-image',
    modelConfigId: 'model-image',
    upstreamModelSnapshot: 'upstream-image',
    configurationFingerprint: 'fingerprint',
    prompt: 'image prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-a' },
  },
  createdAt: '2026-07-16T00:00:00.000Z',
  updatedAt: '2026-07-16T00:00:00.000Z',
  result: { artifactIds: ['image-artifact'] },
}
const imageArtifact: ImageArtifactPublicDto = {
  id: 'image-artifact',
  taskId: 'image-task',
  outputId: 'image-output',
  outputIndex: 0,
  fileUrl: 'hoodmagic-image://artifact/image-artifact',
  mimeType: 'image/png',
  sizeBytes: 64,
  source: 'provider_url',
  contentHash: 'hash',
  contentIdentity: 'identity',
  promotions: [],
  createdAt: '2026-07-16T00:01:00.000Z',
}

const blockEnd = (source: string, openingBrace: number, header: string): number => {
  let depth = 1
  let quote: '"' | "'" | undefined
  let escaped = false
  let cursor = openingBrace + 1
  for (; cursor < source.length && depth > 0; cursor += 1) {
    const character = source[cursor]
    if (escaped) {
      escaped = false
    } else if (quote && character === '\\') {
      escaped = true
    } else if (quote && character === quote) {
      quote = undefined
    } else if (!quote && (character === '"' || character === "'")) {
      quote = character
    } else if (!quote && character === '{') {
      depth += 1
    } else if (!quote && character === '}') {
      depth -= 1
    }
  }
  if (depth !== 0) throw new Error(`unclosed CSS block: ${header}`)
  return cursor
}

const cssRuleBodies = (source: string): string[] => {
  const bodies: string[] = []
  let cursor = 0
  while (cursor < source.length) {
    const openingBrace = source.indexOf('{', cursor)
    if (openingBrace < 0) break
    const header = source.slice(cursor, openingBrace).trim()
    const closingBrace = blockEnd(source, openingBrace, header)
    const body = source.slice(openingBrace + 1, closingBrace - 1)
    if (header.startsWith('@')) bodies.push(...cssRuleBodies(body))
    else if (header) bodies.push(body)
    cursor = closingBrace
  }
  return bodies
}

const reducedMotionMediaBlocks = (source: string): string[] => {
  const commentFree = source.replace(/\/\*[\s\S]*?\*\//gu, (comment) => ' '.repeat(comment.length))
  const blocks: string[] = []
  let cursor = 0
  while (cursor < commentFree.length) {
    const mediaStart = commentFree.indexOf('@media', cursor)
    if (mediaStart < 0) break
    const openingBrace = commentFree.indexOf('{', mediaStart)
    if (openingBrace < 0) break
    const header = commentFree.slice(mediaStart, openingBrace).trim()
    const closingBrace = blockEnd(commentFree, openingBrace, header)
    if (/^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/u.test(header)) {
      blocks.push(commentFree.slice(openingBrace + 1, closingBrace - 1))
    }
    cursor = closingBrace
  }
  return blocks
}

const reducedMotionContractViolations = (files: readonly (readonly [file: string, source: string])[]): string[] => {
  const requiredDeclarations = [
    /transition-duration:\s*0\.01ms;/u,
    /animation-duration:\s*0\.01ms;/u,
    /animation-iteration-count:\s*1;/u,
  ]
  return files.flatMap(([file, source]) =>
    reducedMotionMediaBlocks(source).some((block) =>
      cssRuleBodies(block).some((body) => requiredDeclarations.every((declaration) => declaration.test(body))),
    )
      ? []
      : [file],
  )
}

const renderTaskHistory = (tasks: VideoTask[]): string =>
  renderToStaticMarkup(
    createElement(TaskHistoryView, {
      tasks,
      imageTasks: [],
      imageArtifacts: [],
      language: 'en',
      onRefreshTasks: asyncNoop,
      onCopy: asyncNoop,
      onDownloadTask: asyncNoop,
      onCancelTask: asyncNoop,
      onDeleteTask: asyncNoop,
      onCancelImageTask: asyncNoop,
      onDeleteImageTask: asyncNoop,
      onDownloadImageArtifact: async () => ({ cancelled: false }),
      onToast: noop,
      onError: noop,
    }),
  )

describe('renderer accessibility wiring', () => {
  it('allows controlled image artifacts through the renderer image CSP', () => {
    const csp = rendererIndexHtml.match(/http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/u)?.[1]

    expect(csp).toMatch(/img-src\s+[^;]*\bhoodmagic-image:/u)
  })

  it('renders Task History empty and table states with semantic elements', () => {
    const emptyMarkup = renderTaskHistory([])
    expect(emptyMarkup).toMatch(/<output class="empty-card">/u)

    const task: VideoTask = {
      id: 'task-1',
      providerTaskId: 'provider-task-1',
      provider: 'hoodmagic',
      status: 'queued',
      model: 'seedance-test',
      createdAt: '2026-07-13T00:00:00.000Z',
      updatedAt: '2026-07-13T00:00:00.000Z',
    }
    const tableMarkup = renderTaskHistory([task])
    expect(tableMarkup).toContain('<table')
    expect(tableMarkup).toContain('aria-label="Generation task list"')
    expect(tableMarkup.match(/<tr\b/gu)).toHaveLength(2)
    expect(tableMarkup.match(/<th\b/gu)).toHaveLength(4)
    expect(tableMarkup.match(/<td\b/gu)).toHaveLength(5)
    expect(tableMarkup).toContain('class="row-actions task-row-actions"')
    expect(tableMarkup).toContain('aria-label="Actions"')
  })

  it('keeps Generate history empty without a placeholder while Assets retains its polite status', () => {
    const settings = createDefaultVideoToolSettings()
    const generateMarkup = renderToStaticMarkup(
      createElement(GenerateView, {
        api,
        settings,
        workspaceItemId: 'chat-a',
        language: 'en',
        tasks: [],
        imageTasks: [],
        imageArtifacts: [],
        imageProviderProfiles: [imageProfile],
        imageReferences: [],
        assets: [],
        groups: [],
        onRefreshTasks: asyncNoop,
        onRefreshAssets: asyncNoop,
        onToast: noop,
        onError: noop,
        onCopy: asyncNoop,
        onDownloadTask: asyncNoop,
        onCancelTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onImageTaskCreated: noop,
        onCancelImageTask: asyncNoop,
        onDeleteImageTask: asyncNoop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onImageReferencesChange: noop,
      }),
    )
    const assetsMarkup = renderToStaticMarkup(
      createElement(AssetLibraryView, {
        api,
        assets: [],
        groups: [],
        imageTasks: [],
        imageArtifacts: [],
        activeChatWorkspaceItemId: 'chat-a',
        language: 'en',
        onRefresh: asyncNoop,
        onCopy: asyncNoop,
        onToast: noop,
        onError: noop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onUseImageArtifactAsReference: asyncNoop,
      }),
    )
    expect(generateMarkup).not.toContain('class="empty-card"')
    // The new Main-owned library must announce its pending query instead of
    // presenting an unqueried renderer cache as an authoritative empty library.
    expect(assetsMarkup).toContain('class="library-items" aria-busy="true"')
    expect(assetsMarkup).toMatch(/<p class="library-empty" role="status">/u)
  })

  it('reserves the legacy Quick Generate feedback owner before the composer without inline portal copies', () => {
    const settings = createDefaultVideoToolSettings()
    const generateMarkup = renderToStaticMarkup(
      createElement(GenerateView, {
        api,
        settings,
        workspaceItemId: 'chat-a',
        language: 'en',
        tasks: [],
        imageTasks: [],
        imageArtifacts: [],
        imageProviderProfiles: [imageProfile],
        imageReferences: [],
        assets: [],
        groups: [],
        toastMessage: 'Task submitted.',
        errorMessage:
          'Video generation failed. Check the provider configuration and generation settings, then try again.',
        onRefreshTasks: asyncNoop,
        onRefreshAssets: asyncNoop,
        onToast: noop,
        onError: noop,
        onCopy: asyncNoop,
        onDownloadTask: asyncNoop,
        onCancelTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onImageTaskCreated: noop,
        onCancelImageTask: asyncNoop,
        onDeleteImageTask: asyncNoop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onImageReferencesChange: noop,
      }),
    )

    const feedbackIndex = generateMarkup.indexOf('class="generate-feedback-region"')
    const composerIndex = generateMarkup.indexOf('class="dream-composer-dock"')
    expect(feedbackIndex).toBeGreaterThan(-1)
    expect(composerIndex).toBeGreaterThan(feedbackIndex)
    // NotificationHost portals only after a real document exists. Shared Card
    // roles and actual display/expiry are verified in Electron interaction tests.
    expect(generateMarkup).not.toContain('generate-inline-toast')
  })

  it('keeps owned feedback accessible without duplicating global strings in Chat', () => {
    expect(appSource).toContain('<NotificationHost>')
    expect(appSource).toContain('toastMessage=""')
    expect(appSource).toContain('errorMessage=""')
    expect(appSource).not.toMatch(/(?:toast|error) && renderedView !== ['"]generate['"]/u)
    const markup = renderToStaticMarkup(createElement(NotificationCard, {
      message: 'Unsaved edits are retained', error: true, closeLabel: 'Close notification', onDismiss: noop,
    }))
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('aria-live="assertive"')
    expect(markup).toContain('aria-label="Close notification"')
    expect(markup).toContain('Unsaved edits are retained')
  })

  it('exposes accessible Task-3 image mode, mixed history, generated assets, and pathless actions', () => {
    const settings = createDefaultVideoToolSettings()
    const generateMarkup = renderToStaticMarkup(
      createElement(GenerateView, {
        api,
        settings,
        workspaceItemId: 'chat-a',
        language: 'en',
        tasks: [],
        imageTasks: [imageTask],
        imageArtifacts: [imageArtifact],
        imageProviderProfiles: [imageProfile],
        imageReferences: [],
        assets: [],
        groups: [],
        onRefreshTasks: asyncNoop,
        onRefreshAssets: asyncNoop,
        onToast: noop,
        onError: noop,
        onCopy: asyncNoop,
        onDownloadTask: asyncNoop,
        onCancelTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onImageTaskCreated: noop,
        onCancelImageTask: asyncNoop,
        onDeleteImageTask: asyncNoop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onImageReferencesChange: noop,
      }),
    )
    const historyMarkup = renderToStaticMarkup(
      createElement(TaskHistoryView, {
        tasks: [],
        imageTasks: [imageTask],
        imageArtifacts: [imageArtifact],
        language: 'en',
        onRefreshTasks: asyncNoop,
        onCopy: asyncNoop,
        onDownloadTask: asyncNoop,
        onCancelTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onCancelImageTask: asyncNoop,
        onDeleteImageTask: asyncNoop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onToast: noop,
        onError: noop,
      }),
    )
    const assetsMarkup = renderToStaticMarkup(
      createElement(AssetLibraryView, {
        api,
        assets: [],
        groups: [],
        imageTasks: [imageTask],
        imageArtifacts: [imageArtifact],
        activeChatWorkspaceItemId: 'chat-a',
        language: 'en',
        onRefresh: asyncNoop,
        onCopy: asyncNoop,
        onToast: noop,
        onError: noop,
        onDownloadImageArtifact: async () => ({ cancelled: false }),
        onUseImageArtifactAsReference: asyncNoop,
      }),
    )
    const generatedAssetsMarkup = renderToStaticMarkup(
      createElement(GeneratedImageSection, {
        artifacts: [imageArtifact],
        imageTasks: [imageTask],
        activeChatWorkspaceItemId: 'chat-a',
        language: 'en',
        actions: createGeneratedImageActionController({
          language: 'en',
          onDownloadImageArtifact: async () => ({ cancelled: false }),
          onUseImageArtifactAsReference: asyncNoop,
          onToast: noop,
          onError: noop,
        }),
      }),
    )

    const modeTriggerTag = generateMarkup.match(/<button(?=[^>]*aria-label="Generation mode")[^>]*>/u)?.[0]
    expect(modeTriggerTag).toBeDefined()
    expect(modeTriggerTag).toContain('aria-haspopup="listbox"')
    expect(modeTriggerTag).toContain('aria-expanded="false"')
    expect(generateSource).toContain('<ReferenceImageTray')
    expect(generateSource).toContain('<ImageTaskCard')
    expect(generateSource).toContain('role="alert"')
    expect(generateSource).toContain('<output')
    expect(generateSource).toContain('<NotificationCard')
    expect(historyMarkup).toContain('<table')
    expect(historyMarkup).toContain('Generated 1 image result(s)')
    expect(historyMarkup).not.toContain('hoodmagic-image://artifact/image-artifact')
    expect(historyMarkup).toContain('title="Download"')
    expect(assetsMarkup).not.toContain('generated-image-section')
    expect(generatedAssetsMarkup).toContain('alt="Generated image: 1"')
    expect(taskHistorySource).not.toMatch(/filePath|destinationPath/u)
    expect(assetLibrarySource).not.toMatch(/filePath|destinationPath/u)
  })

  it('keeps the App loading status and keyboard focus reveal contract', () => {
    expect(appSource).toMatch(/<output aria-busy="true"[^>]*>/u)
    expect(workspaceSidebarSource).toContain('<ActionMenu')
    expect(workspaceSidebarSource).toContain('label={copy.moreActions}')
  })

  it('routes New Task focus trapping and Workspace menus through accessible production primitives', () => {
    expect(appSource).toContain('openerRef={newTaskDialogTriggerRef}')
    expect(newTaskSource).toContain('<ModalSurface')
    expect(newTaskSource).toContain('initialFocusRef={nameInputRef}')
    expect(newTaskSource).toContain('<fieldset className="workspace-kind-fieldset">')
    expect(newTaskSource).toContain('<legend>{copy.kindLabel}</legend>')
    expect(newTaskSource).not.toContain('aria-describedby')
    expect(newTaskSource).toMatch(/aria-labelledby=\{`new-task-kind-\$\{kind\}-title`\}/u)
    expect(newTaskSource).toContain('onKeyDown={chooseKindFromKeyboard}')
    expect(newTaskSource).toContain('radioRefs.current[nextKind]?.focus()')
    expect(newTaskSource).toMatch(/className="new-task-dialog-close"[\s\S]*?onClick=\{onClose\}[\s\S]*?type="button"/u)
    for (const icon of ['X', 'MessageSquare', 'CanvasTaskIcon', 'Folder', 'ArrowRight']) {
      expect(newTaskSource).toContain(`<${icon} aria-hidden="true"`)
    }
    const newTaskMarkup = renderToStaticMarkup(createElement(NewTaskDialog, {
      open: true, language: 'en', folders: [], onClose: noop, onCreate: asyncNoop,
    }))
    const decorativeIcons = newTaskMarkup.match(/<svg\b[^>]*>/gu) ?? []
    expect(decorativeIcons.length).toBeGreaterThanOrEqual(5)
    for (const icon of decorativeIcons) expect(icon).toContain('aria-hidden="true"')
    expect(newTaskMarkup).toContain('aria-labelledby="new-task-kind-canvas-title"')
    expect(newTaskMarkup).toMatch(/<strong id="new-task-kind-canvas-title">[^<]+<\/strong>/u)
    expect(workspaceSidebarSource).toContain('<ItemIcon aria-hidden="true"')
    expect(workspaceSidebarSource).toContain('<WorkspaceItemRow')
    expect(workspaceSidebarSource).toContain('title={item.title}')
    expect(workspaceSidebarSource).toContain('selected={selected}')
    expect(workspaceSidebarSource).toContain('<ActionMenu')
    expect(workspaceSidebarSource).toContain('label={copy.moreActions}')
    // The task's accessible name and selected state now belong to the shared
    // row. Check its actual output rather than requiring the caller to repeat
    // the button markup that was extracted into that production primitive.
    const selectedRow = renderToStaticMarkup(createElement(WorkspaceItemRow, {
      title: 'Launch canvas', description: 'Canvas', icon: null, selected: true, onSelect: noop,
      menu: { label: 'Canvas actions', items: [{ id: 'rename', label: 'Rename', onSelect: noop }] },
    }))
    expect(selectedRow).toContain('aria-label="Launch canvas"')
    expect(selectedRow).toContain('aria-description="Canvas"')
    expect(selectedRow).toContain('title="Launch canvas · Canvas"')
    expect(selectedRow).toContain('aria-current="page"')
    expect(selectedRow).toContain('aria-label="Canvas actions"')
    expect(selectedRow).toContain('aria-haspopup="menu"')
    expect(selectedRow).toContain('aria-expanded="false"')
    expect(selectedRow).not.toContain('role="menu"')
    const unselectedRow = renderToStaticMarkup(createElement(WorkspaceItemRow, {
      title: 'Other chat', description: 'Chat', icon: null, onSelect: noop,
    }))
    expect(unselectedRow).toContain('aria-label="Other chat"')
    expect(unselectedRow).toContain('aria-description="Chat"')
    expect(unselectedRow).not.toContain('aria-current')
    expect(unselectedRow).toContain('class="workspace-item-action-slot" aria-hidden="true"')
  })

  it('keeps compact Canvas task history meaningful when visible text is hidden', () => {
    expect(canvasDerivedStateSource).toContain('const activeRunsLabel = formatLocalizedCount(')
    expect(canvasToolbarSource).toContain('aria-label={activeRunsLabel}')
    expect(canvasToolbarSource).toContain('title={activeRunsLabel}')
  })

  it('keeps the temporary Assets drawer focus-safe without a persistent Inspector column', () => {
    expect(canvasPanelStateSource).not.toContain('COMPACT_CANVAS_PANEL_QUERY')
    expect(canvasPanelStateSource).not.toContain('transitionCanvasPanelVisibility')
    expect(canvasPanelStateSource).toContain('assetDrawerOpenRef.current = assetDrawerOpen')
    expect(canvasAssetBindingActionsSource).toContain('setAssetDrawerVisibility(true)')
    expect(canvasAssetBindingActionsSource).not.toContain('selectCanvasNodes([])')
    expect(canvasPanelStateSource).toMatch(/\.react-flow__node\[data-id=.*?focus\(\{ preventScroll: true \}\)/su)
    const resizeFocus = canvasPanelStateSource.slice(
      canvasPanelStateSource.indexOf('const scheduleAssetToolbarFocus'),
      canvasPanelStateSource.indexOf('const scheduleCanvasNodeFocus'),
    )
    expect(resizeFocus).toContain('!assetButton.disabled')
    expect(resizeFocus).toContain('assetButton.focus({ preventScroll: true })')
    expect(resizeFocus).toContain('canvasElementRef.current?.focus({ preventScroll: true })')

    const programmaticSelection = canvasFoundationSource.slice(
      canvasFoundationSource.indexOf('const selectCanvasNodes'),
      canvasFoundationSource.indexOf('return {'),
    )
    expect(programmaticSelection).not.toContain('openInspectorForNode(')
    const assetOpening = canvasAssetBindingActionsSource.slice(
      canvasAssetBindingActionsSource.indexOf('const openAssetDrawer'),
      canvasAssetBindingActionsSource.indexOf('const openAssetPickerForNode'),
    )
    expect(assetOpening).toContain('setAssetDrawerVisibility(true)')
    expect(canvasFlowStageEventPropsSource).not.toContain('openInspectorForNode(primaryId)')
  })

  it('provides keyboard-accessible reference and port creation menus', () => {
    expect(pickerSource).toContain('role="dialog"')
    expect(pickerSource).toContain('searchRef.current?.focus({ preventScroll: true })')
    expect(pickerSource).toContain('handleReferencePickerKey(controller, event.key, assets)')
    expect(pickerSource).toMatch(/document\.addEventListener\(['"]pointerdown['"]/u)
    expect(inputBindingsSource).toContain('className="workflow-reference-add"')
    expect(inputBindingsSource).toContain('bindingActions.addReference(')
    expect(inputBindingsSource).toContain('node.id,')
    expect(inputBindingsSource).toContain('definition.targetHandle,')

    expect(workflowNodesSource).toContain('id="context-in"')
    expect(workflowNodesSource).toContain('id="reference-out"')
    expect(canvasFlowStagePropsSource).toContain('onConnectStart: handleConnectStart')
    expect(canvasFlowStagePropsSource).toContain('onConnectEnd: handleConnectEnd')
    expect(canvasConnectionActionsSource).toContain('setPortCreateMenu({')
    expect(canvasStageOverlaysSource).toContain('<CanvasPortCreateMenu')
    expect(portCreateMenuSource).toContain('role="menu"')
    expect(portCreateMenuSource).toContain('role="menuitem"')
    expect(portCreateMenuSource).toContain('autoFocus={index === 0}')
    expect(portCreateMenuSource).toMatch(/event\.key === ['"]Escape['"]/u)
    expect(portCreateMenuSource).toMatch(/document\.addEventListener\(['"]pointerdown['"]/u)
    expect(canvasStyles).toContain('.canvas-workbench .canvas-port-create-options > button:focus-visible')
    expect(canvasStyles).toContain('.canvas-workbench .workflow-handle:focus-visible')
  })

  it('keeps Settings save actions accessible in their owning components', () => {
    expect(settingsViewSource).toContain('<MediaCatalogSettings')
    expect(settingsViewSource).toContain('<ObjectStorageSettings')
    const saveActionButton = (source: string, marker: string): string => {
      const markerIndex = source.indexOf(marker)
      expect(markerIndex).toBeGreaterThanOrEqual(0)
      const start = source.lastIndexOf('<button', markerIndex)
      const end = source.indexOf('</button>', markerIndex)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(end).toBeGreaterThan(markerIndex)
      return source.slice(start, end + '</button>'.length)
    }
    expect(mediaCatalogSettingsSource).toMatch(
      /<form[\s\S]*?onSubmit=\{\(event\) => \{[\s\S]*?event\.preventDefault\(\)[\s\S]*?save\(\)[\s\S]*?\}\}/u,
    )
    const providerSaveButton = saveActionButton(mediaCatalogSettingsSource, 'type="submit"')
    expect(providerSaveButton).toContain('type="submit"')
    expect(providerSaveButton).toContain('copy.addProvider')
    const storagePanels = [...objectStorageSettingsSource.matchAll(
      /<section className="(panel settings-panel object-storage-panel)"[^>]*>([\s\S]*?)<\/section>/gu,
    )]
    expect(storagePanels).toHaveLength(1)
    expect(objectStorageSettingsSource.match(/<SettingsSaveButton\b/gu)).toHaveLength(1)
    for (const [owner, handler, saveState] of [
      ['panel settings-panel object-storage-panel', 'onClick={() => void run(save)}', 'saveState={saveState}'],
    ]) {
      const panel = storagePanels.find(([, className]) => className === owner)?.[2] ?? ''
      const saveButtons = panel.match(/<SettingsSaveButton\b[\s\S]*?\/>/gu) ?? []
      expect(saveButtons, owner).toHaveLength(1)
      expect(saveButtons[0], owner).toContain(handler)
      expect(saveButtons[0], owner).toContain(saveState)
    }
    expect(objectStorageSettingsSource).toContain('className="settings-save-feedback" aria-live="polite"')
    expect(mediaCatalogSettingsSource).toContain('useProviderInstallationSettings')
    expect(providerInstallationSettingsSource).toContain('setLoading(true)')
    expect(providerInstallationSettingsSource).toContain('Promise.allSettled')
    expect(providerInstallationSettingsSource).toContain('setLoadErrors')
    expect(providerInstallationSettingsSource).not.toContain('setOperationMessage')
    expect(providerInstallationSettingsSource).not.toContain('onToast(')
    expect(providerInstallationSettingsSource).toContain('setOperationError(message)')
    expect(providerInstallationSettingsSource).toContain('onError(message)')
    expect(mediaCatalogSettingsSource).toContain('<p role="alert">{settings.operationError}</p>')
    expect(mediaCatalogSettingsSource).not.toContain('settings.operationMessage')
    expect(renderToStaticMarkup(createElement(NotificationCard, {
      message: 'Settings saved', closeLabel: 'Close', onDismiss: noop,
    }))).toContain('role="status" aria-live="polite"')
  })

  it('integrates V4 44px actions, visible focus, and reduced-motion coverage', () => {
    const ruleBody = (source: string, selector: string): string =>
      [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
        .filter(
          (match) =>
            match[1]?.trim() === selector || (match[1]
              ?.split(',')
              .map((part) => part.trim())
              .includes(selector) ?? false),
        )
        .map((match) => match[2] ?? '')
        .join('\n')

    expect(ruleBody(styles, '.new-task-dialog-close')).toMatch(
      /width:\s*44px;[\s\S]*?min-width:\s*44px;[\s\S]*?height:\s*44px;/u,
    )
    expect(ruleBody(styles, '.new-task-dialog footer button')).toMatch(/min-height:\s*44px;/u)
    expect(ruleBody(canvasStyles, '.canvas-workbench .canvas-reference-picker-close')).toMatch(
      /width:\s*44px;[\s\S]*?min-width:\s*44px;[\s\S]*?height:\s*44px;/u,
    )
    for (const selector of [
      '.canvas-workbench .canvas-reference-picker > input',
      '.canvas-workbench .canvas-reference-picker:not(.canvas-assets-picker) .canvas-reference-picker-options > button',
      '.canvas-workbench .canvas-reference-picker-refresh',
      '.canvas-workbench .workflow-reference-add',
    ]) {
      expect(ruleBody(canvasStyles, selector), selector).toMatch(/min-height:\s*44px;/u)
    }

    // The current asset picker owns its larger media rows independently.
    const assetRowMinHeight = ruleBody(
      canvasAssetStyles,
      '.canvas-workbench .canvas-assets-picker .canvas-reference-picker-option',
    ).match(/min-height:\s*(\d+(?:\.\d+)?)px;/u)?.[1]
    expect(Number(assetRowMinHeight)).toBeGreaterThanOrEqual(44)
    expect(pickerSource).toContain('className="canvas-reference-picker canvas-assets-picker nokey nodrag"')

    expect(ruleBody(styles, '.workspace-kind-card:focus-within')).toMatch(
      /background:\s*var\(--focus-bg\);/u,
    )
    expect(readRendererFile('./styles/base/interaction.css').replace(/\r\n/gu, '\n')).toContain(':is(.nav-button, .settings-nav button, .workspace-item-select, .workspace-kind-card):focus-visible {\n  background: var(--focus-bg);')
    expect(ruleBody(canvasStyles, '.canvas-workbench button:not(.primary-button, .primary, [data-appearance="primary"], .media-composer__send, .image-mask-editor__generate):not(:where(.canvas-node-video-player__button,.compact-audio-player *,.chat-inline-video__button)):not([data-focus-surface="content"]):focus-visible')).toMatch(
      /background:\s*var\(--focus-bg\)/u,
    )
    // Shared primary actions keep their brand surface and use a visible outer
    // ring. Ordinary Canvas controls retain their independent focus surface.
    const sharedPrimaryStyles = readRendererFile('./components/primary-action.css')
    expect(sharedPrimaryStyles).toMatch(
      /:focus-visible:not\(:disabled\)\s*\{\s*background:\s*var\(--brand-solid\);\s*color:\s*var\(--brand-on-solid\);\s*outline:\s*2px solid var\(--brand-solid\);\s*outline-offset:\s*3px;/u,
    )
    const primaryStyles = readRendererFile('./app-design-system.css')
    expect(ruleBody(primaryStyles, '.primary-button:focus-visible:not(:disabled)')).toMatch(
      /background:\s*var\(--brand-solid\);[\s\S]*?color:\s*var\(--brand-on-solid\);[\s\S]*?text-decoration:\s*underline;/u,
    )
    expect(ruleBody(primaryStyles, '.primary-button:focus-visible:not(:disabled) .action-label')).toMatch(
      /background:\s*transparent;[\s\S]*?color:\s*inherit;[\s\S]*?text-decoration:\s*inherit;/u,
    )
    expect(ruleBody(primaryStyles, '.primary-button:focus-visible:not(:disabled) svg')).toMatch(
      /stroke-width:\s*2\.5;/u,
    )
    expect(
      reducedMotionContractViolations([
        ['polish.css', polishStyles],
        ['canvas.css', canvasStyles],
      ]),
    ).toEqual([])

    expect(newTaskSource).toContain('className="new-task-dialog-close"')
    expect(pickerSource).toContain('className="canvas-reference-picker-close"')
    expect(inputBindingsSource).toContain('className="workflow-reference-add"')
  })

  it('does not combine reduced-motion declarations across sibling media blocks', () => {
    const fixture = `
      @media (prefers-reduced-motion: reduce) {
        * { transition-duration: 0.01ms; }
      }
      @media (prefers-reduced-motion: reduce) {
        * { animation-duration: 0.01ms; animation-iteration-count: 1; }
      }
    `
    expect(reducedMotionContractViolations([['fixture.css', fixture]])).toEqual(['fixture.css'])
  })

  it('does not combine reduced-motion declarations across rules in one media block', () => {
    const fixture = `
      @media (prefers-reduced-motion: reduce) {
        .first { transition-duration: 0.01ms; }
        .second { animation-duration: 0.01ms; animation-iteration-count: 1; }
      }
    `
    expect(reducedMotionContractViolations([['fixture.css', fixture]])).toEqual(['fixture.css'])
  })

  it('does not combine reduced-motion declarations across files', () => {
    const firstFile = '@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms; } }'
    const secondFile = '* { animation-duration: 0.01ms; animation-iteration-count: 1; }'
    expect(
      reducedMotionContractViolations([
        ['first.css', firstFile],
        ['second.css', secondFile],
      ]),
    ).toEqual(['first.css', 'second.css'])
  })
})
