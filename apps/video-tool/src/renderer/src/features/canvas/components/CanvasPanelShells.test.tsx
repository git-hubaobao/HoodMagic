import { readFileSync } from 'node:fs'
import type { AssetItem } from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { CanvasInspector, type CanvasInspectorProps } from '../../../components/workflow/CanvasInspector'
import { CanvasAssetDrawer, type CanvasAssetDrawerProps } from './CanvasAssetDrawer'

const assetDrawerSource = readFileSync(new URL('./CanvasAssetDrawer.tsx', import.meta.url), 'utf8')
const filterButton = (markup: string, label: string) => markup.match(new RegExp('<button[^>]*><span>' + label + '</span>[\\s\\S]*?</button>', 'u'))?.[0] ?? ''

const drawerLabels = {
  assets: 'Assets',
  activeAssets: 'Active assets',
  closeAssets: 'Close assets',
  searchAssetsLabel: 'Search assets',
  searchAssets: 'Search assets',
  refreshAssets: 'Refresh assets',
  assetFilterAll: 'All',
  dragAsset: 'Drag asset',
} as const

const activeImage: AssetItem = {
  id: 'asset-image',
  name: 'Reference image',
  url: 'hoodmagic-image://asset/reference-image',
  assetUrl: 'hoodmagic-image://asset/reference-image',
  assetType: 'Image',
  status: 'Active',
}

const drawerProps = (overrides: Partial<CanvasAssetDrawerProps> = {}): CanvasAssetDrawerProps => ({
  labels: drawerLabels,
  language: 'en',
  drawerRef: createRef<HTMLElement>(),
  search: '',
  filter: 'All',
  counts: { All: 1, Image: 1, Video: 0, Audio: 0, Text: 0 },
  items: [],
  emptyLabel: 'No active assets.',
  refreshing: false,
  mutationsDisabled: false,
  nodeCapacityAvailable: true,
  resizeHandle: {
    label: 'Resize assets',
    side: 'end',
    value: 276,
    minimum: 220,
    maximum: 640,
    onBlur: vi.fn(),
    onKeyDown: vi.fn(),
    onPointerDown: vi.fn(),
  },
  onClose: vi.fn(),
  onSearchChange: vi.fn(),
  onRefresh: vi.fn(),
  onFilterChange: vi.fn(),
  onAddAsset: vi.fn(),
  onAddText: vi.fn(),
  ...overrides,
})

const inspectorProps = (): CanvasInspectorProps => {
  const workflow = createPrimaryWorkflow('panel-shells', '2026-08-03T00:00:00.000Z')
  const node = workflow.nodes.find((candidate) => candidate.type === 'video_generation')
  if (!node) throw new Error('primary workflow must contain a video generator')
  const ok = async () => ({ ok: true as const, value: undefined })
  return {
    language: 'en',
    workflow,
    node,
    runs: [],
    allRuns: [],
    disabled: false,
    running: false,
    nodeRunActions: {
      run: vi.fn(ok),
      cancel: vi.fn(ok),
      retry: vi.fn(ok),
      selectOutput: vi.fn(ok),
      createResultNode: vi.fn(ok),
      downloadArtifact: vi.fn(ok),
      revealArtifact: vi.fn(ok),
    },
    getRetryDisabledReason: () => undefined,
    onClose: vi.fn(),
  }
}

describe('Canvas panel shells', () => {
  it('keeps the Assets drawer header, search, type filters, empty state and end-edge resizer', () => {
    const markup = renderToStaticMarkup(createElement(CanvasAssetDrawer, drawerProps()))

    expect(markup).toContain('<aside aria-label="Assets" class="canvas-asset-drawer canvas-assets-drawer">')
    expect(markup).toContain('class="canvas-panel-resize-handle" data-side="end"')
    expect(markup).toContain('aria-valuenow="276"')
    expect(markup).toContain('>Active assets<')
    expect(markup).toContain('aria-label="Search assets"')
    expect(markup).toContain('aria-label="Refresh assets"')
    expect(markup).toContain('aria-pressed="true"')
    expect(markup).toContain('class="canvas-asset-filter-count">1</small>')
    expect(markup).toContain('asset-selection-content__empty canvas-asset-empty')
    expect(markup).toContain('No active assets.')
  })

  it('retains safe asset binding and drag affordances without dropping the old list hierarchy', () => {
    const markup = renderToStaticMarkup(
      createElement(
        CanvasAssetDrawer,
        drawerProps({ items: [{ kind: 'asset', asset: activeImage }], bindingMediaType: 'Image' }),
      ),
    )

    expect(markup).toMatch(/class="[^"]*canvas-asset-item"[^>]*draggable="true"/u)
    expect(markup).toContain('title="Reference image')
    expect(markup).toContain('Drag asset"')
    expect(markup).toContain('loading="lazy"')
    expect(markup).toContain('alt="Reference image"')
    expect(markup).toContain('<strong>Reference image</strong><small>Image·Portrait library·Unknown format</small>')
    expect(filterButton(markup, 'Image')).toContain('aria-pressed="true"')
    expect(filterButton(markup, 'All')).toContain('aria-pressed="false" disabled=""')
  })

  it('uses Escape only to close a binding picker through its existing cancellation callback', () => {
    const bindingMarkup = renderToStaticMarkup(
      createElement(CanvasAssetDrawer, drawerProps({ bindingMediaType: 'Image' })),
    )
    const browsingMarkup = renderToStaticMarkup(createElement(CanvasAssetDrawer, drawerProps()))

    expect(bindingMarkup).toContain('data-asset-picker-mode="binding"')
    expect(browsingMarkup).not.toContain('data-asset-picker-mode')
    expect(assetDrawerSource).toContain(
      "const effectiveBindingMode = bindingMode ?? (bindingMediaType ? 'source_asset' : undefined)",
    )
    expect(assetDrawerSource).toContain('if (!effectiveBindingMode) return undefined')
    expect(assetDrawerSource).toContain("if (event.key !== 'Escape') return")
    expect(assetDrawerSource).toContain('event.preventDefault()')
    expect(assetDrawerSource).toContain('onClose()')
    expect(assetDrawerSource).toContain("document.addEventListener('keydown', closeOnEscape)")
    expect(assetDrawerSource).toContain("document.removeEventListener('keydown', closeOnEscape)")
  })

  it('locks audio reference selection to the Audio tab', () => {
    const markup = renderToStaticMarkup(
      createElement(CanvasAssetDrawer, drawerProps({ bindingMode: 'audio_prompt_material', filter: 'Audio' })),
    )
    expect(markup).toContain('data-asset-picker-mode="audio_prompt_material"')
    expect(filterButton(markup, 'Audio')).toContain('aria-pressed="true"')
    for (const label of ['Image', 'Video', 'Text']) expect(filterButton(markup, label)).toContain('aria-pressed="false" disabled=""')
    const staleItemMarkup = renderToStaticMarkup(
      createElement(
        CanvasAssetDrawer,
        drawerProps({
          bindingMode: 'audio_prompt_material',
          filter: 'Audio',
          items: [{ kind: 'asset', asset: activeImage }],
        }),
      ),
    )
    expect(staleItemMarkup).toMatch(/class="[^"]*canvas-asset-item"[^>]*disabled=""[^>]*draggable="false"/u)
  })

  it('keeps the node-details content scrollable with a fixed Run action and no side-panel resizer', () => {
    const markup = renderToStaticMarkup(createElement(CanvasInspector, inspectorProps()))

    expect(markup).toContain('<section aria-label="Node inspector" class="workflow-inspector">')
    expect(markup).toContain('class="workflow-inspector-header"')
    expect(markup).toContain('aria-label="Close inspector"')
    expect(markup).toContain('class="workflow-inspector-scroll"')
    expect(markup).toContain('class="workflow-inspector-run-footer"')
    expect(markup).not.toContain('canvas-panel-resize-handle')
    expect(markup.indexOf('class="workflow-inspector-scroll"')).toBeLessThan(
      markup.indexOf('class="workflow-inspector-run-footer"'),
    )
  })
})
