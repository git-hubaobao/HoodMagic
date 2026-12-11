import { canReplaceWorkflowNodeMaterial } from '@hoodmagic/video-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetItem, AssetType } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { canvasMaterialContext, bindCanvasMaterials } from '../application/canvasMaterialBinding'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type { WorkflowTextModelOption } from '../../../components/workflow/workflowNodeModels'
import { textInputPolicyForNode, textInputUnsupportedMessage } from '../../../components/workflow/textInputPresentation'
import { assetSelectionDisabledReason } from '../../../components/assets/assetDisplay'
import type { CanvasAssetBindingFailureCode } from '../../../../../shared/ipc/canvasNodeGeneration'
import type { VideoToolApi } from '../../../../../shared/video'
import type { CanvasAssetFilter } from '../../../workflow/canvasModel'
import { type CanvasAssetBindingTarget, createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import { type CanvasAssetDetachApi, useCanvasAssetDetachmentAction } from './useCanvasAssetDetachmentAction'

type UseCanvasAssetBindingActionsOptions = Readonly<{
  api: Pick<VideoToolApi, 'bindAndAdoptCanvasAsset'> & Partial<Pick<VideoToolApi, 'getWorkflowForCanvasItem'>> & CanvasAssetDetachApi
  assetBindingTargetRef: RefObject<CanvasAssetBindingTarget | undefined>
  assetsRef: RefObject<readonly AssetItem[]>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  setAssetBindingTarget: Dispatch<SetStateAction<CanvasAssetBindingTarget | undefined>>
  setAssetDrawerVisibility: (open: boolean) => void
  setAssetFilter: Dispatch<SetStateAction<CanvasAssetFilter>>
  setAssetSearch: Dispatch<SetStateAction<string>>
  setDetachingAssetNodeIds?: Dispatch<SetStateAction<Set<string>>>
  historyRef: RefObject<WorkflowHistory>
  canReplaceMaterial?: (nodeId: string) => boolean
  labels: Readonly<{
    assetBound: string
    assetDetached: string
    assetTypeMismatch: string
  }>
  scheduleCanvasNodeFocus: (nodeId: string) => void
  commitDocument?: CommitCanvasDocument
  textModelOptions?: readonly WorkflowTextModelOption[]
}>

const assetBindingFailureMessage = (code: CanvasAssetBindingFailureCode, language: InterfaceLanguage): string => {
  const messages =
    language === 'zh'
      ? {
          asset_not_found: '素材已失效，请刷新素材库后重试。',
          asset_type_mismatch: '当前节点不支持该类型素材，请选择兼容的素材。',
          asset_content_unreadable: '素材内容无法读取，请重新导入该素材。',
          asset_identity_invalid: '素材身份校验失败，请重新导入后重试。',
          asset_identity_unavailable: '无法验证该素材，请重新导入素材库后重试。',
          asset_metadata_unavailable: '无法读取该图片的尺寸信息，请重新导入该素材。',
          workflow_revision_conflict: '画板已更新，请刷新后重新选择素材。',
          node_not_found: '当前节点已不存在，请刷新画板后重试。',
          asset_binding_conflict: '节点素材已变更，请重新选择。',
        }
      : {
          asset_not_found: 'This asset is no longer available. Refresh the library and try again.',
          asset_type_mismatch: 'This node cannot use that asset type. Choose a compatible asset.',
          asset_content_unreadable: 'The asset content cannot be read. Import it again.',
          asset_identity_invalid: 'The asset identity could not be verified. Import it again.',
          asset_identity_unavailable: 'This asset cannot be verified. Import it again and retry.',
          asset_metadata_unavailable: 'The image dimensions cannot be read. Import this asset again.',
          workflow_revision_conflict: 'The canvas changed. Refresh it and choose the asset again.',
          node_not_found: 'This node no longer exists. Refresh the canvas and try again.',
          asset_binding_conflict: 'The node asset changed. Choose the asset again.',
        }
  return messages[code]
}

export const useCanvasAssetBindingActions = ({
  api,
  assetBindingTargetRef,
  assetsRef,
  historyRef,
  canReplaceMaterial,
  labels,
  languageRef,
  onError,
  onToast,
  selectCanvasNodes,
  setAssetBindingTarget,
  setAssetDrawerVisibility,
  setAssetFilter,
  setAssetSearch,
  setDetachingAssetNodeIds,
  scheduleCanvasNodeFocus,
  commitDocument,
  textModelOptions,
}: UseCanvasAssetBindingActionsOptions) => {
  const alive = useRef(true)
  const sequence = useRef(0)
  const submitted = useRef<{ commandId: string; workflowId: string; nodeId: string; assetId: string } | undefined>(undefined)
  const ownsCommittedConversion = useCallback(() => {
    const operation = submitted.current, current = historyRef.current.present
    return Boolean(operation && current.id === operation.workflowId &&
      current.appliedCanvasCommands?.some(receipt => receipt.commandId === operation.commandId) &&
      current.nodes.some(node => node.id === operation.nodeId && 'assetId' in node.data && node.data.assetId === operation.assetId))
  }, [historyRef])
  const pickerContext = useRef<
    { target: CanvasAssetBindingTarget; workflowId: string; projectId: string; context: string } | undefined
  >(undefined)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      sequence.current += 1
    }
  }, [])
  useEffect(() => {
    const opened = pickerContext.current
    if (!opened || assetBindingTargetRef.current !== opened.target) return
    const current = historyRef.current.present
    const node = current.nodes.find((candidate) => candidate.id === opened.target.nodeId)
    if (ownsCommittedConversion()) return
    if (
      current.id !== opened.workflowId ||
      current.projectId !== opened.projectId ||
      !node ||
      (node.type !== 'text_generation' && canReplaceMaterial?.(node.id) === false) ||
      canvasMaterialContext(node) !== opened.context
    ) {
      assetBindingTargetRef.current = undefined
      pickerContext.current = undefined
      sequence.current += 1
      setAssetBindingTarget(undefined)
      setAssetDrawerVisibility(false)
    }
  })
  const openAssetDrawer = useCallback((): void => {
    setAssetDrawerVisibility(true)
  }, [setAssetDrawerVisibility])

  const openAssetPickerForNode = useCallback(
    (nodeId: string, mediaType: AssetType): void => {
      const target = { nodeId, mediaType }
      const current = historyRef.current.present
      const node = current.nodes.find((candidate) => candidate.id === nodeId)
      if ((!canReplaceWorkflowNodeMaterial(node) && node?.type !== 'text_generation') || !node || (node.type !== 'text_generation' && canReplaceMaterial?.(nodeId) === false)) return
      if (node.type === 'text_generation' && textInputPolicyForNode(node, textModelOptions)[mediaType.toLowerCase() as 'image' | 'video' | 'audio'].mode === 'blocked') {
        onError(textInputUnsupportedMessage(mediaType.toLowerCase() as 'image' | 'video' | 'audio', languageRef.current))
        return
      }
      sequence.current += 1
      pickerContext.current = {
        target,
        workflowId: current.id,
        projectId: current.projectId,
        context: canvasMaterialContext(node),
      }
      assetBindingTargetRef.current = target
      setAssetBindingTarget(target)
      setAssetFilter(mediaType)
      setAssetSearch('')
      openAssetDrawer()
    },
    [assetBindingTargetRef, historyRef, openAssetDrawer, setAssetBindingTarget, setAssetFilter, setAssetSearch, textModelOptions, onError, languageRef, canReplaceMaterial],
  )

  const bindAssetItem = useCallback(
    async (nodeId: string, asset: AssetItem, canApply?: () => boolean, successLabel?: string, selectionStillOwned?: () => boolean): Promise<boolean> => {
      const origin = historyRef.current.present
      const originNode = origin.nodes.find((node) => node.id === nodeId)
      if (originNode?.type !== 'text_generation' && (!canReplaceWorkflowNodeMaterial(originNode) || canReplaceMaterial?.(nodeId) === false)) return false
      const originContext = originNode ? canvasMaterialContext(originNode) : undefined
      const picker = assetBindingTargetRef.current
      const token = ++sequence.current
      const isCurrent = () => {
        const current = historyRef.current.present
        const node = current.nodes.find((candidate) => candidate.id === nodeId)
        return (
          alive.current &&
          sequence.current === token &&
          (!selectionStillOwned || selectionStillOwned()) &&
          (!canApply || canApply() || ownsCommittedConversion()) &&
          current.id === origin.id &&
          current.projectId === origin.projectId &&
          (node?.type === 'text_generation' || ownsCommittedConversion() || (canReplaceWorkflowNodeMaterial(node) && (canReplaceMaterial?.(nodeId) ?? true))) &&
          Boolean(node && originContext && (canvasMaterialContext(node) === originContext || ownsCommittedConversion())) &&
          (!picker || assetBindingTargetRef.current === picker)
        )
      }
      if (!isCurrent()) return false
      try {
        const reason = assetSelectionDisabledReason(asset, languageRef.current)
        if (reason) {
          onError(reason)
          return false
        }
        const current = historyRef.current.present
        const currentNode = current.nodes.find((candidate) => candidate.id === nodeId)
        if (currentNode?.type === 'text_generation') {
          const kind = asset.assetType.toLowerCase() as 'image' | 'video' | 'audio'
          const policy = textInputPolicyForNode(currentNode, textModelOptions)
          if (policy[kind].mode === 'blocked') {
            onError(textInputUnsupportedMessage(kind, languageRef.current))
            return false
          }
          const count = current.edges.filter(edge => edge.targetNodeId === nodeId && edge.sourceHandle !== 'text').length + (currentNode.data.attachments?.length ?? 0)
          const mediaCount = current.edges.filter(edge => edge.targetNodeId === nodeId && edge.sourceHandle === kind).length +
            (currentNode.data.attachments ?? []).filter(item => item.kind === kind).length
          const rule = policy[kind]
          if (count >= 16 || ('maxReferences' in rule && mediaCount >= rule.maxReferences)) throw Error(languageRef.current === 'zh' ? '文本输入素材超量，请解除多余引用。' : 'Text input material limit reached. Remove extra references.')
          const result = bindCanvasMaterials(current, nodeId, [asset], 'reference')
          if (!commitDocument?.(result.next, result.operations)) return false
          assetBindingTargetRef.current = undefined
          pickerContext.current = undefined
          setAssetBindingTarget(undefined)
          setAssetDrawerVisibility(false)
          onToast(successLabel ?? labels.assetBound, undefined, 'success')
          return true
        }
        const existingAssetId =
          currentNode?.type === 'image_generation' ||
          currentNode?.type === 'video_generation' ||
          currentNode?.type === 'audio_generation'
            ? currentNode.data.sourceAsset?.assetId
            : currentNode?.type === 'image_asset' || currentNode?.type === 'video_asset' || currentNode?.type === 'audio_asset'
              ? currentNode.data.assetId : undefined
        const command = {
          commandId: `canvas-material:${createCanvasRunCommandId()}`,
          workflowId: current.id,
          nodeId,
          expectedWorkflowRevision: current.revision,
          assetId: asset.id,
          ...(existingAssetId ? { expectedExistingAssetId: existingAssetId } : {}),
        }
        submitted.current = { commandId: command.commandId, workflowId: command.workflowId, nodeId, assetId: asset.id }
        const result = await api.bindAndAdoptCanvasAsset(command).catch(async () => {
          // A lost reply is queried under its original identity, never retried
          // with a new conversion/upload command.
          const recovered = await api.getWorkflowForCanvasItem?.(origin.projectId)
          const receipt = recovered?.id === origin.id && recovered.appliedCanvasCommands?.find(item => item.commandId === command.commandId)
          const bound = recovered?.nodes.find(item => item.id === nodeId)
          if (recovered && receipt && bound && 'assetId' in bound.data && bound.data.assetId === asset.id)
            return { ok: true as const, workflowId: recovered.id, workflowRevision: recovered.revision, nodeId, assetId: asset.id }
          throw Error('Canvas material conversion outcome is unknown')
        })
        // Main owns the submitted command. Late acknowledgements never close/focus a new picker/project.
        if (!isCurrent()) return false
        if (!result.ok) {
          onError(assetBindingFailureMessage(result.code, languageRef.current))
          return false
        }
        assetBindingTargetRef.current = undefined
        setAssetBindingTarget(undefined)
        setAssetDrawerVisibility(false)
        selectCanvasNodes([nodeId], nodeId)
        scheduleCanvasNodeFocus(nodeId)
        onToast(successLabel ?? labels.assetBound, undefined, 'success')
        return true
      } catch {
        if (isCurrent())
          onError(languageRef.current === 'zh' ? '素材绑定失败，请重试。' : 'Unable to bind this asset. Try again.')
        return false
      } finally {
        if (submitted.current?.nodeId === nodeId && sequence.current === token) submitted.current = undefined
      }
    },
    [
      api,
      canReplaceMaterial,
      assetBindingTargetRef,
      historyRef,
      labels.assetBound,
      languageRef,
      onError,
      onToast,
      ownsCommittedConversion,
      selectCanvasNodes,
      scheduleCanvasNodeFocus,
      setAssetBindingTarget,
      setAssetDrawerVisibility,
      commitDocument,
      textModelOptions,
    ],
  )

  const cancelAssetPicker = useCallback((): void => {
    const target = assetBindingTargetRef.current
    sequence.current += 1
    pickerContext.current = undefined
    assetBindingTargetRef.current = undefined
    setAssetBindingTarget(undefined)
    setAssetDrawerVisibility(false)
    if (target) scheduleCanvasNodeFocus(target.nodeId)
  }, [assetBindingTargetRef, scheduleCanvasNodeFocus, setAssetBindingTarget, setAssetDrawerVisibility])

  const bindAsset = useCallback(
    (nodeId: string, assetId: string, canApply?: () => boolean): void => {
      const asset = assetsRef.current.find((candidate) => candidate.id === assetId)
      if (!asset) {
        onError(labels.assetTypeMismatch)
        return
      }
      const node = historyRef.current.present.nodes.find((candidate) => candidate.id === nodeId)
      const opened = pickerContext.current
      if (
        opened &&
        (opened.target !== assetBindingTargetRef.current ||
          opened.workflowId !== historyRef.current.present.id ||
          opened.projectId !== historyRef.current.present.projectId ||
          !node ||
          canvasMaterialContext(node) !== opened.context)
      )
        return
      const nodeMediaType =
        node?.type === 'image_asset' || node?.type === 'image_generation'
          ? 'Image'
          : node?.type === 'video_asset' || node?.type === 'video_generation'
            ? 'Video'
            : node?.type === 'audio_asset' || node?.type === 'audio_generation'
              ? 'Audio'
              : undefined
      if (node?.type !== 'text_generation' && nodeMediaType !== asset.assetType) {
        onError(labels.assetTypeMismatch)
        return
      }
      void bindAssetItem(nodeId, asset, undefined, undefined, canApply)
    },
    [assetsRef, assetBindingTargetRef, bindAssetItem, historyRef, labels.assetTypeMismatch, onError],
  )

  const detachAsset = useCanvasAssetDetachmentAction({
    api,
    assetDetachedLabel: labels.assetDetached,
    historyRef,
    languageRef,
    onError,
    onToast,
    selectCanvasNodes,
    setDetachingAssetNodeIds,
    scheduleCanvasNodeFocus,
  })

  return { bindAsset, bindAssetItem, cancelAssetPicker, detachAsset, openAssetDrawer, openAssetPickerForNode }
}
