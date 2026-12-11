import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const componentSource = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')

describe('Video prompt mention composition', () => {
  it('keeps the editable surface free of the material trigger and secondary chip copy', () => {
    const surface = componentSource('VideoPromptMentionEditorSurface.tsx')

    expect(surface).not.toContain('AtSign')
    expect(surface).not.toContain('onTrigger')
    expect(surface).not.toContain('triggerRef')
    expect(surface).not.toContain('<small>')
    expect(surface).toContain('data-material-mention-tooltip')
  })

  it('puts one accessible icon-only trigger in the video parameter row before the run control', () => {
    const trigger = componentSource('VideoPromptMentionTrigger.tsx')
    const configuration = componentSource('CanvasGenerationConfigurationEditor.tsx')
    const composer = componentSource('../../features/canvas/components/CanvasNodeComposer.tsx')
    const composerMentions = componentSource('../../features/canvas/components/useCanvasNodeComposerPromptMentions.tsx')
    const canvasMention = componentSource('../../features/canvas/components/useCanvasVideoPromptMentionComposer.tsx')

    expect(trigger).toContain("import { AtSign } from 'lucide-react'")
    expect(trigger).toContain("const label = language === 'zh' ? '引用素材' : 'Reference material'")
    expect(trigger).toContain('aria-label={label}')
    expect(trigger).toContain('aria-controls={listboxId}')
    expect(trigger).toContain('aria-expanded={open}')
    expect(configuration).toContain('inlineEndControl?: ReactNode')
    expect(configuration).toContain('{inlineEndControl}')
    expect(composer).toContain('useCanvasNodeComposerPromptMentions')
    expect(composerMentions).toContain('useCanvasVideoPromptMentionComposer')
    expect(canvasMention).toContain('useVideoPromptMentionEditorController')
    expect(canvasMention).toContain('<VideoPromptMentionEditorSurface')
    expect(canvasMention).toContain('<VideoPromptMentionTrigger')
    expect(canvasMention).toContain('<VideoPromptMentionMenu')
    expect(composer).not.toContain("from '../../../components/workflow/VideoPromptMentionEditor'")
  })

  it('uses the existing Canvas tokens for compact chips, a fixed trigger, and a bounded menu', () => {
    const css = componentSource('../../canvas.css')

    expect(css).not.toContain('.video-prompt-mention-editor__trigger')
    expect(css).toContain('.canvas-workbench .video-prompt-mention-editor__chip {')
    expect(css).toContain('max-width: min(160px, 42%);')
    expect(css).toContain('.canvas-workbench .video-prompt-mention-editor__chip-name {')
    expect(css).toContain('text-overflow: ellipsis;')
    expect(css).toContain('.canvas-workbench .canvas-node-composer__controls .video-prompt-mention-trigger {')
    expect(css).toContain('flex: 0 0 32px;')
    expect(css).toContain('width: min(320px, calc(100vw - 16px));')
  })
})
