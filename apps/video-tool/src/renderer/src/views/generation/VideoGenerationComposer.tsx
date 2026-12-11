import { H3ContextAction } from '../../components/generation/H3ContextAction'
import { videoServiceInputLabels } from '../../components/generation/videoServiceInputLabels'
import { VideoSpecializedControls } from '../../components/generation/VideoSpecializedControls'
import { projectVideoDurationCapabilities } from '../../components/generation/videoDurationProjection'
import { isVideoDurationValid } from '../../components/generation/VideoDurationPicker'
import type { AssetItem, VideoContentRole } from '@hoodmagic/video-core'
import { useState, type JSX } from 'react'
import { DirectorReferenceSourceDialog } from '../../features/director/DirectorReferenceSourceDialog'
import { ChatMaterialTray } from '../../components/generation/ChatMaterialTray'
import { TemplateTextButton } from '../../features/templates/TemplateTextButton'
import {
  ComposerPrompt,
  ComposerSubmit,
  MediaComposer,
} from '../../components/generation/MediaComposer'
import { videoParameterCapabilitiesForInputs } from '../../components/generation/videoParameterProjection'
import { VideoParameterPicker } from '../../components/generation/VideoParameterPicker'
import { VideoSecondaryOptions } from '../../components/generation/VideoSecondaryOptions'
import { chatMediaKindChoice, chatVideoOperationChoice } from './chatModeChoices'
import { SelectMenu } from '../../components/SelectMenu'
import { contentRoleLabel } from '../../i18n'
import { ChatFrameSlots } from './ChatFrameSlots'
import { ChatVideoOperationComposer } from './ChatVideoOperationComposer'
import type { GenerateViewController } from './useGenerateViewController'
import { videoReadinessLabel } from './videoGenerationModel'

export function VideoGenerationComposer({
  controller: c,
}: Readonly<{
  controller: GenerateViewController
}>): JSX.Element {
  const zh = c.language === 'zh'
  const [directorSource, setDirectorSource] = useState<AssetItem>()
  const cap = c.selectedVideoCapabilities
  const durationCapabilities = projectVideoDurationCapabilities(cap ?? {}, c.videoGenerationMode,
    c.selectedMedia.filter(item => item.type === 'Video').map(item => c.assets.find(asset => asset.id === item.id)?.videoInputMediaFacts?.durationSeconds))
  const operationPolicy = cap?.parameterPolicies?.[c.videoGenerationMode]
  const promptUnused = operationPolicy?.promptSource === 'none'
  const promptGuidance = c.videoGenerationMode === 'text_only' ? c.text.textOnlyGuidance : c.text.guidance
  const durationValid = operationPolicy && operationPolicy.durationSource !== 'user' ? true : operationPolicy?.durationOptions ? operationPolicy.durationOptions.includes(Number(c.duration)) : isVideoDurationValid(Number(c.duration), durationCapabilities)
  if (c.videoGenerationMode === 'edit' || c.videoGenerationMode === 'extend')
    return (
      <ChatVideoOperationComposer
        key={`${c.workspaceItemId}:${c.videoGenerationMode}:${c.chatVideoOperation.revision}`}
        controller={c}
        operation={c.videoGenerationMode}
      />
    )
  const secondary = (
    <VideoSecondaryOptions
      values={{
        generateAudio: c.generateAudio,
        watermark: c.watermark,
        seed: c.seed,
        enableWebSearch: c.useWebSearch,
        returnLastFrame: c.returnLastFrame,
      }}
      capabilities={cap ?? {}}
      chinese={zh}
      onChange={(patch) => {
        if (patch.generateAudio !== undefined) c.setGenerateAudio(patch.generateAudio)
        if (patch.watermark !== undefined) c.setWatermark(patch.watermark)
        if ('seed' in patch) c.setSeed(patch.seed === undefined ? '' : String(patch.seed))
        if (patch.enableWebSearch !== undefined) c.setUseWebSearch(patch.enableWebSearch)
        if (patch.returnLastFrame !== undefined) c.setReturnLastFrame(patch.returnLastFrame)
      }}
    >
      <VideoSpecializedControls
        inputReferences={videoServiceInputLabels(c.selectedMedia.map(item => ({ kind:item.type,label:item.name })))}
        modelConfigId={c.videoModelConfigId} supportsProviderResources={cap?.supportsProviderResources === true}
        mode={c.videoGenerationMode} value={c.specializedVideoParameters ?? {}} onChange={c.setSpecializedVideoParameters}
        chinese={zh} disabled={c.submitting} policy={cap?.parameterPolicies?.[c.videoGenerationMode]} supportsDraft={cap?.supportsDraft === true}
        context={JSON.stringify([c.workspaceItemId, c.videoModelConfigId, c.videoGenerationMode, c.selectedMedia.map(item => [item.assetId ?? item.id, item.url])])}
        {...(c.selectedMedia.filter(item => item.type === 'Video').length === 1 ? { detect: () => c.api.detectVideoFaces({
          draftId: `chat:${c.workspaceItemId}`, modelConfigId: c.videoModelConfigId, workflowId: `chat:${c.workspaceItemId}`,
          source: { kind: 'asset', assetId: c.selectedMedia.find(item => item.type === 'Video')!.assetId ?? c.selectedMedia.find(item => item.type === 'Video')!.id },
        }) } : {})}
        invalidate={() => c.api.invalidateVideoFaces({ draftId: `chat:${c.workspaceItemId}` })}
      />
      {c.videoGenerationMode === 'reference' ? (
        <>
          <button
            type="button"
            disabled={!cap?.inputRules?.supportsDocumentAttachments}
            onClick={() =>
              void c.api
                .importVideoDocument()
                .then((result) => {
                  if (result.document)
                    c.setVideoAttachments([{ kind: 'document_asset', assetId: result.document.assetId }])
                })
                .catch(() => c.onError(zh ? '文件导入失败' : 'Document import failed'))
            }
          >
            {zh ? '文件附件' : 'Document'}
          </button>
          <label>
            {zh ? '网页附件' : 'Web attachment'}
            <input
              type="url"
              disabled={!cap?.inputRules?.supportsWebAttachments}
              value={c.videoAttachments?.[0]?.kind === 'web_link' ? c.videoAttachments[0].url : ''}
              onChange={(e) => c.setVideoAttachments(e.target.value ? [{ kind: 'web_link', url: e.target.value }] : [])}
            />
          </label>
          {c.videoAttachments?.length ? (
            <button type="button" onClick={() => c.setVideoAttachments([])}>
              {zh ? '移除附件' : 'Remove attachment'}
            </button>
          ) : null}
        </>
      ) : null}
    </VideoSecondaryOptions>
  )
  return (
    <>
    <MediaComposer
      variant="chat"
      toolbarExtras={promptUnused ? undefined : <TemplateTextButton variant="canvas" target={c.videoTemplateTarget} language={c.language} label={zh ? '视频提示词' : 'Video prompt'} inputRef={c.videoPromptRef} onOpen={c.onOpenPromptTemplates} />}
      references={
        c.videoGenerationMode === 'text_only' ? undefined : ['first_frame', 'last_frame', 'first_last_frame'].includes(
            c.videoGenerationMode,
          ) ? (
          <ChatFrameSlots controller={c} />
        ) : (
          <ChatMaterialTray
            chinese={zh} addLabel={c.text.uploadHint} onAdd={() => void c.openAssetLibrary()}
            onRemove={c.removeMedia}
            items={c.selectedMedia.map((item) => ({ id: item.id, label: item.name, kind: item.type, previewUrl: item.previewUrl,
              role: contentRoleLabel(item.role, c.language), unavailable: item.missing ? (zh ? '素材缺失，请重新添加' : 'Missing material; add again') : undefined }))}
            renderControls={(id) => {
              const item = c.selectedMedia.find((item) => item.id === id)!
              const asset = c.assets.find((asset) => asset.id === (item.assetId ?? item.id) && asset.directorExportId)
              return <>
                {asset ? <button type="button" onClick={() => setDirectorSource(asset)} aria-label={`${zh ? '查看导演来源' : 'View director source'}: ${item.name}`}>{zh ? '来源' : 'Source'}</button> : null}
                  <SelectMenu
                    ariaLabel={c.text.referenceRole}
                    value={item.role}
                    options={(item.type === 'Image'
                      ? ['first_frame', 'last_frame', 'reference_image']
                      : item.type === 'Video'
                        ? ['reference_video']
                        : ['reference_audio']
                    ).map((role) => ({
                      value: role,
                      label: contentRoleLabel(role as VideoContentRole, c.language),
                      disabled:
                        c.videoGenerationMode === 'first_frame'
                          ? role !== 'first_frame'
                          : c.videoGenerationMode === 'first_last_frame'
                            ? !['first_frame', 'last_frame'].includes(role)
                            : c.videoGenerationMode === 'reference'
                              ? ['first_frame', 'last_frame'].includes(role)
                              : false,
                    }))}
                    onChange={(value) => c.updateRole(item.id, value as VideoContentRole)}
                  />
              </>
            }}
          />
        )
      }
      prompt={promptUnused ? <p className="video-service-prompt-note">{zh ? '当前服务不使用提示词，原草稿内容已保留。' : 'This service does not use a prompt. Your saved draft text is retained.'}</p> :
        <ComposerPrompt
          ref={c.videoPromptRef}
          aria-label={promptGuidance}
          value={c.prompt}
          placeholder={promptGuidance}
          onChange={(e) => c.handlePromptChange(e.target.value)}
          onKeyDown={c.handleKeyDown}
          onPaste={c.handlePaste}
        />
      }
      mode={chatMediaKindChoice('video', zh, c.setMediaKind)}
      operationChoice={chatVideoOperationChoice(c.videoGenerationMode, cap, zh, c.setVideoGenerationMode)}
      model={{
          searchLabel: false,
        label: zh ? '视频模型' : 'Video model',
        value: c.videoModelSelectionValue,
        options: c.videoModelSelectOptions,
        onChange: c.selectVideoModel,
        disabled: c.videoModelOptions.length === 0,
      }}
      parameters={
        <VideoParameterPicker
          aspectRatio={c.ratio}
          resolution={c.resolution}
          duration={Number(c.duration)}
          capabilities={videoParameterCapabilitiesForInputs({
            ...durationCapabilities,
            ...(cap?.parameterPolicies ? { parameterPolicies: cap.parameterPolicies } : {}),
            supportedRatios: c.videoRatioOptions.filter((value) => cap?.supportedRatios.includes(value)),
          },c.videoGenerationMode,c.specializedVideoParameters ?? {})}
          operation={c.videoGenerationMode}
          chinese={zh}
          secondaryContent={secondary}
          onChange={(patch) => {
            if (patch.aspectRatio !== undefined) c.setRatio(patch.aspectRatio)
            if (patch.resolution !== undefined) c.setResolution(patch.resolution)
            if (patch.duration !== undefined) c.setDuration(String(patch.duration))
          }}
        />
      }
      submit={
        <ComposerSubmit
          label={c.text.submit}
          disabled={!c.canSubmit || !durationValid}
          reason={videoReadinessLabel(c.videoReadinessIssue, zh) ?? (!durationValid ? (zh ? '请检查输入视频与输出时长' : 'Check input videos and output duration') : undefined)}
          onClick={() => void c.submitVideo()}
          status={c.submitting ? 'busy' : 'run'}
        />
      }
    />
    <H3ContextAction
      source={cap?.supportsContextInterpretation ? {kind:'chat',conversationId:c.workspaceItemId,modelConfigId:c.videoModelConfigId,prompt:c.prompt,mode:c.videoGenerationMode,duration:Number(c.duration),ratio:c.ratio,references:c.videoGenerationMode==='text_only'?[]:c.selectedMedia.map(item=>({assetId:item.assetId??item.id,role:item.role}))} : undefined}
      language={c.language} disabled={c.submitting || !c.prompt.trim() || c.selectedMedia.some(item=>item.missing)}
      onApplyPrompt={c.handlePromptChange}
    />
    {directorSource ? <DirectorReferenceSourceDialog asset={directorSource} api={c.api} language={c.language} onClose={() => setDirectorSource(undefined)} /> : null}
    </>
  )
}
