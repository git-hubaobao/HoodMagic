import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { CanvasToolbar } from './CanvasToolbar'

describe('CanvasToolbar persistence state', () => {
  it('places the app-owned assistant action immediately after Engineering in the same floating operations group', () => {
    const markup = renderToStaticMarkup(<CanvasToolbar activeRunsLabel="0 tasks" execute={vi.fn()} futureCount={0} pastCount={0} labels={{ undo: 'Undo', redo: 'Redo' }} language="en" mutationsDisabled={false} persistenceLabel="Saved" persistenceStatus="idle" projectActions={<button type="button" data-project="engineering">Engineering</button>} assistantAction={<button type="button" data-assistant="dock">Creative assistant</button>} />)
    const island = markup.slice(markup.indexOf('class="canvas-operations-island"'), markup.indexOf('class="canvas-toolbar-spacer"'))
    expect(island).toMatch(/data-project="engineering"[^]*data-assistant="dock"/u)
    expect(markup.match(/data-assistant="dock"/gu)).toHaveLength(1)
  })
  it('keeps the save state without a recovery action', () => {
    const markup = renderToStaticMarkup(
      <CanvasToolbar
        activeRunsLabel="0 active generations"
        execute={vi.fn()}
        futureCount={0}
        labels={{ undo: 'Undo', redo: 'Redo' }}
        language="en"
        mutationsDisabled={false}
        pastCount={0}
        persistenceLabel="Saved"
        persistenceStatus="idle"
      />,
    )
    expect(markup).not.toContain('canvas-recovery-toolbar-button')
    expect(markup).not.toContain('Unsaved content')
    expect(markup).toContain('canvas-save-indicator')
  })
  it('keeps offline state distinct and accessible when the visible label is hidden responsively', () => {
    const markup = renderToStaticMarkup(
      <CanvasToolbar
        activeRunsLabel="0 active generations"
        execute={vi.fn()}
        futureCount={0}
        labels={{
          undo: 'Undo',
          redo: 'Redo',
        }}
        language="en"
        mutationsDisabled={false}
        pastCount={0}
        persistenceLabel="Offline; waiting to retry"
        persistenceStatus="offline"
      />,
    )

    expect(markup).toContain('data-status="offline"')
    expect(markup).toContain('data-canvas-state="offline"')
    expect(markup).toContain('aria-label="Offline; waiting to retry"')
    expect(markup).toContain('title="Offline; waiting to retry"')
    expect(markup).toContain('canvas-save-indicator-state-label')
    expect(markup).toContain('lucide-cloud-off')
  })

  it('keeps Undo, Redo and Reload in order without removing persistence controls', () => {
    const markup = renderToStaticMarkup(
      <CanvasToolbar
        activeRunsLabel="0 active generations"
        execute={vi.fn()}
        futureCount={0}
        labels={{
          undo: 'Undo',
          redo: 'Redo',
        }}
        language="en"
        mutationsDisabled={false}
        pastCount={0}
        persistenceLabel="Saved"
        persistenceStatus="idle"
      />,
    )

    expect(markup).toContain('canvas-view-island')
    expect(markup).toContain('aria-label="Undo"')
    expect(markup).toContain('aria-label="Redo"')
    expect(markup).not.toContain('aria-label="Fit"')
    expect(markup).not.toContain('aria-label="Duplicate"')
    expect(markup).not.toContain('aria-label="Delete"')
    expect(markup).not.toContain('canvas-create-island')
    expect(markup).not.toContain('>Templates<')
    expect(markup).not.toContain('aria-label="Arrange nodes"')
    const leftIsland = markup.match(/<div class="canvas-toolbar-group.*?<\/div>/s)?.[0]
    expect(leftIsland?.match(/<button\b/g)).toHaveLength(3)
    expect(leftIsland).toContain('aria-label="Reload Canvas"')
    expect(leftIsland?.indexOf('aria-label="Reload Canvas"')).toBeGreaterThan(
      leftIsland?.indexOf('aria-label="Redo"') ?? 0,
    )
  })
  it.each<[number, number, boolean, boolean, boolean]>([
    [0, 0, false, true, true],
    [1, 0, false, false, true],
    [0, 1, false, true, false],
    [1, 1, true, true, true],
  ])(
    'retains Undo/Redo disabled semantics, past %s future %s mutations disabled %s',
    (pastCount, futureCount, mutationsDisabled, undoDisabled, redoDisabled) => {
      const markup = renderToStaticMarkup(
        <CanvasToolbar
          activeRunsLabel="0 active generations"
          execute={vi.fn()}
          futureCount={futureCount}
          labels={{ undo: 'Undo', redo: 'Redo' }}
          language="en"
          mutationsDisabled={mutationsDisabled}
          pastCount={pastCount}
          persistenceLabel="Saved"
          persistenceStatus="idle"
        />,
      )
      expect(markup.match(/<button aria-label="Undo"[^>]*>/)?.[0]?.includes('disabled=""')).toBe(undoDisabled)
      expect(markup.match(/<button aria-label="Redo"[^>]*>/)?.[0]?.includes('disabled=""')).toBe(redoDisabled)
    },
  )
  it('exposes the reload busy state while keeping the recovery entry available during conflicts', () => {
    const render = (reloadPhase: 'idle' | 'loading') =>
      renderToStaticMarkup(
        <CanvasToolbar
          activeRunsLabel="0 tasks"
          execute={vi.fn()}
          futureCount={0}
          pastCount={0}
          labels={{ undo: 'Undo', redo: 'Redo' }}
          language="en"
          mutationsDisabled
          persistenceLabel="Conflict"
          persistenceStatus="conflict"
          onReload={async () => {}}
          reloadPhase={reloadPhase}
        />,
      )
    expect(render('idle').match(/<button aria-label="Reload Canvas"[^>]*>/)?.[0]).not.toContain('disabled')
    expect(render('loading')).toContain('aria-label="Reloading Canvas…" aria-busy="true" disabled=""')
    expect(render('loading')).toContain('canvas-reload-spinning')
  })
})
