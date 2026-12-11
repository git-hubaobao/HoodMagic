import { getVideoToolApi } from '../../../api'
import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import type { ReactNode } from 'react'
import { ImageGenerationComposerContent } from '../../../components/generation/ImageGenerationComposerContent'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { CanvasComposerReferences } from './CanvasComposerReferences'
import { useCanvasMediaWindowEntry } from '../../canvasMediaWindow/CanvasMediaWindowEntryContext'
import { canvasImageEditorEntry } from '../../canvasMediaWindow/canvasMediaWindowEntries'
import { resolveImageEditorSourceBinding } from '../../../components/workflow/imageEditorSourceBinding'

export function CanvasImageComposer({ node, disabled, prompt, submit, toolbarExtras }: {
  toolbarExtras?: ReactNode
  node: WorkflowImageGenerationNode
  disabled: boolean
  prompt: ReactNode
  submit: ReactNode
}) {
  const actions = useWorkflowNodeActions(node.id)
  const nativeWindow = useCanvasMediaWindowEntry()
  const zh = actions.language === 'zh'
  const hasImageReferences = !!node.data.imageReferenceAssets?.length || !!node.data.invocationInputs?.length || actions.workflow.edges.some(edge => edge.targetNodeId === node.id && ['image_asset','image_result','image_generation'].includes(actions.workflow.nodes.find(source => source.id === edge.sourceNodeId)?.type ?? ''))
  const editing = node.data.functionMode === 'image_editor'
  const binding = editing ? resolveImageEditorSourceBinding({ workflow: actions.workflow, imageArtifacts: actions.imageArtifacts ?? [], imageGenerationViews: actions.imageGenerationViews, runsByNodeId: actions.runsByNodeId }, node.id) : undefined
  const editorEntry = editing ? canvasImageEditorEntry(node, binding?.ok ? binding.binding : undefined) : undefined
  return <ImageGenerationComposerContent
    value={node.data} models={actions.imageModelOptions ?? []} language={actions.language}
    disabled={disabled} prompt={prompt} submit={submit} toolbarExtras={toolbarExtras}
    references={<CanvasComposerReferences node={node} disabled={disabled} />}
    hasImageReferences={hasImageReferences} editing={editing} api={typeof window === 'undefined' ? undefined : getVideoToolApi()}
    onChange={patch => actions.onUpdateImage?.(node.id, patch)}
    mode={{ label: zh ? '图片模式' : 'Image mode', value: editing ? 'edit' : 'generate', disabled,
      options: [{ value: 'generate', label: zh ? '图片生成' : 'Generate image' }, { value: 'edit', label: zh ? '图片编辑' : 'Edit image' }],
      onChange: value => actions.onUpdateImage?.(node.id, { functionMode: value === 'edit' ? 'image_editor' : 'generate' }) }}
    action={editing ? <button type="button" className="video-composer-control" disabled={disabled || !editorEntry || !nativeWindow?.available}
      onClick={() => { if (editorEntry && nativeWindow?.available) void nativeWindow.open(editorEntry, 'edit').catch(() => {}) }}>{zh ? '编辑图片' : 'Edit image'}</button> : undefined}
  />
}
