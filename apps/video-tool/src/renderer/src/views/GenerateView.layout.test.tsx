import { chatMediaKindChoice, chatVideoOperationChoice } from './generation/chatModeChoices'
import { readFileSync } from 'node:fs'

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChatMaterialTray } from '../components/generation/ChatMaterialTray'

const generationSourceFiles = [
  './GenerateView.tsx',
  './generation/GenerateViewLayout.tsx',
  './generation/GenerationComposerDock.tsx',
  './generation/GenerationTimelinePane.tsx',
  './generation/ImageGenerationComposer.tsx',
  './generation/VideoGenerationComposer.tsx',
  './generation/AssetReferenceDialog.tsx',
  './generation/useGenerateViewController.tsx',
  './generation/useGenerationTimeline.ts',
  './generation/useImageComposerRuntime.ts',
  './generation/useImageComposerState.ts',
  './generation/useVideoComposerState.ts',
  './generation/generationDerivedState.ts',
  './generation/generationInputActions.ts',
  './generation/imageComposerActions.ts',
  './generation/imageGenerationActions.ts',
  './generation/imageGenerationModel.ts',
  './generation/imageSubmitLifecycle.ts',
  './generation/videoGenerationActions.ts',
  './generation/videoGenerationModel.ts',
  './generation/generateViewContracts.ts',
] as const
const source = generationSourceFiles.map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
const sharedComposer = readFileSync(new URL('../components/generation/MediaComposer.tsx', import.meta.url), 'utf8')
const sharedStyles = readFileSync(new URL('../components/generation/video-composer.css', import.meta.url), 'utf8')
const controls = readFileSync(new URL('../components/popover-controls.css', import.meta.url), 'utf8')
const selectSource = readFileSync(new URL('../components/SelectMenu.tsx', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const videoComposer = readFileSync(new URL('./generation/VideoGenerationComposer.tsx', import.meta.url), 'utf8')
const imageComposer = readFileSync(new URL('./generation/ImageGenerationComposer.tsx', import.meta.url), 'utf8')
const frameSlots = readFileSync(new URL('./generation/ChatFrameSlots.tsx', import.meta.url), 'utf8')
const materialStyles = readFileSync(new URL('../components/generation/composer-materials.css', import.meta.url), 'utf8')
const shellSource = readFileSync(new URL('../components/generation/ChatComposerShell.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const composerHosts = readFileSync(new URL('../components/generation/composer-hosts.css', import.meta.url), 'utf8')
const polish = readFileSync(new URL('../polish.css', import.meta.url), 'utf8')
const catalog = readFileSync(new URL('../i18n/features/generation.ts', import.meta.url), 'utf8')
const mediaModeControlSource = readFileSync(new URL('./generation/GenerationComposerDock.tsx', import.meta.url), 'utf8')

const cssRule = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) return ''
  const bodyStart = css.indexOf('{', start) + 1
  const bodyEnd = css.indexOf('}', bodyStart)
  return css.slice(bodyStart, bodyEnd)
}

const cssLastRule = (css: string, selector: string): string => {
  const ruleStart = `${selector} {`
  let depth = 0
  let start = -1

  for (let index = 0; index < css.length; index += 1) {
    const startsLine = index === 0 || css[index - 1] === '\n'
    if (depth === 0 && startsLine && css.startsWith(ruleStart, index)) start = index
    if (css[index] === '{') depth += 1
    if (css[index] === '}') depth -= 1
  }

  if (start < 0) return ''
  const bodyStart = css.indexOf('{', start) + 1
  const bodyEnd = css.indexOf('}', bodyStart)
  return css.slice(bodyStart, bodyEnd)
}

describe('shared minimal generation composer layout', () => {
  it('uses one accessible generation-mode dropdown instead of adjacent mode buttons', () => {
    const audioComposer = readFileSync(new URL('../features/chatAudio/ChatAudioComposer.tsx', import.meta.url), 'utf8')
    expect(audioComposer).toContain("<ComposerSelect choice={chatMediaKindChoice('audio', language === 'zh',")
    expect(imageComposer).toContain("mode={chatMediaKindChoice('image', language === 'zh', controller.setMediaKind)}")
    expect(videoComposer).toContain("mode={chatMediaKindChoice('video', zh, c.setMediaKind)}")
    expect(videoComposer).toContain('operationChoice={chatVideoOperationChoice(c.videoGenerationMode, cap, zh, c.setVideoGenerationMode)}')
    for (const chinese of [false, true]) {
      const selected: string[] = []
      for (const kind of ['image', 'video', 'audio'] as const) {
        const choice = chatMediaKindChoice(kind, chinese, (next) => selected.push(next))
        expect(choice.value).toBe(kind)
        expect(choice.options.map((option) => option.value)).toEqual(['image', 'video', 'audio'])
        expect(choice.options[2]?.label).toBe(chinese ? '音频生成' : 'Audio generation')
        choice.onChange('audio')
        choice.onChange('text')
      }
      expect(selected).toEqual(['audio', 'audio', 'audio'])
      const selectedOperations: string[] = []
      const operations = chatVideoOperationChoice(
        'text_only',
        { operations: { text_only: 'ready', edit: 'unsupported' } },
        chinese,
        (next) => selectedOperations.push(next),
      )
      expect(operations.label).toBe(chinese ? '视频操作' : 'Video operation')
      expect(operations.options.map((option) => option.value)).toEqual([
        'text_only', 'reference', 'first_frame', 'last_frame', 'first_last_frame', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control',
      ])
      for (const option of operations.options) expect(option).not.toHaveProperty('group')
      expect(operations.options.find((option) => option.value === 'edit')).toMatchObject({
        label: chinese ? '视频编辑' : 'Edit video',
        disabled: true,
        disabledReason: chinese ? '当前模型不支持' : 'Not supported by this model',
      })
      expect(operations.options.find((option) => option.value === 'extend')).toMatchObject({
        disabled: true,
        disabledReason: chinese ? '此操作暂未接入' : 'Operation not integrated',
      })
      operations.onChange('edit')
      operations.onChange('extend')
      operations.onChange('unknown')
      operations.onChange('text_only')
      expect(selectedOperations).toEqual(['text_only'])
    }
    expect(imageComposer).not.toContain("value as 'image' | 'video'")
    expect(sharedComposer.match(/<ComposerSelect choice={mode}/g)).toHaveLength(1)
    expect(sharedComposer).toContain('ariaLabel={choice.label}')
    expect(selectSource).toContain('aria-haspopup="listbox"')
    expect(mediaModeControlSource).not.toContain('className="generation-mode-select"')
  })

  it('rotates only the select-menu chevron when expanded', () => {
    expect(controls).toContain('.select-menu-button__chevron')
    expect(controls).toContain('.select-menu-button[aria-expanded="true"] .select-menu-button__chevron')
    expect(polish).not.toContain('.select-menu-button[aria-expanded="true"] svg')
  })

  it('keeps the composer mode leading icon neutral', () => {
    const leadingIconRule = cssLastRule(controls, '.select-menu-button__leading > svg')

    expect(leadingIconRule).toContain('color: currentColor;')
  })

  it('does not render a decorative empty generation-history card', () => {
    expect(source).not.toContain('<div className="empty-card" role="status">')
    expect(source).toMatch(/timeline\.length > 0\s*\?/u)
  })

  it('renders every timeline entry inside localized date groups', () => {
    expect(source).toContain('buildGenerationDateGroups(timeline, language)')
    expect(source).toContain('className="generation-date-group"')
    expect(source).toContain('className="generation-date-group__heading"')
    expect(source).toContain('className="generation-date-group__entries"')
    expect(source).not.toContain('timeline.slice(0, 12)')
  })

  it('keeps scroll ownership in the message area and exposes a back-to-bottom control', () => {
    expect(source).toContain('isNearGenerationBottom')
    expect(source).toContain('messageAreaRef')
    expect(source).toContain('pinnedToBottomRef')
    expect(source).toContain('text.messageStream.backToBottom')
    expect(source).toContain('className="generation-back-to-bottom"')
  })

  it('uses one shared composer root for both media modes', () => {
    expect(source).toContain('<ChatComposerShell')
    expect(shellSource).toContain('dream-composer-card')
    for (const composer of [videoComposer, imageComposer]) expect(composer).toContain('<MediaComposer')
    for (const slot of ['references', 'prompt', 'toolbar'])
      expect(sharedComposer).toContain(`className="media-composer__${slot}"`)
    expect(sharedComposer.match(/className="media-composer video-composer-surface/g)).toHaveLength(1)
  })

  it('defines one geometry contract for both composer modes', () => {
    expect(styles).toContain('--composer-max-width: var(--chat-content-max-width, 996px)')
    expect(composerHosts).toContain('--chat-content-max-width: 996px')
    expect(cssRule(composerHosts, '.dream-generate-shell .dream-results')).toContain(
      'width: min(var(--chat-content-max-width), 100%);',
    )
    expect(cssRule(composerHosts, '.dream-generate-shell .dream-composer-card')).toContain(
      'max-width: var(--chat-content-max-width);',
    )
    for (const selector of ['.dream-generate-shell .dream-message-area', '.dream-generate-shell .dream-composer-dock']) {
      const rule = cssRule(composerHosts, selector)
      expect(rule).toContain('var(--chat-content-gutter)')
      expect(rule).toContain('scrollbar-gutter: stable;')
      expect(rule).toContain('overflow: auto;')
    }
    expect(composerHosts).toContain(':is(.dream-message-area, .dream-composer-dock)')
    expect(styles).toContain('--composer-min-height: 178px')
    expect(styles).toContain('grid-template-rows: minmax(var(--composer-body-min), 1fr) var(--composer-toolbar-height)')
    expect(polish).toContain('.dream-composer-card > .generation-mode-select')
    expect(polish).not.toContain('.dream-composer-card > .asset-reference-tabs')
    expect(polish).toContain('grid-template-rows: minmax(var(--composer-body-min), 1fr) auto')
    expect(polish).not.toContain('.dream-composer-card:has(> .image-reference-tray) > .dream-prompt-row')
    expect(polish).not.toContain('.dream-composer-card:has(> .dream-reference-list) > .dream-prompt-row')
    expect(polish).toContain('width: 120px')
  })

  it('keeps narrow composer controls compact instead of stretching them into equal-width rows', () => {
    const narrowStart = polish.indexOf('@media (max-width: 979px)')
    const interactionStart = polish.indexOf(
      '/* Keep interaction states above the final pill surface contract. */',
      narrowStart,
    )
    const narrowRules = polish.slice(narrowStart, interactionStart)
    const narrowToolbarRule = narrowRules.match(/\.dream-composer-card > \.dream-toolbar\s*\{([^}]*)\}/u)?.[1] ?? ''

    expect(narrowStart).toBeGreaterThanOrEqual(0)
    expect(narrowToolbarRule).toContain('display: flex;')
    expect(narrowToolbarRule).toContain('flex-wrap: wrap;')
    expect(narrowToolbarRule).not.toContain('grid-template-columns:')
    expect(narrowRules).not.toMatch(
      /\.dream-composer-card > \.dream-toolbar \.dream-select,\s*\.dream-composer-card > \.dream-toolbar \.toggle-pill,\s*\.dream-composer-card > \.dream-toolbar > \.icon-button\s*\{[^}]*width:\s*100%;/u,
    )
    expect(polish).not.toMatch(/@media \(max-width: 560px\)[\s\S]*?\.dream-send-button\s*\{[^}]*width:\s*100%;/u)
  })

  it('keeps references and prompt content in one compact body row', () => {
    expect(sharedComposer).toMatch(
      /className="media-composer__content"[\s\S]*?className="media-composer__references"[\s\S]*?className="media-composer__prompt"/u,
    )
    expect(videoComposer).toContain('<ChatFrameSlots controller={c} />')
    expect(imageComposer).toContain('<ReferenceImageTray')
    for (const composer of [videoComposer, imageComposer]) expect(composer).toContain('<ComposerPrompt')
    expect(cssRule(sharedStyles, '.media-composer__content')).toContain('display: flex;')
    expect(cssRule(sharedStyles, '.media-composer__content')).toContain('align-items: flex-start;')
    expect(cssRule(sharedStyles, '.media-composer__prompt')).toContain('min-width: 0;')
    expect(cssRule(sharedStyles, '.media-composer__prompt [contenteditable]')).toContain('background: transparent;')
  })

  it('uses a labelled icon-only 32px material action in reference mode and role-specific frame slots', () => {
    expect(videoComposer).toContain('<ChatMaterialTray')
    expect(videoComposer).toContain('addLabel={c.text.uploadHint}')
    expect(videoComposer).toContain('onAdd={() => void c.openAssetLibrary()}')
    expect(videoComposer).toContain('onRemove={c.removeMedia}')
    expect(videoComposer).toContain("['first_frame', 'last_frame', 'first_last_frame'].includes(")
    expect(videoComposer).toContain('<ChatFrameSlots controller={c} />')
    expect(frameSlots).toContain('data-composer-fixed-materials="true"')
    expect(frameSlots).toContain('data-frame-role={role}')
    expect(frameSlots).not.toContain('ComposerAddAsset')
    const markup = renderToStaticMarkup(
      <ChatMaterialTray items={[]} chinese={false} addLabel="Add inputs" onAdd={() => {}} onRemove={() => {}} />,
    )
    expect(markup).toMatch(/<button[^>]*class="media-composer__add"[^>]*type="button"[^>]*aria-label="Add inputs"/u)
    expect(markup).not.toContain('<span>Add inputs</span>')
    expect(markup).toContain('title="Add inputs"')
    expect(markup).toMatch(/<svg[^>]*width="16"[^>]*height="16"[^>]*aria-hidden="true"/u)
    expect(markup).not.toContain('disabled=""')
    const addRule = cssRule(readFileSync(new URL('../components/generation/video-composer.css', import.meta.url), 'utf8'), '.media-composer__add')
    expect(addRule).toContain('width: 32px;')
    expect(addRule).toContain('height: 32px;')
    const disabled = renderToStaticMarkup(
      <ChatMaterialTray items={[]} chinese={false} addLabel="Add inputs" onAdd={() => {}} onRemove={() => {}} disabled />,
    )
    expect(disabled).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Add inputs"/u)
  })

  it('uses image-specific prompt copy in image mode', () => {
    expect(source).toContain('aria-label={text.image.composer.prompt}')
    expect(source).toContain('placeholder={text.image.composer.promptPlaceholder}')
    expect(catalog).toMatch(/prompt:\s*['"]图片提示词['"]/u)
    expect(catalog).toContain('描述你想生成的图片，可添加参考图来控制主体、构图和风格。')
    expect(catalog).toMatch(/prompt:\s*['"]Image prompt['"]/u)
    expect(catalog).toContain(
      'Describe the image you want to create. Add reference images to guide the subject, composition, and style.',
    )
  })

  it('keeps the prompt textarea free of focus borders and shadows', () => {
    const promptFocusRule = cssLastRule(polish, '.dream-composer-card > .dream-prompt-row textarea:focus-visible')

    expect(promptFocusRule).toContain('border: 0;')
    expect(promptFocusRule).toMatch(/outline:\s*(?:0|none);/u)
    expect(promptFocusRule).toContain('background: transparent;')
    expect(promptFocusRule).toContain('color: var(--text-primary);')
    expect(promptFocusRule).toContain('box-shadow: none;')
    expect(promptFocusRule).not.toContain('inset')
    expect(promptFocusRule).not.toContain('var(--primary)')
  })

  it('keeps composer reference and send affordances theme-aware', () => {
    const referenceTileRule = cssLastRule(polish, '.dream-composer-card > .dream-prompt-row .dream-reference-tile')
    const imagePickerRule = cssLastRule(
      polish,
      '.dream-composer-card > .dream-prompt-row > .image-reference-tray .image-reference-tray__picker',
    )
    const imageItemRule = cssLastRule(
      polish,
      '.dream-composer-card > .dream-prompt-row > .image-reference-tray .image-reference-tray__item',
    )
    const sendRule = cssLastRule(polish, '.dream-composer-card > .dream-toolbar .dream-send-button')

    for (const rule of [referenceTileRule, imagePickerRule, imageItemRule]) {
      expect(rule).toContain('background: var(--composer-reference-surface);')
    }
    expect(referenceTileRule).toContain('color: var(--composer-reference-icon);')
    expect(imagePickerRule).toContain('color: var(--composer-reference-icon);')
    expect(sendRule).toContain('background: var(--composer-send-bg);')
    expect(sendRule).toContain('color: var(--composer-send-fg);')
    expect(sendRule).toContain('box-shadow: var(--composer-send-shadow);')

    expect(tokens).toContain('--composer-reference-surface: var(--surface-control);')
    expect(tokens).toContain('--composer-send-bg: var(--brand-solid);')
    expect(tokens).toContain('--composer-send-fg: var(--brand-on-solid);')
  })

  it('keeps the prompt surface stable in shared composer CSS without a contour', () => {
    const promptFocusRule = cssLastRule(
      sharedStyles,
      '.media-composer .media-composer__prompt :is(textarea, [contenteditable]):focus',
    )

    expect(promptFocusRule).toMatch(/outline:\s*(?:0|none);/u)
    expect(promptFocusRule).toContain('box-shadow: none;')
    expect(promptFocusRule).toContain('background: transparent;')
    expect(promptFocusRule).toContain('color: var(--text-primary);')
    expect(promptFocusRule).not.toContain('!important')
  })

  it('uses the shared flat composer surface and bounded radius', () => {
    expect(tokens).toContain('--composer-surface: var(--surface-1);')
    expect(controls).toContain('border-radius: 8px;')
    expect(controls).toContain('background: var(--selection-bg);')
    expect(controls).not.toContain('!important')
  })

  it('uses distinct filled composer focus and selection without focus contours', () => {
    const focusRule = cssLastRule(polish, '.dream-composer-card > .dream-toolbar .toggle-pill:focus-visible')
    const hoverRule = cssLastRule(polish, '.dream-composer-card > .dream-toolbar .toggle-pill:hover:not(:disabled)')
    const sendHoverRule = cssLastRule(
      polish,
      '.dream-composer-card > .dream-toolbar .dream-send-button:hover:not(:disabled)',
    )
    const pressedRule = cssLastRule(polish, '.dream-composer-card > .dream-toolbar .toggle-pill[aria-pressed="true"]')
    const lightPressedRule = cssLastRule(
      polish,
      'html[data-theme="light"] .dream-composer-card > .dream-toolbar .toggle-pill[aria-pressed="true"]',
    )

    expect(focusRule).toMatch(/outline:\s*(?:0|none);/u)
    expect(focusRule).toContain('background: var(--focus-bg);')
    expect(focusRule).toContain('color: var(--focus-fg);')
    expect(focusRule).not.toMatch(/outline-offset|inset|!important/u)
    expect(hoverRule).toContain('background: var(--control-hover);')
    expect(sendHoverRule).toContain('background: var(--brand-hover);')
    expect(sendHoverRule).toContain('color: var(--brand-on-solid);')
    for (const rule of [pressedRule, lightPressedRule]) {
      expect(rule).toContain('background: var(--selection-bg);')
      expect(rule).toContain('box-shadow: none;')
      expect(rule).toContain('color: var(--selection-fg);')
    }
  })

  it('does not keep selectors for removed image reference tray markup', () => {
    expect(styles).not.toMatch(/\.image-reference-tray__header(?:\s|\{|,)/u)
    expect(styles).not.toMatch(/\.image-reference-tray__drop-target(?:\s|\{|,)/u)
    expect(styles).not.toMatch(/\.image-reference-tray__picker\s*\{\s*align-items:\s*stretch;/u)
  })

  it('keeps only genuine image validation feedback in the composer', () => {
    expect(source).toContain('referencesMustBeStagedAgain')
    expect(source).toContain('imageValidationError')
    expect(source).not.toContain('text.image.composer.noProviders')
    expect(source).not.toContain('text.image.composer.noModels')
    expect(source).not.toContain('imageSettings.invalidSelection')
    expect(source).not.toContain('onOpenSettings')
    expect(styles).toContain('.dream-composer-status-slot')
    expect(polish).not.toMatch(/\.dream-composer-card\s*>\s*\.image-task-card__empty/u)
  })

  it('does not reserve a configuration status row in normal composer flow', () => {
    const statusRule = cssRule(styles, '.dream-composer-status-slot')

    expect(statusRule).toContain('grid-column: 1 / -1;')
    expect(statusRule).toContain('position: static;')
    expect(statusRule).not.toContain('bottom:')
  })

  it('anchors the image parameter popover to its own trigger', () => {
    expect(cssRule(styles, '.image-parameter-picker-field')).toContain('position: relative;')
    expect(cssRule(styles, '.image-parameter-picker')).toContain('position: relative;')
    const popoverRule = cssRule(styles, '.image-parameter-picker__popover')
    expect(popoverRule).toContain('width: min(340px, calc(100vw - 24px));')
    expect(popoverRule).toContain('padding: 12px;')
    expect(popoverRule).not.toContain('bottom:')
    expect(popoverRule).not.toContain('width: min(420px, 100%);')
  })
})
