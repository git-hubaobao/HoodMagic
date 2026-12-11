import {KlingEditSessionPanel} from '../../components/generation/KlingEditSessionPanel'
import { videoServiceInputLabels } from '../../components/generation/videoServiceInputLabels'
import { VideoSpecializedControls } from '../../components/generation/VideoSpecializedControls'
import { specializedVideoIssue } from '../../components/generation/specializedVideoReadiness'
import { videoReadinessLabel } from './videoGenerationModel'
import { type AssetItem, parseWorkflowMaterialMentions } from '@hoodmagic/video-core'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChatMaterialTray } from '../../components/generation/ChatMaterialTray'
import { ComposerSubmit } from '../../components/generation/MediaComposer'
import { replaceOperationSource, type SharedOperationDraft } from '../../components/generation/SharedOperationDraft'
import { VideoAdvancedEditor } from '../../components/generation/VideoAdvancedEditor'
import { VideoComposerSurface } from '../../components/generation/VideoComposerSurface'
import { isVideoDurationValid } from '../../components/generation/VideoDurationPicker'
import { VideoOperationExtraSettings } from '../../components/generation/VideoOperationExtraSettings'
import { VideoParameterPopover } from '../../components/generation/VideoParameterPopover'
import { VideoSecondaryOptions } from '../../components/generation/VideoSecondaryOptions'
import { projectVideoDurationCapabilities } from '../../components/generation/videoDurationProjection'
import { submitVideoOperation } from '../../components/generation/videoOperationSubmission'
import { TemplateTextButton } from '../../features/templates/TemplateTextButton'
import { useTemplateTextTarget } from '../../features/templates/useTemplateTextTarget'
import { chatMediaKindChoice, chatVideoOperationChoice } from './chatModeChoices'
import './chat-video-source.css'
import type { VideoAnnotationApi } from '../../../../shared/ipc/videoAnnotation'
import type { UnifiedVideoPromptEditorHandle } from '../../components/generation/UnifiedVideoPromptEditor'
import {
  unifiedVideoPromptBindingIds,
  unifiedVideoPromptReadableText,
} from '../../components/generation/unifiedVideoPromptModel'
import {
  VideoAnnotationMaterialItem,
  VideoAnnotationMaterials,
  type VideoAnnotationMaterialsController,
  videoAnnotationComposerMaterials,
} from '../../components/generation/VideoAnnotationMaterials'
import { ModalSurface } from '../../components/ModalSurface'
import { rendererErrorMessage } from '../../i18n'
import { useChatVideoOperationDraft } from './useChatVideoOperationDraft'
import type { GenerateViewController } from './useGenerateViewController'

export function ChatVideoOperationComposer({
  controller: c,
  operation,
}: {
  controller: GenerateViewController
  operation: 'edit' | 'extend'
}) {
  return (
    <ChatVideoOperationComposerSession key={`${c.workspaceItemId}:${operation}`} controller={c} operation={operation} />
  )
}
function ChatVideoOperationComposerSession({
  controller: c,
  operation,
}: {
  controller: GenerateViewController
  operation: 'edit' | 'extend'
}) {
  const zh = c.language === 'zh'
  const draftStore = useChatVideoOperationDraft(c.api, c.workspaceItemId, operation, c.videoModelConfigId)
  const { draft, setDraft, materials } = draftStore
  const key = `${c.workspaceItemId}:${operation}`
  const promptRef = useRef<HTMLTextAreaElement>(null),
    promptRevision = useRef(0)
  const promptEditorRef = useRef<UnifiedVideoPromptEditorHandle>(null)
  const promptRootRef = useRef<HTMLDivElement>(null)
  const rawTemplateTarget = useTemplateTextTarget(
    {
      kind: 'chat',
      workspaceItemId: c.workspaceItemId,
      field: `video:${operation}:${JSON.stringify(draft.source)}:${draft.annotationDocument?.sourceRevision ?? ''}:prompt`,
    },
    draft.prompt,
    (prompt) => {
      if (operation === 'edit' && promptEditorRef.current) promptEditorRef.current.commitSnapshot(prompt)
      else update({ prompt })
    },
    () => promptRevision.current,
  )
  const templateTarget = {
    capture: (label: string, selection?: { start: number; end: number }) => {
      const captured = rawTemplateTarget.capture(label, selection)
      if (operation !== 'edit') return captured
      const readable = (value: string) =>
        unifiedVideoPromptReadableText(value, draft.annotationPrompt?.bindings ?? [], [], zh)
      return Object.freeze({
        ...captured,
        originalText: readable(captured.originalText),
        selection: {
          start: readable(captured.originalText.slice(0, captured.selection.start)).length,
          end: readable(captured.originalText.slice(0, captured.selection.end)).length,
        },
        apply: (text: string, mode: 'insert' | 'replace') => {
          captured.apply(text, mode)
          const caret = mode === 'replace' ? text.length : captured.selection.start + text.length
          requestAnimationFrame(() => {
            promptEditorRef.current?.focus()
            promptEditorRef.current?.restoreSelection({ start: caret, end: caret })
          })
        },
      })
    },
  }
  const [assets, setAssets] = useState<readonly AssetItem[]>(c.assets)
  const [picker, setPicker] = useState<'source' | 'reference'>()
  const [sourceMenu, setSourceMenu] = useState(false)
  const sourceTriggerRef = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const pickerIntent = useRef(0)
  const importRequest = useRef(0)
  const closePicker = () => {
    ++pickerIntent.current
    setPicker(undefined)
    setSourceMenu(false)
  }
  const [advanced, setAdvanced] = useState(false)
  const [advancedDirty, setAdvancedDirty] = useState(false)
  const annotationController = useRef<VideoAnnotationMaterialsController>(null)
  const [settingsPending, setSettingsPending] = useState(false)
  const [advancedSession, setAdvancedSession] = useState<{
    draft: SharedOperationDraft
    initialFrameId?: string
    api: VideoAnnotationApi
    contextKey: string
  }>()
  const contextKey = `${key}:${JSON.stringify(draft.source)}`
  const currentContext = useRef(contextKey)
  currentContext.current = contextKey
  const promptMetadata = useMemo(
    () => ({
      annotationPrompt: draft.annotationPrompt,
      annotationDocument: draft.annotationDocument,
    }),
    [draft.annotationPrompt, draft.annotationDocument],
  )
  const activeBindings = new Set(unifiedVideoPromptBindingIds(draft.prompt))
  const activeEntries = new Set(
    draft.annotationPrompt?.bindings
      .filter((binding) => activeBindings.has(binding.bindingId))
      .map((binding) => binding.entryId),
  )
  const activeMaterials = materials.filter((material) => activeEntries.has(material.entryId))
  const hasInstructions = (() => {
    try {
      return parseWorkflowMaterialMentions(draft.prompt).some(
        (segment) => segment.type === 'text' && segment.text.trim(),
      )
    } catch {
      return false
    }
  })()
  const [busy, setBusy] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const alive = useRef(true)
  const titleId = useId()
  useEffect(() => {
    alive.current = true
    void c.api
      .listAssets({ libraryKind: 'all' })
      .then((result) => {
        if (alive.current) setAssets(result.items)
      })
      .catch(() => {})
    return () => {
      alive.current = false
    }
  }, [c.api])
  const model = c.runtimeVideoModels.find(({ model }) => model.modelConfigId === draft.modelConfigId)?.model
  const capabilities = model?.mediaKind === 'video' ? model.capabilities : undefined
  const operationPolicy = capabilities?.parameterPolicies?.[operation]
  const promptUnused = operationPolicy?.promptSource === 'none'
  const specializedIssue = specializedVideoIssue(operation, draft, operationPolicy, capabilities?.supportsDraft === true, capabilities?.supportsProviderResources === true, capabilities?.supportsEditSession === true)
  const source = draft.source
  const sourceAsset = source?.kind === 'asset' ? assets.find((asset) => asset.id === source.assetId) : undefined
  const sourceTask = source?.kind === 'video_task' ? c.tasks.find((task) => task.id === source.taskId) : undefined
  const preview = sourceAsset?.url ?? sourceTask?.localFileUrl ?? sourceTask?.videoUrl
  const sourceInvalid = Boolean(
    source &&
      (source.kind === 'asset'
        ? !sourceAsset || (sourceAsset.status !== undefined && sourceAsset.status !== 'Active')
        : source.kind === 'video_task'
          ? !sourceTask
          : false),
  )
  const availability = capabilities?.operations?.[operation]
  const follows = operation === 'edit' && capabilities?.inputRules?.editDurationFollowsSource
  const duration = follows ? -1 : draft.duration
  const videoAssets = assets.filter(
    (asset) =>
      asset.assetType === 'Video' && (asset.id === sourceAsset?.id || draft.referenceAssetIds?.includes(asset.id)),
  )
  const durationCapabilities = projectVideoDurationCapabilities(capabilities ?? {}, operation, [
    ...videoAssets.map((asset) => asset.videoInputMediaFacts?.durationSeconds),
    ...(source?.kind === 'video_task' ? [sourceTask?.outputDurationSeconds] : []),
  ])
  const validDuration = operationPolicy && operationPolicy.durationSource !== 'user' ? true : isVideoDurationValid(duration, durationCapabilities, !!follows)
  const seedValid =
    draft.seed === undefined ||
    (!!capabilities?.supportsSeed && Number.isInteger(draft.seed) && draft.seed >= -1 && draft.seed <= 4294967295)
  const referencesValid = (draft.referenceAssetIds ?? []).every((id) => assets.some((asset) => asset.id === id))
  const valid =
    seedValid &&
    referencesValid &&
    validDuration &&
    (operationPolicy?.resolutionSource === 'source' || capabilities?.supportedResolutions.includes(draft.resolution)) &&
    (capabilities?.outputFormats ?? ['mp4']).includes(draft.outputFormat)
  const issue = draftStore.loading
    ? zh
      ? '正在读取编辑草稿…'
      : 'Loading the edit draft…'
    : draftStore.error
      ? zh
        ? '草稿未保存，请重试后生成。'
        : 'The draft could not be saved. Retry before generating.'
      : advancedDirty || settingsPending
        ? zh
          ? '请先保存高级编辑中的修改'
          : 'Save advanced edits before generating'
        : !model
          ? zh
            ? '请先配置视频模型'
            : 'Configure a video model'
          : availability !== 'ready'
            ? availability === 'unsupported'
              ? zh
                ? '模型不支持此操作'
                : 'Model does not support this operation'
              : zh
                ? '此操作暂未接入'
                : 'Operation not integrated'
            : (draft.annotationPrompt ? activeEntries.size > 0 : !!draft.annotationDocument) &&
                (operation !== 'edit' || capabilities?.annotationEditing !== true)
              ? zh
                ? '当前模型不支持已保存的视频标注，请选择支持标注编辑的模型'
                : 'Choose a model supporting the saved video annotations'
              : !source || sourceInvalid
                ? zh
                  ? `请先上传需要${operation === 'edit' ? '编辑' : '延长'}的视频`
                  : 'Choose a source video'
                : !valid
                  ? zh
                    ? '参数冲突，请检查时长、分辨率和格式'
                    : 'Check duration, resolution and format'
                  : specializedIssue
                    ? videoReadinessLabel(specializedIssue, zh)
                    : !promptUnused && !hasInstructions
                    ? zh
                      ? '请输入视频要求'
                      : 'Enter video instructions'
                    : undefined
  const update = (patch: Partial<SharedOperationDraft>) => {
    if ('prompt' in patch) ++promptRevision.current
    setDraft((current) => ({
      ...current,
      ...patch,
      ...(operation === 'edit' && 'prompt' in patch && !current.annotationPrompt && !patch.annotationPrompt
        ? { annotationPrompt: { schemaVersion: 1 as const, bindings: [] } }
        : {}),
    }))
  }
  const flushPrompt = async () => {
    const owner = currentContext.current
    const prompt = await promptEditorRef.current?.flush()
    if (!alive.current || owner !== currentContext.current) throw Error('Video edit target changed')
    if (prompt !== undefined) {
      const live = draftStore.getDraft()
      if (live.prompt !== prompt) update({ prompt })
    }
    await annotationController.current?.flush()
    return draftStore.flush()
  }
  const openPicker = (target: 'source' | 'reference') => {
    ++pickerIntent.current
    setSourceMenu(false)
    setQuery('')
    setPicker(target)
    const context = currentContext.current,
      intent = pickerIntent.current
    void c.api
      .listAssets({ libraryKind: 'all' })
      .then((result) => {
        if (alive.current && context === currentContext.current && intent === pickerIntent.current)
          setAssets(result.items)
      })
      .catch(() => {
        if (alive.current && context === currentContext.current && intent === pickerIntent.current)
          setError(zh ? '无法读取素材' : 'Cannot load assets')
      })
  }
  const choose = (asset: AssetItem) => {
    if (picker === 'source')
      void (async () => {
        await flushPrompt()
        await draftStore.selectSource({ kind: 'asset', assetId: asset.id })
      })().catch(() => setError(zh ? '无法切换视频草稿' : 'Cannot switch source draft'))
    else update({ referenceAssetIds: [...new Set([...(draft.referenceAssetIds ?? []), asset.id])] })
    closePicker()
  }
  const allowed = (asset: AssetItem) => {
    if (picker === 'source') return asset.assetType === 'Video'
    if (asset.id === sourceAsset?.id || draft.referenceAssetIds?.includes(asset.id)) return false
    const rules = capabilities?.inputRules
    const limit =
      asset.assetType === 'Image' ? rules?.imageMax : asset.assetType === 'Video' ? rules?.videoMax : rules?.audioMax
    const count = (draft.referenceAssetIds ?? []).filter(
      (id) => assets.find((item) => item.id === id)?.assetType === asset.assetType,
    ).length
    return count < (limit ?? 0)
  }
  const importAssets = (target: 'source' | 'reference') => {
    const context = currentContext.current,
      intent = ++pickerIntent.current
    const request = ++importRequest.current
    setSourceMenu(false)
    setError('')

    setBusy(true)
    void c.api
      .importLocalAssets({
        ...(target === 'source' ? { assetType: 'Video' as const } : {}),
        allowMultiple: target !== 'source',
      })
      .then(async (result) => {
        if (!alive.current || context !== currentContext.current || intent !== pickerIntent.current) return
        if (result.cancelled || !result.items.length) return
        setAssets((current) => [...current, ...result.items])
        if (target === 'source') {
          const asset = result.items.find((item) => item.assetType === 'Video')
          if (asset) {
            await flushPrompt()
            await draftStore.selectSource({ kind: 'asset', assetId: asset.id })
            closePicker()
          }
        } else {
          const ids = [...(draft.referenceAssetIds ?? [])]
          const all = [...assets, ...result.items]
          for (const asset of result.items) {
            const rules = capabilities?.inputRules
            const limit =
              asset.assetType === 'Image'
                ? rules?.imageMax
                : asset.assetType === 'Video'
                  ? rules?.videoMax
                  : rules?.audioMax
            const count = ids.filter((id) => all.find((item) => item.id === id)?.assetType === asset.assetType).length
            if (allowed(asset) && !ids.includes(asset.id) && count < (limit ?? 0)) ids.push(asset.id)
          }
          update({ referenceAssetIds: ids })
          setPicker(undefined)
        }
      })
      .catch(() => {
        if (alive.current && context === currentContext.current && intent === pickerIntent.current)
          setError(zh ? '导入失败' : 'Import failed')
      })
      .finally(() => {
        if (alive.current && request === importRequest.current) setBusy(false)
      })
  }
  const openAdvanced = async (initialFrameId?: string) => {
    if (!draft.source || draftStore.loading) return
    setError('')
    try {
      await flushPrompt()
      if (operation === 'edit') {
        const source = latestDraft.current.source
        if (!source) throw Error('The Chat video source is unavailable.')
        await c.api.openChatMediaWindow({
          workspaceItemId: c.workspaceItemId,
          source,
          initialMode: 'edit',
          ...(initialFrameId ? { initialFrameId } : {}),
        })
        return
      }
      // Extension keeps its existing parameter editor; annotation editing is
      // owned by the Main session and shared in-App media workspace above.
      const pinned = structuredClone(latestDraft.current)
      setAdvancedSession({
        draft: pinned,
        contextKey,
        ...(initialFrameId ? { initialFrameId } : {}),
        api: {
          captureVideoAnnotationFrame: c.api.captureVideoAnnotationFrame,
          loadVideoAnnotationDocument: c.api.loadVideoAnnotationDocument,
          projectVideoAnnotationDocument: c.api.projectVideoAnnotationDocument,
          saveVideoAnnotationDocument: c.api.saveVideoAnnotationDocument,
        },
      })
      setAdvancedDirty(false)
      setAdvanced(true)
    } catch {
      setError(zh ? '无法保存当前草稿，请重试。' : 'Could not save the current draft; retry.')
    }
  }
  const annotationContent =
    operation === 'edit' ? (
      <VideoAnnotationMaterials
        key={contextKey}
        ref={annotationController}
        materials={activeMaterials}
        chinese={zh}
        disabled={busy || draftStore.loading || advanced}
        onOpen={(frameId) => void openAdvanced(frameId)}
        onRemove={(entryId) => {
          for (const binding of draftStore.getDraft().annotationPrompt?.bindings ?? [])
            if (binding.entryId === entryId) promptEditorRef.current?.removeReference(binding.bindingId)
          promptEditorRef.current?.focus()
        }}
      />
    ) : undefined
  const references = (
    <ChatMaterialTray
      showAdd={false}
      addLabel={zh ? '添加辅助参考' : 'Add reference'}
      chinese={zh}
      disabled={busy}
      extraItems={operation === 'edit' ? videoAnnotationComposerMaterials(activeMaterials) : []}
      renderExtraItem={(item) => {
        const material = activeMaterials.find((entry) => `annotation:${entry.entryId}` === item.id)
        if (!material) return null
        return (
          <VideoAnnotationMaterialItem
            material={material}
            chinese={zh}
            disabled={busy || advanced || draftStore.loading}
            onOpen={(frameId) => void openAdvanced(frameId)}
            onActions={(entryId, anchor) => annotationController.current?.openActions(entryId, anchor)}
          />
        )
      }}
      onRemove={(id) => update({ referenceAssetIds: draft.referenceAssetIds?.filter((value) => value !== id) ?? [] })}
      items={(draft.referenceAssetIds ?? []).map((id) => {
        const asset = assets.find((item) => item.id === id)
        return {
          id,
          label: asset?.name ?? (zh ? '参考素材' : 'Reference'),
          previewUrl: asset?.url,
          kind: asset?.assetType ?? 'Image',
          unavailable: !asset ? (zh ? '素材缺失，请重新添加' : 'Missing material; add again') : undefined,
        }
      })}
    />
  )
  const submit = async () => {
    if (submitting.current || issue) return
    submitting.current = true
    setPreparing(true)
    setError('')
    const owner = currentContext.current
    try {
      const freshDraft = await flushPrompt()
      if (!alive.current || owner !== currentContext.current) return
      if (
        !promptUnused && !parseWorkflowMaterialMentions(freshDraft.prompt).some(
          (segment) => segment.type === 'text' && segment.text.trim(),
        )
      )
        return
      setBusy(true)
      await submitVideoOperation(
        c.api,
        { context: { surface: 'chat', conversationId: c.workspaceItemId }, operation, chinese: zh },
        {
          ...freshDraft,
          duration:
            operation === 'edit' && capabilities?.inputRules?.editDurationFollowsSource ? -1 : freshDraft.duration,
        },
        sourceAsset,
        (freshDraft.referenceAssetIds ?? []).flatMap((id) => {
          const asset = assets.find((asset) => asset.id === id)
          return asset ? [asset] : []
        }),
      )
      await c.onRefreshTasks()
    } catch (failure) {
      if (alive.current) setError(rendererErrorMessage(failure, c.language, 'generation.submit'))
    } finally {
      submitting.current = false
      if (alive.current) setPreparing(false)
      if (alive.current) setBusy(false)
    }
  }
  return (
    <>
      <VideoComposerSurface
        variant="chat"
        toolbarExtras={
          <TemplateTextButton
            variant="canvas"
            target={templateTarget}
            {...(operation === 'extend'
              ? { inputRef: promptRef }
              : { richEditorRef: promptRootRef, selection: () => promptEditorRef.current?.getSelection() })}
            label={
              zh
                ? operation === 'edit'
                  ? '视频编辑要求'
                  : '视频延长要求'
                : operation === 'edit'
                  ? 'Video edit instructions'
                  : 'Video extension instructions'
            }
            language={c.language}
            onOpen={c.onOpenPromptTemplates}
          />
        }
        promptRef={promptRef}
        promptEditorRef={promptEditorRef}
        promptRootRef={promptRootRef}
        annotationMaterials={materials}
        scopeKey={`${contextKey}:${draft.annotationDocument?.sourceRevision ?? ''}`}
        historyMetadata={promptMetadata}
        onRestoreMetadata={(metadata) => {
          const restored = metadata as Pick<SharedOperationDraft, 'annotationPrompt' | 'annotationDocument'> | undefined
          setDraft((current) => {
            const { annotationPrompt: _bindings, annotationDocument: _document, ...rest } = current
            return { ...rest, ...restored }
          })
        }}
        disabled={busy || advanced || draftStore.loading}
        onSelectEntry={(id) => {
          const frame = materials.find((item) => item.entryId === id)
          if (frame) void openAdvanced(frame.frameId)
        }}
        draft={draft}
        onChange={update}
        operation={operation}
        capabilities={durationCapabilities}
        chinese={zh}
        previewUrl={preview}
        sourceLabel={sourceAsset?.name ?? (sourceTask ? (zh ? '视频结果' : 'Video result') : undefined)}
        sourceRecovery={
          sourceInvalid ? (
            <button
              type="button"
              className="video-composer-control"
              disabled={busy || advanced}
              title={
                zh
                  ? '原来源不可用，选择有效视频以恢复编辑。原来源的草稿仍按来源保留。'
                  : 'Source unavailable. Choose an available video to recover. The previous source draft is retained.'
              }
              onClick={() => openPicker('source')}
            >
              {zh ? '重新绑定来源' : 'Rebind source'}
            </button>
          ) : undefined
        }
        sourceTriggerRef={sourceTriggerRef}
        onChooseSource={() => {
          ++pickerIntent.current
          setSourceMenu((value) => !value)
        }}
        {...((capabilities?.inputRules?.imageMax ?? 0) +
          (capabilities?.inputRules?.videoMax ?? 0) +
          (capabilities?.inputRules?.audioMax ?? 0) >
        0
          ? { onAddReference: () => openPicker('reference') }
          : {})}
        referenceContent={operation === 'extend' && draft.referenceAssetIds?.length ? references : undefined}
        annotationReferences={
          operation === 'edit' && (activeMaterials.length || draft.referenceAssetIds?.length) ? references : undefined
        }
        {...(source ? { onAdvancedEdit: () => void openAdvanced() } : {})}
        model={{
          label: zh ? '视频模型' : 'Video model',
          value: draft.modelConfigId,
          options: c.videoModelSelectOptions.map((option) => ({
            ...option,
            disabled:
              ('disabled' in option && option.disabled) ||
              !c.runtimeVideoModels.some(
                ({ model: candidate }) =>
                  candidate.modelConfigId === option.value &&
                  candidate.mediaKind === 'video' &&
                  candidate.readiness === 'ready' &&
                  candidate.capabilities.operations?.[operation] === 'ready',
              ),
          })),
          onChange: (value) => {
            closePicker()
            update({ modelConfigId: value })
            setAdvanced(false)
          },
        }}
        mode={chatMediaKindChoice('video', zh, c.setMediaKind)}
        operationChoice={chatVideoOperationChoice(operation, capabilities, zh, c.setVideoGenerationMode)}
        onRemoveSource={
          source
            ? () =>
                setDraft((current) => {
                  const stripped = replaceOperationSource(current, { kind: 'asset', assetId: '' })
                  const { source: _source, ...rest } = stripped
                  return rest
                })
            : undefined
        }
        moreControls={
          <>
            <KlingEditSessionPanel source={capabilities?.supportsEditSession && source ? {kind:'chat',conversationId:c.workspaceItemId,modelConfigId:draft.modelConfigId,video:source} : undefined}
              guardKey={JSON.stringify([sourceAsset?.contentHash,sourceTask?.updatedAt])} language={c.language} disabled={busy || advanced || draftStore.loading} value={draft.kling?.editSession}
              onChange={editSession=>{const {editSession:_old,...kling}=draft.kling??{};update({kling:{...kling,...(editSession?{editSession}:{})}})}} />
            <VideoSpecializedControls supportsEditSession={capabilities?.supportsEditSession === true} inputReferences={videoServiceInputLabels([...(source ? [{kind:'Video',label:sourceAsset?.name ?? (zh ? '主视频' : 'Primary video')}] : []), ...(draft.referenceAssetIds ?? []).flatMap(id => { const asset=assets.find(item=>item.id===id);return asset ? [{kind:asset.assetType,label:asset.name}] : [] })])} modelConfigId={draft.modelConfigId} supportsProviderResources={capabilities?.supportsProviderResources === true} mode={operation} value={draft} onChange={update} chinese={zh} disabled={busy || advanced || draftStore.loading} policy={operationPolicy} supportsDraft={capabilities?.supportsDraft === true} context={contextKey} />
            <VideoSecondaryOptions
              values={{
                generateAudio: draft.generateAudio ?? false,
                watermark: draft.watermark ?? false,
                ...(draft.seed !== undefined ? { seed: draft.seed } : {}),
                enableWebSearch: draft.enableWebSearch ?? false,
                returnLastFrame: draft.returnLastFrame ?? false,
              }}
              capabilities={capabilities ?? {}}
              chinese={zh}
              onChange={(patch) =>
                setDraft((current) => {
                  const { seed, ...rest } = patch
                  const { seed: oldSeed, ...withoutSeed } = current
                  return {
                    ...withoutSeed,
                    ...rest,
                    ...('seed' in patch
                      ? seed === undefined || seed === ''
                        ? {}
                        : { seed: Number(seed) }
                      : oldSeed === undefined
                        ? {}
                        : { seed: oldSeed }),
                  }
                })
              }
            />
            {operation === 'edit' ? (
              <VideoOperationExtraSettings
                key={contextKey}
                draft={draft}
                chinese={zh}
                disabled={busy || advanced || draftStore.loading}
                onPendingChange={setSettingsPending}
                durationSeconds={
                  sourceAsset?.videoInputMediaFacts?.durationSeconds ?? sourceTask?.outputDurationSeconds
                }
                supportsDocumentAttachments={capabilities?.inputRules?.supportsDocumentAttachments}
                supportsWebAttachments={capabilities?.inputRules?.supportsWebAttachments}
                importDocument={c.api.importVideoDocument}
                onChange={update}
                onClearRange={() =>
                  setDraft((current) => {
                    const { editRange: _range, ...rest } = current
                    return rest
                  })
                }
              />
            ) : null}
          </>
        }
      >
        <ComposerSubmit
          label={c.text.submit}
          disabled={busy || preparing || !!issue}
          reason={issue}
          onClick={() => void submit()}
          status={busy || preparing ? 'busy' : 'run'}
        />
      </VideoComposerSurface>
      {annotationContent}
      {draftStore.error ? (
        <p role="alert" className="error-line">
          {zh ? '编辑草稿未能保存，输入内容已保留。' : 'The edit draft could not be saved. Your input is preserved.'}
          <button
            type="button"
            onClick={() => {
              setError('')
              void draftStore.retry()
            }}
          >
            {zh ? '重试保存' : 'Retry save'}
          </button>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error-line">
          {error}
        </p>
      ) : null}
      {advanced && advancedSession ? (
        <VideoAdvancedEditor
          assets={assets}
          mode={operation}
          api={advancedSession.api}
          inputRules={capabilities?.inputRules}
          draft={advancedSession.draft}
          contextKey={advancedSession.contextKey}
          {...(advancedSession.initialFrameId ? { initialFrameId: advancedSession.initialFrameId } : {})}
          chinese={zh}
          previewUrl={preview}
          outputFormats={capabilities?.outputFormats}
          onDirtyChanged={setAdvancedDirty}
          onClose={() => {
            setAdvanced(false)
            setAdvancedDirty(false)
          }}
          onSave={async (saved) => {
            if (operation === 'extend') setDraft(saved)
            else await draftStore.refresh(saved.source)
            if (alive.current && currentContext.current === advancedSession.contextKey) {
              setAdvancedDirty(false)
              setAdvanced(false)
              requestAnimationFrame(() => promptRef.current?.focus())
            }
          }}
        />
      ) : null}
      {sourceMenu ? (
        <VideoParameterPopover
          anchor={sourceTriggerRef}
          className="chat-video-source-menu"
          label={zh ? '主视频来源' : 'Source video'}
          onClose={() => setSourceMenu(false)}
        >
          <button type="button" disabled={busy} onClick={() => importAssets('source')}>
            {zh ? '本地上传' : 'Upload local file'}
          </button>
          <button type="button" onClick={() => openPicker('source')}>
            {source ? (zh ? '重新绑定来源' : 'Rebind source') : zh ? '从素材库选择' : 'Choose from library'}
          </button>
        </VideoParameterPopover>
      ) : null}
      {picker
        ? createPortal(
            <ModalSurface
              open
              labelledBy={titleId}
              backdropClassName="asset-reference-backdrop"
              surfaceClassName="asset-reference-popover chat-video-source-library"
              onClose={closePicker}
            >
              <header className="asset-reference-header">
                <strong id={titleId}>
                  {picker === 'source'
                    ? zh
                      ? '选择主视频'
                      : 'Choose source video'
                    : zh
                      ? '辅助参考素材'
                      : 'Additional references'}
                </strong>
                <button type="button" onClick={closePicker} aria-label={zh ? '关闭' : 'Close'}>
                  ×
                </button>
              </header>
              <input
                className="chat-video-source-search"
                aria-label={zh ? '搜索素材' : 'Search assets'}
                placeholder={zh ? '搜索素材' : 'Search assets'}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="asset-reference-grid">
                {assets
                  .filter(allowed)
                  .filter((asset) => asset.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
                  .map((asset) => (
                    <button className="asset-reference-card" type="button" key={asset.id} onClick={() => choose(asset)}>
                      {asset.assetType === 'Video' && asset.url ? (
                        <video muted preload="metadata" src={asset.url} aria-label={asset.name} />
                      ) : asset.assetType === 'Image' && asset.url ? (
                        <img alt="" src={asset.url} />
                      ) : (
                        <span>{asset.assetType}</span>
                      )}
                      <strong>{asset.name}</strong>
                    </button>
                  ))}
              </div>
            </ModalSurface>,
            document.body,
          )
        : null}
    </>
  )
}
