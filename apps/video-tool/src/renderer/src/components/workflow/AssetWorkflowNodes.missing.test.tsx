import { createPrimaryWorkflow, type WorkflowImageAssetNode } from '@hoodmagic/video-core'
import { type ComponentType, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CanvasArchiveNotice } from '../../features/canvas/components/CanvasArchiveNotice'
import { AudioAssetWorkflowNode, ImageAssetWorkflowNode, VideoAssetWorkflowNode } from './AssetWorkflowNodes'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from './workflowNodeActions'

vi.mock('@xyflow/react', async () => {
  const { createElement: element } = await import('react')
  return {
    Handle: ({ position, type, ...props }: Record<string, unknown>) =>
      element('span', { ...props, 'data-position': position, 'data-type': type }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => undefined,
  }
})

type AssetProps = { id: string; data: WorkflowImageAssetNode['data']; selected: boolean }
const variants = [
  ['image_asset', 'Image', ImageAssetWorkflowNode],
  ['video_asset', 'Video', VideoAssetWorkflowNode],
  ['audio_asset', 'Audio', AudioAssetWorkflowNode],
] as const
const missingData: WorkflowImageAssetNode['data'] = {
  assetId: 'missing-original',
  assetUrl: 'hoodmagic-project://missing/missing-original',
  previewUrl: 'https://expired.example/thumbnail.png',
  name: 'Original material',
  status: 'Unknown',
  namespace: 'hoodmagic',
  width: 160,
  height: 120,
}
const workflow = createPrimaryWorkflow('missing-original-rendering')
const actions = (language: 'zh' | 'en', disabled = false): WorkflowNodeActions => ({
  language,
  workflow,
  mutationsDisabled: disabled,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: vi.fn(),
  onPromptMentionSelect: () => false,
  onRunNode: vi.fn(),
  getRunDisabledReason: () => undefined,
  onOpenAssetPicker: vi.fn(),
  onUploadAssetFiles: vi.fn(),
  onBindAsset: vi.fn(),
})
const renderAsset = (
  component: (typeof variants)[number][2],
  data: AssetProps['data'],
  language: 'zh' | 'en',
  disabled = false,
) =>
  renderToStaticMarkup(
    <WorkflowNodeActionsProvider value={actions(language, disabled)}>
      {createElement(component as unknown as ComponentType<AssetProps>, { id: data.assetId, data, selected: false })}
    </WorkflowNodeActionsProvider>,
  )

describe('explicitly missing Canvas originals', () => {
  it.each(variants)(
    'renders %s as a rebindable preserved node without requesting missing media',
    (_kind, _media, component) => {
      for (const language of ['zh', 'en'] as const) {
        const markup = renderAsset(component, missingData, language)
        expect(markup).toContain(language === 'zh' ? '原件缺失' : 'Original missing')
        expect(markup).toContain(language === 'zh' ? '重新绑定原件' : 'Rebind original')
        expect(markup).toContain('Original material')
        expect(markup).toContain('data-type="source"')
        expect(markup).not.toMatch(/<(img|video|audio)\b/u)
        expect(markup).not.toContain('https://expired.example')
        expect(markup).not.toContain('placeholder:source-node')
      }
    },
  )

  it.each(variants)('keeps a transient Unknown %s available for preview', (_kind, media, component) => {
    const markup = renderAsset(
      component,
      { ...missingData, assetUrl: 'hoodmagic-workbench://content/original.png' },
      'en',
    )
    expect(markup).not.toContain('Original missing')
    expect(markup).toContain(media === 'Image' ? '<img' : media === 'Video' ? '<video' : '<audio')
  })

  it('disables rebind while mutations are locked', () => {
    const markup = renderAsset(ImageAssetWorkflowNode, missingData, 'en', true)
    expect(markup).toMatch(/<button(?=[^>]*disabled="")(?=[^>]*title="Rebind original")[^>]*>/u)
  })

  it('shows locatable missing originals in the existing Canvas archive notice', () => {
    const node = { id: 'missing-node', type: 'image_asset' as const, position: { x: 30, y: 40 }, data: missingData }
    const document = { ...workflow, nodes: [node] }
    for (const language of ['zh', 'en'] as const) {
      const markup = renderToStaticMarkup(
        <CanvasArchiveNotice workflow={document} language={language} onLocate={vi.fn()} />,
      )
      expect(markup).toContain(language === 'zh' ? '1 个素材原件缺失' : '1 missing original')
      expect(markup).toContain(language === 'zh' ? '重新绑定原件' : 'Rebind original')
      expect(markup).toContain('Original material')
      expect(markup).toContain(language === 'zh' ? '定位节点' : 'Locate node')
    }
    expect(
      renderToStaticMarkup(
        <CanvasArchiveNotice
          workflow={{
            ...document,
            nodes: [{ ...node, data: { ...missingData, assetUrl: 'https://available.example/original.png' } }],
          }}
          language="en"
          onLocate={vi.fn()}
        />,
      ),
    ).toBe('')
  })
})
