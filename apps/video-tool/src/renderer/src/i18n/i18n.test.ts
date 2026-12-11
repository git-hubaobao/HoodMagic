import { readFileSync } from 'node:fs'
import type { AssetStatus, AssetType, VideoContentRole, VideoTaskStatus, WorkflowNodeRun } from '@hoodmagic/video-core'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { getUploadStatusText } from '../views/assetLibraryOperations'
import { en, zh } from './catalog'
import { zhCoreCopy } from './core'
import { zhAssetsCopy } from './features/assets'
import { zhCanvasCopy } from './features/canvas'
import { zhGenerationCopy } from './features/generation'
import { zhSettingsCopy } from './features/settings'
import { zhUsageCopy } from './features/usage'
import {
  assetStatusLabel,
  assetTypeLabel,
  contentRoleLabel,
  formatDate,
  formatDateTime,
  formatLocalizedCount,
  formatMessage,
  generationRunStatusLabel,
  localeForLanguage,
  providerLabel,
  rendererError,
  rendererErrorMessage,
  videoArtifactSourceKindLabel,
  videoTaskStatusLabel,
  workflowOutputAvailabilityLabel,
  workflowRunStatusLabel,
} from './index'

const videoGenerationActionsSource = readFileSync(
  new URL('../views/generation/videoGenerationActions.ts', import.meta.url),
  'utf8',
)
const canvasWorkbenchSource = readFileSync(new URL('../views/CanvasWorkbench.tsx', import.meta.url), 'utf8')
const canvasSurfaceViewSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceView.tsx', import.meta.url),
  'utf8',
)
const canvasSurfacePresentationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url),
  'utf8',
)
const canvasRunCommandSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRunCommand.ts', import.meta.url),
  'utf8',
)
const canvasRetryRunCommandSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRetryRunCommand.ts', import.meta.url),
  'utf8',
)
const canvasRunArtifactActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRunArtifactActions.ts', import.meta.url),
  'utf8',
)
const canvasRunSelectionActionSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRunSelectionAction.ts', import.meta.url),
  'utf8',
)
const canvasDerivedStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchDerivedState.ts', import.meta.url),
  'utf8',
)
const canvasRuntimeSynchronizationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchRuntimeSynchronization.ts', import.meta.url),
  'utf8',
)
const workflowNodesSource = readFileSync(new URL('../components/workflow/WorkflowNodes.tsx', import.meta.url), 'utf8')
const canvasReferencePickerSource = readFileSync(
  new URL('../components/workflow/CanvasReferencePicker.tsx', import.meta.url),
  'utf8',
)
const promptMentionEditorSource = readFileSync(
  new URL('../components/workflow/PromptMentionEditor.tsx', import.meta.url),
  'utf8',
)
const assetLibrarySource = [
  '../views/AssetLibraryView.tsx',
  '../views/assetLibraryActions.ts',
  '../views/assetLibraryOperations.ts',
  '../views/useAssetLibraryController.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const mediaCatalogSettingsSource = [
  '../components/settings/MediaCatalogSettings.tsx',
  '../components/settings/MediaCatalogSettingsModelManagement.tsx',
  '../components/settings/MediaCatalogSettingsModelManagementActions.tsx',
  '../components/settings/MediaCatalogSettingsModelManagementFilters.tsx',
  '../components/settings/ProviderInstallationEditor.tsx',
  '../components/settings/ProviderModelDialogs.tsx',
  '../components/settings/ProviderInstallationSettingsContracts.ts',
  '../components/settings/useProviderInstallationSettings.ts',
  '../components/settings/mediaCatalogSettingsCopy.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

const rendererBoundarySource = [
  '../App.tsx',
  '../components/workspace/NewTaskDialog.tsx',
  '../components/workspace/WorkspaceSidebar.tsx',
  '../views/CanvasWorkbench.tsx',
  '../features/canvas/components/CanvasSurface.tsx',
  '../features/canvas/components/CanvasSurfaceView.tsx',
  '../features/canvas/components/CanvasSurfaceInspector.tsx',
  '../features/canvas/hooks/useCanvasSurfacePresentation.ts',
  '../views/AssetLibraryView.tsx',
  '../views/GenerateView.tsx',
  '../views/SettingsView.tsx',
  '../views/TaskHistoryView.tsx',
  '../components/settings/ObjectStorageSettings.tsx',
  '../components/workflow/CanvasReferencePicker.tsx',
  '../components/workflow/CanvasInspector.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

interface LocaleTree {
  readonly [key: string]: string | LocaleTree
}

const flattenLocaleEntries = (value: LocaleTree, prefix = ''): Array<[string, string]> =>
  Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof child === 'string' ? [[path, child]] : flattenLocaleEntries(child, path)
  })

const flattenLocaleKeys = (value: LocaleTree): string[] =>
  flattenLocaleEntries(value)
    .map(([key]) => key)
    .sort()

const v4ComponentPaths = [
  '../components/workflow/WorkflowNodes.tsx',
  '../components/workflow/CanvasInspector.tsx',
  '../components/workflow/CanvasReferencePicker.tsx',
  '../components/workspace/NewTaskDialog.tsx',
  '../components/settings/SettingsSaveButton.tsx',
  '../components/settings/ObjectStorageSettings.tsx',
  '../views/SettingsView.tsx',
] as const
const userFacingAttributes = new Set(['alt', 'aria-label', 'placeholder', 'title'])
const allowedTechnicalLiterals = new Set([
  'V',
  'sk-...',
  'oss-cn-beijing.aliyuncs.com',
  'https://cdn.example.com',
  '{"x-api-key":"..."}',
])

const findRawUserFacingLiterals = (path: string, source: string): string[] => {
  const sourceFile = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const rawUserFacingLiterals: string[] = []
  const constInitializers = new Map<
    string,
    Array<{ declaration: ts.VariableDeclaration; initializer: ts.Expression; scope: ts.Node }>
  >()
  const lexicalScope = (node: ts.Node): ts.Node => {
    let current = node.parent
    while (current && !ts.isBlock(current) && !ts.isSourceFile(current)) {
      current = current.parent
    }
    return current ?? sourceFile
  }
  const collectConstInitializers = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      constInitializers.set(node.name.text, [
        ...(constInitializers.get(node.name.text) ?? []),
        { declaration: node, initializer: node.initializer, scope: lexicalScope(node) },
      ])
    }
    ts.forEachChild(node, collectConstInitializers)
  }
  collectConstInitializers(sourceFile)
  const recordLiteral = (kind: string, node: ts.Node, literal: string): void => {
    const normalized = literal.replace(/\s+/gu, ' ').trim()
    if (!/[A-Za-z\u3400-\u9fff]/u.test(normalized) || allowedTechnicalLiterals.has(normalized)) {
      return
    }
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    rawUserFacingLiterals.push(`${path}:${line + 1} [${kind}] ${normalized}`)
  }
  const resolveConstInitializer = (identifier: ts.Identifier): ts.Expression | undefined =>
    (constInitializers.get(identifier.text) ?? [])
      .filter(
        ({ declaration, scope }) =>
          declaration.getStart(sourceFile) < identifier.getStart(sourceFile) &&
          scope.getStart(sourceFile) <= identifier.getStart(sourceFile) &&
          scope.end >= identifier.end,
      )
      .sort((left, right) => {
        const scopeSize = left.scope.end - left.scope.pos - (right.scope.end - right.scope.pos)
        return scopeSize || right.declaration.getStart(sourceFile) - left.declaration.getStart(sourceFile)
      })[0]?.initializer
  const unwrapExpression = (expression: ts.Expression): ts.Expression => {
    let current = expression
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression
    }
    return current
  }
  const inspectExpression = (expression: ts.Expression, kind: string, seenInitializers = new Set<ts.Node>()): void => {
    const unwrapped = unwrapExpression(expression)
    if (unwrapped !== expression) {
      inspectExpression(unwrapped, kind, seenInitializers)
      return
    }
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      recordLiteral(kind, expression, expression.text)
      return
    }
    if (ts.isTemplateExpression(expression)) {
      recordLiteral(
        kind,
        expression,
        [expression.head.text, ...expression.templateSpans.map((span) => span.literal.text)].join(' '),
      )
      for (const span of expression.templateSpans) {
        inspectExpression(span.expression, kind, seenInitializers)
      }
      return
    }
    if (ts.isConditionalExpression(expression)) {
      inspectExpression(expression.whenTrue, kind, seenInitializers)
      inspectExpression(expression.whenFalse, kind, seenInitializers)
      return
    }
    if (
      ts.isBinaryExpression(expression) &&
      [
        ts.SyntaxKind.PlusToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(expression.operatorToken.kind)
    ) {
      inspectExpression(expression.left, kind, seenInitializers)
      inspectExpression(expression.right, kind, seenInitializers)
      return
    }
    if (ts.isIdentifier(expression)) {
      const initializer = resolveConstInitializer(expression)
      if (initializer && !seenInitializers.has(initializer)) {
        inspectExpression(initializer, `${kind}-const`, new Set([...seenInitializers, initializer]))
      }
      return
    }
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
      const objectInitializer = resolveConstInitializer(expression.expression)
      const objectValue = objectInitializer ? unwrapExpression(objectInitializer) : undefined
      if (objectValue && ts.isObjectLiteralExpression(objectValue)) {
        const property = objectValue.properties.find(
          (candidate) =>
            ts.isPropertyAssignment(candidate) &&
            candidate.name.getText(sourceFile).replace(/^["']|["']$/gu, '') === expression.name.text,
        )
        if (property && ts.isPropertyAssignment(property)) {
          inspectExpression(property.initializer, `${kind}-const-property`, seenInitializers)
        }
      }
      return
    }
    if (ts.isCallExpression(expression) || ts.isNewExpression(expression)) {
      const calleeName =
        ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)
          ? expression.expression.text
          : undefined
      const technicalArguments =
        calleeName === 'providerLabel'
          ? new Set([0])
          : calleeName === 'rendererErrorMessage'
            ? new Set([2])
            : new Set<number>()
      for (const [index, argument] of [...(expression.arguments ?? [])].entries()) {
        if (!technicalArguments.has(index)) {
          inspectExpression(argument, kind, seenInitializers)
        }
      }
      return
    }
    if (ts.isArrayLiteralExpression(expression)) {
      for (const element of expression.elements) {
        if (ts.isExpression(element)) inspectExpression(element, kind, seenInitializers)
      }
      return
    }
    if (ts.isObjectLiteralExpression(expression)) {
      for (const property of expression.properties) {
        if (ts.isPropertyAssignment(property)) {
          inspectExpression(property.initializer, kind, seenInitializers)
        } else if (ts.isShorthandPropertyAssignment(property)) {
          inspectExpression(property.name, kind, seenInitializers)
        }
      }
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      recordLiteral('jsx-text', node, node.text)
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      inspectExpression(node.expression, 'jsx-expression')
    } else if (ts.isJsxAttribute(node) && userFacingAttributes.has(node.name.getText(sourceFile)) && node.initializer) {
      const initializer = node.initializer
      if (ts.isStringLiteral(initializer)) {
        recordLiteral('jsx-attribute', node, initializer.text)
      } else if (ts.isJsxExpression(initializer) && initializer.expression) {
        inspectExpression(initializer.expression, 'jsx-attribute')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return rawUserFacingLiterals
}

describe('typed renderer localization', () => {
  it('distinguishes workbench tasks while retaining stable catalogue keys', () => {
    const workspace = en.workspace as Record<string, unknown>
    const canvas = en.canvas as Record<string, unknown>
    expect(workspace).toMatchObject({
      folderLabel: 'Folder',
      taskName: 'Task name',
      taskCount: { one: '{count} task', other: '{count} tasks' },
      dropToFolder: 'Move to {folder}',
    })
    expect(canvas).toMatchObject({
      activeGenerationCount: {
        one: '{count} active generation',
        other: '{count} active generations',
      },
      versionCount: {
        one: '{count} version',
        other: '{count} versions',
      },
    })

    expect(en.navigation.workspace).toBe('Workbench')
    expect(zh.navigation.workspace).toBe('工作台')
    expect(zh.workspace.title).toBe('工作台')
  })

  it('keeps provider jobs distinct from generic Workspace tasks', () => {
    expect(zh.navigation.tasks).toBe('\u751f\u6210\u4efb\u52a1\u5386\u53f2')
    expect(en.navigation.tasks).toBe('Generation task history')
    expect(zh.canvas.runStarted).toBe('已创建生成任务')
    expect(en.canvas.runStarted).toBe('Generation task created')
    expect(zh.generate.submitted).toBe(zh.canvas.runStarted)
    expect(en.generate.submitted).toBe(en.canvas.runStarted)
    expect(zh.app).toMatchObject({
      tasks: '\u751f\u6210\u4efb\u52a1\u5386\u53f2',
      cancelled: '\u751f\u6210\u4efb\u52a1\u5df2\u53d6\u6d88\u3002',
      deleted: '\u751f\u6210\u4efb\u52a1\u8bb0\u5f55\u5df2\u5220\u9664\u3002',
    })
    expect(en.app).toMatchObject({
      tasks: 'Generation task history',
      cancelled: 'Generation task cancelled.',
      deleted: 'Generation task record deleted.',
    })
    expect(zh.tasks).toMatchObject({
      title: '\u751f\u6210\u4efb\u52a1\u5386\u53f2',
      task: '\u751f\u6210\u4efb\u52a1',
      listTitle: '\u751f\u6210\u4efb\u52a1\u5217\u8868',
      refresh: '\u5237\u65b0\u751f\u6210\u4efb\u52a1',
      cancelTask: '\u53d6\u6d88\u751f\u6210\u4efb\u52a1',
    })
    expect(en.tasks).toMatchObject({
      title: 'Generation task history',
      task: 'Generation task',
      listTitle: 'Generation task list',
      refresh: 'Refresh generation tasks',
      cancelTask: 'Cancel generation task',
      errors: {
        cancel: 'Generation task cancellation failed.',
        delete: 'Generation task deletion failed.',
      },
    })
  })

  it('catalog-backs duration options, generation modes, and accessible media previews', () => {
    expect(zh.canvas.noModel).toBe('\u65e0\u6a21\u578b')
    expect(en.canvas.noModel).toBe('No model')
    expect(zh.canvas.reasons.modelRequired).toBe(
      '\u8bf7\u5148\u5728\u8bbe\u7f6e\u4e2d\u914d\u7f6e\u5e76\u542f\u7528\u53ef\u7528\u6a21\u578b\u3002',
    )
    expect(en.canvas.reasons.modelRequired).toBe('Configure and enable an available model in Settings first.')
    expect(zh.canvas.durationOption).toBe('{duration} \u79d2')
    expect(en.canvas.durationOption).toBe('{duration}s')
    expect(zh.canvas.generationModeLabel).toBe('\u751f\u6210\u65b9\u5f0f')
    expect(zh.canvas.generationModeTextOnly).toBe('\u6587\u751f\u89c6\u9891')
    expect(zh.canvas.generationModeFirstFrame).toBe('\u9996\u5e27\u751f\u89c6\u9891')
    expect(zh.canvas.generationModeFirstLastFrame).toBe('\u9996\u5c3e\u5e27\u751f\u89c6\u9891')
    expect(zh.canvas.generationModeReference).toBe('\u5168\u80fd\u53c2\u8003')
    expect(en.canvas.generationModeLabel).toBe('Generation mode')
    expect(en.canvas.generationModeTextOnly).toBe('Text to video')
    expect(en.canvas.generationModeFirstFrame).toBe('First frame to video')
    expect(en.canvas.generationModeFirstLastFrame).toBe('First and last frames to video')
    expect(en.canvas.generationModeReference).toBe('Omni reference')
    expect(workflowNodesSource).toContain('formatMessage(t.durationOption')
    expect(workflowNodesSource).not.toContain('generatorMeta')
    expect(workflowNodesSource).not.toContain('String(duration) + "s"')
    expect(workflowNodesSource).toContain('label={t.generatorPreview}')
    expect(workflowNodesSource).toContain('aria-label={t.resultPreview}')
    expect(workflowNodesSource).not.toMatch(/autoPlay|autoplay/u)
  })

  it('formats the real English and Chinese 0, 1, and 2 count catalogs', () => {
    const englishForms = { one: '{count} project', other: '{count} projects' }
    const chineseForms = {
      one: '{count} \u4e2a\u9879\u76ee',
      other: '{count} \u4e2a\u9879\u76ee',
    }
    expect([0, 1, 2].map((count) => formatLocalizedCount(count, 'en', englishForms))).toEqual([
      '0 projects',
      '1 project',
      '2 projects',
    ])
    expect([0, 1, 2].map((count) => formatLocalizedCount(count, 'zh', chineseForms))).toEqual([
      '0 \u4e2a\u9879\u76ee',
      '1 \u4e2a\u9879\u76ee',
      '2 \u4e2a\u9879\u76ee',
    ])

    const englishCatalogs = [
      [en.workspace.taskCount, ['0 tasks', '1 task', '2 tasks']],
      [en.canvas.activeGenerationCount, ['0 active generations', '1 active generation', '2 active generations']],
      [en.canvas.versionCount, ['0 versions', '1 version', '2 versions']],
      [
        (en.settings as unknown as { modelCount: { one: string; other: string } }).modelCount,
        ['0 models', '1 model', '2 models'],
      ],
      [
        (en.assets as unknown as { uploadingFiles: { one: string; other: string } }).uploadingFiles,
        [
          'Uploading 0 files to object storage and creating Seedance assets\u2026',
          'Uploading 1 file to object storage and creating a Seedance asset\u2026',
          'Uploading 2 files to object storage and creating Seedance assets\u2026',
        ],
      ],
      [
        (en.assets as unknown as { uploadSuccessCount: { one: string; other: string } }).uploadSuccessCount,
        [
          '0 assets uploaded to the Seedance asset library.',
          '1 asset uploaded to the Seedance asset library.',
          '2 assets uploaded to the Seedance asset library.',
        ],
      ],
      [
        (en.mention as unknown as { availableCount: { one: string; other: string } }).availableCount,
        ['0 assets available.', '1 asset available.', '2 assets available.'],
      ],
    ] as const
    for (const [forms, expected] of englishCatalogs) {
      const output = [0, 1, 2].map((count) => formatLocalizedCount(count, 'en', forms))
      expect(output).toEqual(expected)
      expect(output.join(' ')).not.toMatch(/\{[^}]+\}|undefined/u)
    }

    for (const forms of [
      zh.workspace.taskCount,
      zh.canvas.activeGenerationCount,
      zh.canvas.versionCount,
      (zh.assets as unknown as { uploadingFiles: { one: string; other: string } }).uploadingFiles,
      (zh.assets as unknown as { uploadSuccessCount: { one: string; other: string } }).uploadSuccessCount,
      (zh.mention as unknown as { availableCount: { one: string; other: string } }).availableCount,
    ]) {
      const output = [0, 1, 2].map((count) => formatLocalizedCount(count, 'zh', forms))
      expect(output.join(' ')).not.toMatch(/\{[^}]+\}|undefined/u)
    }
    expect(canvasDerivedStateSource).toContain('formatLocalizedCount(')
    expect(canvasSurfaceViewSource).not.toContain('formatMessage(t.activeRuns')
    expect(canvasSurfaceViewSource).not.toContain('{t.taskHistory}')
    // Unified nodes intentionally omit a permanently visible version count.
    expect(workflowNodesSource).not.toContain('formatMessage(t.versions')
    expect(assetLibrarySource).toContain('formatLocalizedCount(')
    expect(mediaCatalogSettingsSource).toContain('copy.mediaKinds[kind]')
    expect(mediaCatalogSettingsSource).toContain('copy.credentialStates[installation.credentialState]')
    expect(mediaCatalogSettingsSource).toContain('copy.modelAvailability[model.availability]')
    expect(promptMentionEditorSource).toContain('formatLocalizedCount(')
  })

  it('keeps Asset Library dynamic copy in the feature catalog', () => {
    expect(
      getUploadStatusText({
        status: { kind: 'uploading-files', count: 1 },
        libraryKind: 'local',
        language: 'en',
      }),
    ).toBe('Processing 1 file…')
    expect(
      getUploadStatusText({
        status: { kind: 'uploading-files', count: 2 },
        libraryKind: 'public_url',
        language: 'en',
      }),
    ).toBe('Processing 2 files…')
    expect(
      getUploadStatusText({
        status: { kind: 'uploading-files', count: 2 },
        libraryKind: 'local',
        language: 'zh',
      }),
    ).toBe('\u6b63\u5728\u5904\u7406 2 \u4e2a\u6587\u4ef6\u2026')

    expect(assetLibrarySource).toContain('t.library')
    expect(assetLibrarySource).not.toContain('getAssetLibraryCopy')
    expect(assetLibrarySource).not.toMatch(/language === ['"]zh['"]/u)
    expect(assetLibrarySource).not.toMatch(/asset\(s\) uploaded to object storage/u)
    expect(assetLibrarySource).not.toMatch(/\u6b63\u5728\u5904\u7406 \$\{/u)
    expect(zh.assets.library.loadIssueSources).toEqual({
      'local-directory': '本地目录',
      'public-directory': '已登记的远端目录',
      'portrait-list': '火山人像服务',
      'portrait-groups': '火山人像分组',
    })
    expect(en.assets.library.loadIssueSources).toEqual({
      'local-directory': 'Local directory',
      'public-directory': 'Registered remote directory',
      'portrait-list': 'Portrait service',
      'portrait-groups': 'Portrait groups',
    })
    expect(formatMessage(en.assets.library.loadIssue, { source: en.assets.library.loadIssueSources['portrait-list'], message: 'Unavailable' })).toBe('Portrait service: Unavailable')
    expect(formatMessage(zh.assets.library.loadIssue, { source: zh.assets.library.loadIssueSources['portrait-groups'], message: '暂不可访问' })).toBe('火山人像分组：暂不可访问')
  })

  it('provides bilingual accessible labels for every mixed-media Canvas handle and asset node', () => {
    expect(zh.canvas).toMatchObject({
      videoAssetAria: '视频素材：{name}',
      audioAssetAria: '音频素材：{name}',
      videoOutput: '视频输出',
      audioOutput: '音频输出',
      referenceVideoInput: '参考视频输入',
      referenceAudioInput: '参考音频输入',
      addAsset: '添加素材',
      assets: '素材',
      activeAssets: '仅显示可用素材',
      searchAssetsLabel: '搜索素材',
      addedAsset: '素材节点已添加。',
      assetFilterAll: '全部',
      emptyAssetsAll: '没有可用的素材。',
      emptyAssetsImage: '没有可用的图片素材。',
      emptyAssetsVideo: '没有可用的视频素材。',
      emptyAssetsAudio: '没有可用的音频素材。',
    })
    expect(en.canvas).toMatchObject({
      videoAssetAria: 'Video asset: {name}',
      audioAssetAria: 'Audio asset: {name}',
      videoOutput: 'Video output',
      audioOutput: 'Audio output',
      referenceVideoInput: 'Reference video input',
      referenceAudioInput: 'Reference audio input',
      addAsset: 'Add asset',
      assets: 'Assets',
      activeAssets: 'Active assets only',
      searchAssetsLabel: 'Search assets',
      addedAsset: 'Asset node added.',
      assetFilterAll: 'All',
      emptyAssetsAll: 'No active assets.',
      emptyAssetsImage: 'No active image assets.',
      emptyAssetsVideo: 'No active video assets.',
      emptyAssetsAudio: 'No active audio assets.',
    })
    expect(zh.mention.errors).toMatchObject({
      referenceLimitImage: '一个视频节点最多接受 {count} 张参考图片。',
      referenceLimitVideo: '一个视频节点最多接受 {count} 个参考视频。',
      referenceLimitAudio: '一个视频节点最多接受 {count} 段参考音频。',
    })
    expect(en.mention.errors).toMatchObject({
      referenceLimitImage: 'A video node accepts at most {count} reference images.',
      referenceLimitVideo: 'A video node accepts at most {count} reference videos.',
      referenceLimitAudio: 'A video node accepts at most {count} reference audio clips.',
    })
    expect(zh.rendererErrors).toMatchObject({
      referenceLimitImage:
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 {count} \u5f20\u53c2\u8003\u56fe\u7247\u3002',
      referenceLimitVideo:
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 {count} \u4e2a\u53c2\u8003\u89c6\u9891\u3002',
      referenceLimitAudio:
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 {count} \u6bb5\u53c2\u8003\u97f3\u9891\u3002',
    })
    expect(en.rendererErrors).toMatchObject({
      activeAssetOnly: 'Only active Image, Video, or Audio assets can be added to Magic Canvas.',
      missingMentionAsset: 'No active asset node exists for mentioned asset {assetId}.',
      referenceLimitImage: 'A video node accepts at most {count} reference images.',
      referenceLimitVideo: 'A video node accepts at most {count} reference videos.',
      referenceLimitAudio: 'A video node accepts at most {count} reference audio clips.',
    })
    expect(zh.rendererErrors.activeAssetOnly).toBe(
      '\u53ea\u6709\u53ef\u7528\u72b6\u6001\u7684\u56fe\u7247\u3001\u89c6\u9891\u6216\u97f3\u9891\u7d20\u6750\u53ef\u4ee5\u6dfb\u52a0\u5230\u9b54\u6cd5\u753b\u5e03\u3002',
    )
    expect(zh.rendererErrors.missingMentionAsset).toBe(
      '\u627e\u4e0d\u5230\u63d0\u53ca\u7d20\u6750 {assetId} \u5bf9\u5e94\u7684\u53ef\u7528\u7d20\u6750\u8282\u70b9\u3002',
    )
    expect(en.canvas.reasons).toMatchObject({
      referencesActive: 'All reference assets must be active before running.',
      unboundMention: 'Bind every prompt asset mention to a reference asset before running.',
      duplicateReference: 'The same asset has duplicate reference connections.',
      inactiveReference: 'A prompt asset mention points to an inactive reference asset.',
    })
    expect(zh.canvas.reasons).toMatchObject({
      referencesActive:
        '\u8fd0\u884c\u524d\u8bf7\u786e\u4fdd\u6240\u6709\u53c2\u8003\u7d20\u6750\u5747\u4e3a\u53ef\u7528\u72b6\u6001\u3002',
      unboundMention:
        '\u8fd0\u884c\u524d\u8bf7\u5c06\u63d0\u793a\u8bcd\u4e2d\u7684\u6bcf\u4e2a\u7d20\u6750\u63d0\u53ca\u7ed1\u5b9a\u5230\u53c2\u8003\u7d20\u6750\u3002',
      duplicateReference:
        '\u540c\u4e00\u7d20\u6750\u5728\u8be5\u89c6\u9891\u4e2d\u5b58\u5728\u91cd\u590d\u53c2\u8003\u8fde\u63a5\u3002',
      inactiveReference:
        '\u63d0\u793a\u8bcd\u63d0\u53ca\u7684\u53c2\u8003\u7d20\u6750\u5f53\u524d\u4e0d\u53ef\u7528\u3002',
    })
    expect(zh.canvas.reasons.audioRequiresVisualReference).toBe(
      '\u4f7f\u7528\u97f3\u9891\u53c2\u8003\u8fd0\u884c\u524d\uff0c\u8bf7\u81f3\u5c11\u6dfb\u52a0\u4e00\u4e2a\u56fe\u7247\u6216\u89c6\u9891\u53c2\u8003\u3002',
    )
    expect(en.canvas.reasons.audioRequiresVisualReference).toBe(
      'Add at least one image or video reference before running with audio.',
    )
    expect(en.canvas.reasons.upstreamRunRequired).toBe(
      'Select an available successful upstream video version before running.',
    )
    expect(zh.canvas.reasons.upstreamRunRequired).toBe(
      '\u8fd0\u884c\u524d\u8bf7\u9009\u62e9\u4e00\u4e2a\u53ef\u7528\u7684\u4e0a\u6e38\u89c6\u9891\u6210\u529f\u7248\u672c\u3002',
    )
    expect(en.inspector.generatedVideo).toBe('Generated video')
    expect(zh.inspector.generatedVideo).toBe('\u751f\u6210\u89c6\u9891')
    expect(zh.inspector).toMatchObject({
      mediaType: '\u5a92\u4f53\u7c7b\u578b',
      referenceCounter: '{type} {count}/{limit}',
      referenceImages: '\u56fe\u7247\u53c2\u8003',
      referenceVideos: '\u89c6\u9891\u53c2\u8003',
      referenceAudios: '\u97f3\u9891\u53c2\u8003',
      noReferenceImages: '\u65e0\u56fe\u7247\u53c2\u8003\u3002',
      noReferenceVideos: '\u65e0\u89c6\u9891\u53c2\u8003\u3002',
      noReferenceAudios: '\u65e0\u97f3\u9891\u53c2\u8003\u3002',
      referenceOrder: '{type} \u53c2\u8003 {count}',
      moveReferenceUp: '\u4e0a\u79fb\u53c2\u8003\u7d20\u6750',
      moveReferenceDown: '\u4e0b\u79fb\u53c2\u8003\u7d20\u6750',
    })
    expect(en.inspector).toMatchObject({
      mediaType: 'Media type',
      referenceCounter: '{type} {count}/{limit}',
      referenceImages: 'Image references',
      referenceVideos: 'Video references',
      referenceAudios: 'Audio references',
      noReferenceImages: 'No image references.',
      noReferenceVideos: 'No video references.',
      noReferenceAudios: 'No audio references.',
      referenceOrder: '{type} reference {count}',
      moveReferenceUp: 'Move reference up',
      moveReferenceDown: 'Move reference down',
    })
    expect(zh.mention).toMatchObject({
      chipLabel: '@{name} \u00b7 {type}',
      candidateLabel: '{type} \u7d20\u6750\uff1a{name}\u3002{connection}\u3002ID {suffix}',
      assetIdSuffix: 'ID \u2026{suffix}',
    })
    expect(en.mention).toMatchObject({
      chipLabel: '@{name} \u00b7 {type}',
      candidateLabel: '{type} asset: {name}. {connection}. ID {suffix}',
      assetIdSuffix: 'ID \u2026{suffix}',
    })
  })

  it('catalog-backs every reference picker label in both languages', () => {
    expect(zh.canvas).toMatchObject({
      referencePickerTitle: '\u6dfb\u52a0{type}\u53c2\u8003',
      referencePickerSearch: '\u641c\u7d22{type}\u7d20\u6750',
      referencePickerProcessing: '{count} {type} \u7d20\u6750\u5904\u7406\u4e2d',
      referencePickerCounter: '{count}/{limit} {type} \u53c2\u8003',
      referencePickerEmpty: '\u6682\u65e0\u53ef\u7528\u7684{type}\u7d20\u6750\u3002',
      referencePickerRefresh: '\u5237\u65b0\u7d20\u6750',
      referencePickerOption: '\u6dfb\u52a0{type}\u7d20\u6750\uff1a{name}',
      referencePickerAudioHint:
        '\u4ec5\u6dfb\u52a0\u97f3\u9891\u53c2\u8003\u65f6\uff0c\u8fd0\u884c\u524d\u4ecd\u9700\u8981\u56fe\u7247\u6216\u89c6\u9891\u3002',
    })
    expect(en.canvas).toMatchObject({
      referencePickerTitle: 'Add {type} reference',
      referencePickerSearch: 'Search {type} assets',
      referencePickerProcessing: '{count} {type} asset processing',
      referencePickerCounter: '{count}/{limit} {type} references',
      referencePickerEmpty: 'No active {type} assets.',
      referencePickerRefresh: 'Refresh assets',
      referencePickerOption: 'Add {type} asset: {name}',
      referencePickerAudioHint: 'Audio-only references still require an image or video before Run.',
    })
    for (const helper of ['getCopy', 'assetTypeLabel', 'formatMessage', 'formatNumber']) {
      expect(canvasReferencePickerSource).toContain(helper)
    }
  })
  it('provides exact Workspace creation and safe folder-deletion copy in both locales', () => {
    expect(zh.navigation.workspace).toBe('工作台')
    expect(en.navigation.workspace).toBe('Workbench')
    expect(zh.workspace.newTask).toBe('新建任务')
    expect(en.workspace.newTask).toBe('New task')
    expect(zh.workspace.defaultTaskTitle).toBe('新任务')
    expect(en.workspace.defaultTaskTitle).toBe('New task')
    expect(zh.workspace.newTaskDescription).toBe('选择任务类型、命名并开始工作。')
    expect(en.workspace.newTaskDescription).toBe('Choose a task type, name it, and start working.')
    expect(zh.workspace.chatDescription).toBe('在聊天中与助手协作。')
    expect(en.workspace.chatDescription).toBe('Work with the assistant in Chat.')
    expect(zh.workspace.canvasDescription).toBe('为视频生成搭建可视化工作流。')
    expect(en.workspace.canvasDescription).toBe('Build a visual workflow for video generation.')
    expect(zh.workspace.selected).toBe('已选择')
    expect(en.workspace.selected).toBe('Selected')
    expect(zh.workspace.confirmDeleteFolder).toContain('移至“未分组”')
    expect(zh.workspace.confirmDeleteFolder).toContain('不会被删除')
    expect(en.workspace.confirmDeleteFolder).toContain('move to Ungrouped')
    expect(en.workspace.confirmDeleteFolder).toContain('will not be deleted')
    expect(en.workspace.confirmDeleteFolder).not.toMatch(
      /chats? and task history will be deleted|delete its contents/iu,
    )
  })

  it('integrates every V4 copy leaf without raw user-facing literals in V4 components', () => {
    const copyContract = [
      [
        'canvas.reasons.upstreamRunRequired',
        zh.canvas.reasons.upstreamRunRequired,
        en.canvas.reasons.upstreamRunRequired,
        '运行前请选择一个可用的上游视频成功版本。',
        'Select an available successful upstream video version before running.',
      ],
      [
        'inspector.generatedVideo',
        zh.inspector.generatedVideo,
        en.inspector.generatedVideo,
        '生成视频',
        'Generated video',
      ],
      [
        'canvas.referencePickerTitle',
        zh.canvas.referencePickerTitle,
        en.canvas.referencePickerTitle,
        '添加{type}参考',
        'Add {type} reference',
      ],
      [
        'canvas.referencePickerSearch',
        zh.canvas.referencePickerSearch,
        en.canvas.referencePickerSearch,
        '搜索{type}素材',
        'Search {type} assets',
      ],
      [
        'canvas.referencePickerProcessing',
        zh.canvas.referencePickerProcessing,
        en.canvas.referencePickerProcessing,
        '{count} {type} 素材处理中',
        '{count} {type} asset processing',
      ],
      [
        'canvas.referencePickerCounter',
        zh.canvas.referencePickerCounter,
        en.canvas.referencePickerCounter,
        '{count}/{limit} {type} 参考',
        '{count}/{limit} {type} references',
      ],
      [
        'canvas.referencePickerEmpty',
        zh.canvas.referencePickerEmpty,
        en.canvas.referencePickerEmpty,
        '暂无可用的{type}素材。',
        'No active {type} assets.',
      ],
      [
        'canvas.referencePickerRefresh',
        zh.canvas.referencePickerRefresh,
        en.canvas.referencePickerRefresh,
        '刷新素材',
        'Refresh assets',
      ],
      [
        'canvas.referencePickerOption',
        zh.canvas.referencePickerOption,
        en.canvas.referencePickerOption,
        '添加{type}素材：{name}',
        'Add {type} asset: {name}',
      ],
      [
        'canvas.referencePickerAudioHint',
        zh.canvas.referencePickerAudioHint,
        en.canvas.referencePickerAudioHint,
        '仅添加音频参考时，运行前仍需要图片或视频。',
        'Audio-only references still require an image or video before Run.',
      ],
      [
        'workspace.newTaskDescription',
        zh.workspace.newTaskDescription,
        en.workspace.newTaskDescription,
        '选择任务类型、命名并开始工作。',
        'Choose a task type, name it, and start working.',
      ],
      [
        'workspace.chatDescription',
        zh.workspace.chatDescription,
        en.workspace.chatDescription,
        '在聊天中与助手协作。',
        'Work with the assistant in Chat.',
      ],
      [
        'workspace.canvasDescription',
        zh.workspace.canvasDescription,
        en.workspace.canvasDescription,
        '为视频生成搭建可视化工作流。',
        'Build a visual workflow for video generation.',
      ],
      ['workspace.selected', zh.workspace.selected, en.workspace.selected, '已选择', 'Selected'],
    ] as const
    for (const [path, actualZh, actualEn, expectedZh, expectedEn] of copyContract) {
      expect([actualZh, actualEn], path).toEqual([expectedZh, expectedEn])
    }

    const rawUserFacingLiterals = v4ComponentPaths.flatMap((path) => {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      return findRawUserFacingLiterals(path, source)
    })
    expect(rawUserFacingLiterals).toEqual([])
  })

  it.each([
    ['direct JSX', 'export const View = () => <span>Create task</span>'],
    [
      'conditional identifier',
      "export const View = ({ ready, copy }) => { const label = ready ? 'Create task' : copy.title; return <span>{label}</span> }",
    ],
    [
      'template identifier',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: This fixture intentionally exercises template interpolation detection.
      'export const View = ({ kind }) => { const label = `Create ${kind} task`; return <span>{label}</span> }',
    ],
    [
      'concatenated identifier',
      "export const View = ({ kind }) => { const label = 'Create ' + kind + ' task'; return <span>{label}</span> }",
    ],
    [
      'const object property',
      "export const View = () => { const labels = { title: 'Create task' }; return <h1>{labels.title}</h1> }",
    ],
    [
      'unknown call argument',
      "export const View = ({ pick }) => { const label = pick('Create task'); return <span>{label}</span> }",
    ],
  ])('rejects raw user-facing copy in a %s fixture', (_name, source) => {
    expect(findRawUserFacingLiterals('fixture.tsx', source)).not.toEqual([])
  })

  it('allows catalog access and nonlinguistic class, id, and value attributes', () => {
    const source = `export const View = ({ copy }) => (
			<input className="new-task-dialog" id="task-kind" value="canvas" aria-label={copy.title} />
		)`
    expect(findRawUserFacingLiterals('fixture.tsx', source)).toEqual([])
  })

  it('keeps Chinese and English leaf keys exactly isomorphic', () => {
    expect(flattenLocaleKeys(zh)).toEqual(flattenLocaleKeys(en))
  })

  it('assigns every top-level catalog key to exactly one feature catalog', () => {
    const featureCatalogs = {
      core: zhCoreCopy,
      canvas: zhCanvasCopy,
      generation: zhGenerationCopy,
      assets: zhAssetsCopy,
      settings: zhSettingsCopy,
      usage: zhUsageCopy,
    } as const
    const owners = new Map<string, string[]>()

    for (const [feature, featureCatalog] of Object.entries(featureCatalogs)) {
      for (const key of Object.keys(featureCatalog)) {
        owners.set(key, [...(owners.get(key) ?? []), feature])
      }
    }

    expect([...owners.entries()].filter(([, featureOwners]) => featureOwners.length !== 1)).toEqual([])
    expect([...owners.keys()].sort()).toEqual(Object.keys(zh).sort())
  })

  it('maps interface language to deterministic locale', () => {
    expect(localeForLanguage('zh')).toBe('zh-CN')
    expect(localeForLanguage('en')).toBe('en-US')
  })

  it('localizes every provider, asset, task, workflow, role, output, and source enum value', () => {
    const videoStatuses: Record<VideoTaskStatus, readonly [string, string]> = {
      queued: ['排队中', 'Queued'],
      running: ['生成中', 'Running'],
      succeeded: ['成功', 'Succeeded'],
      failed: ['失败', 'Failed'],
      cancelled: ['已取消', 'Cancelled'],
      expired: ['已过期', 'Expired'],
      unknown: ['未知', 'Unknown'],
    }
    const workflowStatuses: Record<WorkflowNodeRun['status'], readonly [string, string]> = {
      preparing: ['准备中', 'Preparing'],
      submitting: ['提交中', 'Submitting'],
      queued: ['排队中', 'Queued'],
      running: ['生成中', 'Running'],
      succeeded: ['已完成', 'Succeeded'],
      failed: ['失败', 'Failed'],
      cancelled: ['已取消', 'Cancelled'],
      expired: ['已过期', 'Expired'],
      interrupted: ['已中断', 'Interrupted'],
      unknown: ['待同步', 'Unknown'],
    }
    const assetStatuses: Record<AssetStatus, readonly [string, string]> = {
      Processing: ['处理中', 'Processing'],
      Active: ['可用', 'Active'],
      Failed: ['失败', 'Failed'],
      Unknown: ['未知', 'Unknown'],
    }
    const assetTypes: Record<AssetType, readonly [string, string]> = {
      Image: ['图片', 'Image'],
      Video: ['视频', 'Video'],
      Audio: ['音频', 'Audio'],
    }
    const contentRoles: Record<VideoContentRole, readonly [string, string]> = {
      first_frame: ['首帧', 'First frame'],
      last_frame: ['尾帧', 'Last frame'],
      reference_image: ['参考图片', 'Reference image'],
      reference_video: ['参考视频', 'Reference video'],
      reference_audio: ['参考音频', 'Reference audio'],
    }

    for (const [status, labels] of Object.entries(videoStatuses) as Array<
      [VideoTaskStatus, readonly [string, string]]
    >) {
      expect(videoTaskStatusLabel(status, 'zh')).toBe(labels[0])
      expect(videoTaskStatusLabel(status, 'en')).toBe(labels[1])
    }
    for (const [status, labels] of Object.entries(workflowStatuses) as Array<
      [WorkflowNodeRun['status'], readonly [string, string]]
    >) {
      expect(workflowRunStatusLabel(status, 'zh')).toBe(labels[0])
      expect(workflowRunStatusLabel(status, 'en')).toBe(labels[1])
    }
    for (const [status, labels] of Object.entries(assetStatuses) as Array<[AssetStatus, readonly [string, string]]>) {
      expect(assetStatusLabel(status, 'zh')).toBe(labels[0])
      expect(assetStatusLabel(status, 'en')).toBe(labels[1])
    }
    for (const [type, labels] of Object.entries(assetTypes) as Array<[AssetType, readonly [string, string]]>) {
      expect(assetTypeLabel(type, 'zh')).toBe(labels[0])
      expect(assetTypeLabel(type, 'en')).toBe(labels[1])
    }
    for (const [role, labels] of Object.entries(contentRoles) as Array<[VideoContentRole, readonly [string, string]]>) {
      expect(contentRoleLabel(role, 'zh')).toBe(labels[0])
      expect(contentRoleLabel(role, 'en')).toBe(labels[1])
    }

    expect(providerLabel('volcengine', 'en')).toBe('Volcengine official')
    expect(providerLabel('custom-provider', 'zh')).toBe('custom-provider')
    expect(workflowRunStatusLabel(undefined, 'zh')).toBe('尚未运行')
    expect(workflowRunStatusLabel(undefined, 'en')).toBe('Not run')
    expect(generationRunStatusLabel('accepted', 'zh')).toBe('准备中')
    expect(generationRunStatusLabel('prepared', 'en')).toBe('Preparing')
    expect(generationRunStatusLabel('finalizing', 'zh')).toBe('生成中')
    expect(generationRunStatusLabel('submission_unknown', 'en')).toBe('Unknown')
    expect(workflowOutputAvailabilityLabel('remote_expired', 'zh')).toBe('远程链接已过期')
    expect(workflowOutputAvailabilityLabel('remote_expired', 'en')).toBe('Remote link expired')
    expect(videoArtifactSourceKindLabel('node_run', 'zh')).toBe('画布运行')
    expect(videoArtifactSourceKindLabel('video_task', 'en')).toBe('Video task')
  })

  it('formats the same instant with the requested locale rather than system locale', () => {
    expect(formatDateTime('2026-07-13T01:02:00.000Z', 'zh')).not.toBe(formatDateTime('2026-07-13T01:02:00.000Z', 'en'))
  })

  it('returns a stable fallback for invalid dates and interpolates only supplied variables', () => {
    expect(formatDate('not-a-date', 'zh')).toBe('-')
    expect(formatDateTime('', 'en')).toBe('-')
    expect(formatMessage('{count} items in {name}', { count: 2 })).toBe('2 items in {name}')
  })

  it('contains no unintended Han copy in English', () => {
    const allowed = new Set(['language.chinese'])
    for (const [key, value] of flattenLocaleEntries(en)) {
      if (!allowed.has(key)) expect(value).not.toMatch(/\p{Script=Han}/u)
    }
  })

  it('localizes the app-authored unknown upload type fallback', () => {
    expect(zh.generate.errors.unknownFileType).toBe('未知')
    expect(en.generate.errors.unknownFileType).toBe('unknown')
    expect(videoGenerationActionsSource).toContain('file.name || file.type || text.errors.unknownFileType')
    expect(videoGenerationActionsSource).not.toContain('file.name || file.type || "unknown"')
  })

  it('provides safe generated-video local persistence copy in both locales', () => {
    expect(zh.generate).toMatchObject({
      savingResultLocally: '正在将结果保存到本地…',
      localSaveFailed: '本地保存失败。请在服务商结果仍可用时重试。',
      retryLocalSave: '重试本地保存',
    })
    expect(en.generate).toMatchObject({
      savingResultLocally: 'Saving result locally…',
      localSaveFailed: 'Local save failed. Retry while the provider result is available.',
      retryLocalSave: 'Retry local save',
    })
  })

  it('maps Quick Generate IPC and provider failures to localized recovery copy', () => {
    const ipcFailure = new Error(
      "Error invoking remote method 'video-tool:create-video-task': VideoProviderError: QA forced generation failure",
    )

    expect(rendererErrorMessage(ipcFailure, 'zh')).toBe('视频生成失败。请检查服务商配置和生成参数后重试。')
    expect(rendererErrorMessage(ipcFailure, 'en')).toBe(
      'Video generation failed. Check the provider configuration and generation settings, then try again.',
    )
    expect(rendererErrorMessage(ipcFailure, 'en')).not.toMatch(
      /invoking remote|video-tool:create-video-task|VideoProviderError/iu,
    )
  })

  it('does not classify an image submission as video generation from a shared provider error class name', () => {
    const assetFailure = new Error(
      "Error invoking remote method 'video-tool:run-workflow-node': VideoProviderError: asset_get_failed",
    )

    expect(rendererErrorMessage(assetFailure, 'zh', 'image.submit')).toBe(zh.generate.submitFailed)
    expect(rendererErrorMessage(assetFailure, 'en', 'image.submit')).toBe(en.generate.submitFailed)
    expect(rendererErrorMessage(assetFailure, 'en', 'image.submit')).not.toBe(
      en.rendererErrors.videoTaskSubmissionFailed,
    )
  })

  it('uses contextual recovery copy for unknown English and Han internal errors', () => {
    const englishInternal = new Error(
      "Error invoking remote method 'video-tool:list-assets': SQLITE_BUSY at repository.ts:91",
    )
    const hanInternal = new Error(
      '\u4e3b\u7ebf\u7a0b\u7aef\u53e3\u5931\u8d25\uff1a\u5185\u90e8\u8c03\u7528\u6808\u5df2\u5f00\u59cb',
    )

    const zhMessage = rendererErrorMessage(englishInternal, 'zh', 'assets.load')
    const enMessage = rendererErrorMessage(hanInternal, 'en', 'workflow.run')

    expect(zhMessage).toBe(zh.assets.listLoadFailed)
    expect(zhMessage).not.toMatch(/invoking remote|SQLITE|repository/iu)
    expect(enMessage).toBe(en.rendererErrors.workflowRunFailed)
    expect(enMessage).not.toMatch(/\p{Script=Han}/u)
  })

  it('preserves typed localized errors and known capacity mappings', () => {
    expect(zh.rendererErrors).not.toHaveProperty('referenceLimit')
    expect(en.rendererErrors).not.toHaveProperty('referenceLimit')
    expect(zh.mention.errors).not.toHaveProperty('referenceLimit')
    expect(en.mention.errors).not.toHaveProperty('referenceLimit')

    for (const [code, count, zhMessage, enMessage] of [
      [
        'referenceLimitImage',
        9,
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 9 \u5f20\u53c2\u8003\u56fe\u7247\u3002',
        'A video node accepts at most 9 reference images.',
      ],
      [
        'referenceLimitVideo',
        3,
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 3 \u4e2a\u53c2\u8003\u89c6\u9891\u3002',
        'A video node accepts at most 3 reference videos.',
      ],
      [
        'referenceLimitAudio',
        3,
        '\u4e00\u4e2a\u89c6\u9891\u8282\u70b9\u6700\u591a\u63a5\u53d7 3 \u6bb5\u53c2\u8003\u97f3\u9891\u3002',
        'A video node accepts at most 3 reference audio clips.',
      ],
    ] as const) {
      const typed = rendererError(code, { count })
      expect(rendererErrorMessage(typed, 'zh', 'canvas.operation')).toBe(zhMessage)
      expect(rendererErrorMessage(typed, 'en', 'canvas.operation')).toBe(enMessage)
    }
    expect(rendererErrorMessage(new Error('Magic Canvas supports at most 200 nodes.'), 'zh', 'canvas.operation')).toBe(
      formatMessage(zh.rendererErrors.capacityNodes, { count: 200 }),
    )
  })

  it('localizes Main-authored Canvas material diagnostics without exposing internal detail', () => {
    const failure = Object.assign(new Error('object storage url and path must remain private'), {
      code: 'material_transport_unavailable',
    })

    expect(rendererErrorMessage(failure, 'zh', 'workflow.run')).toBe(zh.rendererErrors.material_transport_unavailable)
    expect(rendererErrorMessage(failure, 'en', 'workflow.run')).toBe(en.rendererErrors.material_transport_unavailable)
    expect(rendererErrorMessage(failure, 'en', 'workflow.run')).not.toContain('object storage')
  })

  it('localizes every Main-authored material-mention failure code', () => {
    const codes = [
      'material_mention_invalid',
      'material_mention_unbound',
      'material_mention_cross_target',
      'material_mention_media_mismatch',
      'material_mention_model_unsupported',
      'material_mention_reference_limit',
      'material_mention_mode_conflict',
      'material_mention_selection_missing',
    ] as const
    for (const code of codes) {
      const failure = Object.assign(new Error(`internal ${code} details`), { code })
      expect(rendererErrorMessage(failure, 'zh', 'workflow.run')).toBe(zh.rendererErrors[code])
      expect(rendererErrorMessage(failure, 'en', 'workflow.run')).toBe(en.rendererErrors[code])
    }
  })

  it('routes renderer-facing failures through the localized boundary', () => {
    expect(rendererBoundarySource).not.toMatch(/error instanceof Error \? error\.message/u)
    expect(rendererBoundarySource).not.toMatch(/\{task\.error\.message\}/u)
    expect(rendererBoundarySource).not.toMatch(/task\.error\?\.message/u)
    expect(rendererBoundarySource).not.toContain('onToast(result.message)')
    expect(rendererBoundarySource).not.toContain('localUploadResult.errorMessage ??')
    expect(rendererBoundarySource).not.toContain('console.error(')
    expect(rendererBoundarySource).toContain('console.warn(')
  })

  it('assigns every Canvas error boundary an explicit operation context', () => {
    for (const source of [
      canvasWorkbenchSource,
      canvasSurfacePresentationSource,
      canvasRunCommandSource,
      canvasRetryRunCommandSource,
      canvasRunArtifactActionsSource,
      canvasRuntimeSynchronizationSource,
    ]) {
      expect(source).not.toMatch(
        /rendererErrorMessage\(\s*[^,]+,\s*(?:languageRef|settingsRef)\.current(?:\.interfaceLanguage)?\s*\)/u,
      )
    }
    expect(canvasRuntimeSynchronizationSource).toMatch(
      /const loadRuns[\s\S]*?rendererErrorMessage\(error, languageRef\.current, ["']canvas\.load["']\)/u,
    )
    expect(canvasRunCommandSource).toMatch(
      /rendererErrorMessage\(\s*error,\s*languageRef\.current,\s*runMediaKind === ["']image["'] \? ["']image\.submit["'] : ["']workflow\.run["'],?\s*\)/u,
    )
    expect(canvasRetryRunCommandSource).toMatch(
      /rendererErrorMessage\(error, settingsRef\.current\.interfaceLanguage, ["']workflow\.run["']\)/u,
    )
    expect(canvasRunSelectionActionSource).toMatch(
      /rendererErrorMessage\(error, languageRef\.current, ["']canvas\.operation["']\)/u,
    )
    expect(canvasRunArtifactActionsSource).toMatch(
      /rendererErrorMessage\(error, languageRef\.current, ["']download["']\)/u,
    )
  })

  it('provides complete bilingual generation message-stream copy', () => {
    expect(en.generate.messageStream).toEqual({
      unknownDate: 'Unknown date',
      backToBottom: 'Back to bottom',
      delete: 'Delete message',
      confirmDelete: 'Delete this generation message? Saved files, assets, and Canvas content will be kept.',
      imageCount: '{count} images',
      durationSeconds: '{count}s',
      quality: {
        auto: 'Auto quality',
        low: 'Low',
        medium: 'Medium',
        high: 'High',
        xhigh: 'Extra high',
        max: 'Maximum',
      },
      audioOn: 'Audio on',
      audioOff: 'Audio off',
      mediaViewer: {
        openImage: 'Open image {index} in full-screen viewer',
        openVideo: 'Play video in full-screen viewer',
        imageTitle: 'Image preview',
        videoTitle: 'Video player',
        close: 'Close preview',
        zoomIn: 'Zoom in',
        zoomOut: 'Zoom out',
        reset: 'Reset image',
        imageHint: 'Scroll to zoom · Hold the left mouse button to pan · Double-click to reset',
        videoHint: 'Use the player controls for playback, volume, and seeking',
        maskedEdit: {
          open: 'Edit image',
          title: 'Masked edit',
          rule: 'Green areas will be regenerated',
          toolbarLabel: 'Mask painting tools',
          brush: 'Paint',
          eraser: 'Erase',
          brushSize: 'Brush size',
          undo: 'Undo',
          redo: 'Redo',
          clear: 'Clear mask',
          canvasLabel: 'Paint the image areas to regenerate',
          promptLabel: 'Edit prompt',
          promptPlaceholder: 'Describe your changes',
          cancel: 'Close image editor',
          submit: 'Generate edit',
          submitting: 'Creating task…',
          submitInBackground: 'Generating the image. You can close the editor and continue on the canvas.',
          maskRequired: 'Paint at least one area to change.',
          promptRequired: 'Enter a prompt for this edit.',
          imageLoadFailed: 'The source image could not be loaded, so a mask cannot be created.',
          maskTooLarge: 'The mask exceeds 4 MB. Reduce the painted area and try again.',
          submitFailed: 'The masked edit task could not be created. Check the model configuration and try again.',
        },
      },
    })
    expect(zh.generate.messageStream).toEqual({
      unknownDate: '未知日期',
      backToBottom: '回到底部',
      delete: '删除消息',
      confirmDelete: '删除这条生成消息？已保存的文件、素材和画布内容会被保留。',
      imageCount: '{count} 张图片',
      durationSeconds: '{count} 秒',
      quality: {
        auto: '自动质量',
        low: '低质量',
        medium: '中等质量',
        high: '高质量',
        xhigh: '超高质量',
        max: '最高质量',
      },
      audioOn: '音频开启',
      audioOff: '音频关闭',
      mediaViewer: {
        openImage: '全屏查看图片 {index}',
        openVideo: '全屏播放视频',
        imageTitle: '图片预览',
        videoTitle: '视频播放',
        close: '关闭预览',
        zoomIn: '放大',
        zoomOut: '缩小',
        reset: '复位图片',
        imageHint: '滚动滚轮缩放 · 按住左键拖动 · 双击复位',
        videoHint: '使用播放器控制播放、音量和进度',
        maskedEdit: {
          open: '编辑图片',
          title: '蒙版编辑',
          rule: '绿色区域将被重新生成',
          toolbarLabel: '蒙版绘制工具',
          brush: '涂抹',
          eraser: '擦除',
          brushSize: '笔刷大小',
          undo: '撤销',
          redo: '重做',
          clear: '清空蒙版',
          canvasLabel: '在图片上涂抹需要重新生成的区域',
          promptLabel: '编辑提示词',
          promptPlaceholder: '描述修改内容',
          cancel: '关闭图片编辑器',
          submit: '生成编辑结果',
          submitting: '正在创建任务…',
          submitInBackground: '正在生成图片，可关闭编辑器返回画布继续操作。',
          maskRequired: '请先涂抹至少一个需要修改的区域。',
          promptRequired: '请输入这次编辑的提示词。',
          imageLoadFailed: '原图加载失败，暂时无法创建蒙版。',
          maskTooLarge: '蒙版文件超过 4 MB，请缩小涂抹范围后重试。',
          submitFailed: '蒙版编辑任务创建失败，请检查模型配置后重试。',
        },
      },
    })
  })
})
