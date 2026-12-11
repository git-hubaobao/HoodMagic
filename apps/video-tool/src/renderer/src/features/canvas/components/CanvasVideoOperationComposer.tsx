import {
  type AssetItem,
  migrateVideoAnnotationPrompt,
  parseWorkflowMaterialMentions,
  type VideoAnnotationMaterialProjection,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { getVideoToolApi } from '../../../api'
import { H3ContextAction } from '../../../components/generation/H3ContextAction'
import { KlingEditSessionPanel } from '../../../components/generation/KlingEditSessionPanel'
import { ComposerPrompt, MediaComposer } from '../../../components/generation/MediaComposer'
import type { SharedOperationDraft } from '../../../components/generation/SharedOperationDraft'
import {
  UnifiedVideoPromptEditor,
  type UnifiedVideoPromptEditorHandle,
} from '../../../components/generation/UnifiedVideoPromptEditor'
import {
  unifiedVideoPromptBindingIds,
  unifiedVideoPromptReadableText,
} from '../../../components/generation/unifiedVideoPromptModel'
import {
  VideoAnnotationMaterials,
  type VideoAnnotationMaterialsController,
} from '../../../components/generation/VideoAnnotationMaterials'
import {
  VideoOperationExtraSettings,
  VideoOperationSettingsSummary,
} from '../../../components/generation/VideoOperationExtraSettings'
import { VideoParameterDurationPicker, VideoParameterPicker } from '../../../components/generation/VideoParameterPicker'
import { VideoSecondaryOptions } from '../../../components/generation/VideoSecondaryOptions'
import { VideoSpecializedControls } from '../../../components/generation/VideoSpecializedControls'
import {
  projectVideoDurationCapabilities,
  videoInputSeconds,
} from '../../../components/generation/videoDurationProjection'
import { VIDEO_OPERATION_MODES, videoOperationLabel } from '../../../components/generation/videoOperationModel'
import { projectVideoParameters } from '../../../components/generation/videoParameterProjection'
import { videoServiceInputLabels } from '../../../components/generation/videoServiceInputLabels'
import type { VideoPromptMaterialMentionCandidate } from '../../../components/workflow/videoPromptMaterialMentionModel'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import {
  inferVideoGenerationMode,
  isVideoGenerationModeSupported,
  videoGenerationModePatchForSelection,
} from '../../../components/workflow/workflowNodeModels'
import { referenceAssetNodeData } from '../../../workflow/canvasAssetBindings'
import { matchesWorkflowVideoModelIdentity } from '../../../workflow/mediaModelCapabilities'
import type { CapturedTemplateTextTarget, TemplateTextSelection } from '../../templates/TemplateTextTarget'
import { CanvasComposerReferences } from './CanvasComposerReferences'
import { useCanvasVideoEditor } from './CanvasVideoEditorHost'
import { composerInputsForNode } from './canvasNodeComposerInputs'
import { canvasVideoFaceSource } from './canvasVideoFaceSource'
import { useCanvasVideoFacts } from './useCanvasVideoFacts'

export function CanvasVideoOperationComposer({
  node,
  disabled,
  prompt,
  submit,
  toolbarExtras,
  references,
  fixedMode,
}: {
  toolbarExtras?: ReactNode
  /** A real host may project its owned inputs without creating Canvas assets or edges. */
  references?: ReactNode
  fixedMode?: boolean
  node: WorkflowVideoGenerationNode
  prompt?: ReactNode
  submit?: ReactNode
  disabled: boolean
  onError(message: string): void
}) {
  const actions = useWorkflowNodeActions(node.id)
  const zh = actions.language === 'zh'
  const openAdvanced = useCanvasVideoEditor()
  const [annotationSnapshot, setAnnotationSnapshot] = useState<{
    owner: string
    items: readonly VideoAnnotationMaterialProjection[]
  }>({ owner: '', items: [] })
  const [annotationError, setAnnotationError] = useState('')
  const annotationController = useRef<VideoAnnotationMaterialsController>(null)
  const [flushing, setFlushing] = useState(false)
  const generating = useRef(false)
  const alive = useRef(true)
  const [settingsPending, setSettingsPending] = useState(false)
  const [assetSnapshot, setAssetSnapshot] = useState<{ context: string; items: readonly AssetItem[] }>()
  const context = `${actions.workflow.id}:${node.id}:${node.data.generationMode}:${node.data.modelConfigId}`
  const annotationOwner = JSON.stringify([actions.workflow.id, node.id, node.data.primarySource])
  const annotationMaterials = annotationSnapshot.owner === annotationOwner ? annotationSnapshot.items : []
  const annotationReferenceKey = JSON.stringify(node.data.annotationDocument)
  const latest = useRef({ actions, node, submit, annotationOwner })
  latest.current = { actions, node, submit, annotationOwner }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const assets = assetSnapshot?.context === context ? assetSnapshot.items : []
  const setAdvanced = (open: boolean) => {
    if (open)
      void flushEditor()
        .then(() => openAdvanced?.(node.id))
        .catch(() => {})
  }
  useEffect(() => {
    let alive = true
    void getVideoToolApi()
      ?.listAssets({ libraryKind: 'all' })
      .then((result) => {
        if (alive) setAssetSnapshot({ context, items: result.items.filter((asset) => asset.status === 'Active') })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [context])
  useEffect(() => {
    let active = true
    const owner = annotationOwner
    const target = annotationReferenceKey
      ? (JSON.parse(annotationReferenceKey) as NonNullable<WorkflowVideoGenerationNode['data']['annotationDocument']>)
      : undefined
    setAnnotationError('')
    if (!target) {
      setAnnotationSnapshot({ owner, items: [] })
      return
    }
    const api = getVideoToolApi()
    void (async () => {
      if (!api) throw Error('Video annotation bridge unavailable')
      const items = await api.projectVideoAnnotationDocument(target)
      if (!active || latest.current.annotationOwner !== owner) return
      setAnnotationSnapshot({ owner, items })
      if (!latest.current.node.data.annotationPrompt) {
        const document = await api.loadVideoAnnotationDocument(target)
        if (!active || latest.current.annotationOwner !== owner || latest.current.node.data.annotationPrompt) return
        const migrated = migrateVideoAnnotationPrompt(latest.current.node.data.prompt ?? '', document)
        latest.current.actions.onUpdateVideo?.(latest.current.node.id, migrated)
      }
    })().catch(() => {
      if (active) setAnnotationError(zh ? '无法读取标注，请重试。' : 'Cannot load annotations. Retry.')
    })
    return () => {
      active = false
    }
  }, [annotationOwner, annotationReferenceKey, zh])
  const promptEditorRef = useRef<UnifiedVideoPromptEditorHandle>(null)
  const promptMetadata = useMemo(
    () => ({
      annotationPrompt: node.data.annotationPrompt,
      annotationDocument: node.data.annotationDocument,
    }),
    [node.data.annotationPrompt, node.data.annotationDocument],
  )
  const restoredMetadata = useRef<typeof promptMetadata | undefined>(undefined)
  const activeIds = new Set(unifiedVideoPromptBindingIds(node.data.prompt ?? ''))
  const activeEntries = new Set(
    node.data.annotationPrompt?.bindings
      .filter((binding) => activeIds.has(binding.bindingId))
      .map((binding) => binding.entryId),
  )
  const activeMaterials = annotationMaterials.filter((material) => activeEntries.has(material.entryId))
  const hasActiveAnnotations = node.data.annotationPrompt ? activeEntries.size > 0 : !!node.data.annotationDocument
  const annotationContent = (
    <VideoAnnotationMaterials
      key={annotationOwner}
      ref={annotationController}
      materials={activeMaterials}
      chinese={zh}
      disabled={disabled}
      onOpen={async (frameId) => {
        await promptEditorRef.current?.flush()
        openAdvanced?.(node.id, frameId)
      }}
      onRemove={(entryId) => {
        for (const binding of latest.current.node.data.annotationPrompt?.bindings ?? [])
          if (binding.entryId === entryId) promptEditorRef.current?.removeReference(binding.bindingId)
        promptEditorRef.current?.focus()
      }}
    />
  )
  const model = actions.videoModelOptions?.find((option) => matchesWorkflowVideoModelIdentity(node.data, option))
  const mode = inferVideoGenerationMode(
    node.data.generationMode,
    Boolean(node.data.sourceAsset) ||
      actions.workflow.edges.some((edge) => edge.targetNodeId === node.id && edge.targetHandle !== 'prompt'),
  )
  const operation = mode === 'edit' || mode === 'extend'
  const operationPolicy = model?.parameterPolicies?.[mode]
  const resolutionUnavailable = Boolean(
    operationPolicy?.resolutionOptions && !operationPolicy.resolutionOptions.includes(node.data.resolution),
  )
  const guardedSubmit =
    resolutionUnavailable && isValidElement(submit) && (submit.props as { status?: string }).status !== 'cancel'
      ? cloneElement(submit as ReactElement<{ disabled?: boolean; reason?: string }>, {
          disabled: true,
          reason: zh
            ? '保存的分辨率不适用于此模式，请重新选择。原草稿已保留。'
            : 'The saved resolution is unavailable for this mode. Choose a supported value; your draft is preserved.',
        })
      : submit
  const promptUnused = operationPolicy?.promptSource === 'none'
  const annotationUnsupported = mode === 'edit' && hasActiveAnnotations && model?.annotationEditing !== true
  const originalInputs = composerInputsForNode(actions.workflow, node.id, actions.language, {
    ...actions,
    assets,
  }).filter((item) => item.kind === 'Video')
  const facts = useCanvasVideoFacts(context, actions.workflow.id, node.id, originalInputs, actions.videoGenerationViews)
  const inputVideos = composerInputsForNode(actions.workflow, node.id, actions.language, {
    ...actions,
    assets,
    ...(facts.views ? { videoGenerationViews: facts.views } : {}),
  })
    .filter((item) => item.kind === 'Video')
    .map((item) => {
      const measured = item.identity ? facts.inputMediaFacts[item.identity] : undefined
      return measured
        ? { ...item, metadata: { durationSeconds: measured.durationSeconds, mediaFactsState: measured.state } }
        : item
    })
  const durationCapabilities: import('../../../components/generation/VideoDurationPicker').VideoDurationCapabilities = {
    ...projectVideoDurationCapabilities(
      {
        ...model,
        ...(operationPolicy?.resolutionOptions ? { supportedResolutions: operationPolicy.resolutionOptions } : {}),
      },
      mode,
      inputVideos
        .filter(
          (item, index, all) => !item.identity || all.findIndex((other) => other.identity === item.identity) === index,
        )
        .map((item) => videoInputSeconds(item.metadata)),
    ),
    inputFactsState:
      facts.state === 'loading' || facts.state === 'unresolved' ? ('loading' as const) : ('failed' as const),
  }
  const draft: SharedOperationDraft = {
    referenceAssetIds: node.data.operationReferenceAssets?.map((asset) => asset.assetId) ?? [],
    prompt: node.data.prompt ?? '',
    ...(node.data.bailian ? { bailian: node.data.bailian } : {}),
    ...(node.data.providerResources ? { providerResources: node.data.providerResources } : {}),
    ...(node.data.officialRegistrations ? { officialRegistrations: node.data.officialRegistrations } : {}),
    modelConfigId: node.data.modelConfigId ?? '',
    ...(node.data.primarySource ? { source: node.data.primarySource } : {}),
    duration: node.data.duration,
    resolution: node.data.resolution,
    aspectRatio: node.data.ratio,
    outputFormat: node.data.outputFormat ?? 'mp4',
    direction: node.data.extendDirection ?? 'forward',
    generateAudio: node.data.generateAudio,
    watermark: node.data.watermark,
    returnLastFrame: node.data.returnLastFrame,
    enableWebSearch: node.data.enableWebSearch,
    ...(node.data.seed !== undefined ? { seed: node.data.seed } : {}),
    ...(node.data.attachments ? { attachments: [...node.data.attachments] } : {}),
    ...(node.data.editRange ? { editRange: node.data.editRange } : {}),
    ...(node.data.annotationDocument ? { annotationDocument: node.data.annotationDocument } : {}),
    ...(node.data.annotationPrompt ? { annotationPrompt: node.data.annotationPrompt } : {}),
  }
  const parameters = projectVideoParameters(
    { aspectRatio: node.data.ratio, resolution: node.data.resolution, duration: node.data.duration },
    durationCapabilities,
    mode,
    node.data.transferRecipe?.missingFields,
  )
  const update = useCallback(
    (patch: Partial<SharedOperationDraft>) => {
      if (disabled) return
      const { source, aspectRatio, direction, referenceAssetIds, cameraFixed: _camera, ...rest } = patch
      actions.onUpdateVideo?.(node.id, {
        ...rest,
        ...(referenceAssetIds
          ? {
              operationReferenceAssets: assets
                .filter(
                  (asset) =>
                    referenceAssetIds.includes(asset.id) &&
                    asset.id !==
                      (source?.kind === 'asset'
                        ? source.assetId
                        : node.data.primarySource?.kind === 'asset'
                          ? node.data.primarySource.assetId
                          : '') &&
                    ['Image', 'Video', 'Audio'].includes(asset.assetType),
                )
                .map((asset) => ({
                  ...referenceAssetNodeData(asset),
                  mediaType: asset.assetType as 'Image' | 'Video' | 'Audio',
                })),
            }
          : {}),
        ...(source
          ? {
              primarySource: source,
              ...(source.kind === 'asset' && assets.some((asset) => asset.id === source.assetId)
                ? { sourceAsset: referenceAssetNodeData(assets.find((asset) => asset.id === source.assetId)!) }
                : {}),
            }
          : {}),
        ...(aspectRatio ? { ratio: aspectRatio } : {}),
        ...(direction ? { extendDirection: direction } : {}),
      })
    },
    [disabled, actions.onUpdateVideo, node.id, node.data.primarySource, assets],
  )
  useEffect(() => {
    if (
      !operation ||
      node.data.transferRecipe ||
      !assets.length ||
      node.data.videoOperationDrafts ||
      node.data.outputFormat ||
      node.data.prompt?.trim()
    )
      return
    const savedOperation = node.data.generationMode === 'extend' ? 'extend' : 'edit'
    const prefix = `hoodmagic-video-draft:canvas:${actions.workflow.id}:${node.id}:${savedOperation}:`
    try {
      const saved =
        localStorage.getItem(prefix + JSON.stringify(node.data.primarySource ?? '')) ??
        localStorage.getItem(prefix + JSON.stringify(''))
      if (!saved) return
      const legacy = JSON.parse(saved) as SharedOperationDraft
      if (typeof legacy.prompt !== 'string' || !['mp4', 'mov'].includes(legacy.outputFormat)) return
      update({
        prompt: legacy.prompt,
        outputFormat: legacy.outputFormat,
        ...(legacy.source ? { source: legacy.source } : {}),
        ...(legacy.attachments ? { attachments: legacy.attachments } : {}),
        ...(legacy.referenceAssetIds ? { referenceAssetIds: legacy.referenceAssetIds } : {}),
        ...(legacy.annotationPrompt ? { annotationPrompt: legacy.annotationPrompt } : {}),
        ...(legacy.annotationDocument ? { annotationDocument: legacy.annotationDocument } : {}),
      })
    } catch {
      /* Existing draft storage is left untouched. */
    }
  }, [operation, assets.length, node.data, node.id, actions.workflow.id, update])
  const detectedSource = canvasVideoFaceSource(actions.workflow, node)
  const faceDraftId = `canvas:${actions.workflow.id}:${node.id}`
  const faceContext = JSON.stringify([
    context,
    detectedSource,
    actions.workflow.edges.filter((edge) => edge.targetNodeId === node.id),
  ])
  const parameterExtras = (
    <>
      <KlingEditSessionPanel
        source={
          model?.supportsEditSession && actions.onCaptureVideoContext
            ? {
                kind: 'canvas',
                workflowId: actions.workflow.id,
                nodeId: node.id,
                expectedNodeRevision: actions.workflow.revision,
              }
            : undefined
        }
        beforeCapture={async () => {
          if (!actions.onCaptureVideoContext) throw Error('Canvas save barrier unavailable')
          return actions.onCaptureVideoContext(node.id)
        }}
        guardKey={JSON.stringify([
          node.data.modelConfigId,
          node.data.primarySource,
          node.data.sourceAsset,
          actions.workflow.edges,
          actions.workflow.nodes.filter((n) => n.id !== node.id),
        ])}
        language={actions.language}
        disabled={disabled}
        value={node.data.kling?.editSession}
        onChange={(editSession) => {
          const { editSession: _old, ...kling } = node.data.kling ?? {}
          actions.onUpdateVideo?.(node.id, { kling: { ...kling, ...(editSession ? { editSession } : {}) } })
        }}
      />
      <H3ContextAction
        source={
          model?.supportsContextInterpretation && actions.onCaptureVideoContext
            ? {
                kind: 'canvas',
                workflowId: actions.workflow.id,
                nodeId: node.id,
                expectedNodeRevision: actions.workflow.revision,
              }
            : undefined
        }
        beforeCapture={async () => {
          if (!actions.onCaptureVideoContext) throw Error('Canvas save barrier unavailable')
          return actions.onCaptureVideoContext(node.id)
        }}
        guardKey={JSON.stringify([node.data, actions.workflow.nodes, actions.workflow.edges])}
        language={actions.language}
        disabled={disabled}
        onApplyPrompt={(prompt) => actions.onUpdateVideo?.(node.id, { prompt })}
      />
      <VideoSpecializedControls
        supportsEditSession={model?.supportsEditSession === true}
        inputReferences={videoServiceInputLabels(
          composerInputsForNode(actions.workflow, node.id, actions.language, { ...actions, assets }),
        )}
        modelConfigId={node.data.modelConfigId}
        supportsProviderResources={model?.supportsProviderResources === true}
        mode={mode}
        value={node.data}
        onChange={(patch) => actions.onUpdateVideo?.(node.id, patch)}
        chinese={zh}
        disabled={disabled}
        policy={operationPolicy}
        supportsDraft={model?.supportsDraft === true}
        context={faceContext}
        {...(detectedSource && node.data.modelConfigId
          ? {
              detect: async () => {
                const api = getVideoToolApi()
                if (!api) throw Error('Desktop unavailable')
                return api.detectVideoFaces({
                  draftId: faceDraftId,
                  modelConfigId: node.data.modelConfigId!,
                  workflowId: actions.workflow.id,
                  source: detectedSource,
                })
              },
            }
          : {})}
        invalidate={async () => {
          await getVideoToolApi()?.invalidateVideoFaces({ draftId: faceDraftId })
        }}
      />
      <VideoSecondaryOptions
        values={draft}
        capabilities={model ?? {}}
        chinese={zh}
        disabled={disabled}
        missingFields={node.data.transferRecipe?.missingFields ?? []}
        onChange={(patch) => {
          const { seed, ...rest } = patch
          update(rest)
          if (Object.hasOwn(patch, 'seed')) {
            if (seed === '') actions.onUpdateVideo?.(node.id, { seed: undefined })
            else if (Number.isInteger(Number(seed)) && Number(seed) >= -1 && Number(seed) <= 2147483647)
              update({ seed: Number(seed) })
          }
        }}
      ></VideoSecondaryOptions>
      {mode === 'edit' ? (
        <VideoOperationExtraSettings
          key={annotationOwner}
          draft={draft}
          chinese={zh}
          disabled={disabled}
          onPendingChange={setSettingsPending}
          supportsDocumentAttachments={model?.inputRules?.supportsDocumentAttachments}
          supportsWebAttachments={model?.inputRules?.supportsWebAttachments}
          importDocument={getVideoToolApi()?.importVideoDocument}
          onChange={update}
          onClearRange={() => actions.onUpdateVideo?.(node.id, { clearEditRange: true })}
        />
      ) : null}
    </>
  )
  const flushEditor = async () => {
    const owner = annotationOwner
    const prompt = await promptEditorRef.current?.flush()
    await annotationController.current?.flush()
    if (!alive.current || latest.current.annotationOwner !== owner) throw Error('Video edit target changed')
    if (prompt !== undefined && latest.current.node.data.prompt !== prompt)
      latest.current.actions.onUpdateVideo?.(node.id, { prompt })
    const deadline = Date.now() + 5000
    for (;;) {
      const current = latest.current
      if (
        !alive.current ||
        current.annotationOwner !== owner ||
        !current.actions.workflow.nodes.some((item) => item.id === node.id)
      )
        throw Error('Video edit target changed')
      if (prompt === undefined || current.node.data.prompt === prompt) break
      if (Date.now() >= deadline) throw Error('The saved Canvas prompt revision has not arrived. Retry generation.')
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    return latest.current.node.data
  }
  const generate = async () => {
    if (generating.current || disabled || settingsPending) return
    generating.current = true
    setFlushing(true)
    try {
      const snapshot = await flushEditor()
      if (
        !promptUnused &&
        !parseWorkflowMaterialMentions(snapshot.prompt ?? '').some(
          (segment) => segment.type === 'text' && segment.text.trim(),
        )
      )
        throw Error('Enter video instructions')
      if (isValidElement(latest.current.submit)) {
        const current = latest.current.submit as ReactElement<{ disabled?: boolean; onClick?: () => void }>
        if (!current.props.disabled) current.props.onClick?.()
      }
    } catch {
      if (alive.current)
        setAnnotationError(
          zh
            ? '标注未能提交，输入已保留。请重试后生成。'
            : 'Annotations could not be submitted. Your input is preserved. Retry before generating.',
        )
    } finally {
      generating.current = false
      if (alive.current) setFlushing(false)
    }
  }
  const mentionSurface = isValidElement<{
    editorRef?: RefObject<HTMLDivElement | null>
    candidatesByBindingId?: ReadonlyMap<string, VideoPromptMaterialMentionCandidate>
    onInput?(): void
    open?: boolean
    onKeyDown?(event: ReactKeyboardEvent<HTMLDivElement>): void
  }>(prompt)
    ? prompt.props
    : undefined
  const mentionLatest = useRef(mentionSurface)
  mentionLatest.current = mentionSurface
  const templateExtras =
    mode === 'edit' &&
    isValidElement<{
      target: { capture(label: string, selection?: TemplateTextSelection): CapturedTemplateTextTarget }
    }>(toolbarExtras) &&
    toolbarExtras.props.target
      ? cloneElement(toolbarExtras, {
          target: {
            capture: (label, selection) => {
              const captured = toolbarExtras.props.target.capture(label, selection)
              const readable = (value: string) =>
                unifiedVideoPromptReadableText(
                  value,
                  draft.annotationPrompt?.bindings ?? [],
                  mentionSurface?.candidatesByBindingId ? [...mentionSurface.candidatesByBindingId.values()] : [],
                  zh,
                )
              return {
                ...captured,
                originalText: readable(captured.originalText),
                selection: {
                  start: readable(captured.originalText.slice(0, captured.selection.start)).length,
                  end: readable(captured.originalText.slice(0, captured.selection.end)).length,
                },
                apply: (text, mode) => {
                  captured.apply(text, mode)
                  const value =
                    mode === 'replace'
                      ? text
                      : captured.originalText.slice(0, captured.selection.start) +
                        text +
                        captured.originalText.slice(captured.selection.end)
                  promptEditorRef.current?.commitSnapshot(value)
                  const caret = mode === 'replace' ? text.length : captured.selection.start + text.length
                  promptEditorRef.current?.restoreSelection({ start: caret, end: caret })
                },
              }
            },
          },
        })
      : toolbarExtras
  return (
    <>
      {durationCapabilities.inputFactsReady === false && facts.state !== 'loading' && facts.state !== 'unresolved' ? (
        <output>
          {zh ? '\u65e0\u6cd5\u8bfb\u53d6\u7d20\u6750\u65f6\u957f' : 'Source duration unavailable'}{' '}
          <button type="button" onClick={facts.retry}>
            {zh ? '\u91cd\u8bd5' : 'Retry'}
          </button>
        </output>
      ) : null}
      <MediaComposer
        variant="canvas"
        videoEditInline={mode === 'edit'}
        overallPromptEmpty={!draft.prompt}
        toolbarExtras={promptUnused ? undefined : templateExtras}
        {...(node.data.functionMode === 'video_editor' || node.data.functionMode === 'video_extender'
          ? { modeDisplay: <></> }
          : {})}
        prompt={
          <>
            {promptUnused ? (
              <p>
                {zh
                  ? '此操作使用素材和服务参数，不发送提示词。原草稿文本已保留。'
                  : 'This operation uses media and service parameters, not a prompt. Your draft text is retained.'}
              </p>
            ) : mode === 'edit' ? (
              <UnifiedVideoPromptEditor
                ref={promptEditorRef}
                value={draft.prompt}
                bindings={draft.annotationPrompt?.bindings ?? []}
                materials={annotationMaterials}
                chinese={zh}
                disabled={disabled || !!(node.data.annotationDocument && !node.data.annotationPrompt)}
                scopeKey={`${annotationOwner}:${node.data.annotationDocument?.sourceRevision ?? ''}`}
                ariaLabel={zh ? '视频操作要求' : 'Video instructions'}
                externalChangeAsTransaction
                historyMetadata={promptMetadata}
                onRestoreMetadata={(metadata) => {
                  restoredMetadata.current = metadata as typeof promptMetadata
                }}
                editorRootRef={mentionSurface?.editorRef}
                mentionCandidates={
                  mentionSurface?.candidatesByBindingId ? [...mentionSurface.candidatesByBindingId.values()] : []
                }
                onMentionQuery={() => {
                  // Reuse the owner's existing candidate/library menu without its
                  // editable DOM. Its input projection reads our serialized host.
                  queueMicrotask(() => mentionLatest.current?.onInput?.())
                }}
                onMentionKeyDown={(event) => {
                  if (
                    !mentionLatest.current?.open ||
                    !['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(event.key)
                  )
                    return false
                  mentionLatest.current.onKeyDown?.({
                    key: event.key,
                    nativeEvent: event,
                    preventDefault: () => event.preventDefault(),
                    stopPropagation: () => event.stopPropagation(),
                  } as ReactKeyboardEvent<HTMLDivElement>)
                  return event.defaultPrevented
                }}
                onSelectEntry={(entryId) => {
                  const material = annotationMaterials.find((item) => item.entryId === entryId)
                  if (material)
                    void flushEditor()
                      .then(() => openAdvanced?.(node.id, material.frameId))
                      .catch(() => {})
                }}
                onChange={(prompt) => {
                  const restored = restoredMetadata.current
                  restoredMetadata.current = undefined
                  update({
                    ...(restored ?? {}),
                    prompt,
                    annotationPrompt: (restored
                      ? restored.annotationPrompt
                      : latest.current.node.data.annotationPrompt) ?? { schemaVersion: 1, bindings: [] },
                  })
                }}
              />
            ) : (
              <div>
                {prompt ?? (
                  <ComposerPrompt
                    variant="canvas"
                    aria-label={zh ? '视频操作要求' : 'Video instructions'}
                    value={draft.prompt}
                    disabled={disabled}
                    onChange={(event) => update({ prompt: event.target.value })}
                  />
                )}
              </div>
            )}
            {annotationError ? <p role="alert">{annotationError}</p> : null}
          </>
        }
        mode={{
          value: mode,
          label: zh ? '视频模式' : 'Video mode',
          disabled: disabled || Boolean(fixedMode),
          options: VIDEO_OPERATION_MODES.map((value) => ({
            value,
            label: videoOperationLabel(value, zh),
            disabled: model ? !isVideoGenerationModeSupported(value, model) : !['text_only', 'reference', 'first_frame', 'last_frame', 'first_last_frame'].includes(value),
          })),
          onChange: (value) => {
            const generationMode = value as typeof mode
            const patch = model ? videoGenerationModePatchForSelection(generationMode, model) : { generationMode }
            if (patch) actions.onUpdateVideo?.(node.id, patch)
          },
        }}
        model={{
          searchLabel: false,
          value: model?.id ?? '',
          label: !model ? (zh ? '选择模型' : 'Select model') : zh ? '模型' : 'Model',
          disabled,
          options: (actions.videoModelOptions ?? []).map((option) => ({
            value: option.id,
            disabled:
              mode === 'extend'
                ? option.operations?.extend !== 'ready'
                : hasActiveAnnotations && option.annotationEditing !== true,
            label: option.label,
            ...(option.menuLabel ? { menuLabel: option.menuLabel } : {}),
          })),
          onChange: (id) => {
            const selected = actions.videoModelOptions?.find((option) => option.id === id)
            if (
              mode === 'extend'
                ? selected?.operations?.extend === 'ready'
                : !hasActiveAnnotations || selected?.annotationEditing
            )
              actions.onUpdateVideo?.(node.id, { modelConfigId: id })
          },
        }}
        parameters={
          <>
            <VideoParameterPicker
              needsConfiguration={parameters.needsConfiguration}
              aspectRatio={node.data.ratio}
              resolution={node.data.resolution}
              duration={node.data.duration}
              capabilities={durationCapabilities}
              operation={mode}
              chinese={zh}
              disabled={disabled}
              missingFields={node.data.transferRecipe?.missingFields ?? []}
              onChange={update}
              secondaryContent={parameterExtras}
            />
            {mode === 'edit' ? <VideoOperationSettingsSummary draft={draft} chinese={zh} /> : null}
          </>
        }
        action={
          mode === 'extend' ? (
            <VideoParameterDurationPicker
              duration={node.data.transferRecipe?.missingFields.includes('duration') ? undefined : node.data.duration}
              capabilities={durationCapabilities}
              chinese={zh}
              disabled={disabled}
              onChange={(duration) => update({ duration })}
            />
          ) : mode === 'edit' ? (
            <button
              className="video-composer-control"
              type="button"
              disabled={disabled || !draft.source}
              title={!draft.source ? (zh ? '请先上传视频' : 'Add a video first') : undefined}
              onClick={() => setAdvanced(true)}
            >
              {zh ? '高级编辑' : 'Advanced edit'}
            </button>
          ) : undefined
        }
        submit={
          mode === 'edit' && isValidElement(guardedSubmit)
            ? cloneElement(
                guardedSubmit as ReactElement<{
                  disabled?: boolean
                  reason?: string
                  status?: string
                  onClick?: (() => void) | undefined
                }>,
                {
                  disabled:
                    Boolean((guardedSubmit.props as { disabled?: boolean }).disabled) ||
                    flushing ||
                    settingsPending ||
                    annotationUnsupported,
                  ...(annotationUnsupported
                    ? { reason: zh ? '请选择支持标注编辑的模型' : 'Choose a model supporting annotation editing' }
                    : {}),
                  ...(flushing ? { status: 'busy' } : {}),
                  ...(settingsPending
                    ? { reason: zh ? '请先确认参数设置' : 'Confirm the parameter settings first' }
                    : {}),
                  onClick:
                    (guardedSubmit.props as { status?: string }).status === 'cancel'
                      ? (guardedSubmit.props as { onClick?: () => void }).onClick
                      : () => void generate(),
                },
              )
            : guardedSubmit
        }
        hasReferences={mode !== 'text_only'}
        references={references ?? (
          <CanvasComposerReferences
            node={node}
            assets={assets}
            disabled={disabled || flushing}
            beforeRebind={
              mode === 'edit'
                ? async () => {
                    await flushEditor()
                  }
                : undefined
            }
            annotationMaterials={mode === 'edit' ? activeMaterials : []}
            onAnnotationActions={(entryId, anchor) => annotationController.current?.openActions(entryId, anchor)}
            onOpenAnnotation={(frameId) => {
              void flushEditor()
                .then(() => openAdvanced?.(node.id, frameId))
                .catch(() => {})
            }}
          />
        )}
      />
      {mode === 'edit' ? annotationContent : null}
    </>
  )
}
