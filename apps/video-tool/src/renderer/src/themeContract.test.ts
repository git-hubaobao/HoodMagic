import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const cssFiles = ['styles/tokens.css', 'styles.css', 'polish.css', 'canvas.css'] as const
const cssByFile = new Map(cssFiles.map((file) => [file, readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')]))
const allCss = [...cssByFile.values()].join('\n')
const stylesCss = cssByFile.get('styles.css') ?? ''
const canvasCss = cssByFile.get('canvas.css') ?? ''
const polishCss = cssByFile.get('polish.css') ?? ''
const designSystemCss = readFileSync(new URL('./app-design-system.css', import.meta.url), 'utf8')
const assetSelectionCss = readFileSync(new URL('./components/assets/asset-selection-content.css', import.meta.url), 'utf8')
const generationMessageCss = readFileSync(
  new URL('./components/generation/generation-message-compact.css', import.meta.url),
  'utf8',
)
const generationSourceFiles = [
  './views/GenerateView.tsx',
  './views/generation/GenerateViewLayout.tsx',
  './views/generation/GenerationComposerDock.tsx',
  './views/generation/GenerationTimelinePane.tsx',
  './views/generation/ImageGenerationComposer.tsx',
  './views/generation/VideoGenerationComposer.tsx',
  './views/generation/AssetReferenceDialog.tsx',
  './views/generation/useGenerateViewController.tsx',
  './views/generation/useGenerationTimeline.ts',
  './views/generation/useImageComposerRuntime.ts',
  './views/generation/useImageComposerState.ts',
  './views/generation/useVideoComposerState.ts',
  './views/generation/generationDerivedState.ts',
  './views/generation/generationInputActions.ts',
  './views/generation/imageComposerActions.ts',
  './views/generation/imageGenerationActions.ts',
  './views/generation/imageGenerationModel.ts',
  './views/generation/imageSubmitLifecycle.ts',
  './views/generation/videoGenerationActions.ts',
  './views/generation/videoGenerationModel.ts',
  './views/generation/generateViewContracts.ts',
] as const
const generateSource = generationSourceFiles
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const historySource = [
  './views/TaskHistoryView.tsx',
  './views/TaskHistoryVideoRow.tsx',
  './views/taskHistorySupport.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const assetSource = [
  './views/AssetLibraryView.tsx',
  './views/AssetLibraryMain.tsx',
  './views/AssetLibraryControls.tsx',
  './views/AssetLibraryGrid.tsx',
  './views/AssetLibrarySidebar.tsx',
  './views/AssetUploadDialog.tsx',
  './components/assets/GeneratedImageLibrarySection.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

type CssRule = Readonly<{
  selector: string
  selectors: readonly string[]
  body: string
  mediaQueries: readonly string[]
}>
type Rgba = Readonly<{ r: number; g: number; b: number; a: number }>
type Viewport = Readonly<{ width: number; height: number }>

const semanticTokens = [
  'surface-app',
  'surface-navigation-panel',
  'surface-1',
  'surface-2',
  'surface-raised',
  'surface-overlay',
  'text-primary',
  'text-secondary',
  'text-tertiary',
  'text-inverse',
  'border-subtle',
  'border-control',
  'border-control-hover',
  'border-strong',
  'border-focus',
  'brand-accent',
  'brand-solid',
  'brand-on-solid',
  'status-success',
  'status-warning',
  'status-danger',
  'status-info',
  'handle-interactive',
  'state-disabled-bg',
  'state-disabled-text',
  'state-selection',
  'shadow-1',
  'shadow-2',
] as const

const exactThemeValues = {
  dark: {
    'surface-app': '#121212',
    'surface-navigation-panel': '#181818',
    'surface-1': '#181818',
    'surface-2': '#181818',
    'surface-raised': '#242424',
    'brand-accent': '#1ED760',
    'brand-solid': '#1ED760',
    'brand-on-solid': '#071B0D',
  },
  light: {
    'surface-app': '#F4F4F4',
    'surface-navigation-panel': '#E6E6E6',
    'surface-1': '#FFFFFF',
    'surface-2': '#FFFFFF',
    'surface-raised': '#FFFFFF',
    'brand-accent': '#167A3D',
    'brand-solid': '#167A3D',
    'brand-on-solid': '#FFFFFF',
  },
} as const

const criticalAliases = {
  bg: 'surface-app',
  'bg-soft': 'surface-1',
  panel: 'surface-1',
  'panel-strong': 'surface-raised',
  text: 'text-primary',
  'text-strong': 'text-primary',
  muted: 'text-secondary',
  'muted-weak': 'text-tertiary',
  primary: 'brand-solid',
  'primary-strong': 'brand-solid',
} as const

const declarationCache = new Map<string, ReadonlyMap<string, string>>()

const declarations = (block: string): ReadonlyMap<string, string> => {
  const cached = declarationCache.get(block)
  if (cached) return cached

  const parsed = new Map(
    [...block.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)(?=;|$)/gu)].map((match) => [match[1]!, match[2]!.trim()]),
  )
  declarationCache.set(block, parsed)
  return parsed
}

const ruleBlocks = (css: string): readonly CssRule[] => {
  const source = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  const parsed: CssRule[] = []
  const parseRange = (range: string, mediaQueries: readonly string[]): void => {
    let cursor = 0
    while (cursor < range.length) {
      const openingBrace = range.indexOf('{', cursor)
      if (openingBrace < 0) return
      const header = range.slice(cursor, openingBrace).trim()
      let depth = 1
      let closingBrace = openingBrace + 1
      while (closingBrace < range.length && depth > 0) {
        if (range[closingBrace] === '{') depth += 1
        if (range[closingBrace] === '}') depth -= 1
        closingBrace += 1
      }
      if (depth !== 0) throw new Error(`unclosed CSS block: ${header}`)
      const body = range.slice(openingBrace + 1, closingBrace - 1)
      if (header.startsWith('@media ')) {
        parseRange(body, [...mediaQueries, header.slice('@media '.length).trim()])
      } else if (header.startsWith('@keyframes ')) {
        parseRange(body, mediaQueries)
      } else if (header) {
        parsed.push({
          selector: header,
          selectors: splitTopLevel(header),
          body,
          mediaQueries,
        })
      }
      cursor = closingBrace
    }
  }
  parseRange(source, [])
  return parsed
}

const mediaQueryApplies = (query: string, viewport: Viewport): boolean =>
  splitTopLevel(query).some((branch) => {
    const conditions = [...branch.matchAll(/\(\s*([\w-]+)\s*:\s*([^)]+)\)/gu)]
    if (conditions.length === 0) return false
    return conditions.every((condition) => {
      const feature = condition[1]
      const value = condition[2]!.trim()
      const pixels = value.match(/^(\d+(?:\.\d+)?)px$/u)
      if (feature === 'max-width' && pixels) return viewport.width <= Number(pixels[1])
      if (feature === 'min-width' && pixels) return viewport.width >= Number(pixels[1])
      if (feature === 'max-height' && pixels) return viewport.height <= Number(pixels[1])
      if (feature === 'min-height' && pixels) return viewport.height >= Number(pixels[1])
      if (feature === 'prefers-reduced-motion') return false
      return false
    })
  })

const ruleAppliesToViewport = (rule: CssRule, viewport: Viewport): boolean =>
  rule.mediaQueries.every((query) => mediaQueryApplies(query, viewport))

const rules = ruleBlocks(allCss)
const selectorCandidates = (selector: string): readonly string[] =>
  selectorIsWithinScope(selector, '.canvas-workbench') ? [selector] : [selector, `.canvas-workbench ${selector}`]
const selectorBodies = (selector: string, sourceRules: readonly CssRule[] = rules): string[] =>
  sourceRules
    .filter((rule) => selectorCandidates(selector).some((candidate) => rule.selectors.includes(candidate)))
    .map((rule) => rule.body)

const settingsStructuralSelectors = [
  '.settings-save-button',
  '.settings-save-button-slot',
  '.settings-content',
  '.settings-panel',
  '.settings-panel-heading',
] as const
const allowedSettingsPolishProperties = new Set([
  'animation',
  'animation-delay',
  'animation-direction',
  'animation-duration',
  'animation-fill-mode',
  'animation-iteration-count',
  'animation-name',
  'animation-play-state',
  'animation-timing-function',
  'background',
  'background-color',
  'border-color',
  'box-shadow',
  'color',
  'filter',
  'opacity',
  'text-shadow',
  'transform',
  'transition',
  'transition-delay',
  'transition-duration',
  'transition-property',
  'transition-timing-function',
])
const settingsPolishOwnershipViolations = (css: string): string[] => {
  const sourceRules = ruleBlocks(css)
  return settingsStructuralSelectors.flatMap((selector) =>
    selectorBodies(selector, sourceRules).flatMap((body) =>
      [...declarations(body).keys()]
        .filter((property) => !allowedSettingsPolishProperties.has(property))
        .map((property) => `${selector}:${property}`),
    ),
  )
}

const saveStateColorContract = {
  '.save-button-saved': {
    background: {
      value: 'color-mix(in srgb, var(--primary) 82%, var(--brand-on-solid) 8%)',
      tokens: ['primary', 'brand-on-solid'],
    },
    color: { value: 'var(--text-inverse)', tokens: ['text-inverse'] },
  },
  '.save-button-error': {
    background: {
      value: 'color-mix(in srgb, var(--danger) 22%, var(--control))',
      tokens: ['danger', 'control'],
    },
    color: { value: 'var(--danger)', tokens: ['danger'] },
  },
} as const
const validSettingsSaveStateCss = `
.save-button-saved {
  border-color: color-mix(in srgb, var(--primary) 52%, transparent);
  background: color-mix(in srgb, var(--primary) 82%, var(--brand-on-solid) 8%);
  color: var(--text-inverse);
}
.save-button-error {
  border-color: color-mix(in srgb, var(--danger) 52%, transparent);
  background: color-mix(in srgb, var(--danger) 22%, var(--control));
  color: var(--danger);
}
`
const stateSemanticColorViolations = (css: string): string[] => {
  const sourceRules = ruleBlocks(css)
  return Object.entries(saveStateColorContract).flatMap(([selector, contract]) => {
    const effectiveDeclarations = new Map<string, string>()
    for (const body of selectorBodies(selector, sourceRules)) {
      for (const [property, value] of declarations(body)) effectiveDeclarations.set(property, value)
    }
    if (effectiveDeclarations.size === 0) return [`${selector}:missing-rule`]
    return Object.entries(contract).flatMap(([property, expected]) => {
      const value = effectiveDeclarations.get(property)
      if (!value) return [`${selector}:${property}:missing`]
      const tokens = [...value.matchAll(/var\(\s*--([\w-]+)/gu)].map((match) => match[1]!)
      const invalidSyntax = value
        .replace(/var\(\s*--[\w-]+\s*\)/gu, '')
        .replace(/color-mix/giu, '')
        .replace(/\bin\s+srgb\b/giu, '')
        .replace(/\btransparent\b/giu, '')
        .replace(/[\d.%(),/+\-\s]/gu, '')
      const violations: string[] = []
      if (invalidSyntax) violations.push(`${selector}:${property}:literal:${value}`)
      if (tokens.join(',') !== expected.tokens.join(',')) {
        violations.push(`${selector}:${property}:tokens:${tokens.join(',') || 'none'}`)
      }
      if (value !== expected.value) violations.push(`${selector}:${property}:value:${value}`)
      return violations
    })
  })
}

const structuralProperties = new Set([
  'display',
  'position',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'grid',
  'grid-area',
  'grid-column',
  'grid-row',
  'grid-template-columns',
  'grid-template-rows',
  'align-items',
  'align-content',
  'justify-content',
  'justify-items',
  'gap',
  'row-gap',
  'column-gap',
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'margin',
  'padding',
  'overflow',
  'overflow-x',
  'overflow-y',
  'flex',
  'flex-basis',
  'flex-grow',
  'flex-shrink',
])
const isStructuralProperty = (property: string): boolean =>
  structuralProperties.has(property) || /^(?:inset|margin|padding)-/u.test(property)
const structuralOwnershipViolations = (css: string, selectors: readonly string[]): string[] => {
  const sourceRules = ruleBlocks(css)
  return selectors.flatMap((selector) =>
    selectorBodies(selector, sourceRules).flatMap((body) =>
      [...declarations(body).keys()].filter(isStructuralProperty).map((property) => `${selector}:${property}`),
    ),
  )
}

const touchedStructuralOwnership = [
  ['.new-task-dialog .new-task-dialog-header', 'styles.css'],
  ['.new-task-dialog-heading', 'styles.css'],
  ['.new-task-dialog-close', 'styles.css'],
  ['.new-task-dialog footer button', 'styles.css'],
  ['.workspace-kind-fieldset', 'styles.css'],
  ['.workspace-kind-fieldset > legend', 'styles.css'],
  ['.workspace-kind-grid', 'styles.css'],
  ['.workspace-kind-card', 'styles.css'],
  ['.workspace-kind-card input', 'styles.css'],
  ['.workspace-kind-icon', 'styles.css'],
  ['.workspace-kind-copy', 'styles.css'],
  ['.workspace-kind-title', 'styles.css'],
  ['.workspace-kind-title > strong', 'styles.css'],
  ['.workspace-kind-description', 'styles.css'],
  ['.workspace-kind-selected', 'styles.css'],
  ['.settings-nav', 'styles.css'],
  ['.settings-nav button', 'styles.css'],
  ['.settings-content', 'styles.css'],
  ['.settings-content > .settings-panel', 'styles.css'],
  ['.settings-panel', 'styles.css'],
  ['.settings-panel-heading', 'styles.css'],
  ['.settings-save-button-slot', 'styles.css'],
  ['.settings-save-button', 'styles.css'],
  ['.settings-save-button svg', 'styles.css'],
  ['.settings-save-button span', 'styles.css'],
  ['.settings-save-feedback', 'styles.css'],
  ['.canvas-workbench .canvas-reference-picker', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-header', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-meta', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-header > strong', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-close', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker > input', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker:not(.canvas-assets-picker) .canvas-reference-picker-options', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker:not(.canvas-assets-picker) .canvas-reference-picker-options > button', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-empty', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-hint', 'canvas.css'],
  ['.canvas-workbench .canvas-reference-picker-refresh', 'canvas.css'],
  ['.canvas-workbench .workflow-reference-add', 'canvas.css'],
] as const

const themeVariables = (theme: 'dark' | 'light', sourceRules: readonly CssRule[] = rules): Map<string, string> => {
  const variables = new Map<string, string>()
  for (const rule of sourceRules) {
    if (
      rule.selectors.includes(':root') ||
      (theme === 'light' && rule.selectors.includes('html[data-theme="light"]'))
    ) {
      for (const [property, value] of declarations(rule.body)) {
        if (property.startsWith('--')) variables.set(property.slice(2), value)
      }
    }
  }
  return variables
}

const themeProperty = (
  theme: 'dark' | 'light',
  property: string,
  sourceRules: readonly CssRule[] = rules,
): string | undefined => {
  let value: string | undefined
  for (const rule of sourceRules) {
    if (
      rule.selectors.includes(':root') ||
      (theme === 'light' && rule.selectors.includes('html[data-theme="light"]'))
    ) {
      value = declarations(rule.body).get(property) ?? value
    }
  }
  return value
}

const explicitTheme = (selector: string): 'dark' | 'light' | undefined =>
  selector.match(/html\[data-theme="(dark|light)"\]/u)?.[1] as 'dark' | 'light' | undefined

const selectorAppliesToTheme = (selector: string, theme: 'dark' | 'light'): boolean =>
  explicitTheme(selector) === undefined || explicitTheme(selector) === theme

const withoutThemeRoot = (selector: string): string =>
  selector.replace(/^html\[data-theme="(?:dark|light)"\](?:\s+|$)/u, '').trim()

const selectorIsWithinScope = (selector: string, scope: string): boolean => {
  if (selector === scope) return true
  if (!selector.startsWith(scope)) return false
  return /^[\s>+~.#:[]/u.test(selector.slice(scope.length))
}

const canvasPortalSelectorRoots = [
  '.workflow-node-upload-menu--portal',
  '.workflow-compact-control__menu--portal',
  '.video-prompt-material-menu',
  '.workflow-parameter-panel--portal[data-canvas-composer-portal="true"]',
] as const
const selectorIsWithinCanvasPortalRoot = (selector: string, root: string): boolean => {
  const selectorAfterBody = selector.startsWith('body ') ? selector.slice('body '.length) : selector
  return selectorIsWithinScope(selectorAfterBody, root)
}
const isAllowedCanvasPortalSelector = (selector: string): boolean =>
  canvasPortalSelectorRoots.some((root) => selectorIsWithinCanvasPortalRoot(selector, root))

const variablesForSelector = (
  theme: 'dark' | 'light',
  selector: string,
  sourceRules: readonly CssRule[] = rules,
  assumedAncestor?: string,
): Map<string, string> => {
  const variables = themeVariables(theme, sourceRules)
  const normalizedSelector = withoutThemeRoot(selector)
  const consumerSelector =
    assumedAncestor && normalizedSelector !== ':root' && !selectorIsWithinScope(normalizedSelector, assumedAncestor)
      ? `${assumedAncestor} ${normalizedSelector}`
      : normalizedSelector

  for (const rule of sourceRules) {
    const variableDeclarations = [...declarations(rule.body)].filter(([property]) => property.startsWith('--'))
    if (variableDeclarations.length === 0) continue
    for (const declaringSelector of rule.selectors) {
      if (!selectorAppliesToTheme(declaringSelector, theme)) continue
      if (declaringSelector === ':root' || declaringSelector === 'html[data-theme="light"]') continue
      const scope = withoutThemeRoot(declaringSelector)
      if (!scope || !selectorIsWithinScope(consumerSelector, scope)) continue
      for (const [property, value] of variableDeclarations) {
        variables.set(property.slice(2), value)
      }
    }
  }
  return variables
}

function splitTopLevel(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '(') depth += 1
    if (value[index] === ')') depth -= 1
    if (value[index] === ',' && depth === 0) {
      parts.push(value.slice(start, index).trim())
      start = index + 1
    }
  }
  parts.push(value.slice(start).trim())
  return parts
}

const resolveCssValue = (value: string, variables: Map<string, string>, seen = new Set<string>()): string =>
  value
    .replace(/var\(\s*--([\w-]+)\s*\)/gu, (_match, token: string) => {
      if (seen.has(token)) throw new Error(`circular CSS variable --${token}`)
      const nextValue = variables.get(token)
      if (!nextValue) throw new Error(`unresolved CSS variable --${token}`)
      return resolveCssValue(nextValue, variables, new Set([...seen, token]))
    })
    .trim()

const parseHex = (value: string): Rgba | undefined => {
  const match = value.match(/^#([\da-f]{6})([\da-f]{2})?$/iu)
  if (!match) return undefined
  const hex = match[1]!
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: match[2] ? Number.parseInt(match[2], 16) / 255 : 1,
  }
}

const parseColor = (rawValue: string, variables: Map<string, string>): Rgba => {
  const value = resolveCssValue(rawValue, variables)
  const hex = parseHex(value)
  if (hex) return hex
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const rgba = value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/u)
  if (rgba) return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: rgba[4] ? Number(rgba[4]) : 1 }
  const mix = value.match(/^color-mix\(in srgb,\s*(.+)\)$/u)
  if (mix) {
    const [leftRaw, rightRaw] = splitTopLevel(mix[1]!)
    if (!leftRaw || !rightRaw) throw new Error(`invalid color-mix: ${value}`)
    const stop = (input: string): { color: Rgba; weight?: number } => {
      const match = input.match(/^(.*?)(?:\s+([\d.]+)%)?$/u)
      if (!match) throw new Error(`invalid color stop: ${input}`)
      return { color: parseColor(match[1]!.trim(), variables), ...(match[2] ? { weight: Number(match[2]) / 100 } : {}) }
    }
    const left = stop(leftRaw)
    const right = stop(rightRaw)
    const leftWeight = left.weight ?? (right.weight === undefined ? 0.5 : 1 - right.weight)
    const rightWeight = right.weight ?? 1 - leftWeight
    const alpha = left.color.a * leftWeight + right.color.a * rightWeight
    const channel = (key: 'r' | 'g' | 'b'): number =>
      alpha === 0
        ? 0
        : (left.color[key] * left.color.a * leftWeight + right.color[key] * right.color.a * rightWeight) / alpha
    return { r: channel('r'), g: channel('g'), b: channel('b'), a: alpha }
  }
  throw new Error(`unsupported CSS color: ${value}`)
}

const composite = (foreground: Rgba, background: Rgba): Rgba => ({
  r: foreground.r * foreground.a + background.r * (1 - foreground.a),
  g: foreground.g * foreground.a + background.g * (1 - foreground.a),
  b: foreground.b * foreground.a + background.b * (1 - foreground.a),
  a: 1,
})

const luminance = (color: Rgba): number => {
  const channel = (value: number): number => {
    const srgb = value / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

const contrast = (first: Rgba, second: Rgba): number => {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter! + 0.05) / (darker! + 0.05)
}

const propertyForSelector = (
  selector: string,
  property: string,
  _viewport?: Viewport,
  sourceRules: readonly CssRule[] = rules,
): string | undefined => {
  let value: string | undefined
  for (const rule of sourceRules) {
    if (!selectorCandidates(selector).some((candidate) => rule.selectors.includes(candidate))) continue
    if (_viewport && !ruleAppliesToViewport(rule, _viewport)) continue
    const nextValue = declarations(rule.body).get(property)
    if (nextValue !== undefined) value = nextValue
  }
  return value
}

describe('renderer semantic theme contract', () => {
  it.each(['dark', 'light'] as const)('defines and resolves every semantic token for %s', (theme) => {
    const variables = themeVariables(theme)
    expect(semanticTokens.filter((token) => !variables.has(token))).toEqual([])
    expect(themeProperty(theme, 'color-scheme')).toBe(theme)
    for (const [token, value] of Object.entries(exactThemeValues[theme])) {
      expect(resolveCssValue(variables.get(token) ?? '', variables).toUpperCase(), `--${token}`).toBe(
        value.toUpperCase(),
      )
    }
    for (const [alias, semanticToken] of Object.entries(criticalAliases)) {
      expect(variables.get(alias), `--${alias}`).toBe(`var(--${semanticToken})`)
    }
  })

  it('allows explicit theme selectors only when rooted at html[data-theme]', () => {
    const invalidRoots = rules
      .flatMap((rule) => rule.selectors)
      .filter((selector) => selector.includes('[data-theme'))
      .filter((selector) => !/^html\[data-theme="(?:dark|light)"\](?:\s|$)/u.test(selector))
    expect(invalidRoots).toEqual([])
  })

  it('resolves every consumed CSS custom property in both themes', () => {
    for (const theme of ['dark', 'light'] as const) {
      const failures: string[] = []
      for (const file of cssFiles) {
        for (const rule of ruleBlocks(cssByFile.get(file) ?? '')) {
          for (const selector of rule.selectors) {
            if (!selectorAppliesToTheme(selector, theme)) continue
            const variables = variablesForSelector(
              theme,
              selector,
              rules,
              file === 'canvas.css' ? '.canvas-workbench' : undefined,
            )
            for (const [property, value] of declarations(rule.body)) {
              if (!value.includes('var(')) continue
              try {
                resolveCssValue(value, variables)
              } catch (error) {
                failures.push(`${file} ${selector} ${property}: ${(error as Error).message}`)
              }
            }
          }
        }
      }
      expect(failures, theme).toEqual([])
    }
  }, 20_000)

  it('keeps theme and component variables inside their actual selector scope', () => {
    const fixtureRules = ruleBlocks(`
      :root { --global-token: 12px; }
      html[data-theme="light"] { --light-only-token: 14px; }
      .component { --local-token: 16px; color: var(--local-token); }
      .component .child { --descendant-token: 18px; width: var(--local-token); }
    `)

    expect(resolveCssValue('var(--local-token)', variablesForSelector('dark', '.component .child', fixtureRules))).toBe(
      '16px',
    )
    expect(variablesForSelector('dark', ':root', fixtureRules).has('local-token')).toBe(false)
    expect(variablesForSelector('dark', ':root', fixtureRules).has('light-only-token')).toBe(false)
    expect(variablesForSelector('dark', '.component', fixtureRules).has('descendant-token')).toBe(false)
    expect(variablesForSelector('light', ':root', fixtureRules).get('light-only-token')).toBe('14px')
  })

  it('uses only media-query declarations applicable to the viewport', () => {
    const fixtureRules = ruleBlocks(`
      .target { width: 300px; }
      @media (max-width: 1080px) { .target { width: 216px; } }
      @media (max-width: 860px) { .target { width: 72px; } }
    `)
    expect(propertyForSelector('.target', 'width', { width: 980, height: 640 }, fixtureRules)).toBe('216px')
    expect(propertyForSelector('.target', 'width', { width: 840, height: 640 }, fixtureRules)).toBe('72px')
    expect(propertyForSelector('.target', 'width', { width: 1200, height: 640 }, fixtureRules)).toBe('300px')
  })

  it.each(['dark', 'light'] as const)('meets info text and handle contrast in %s', (theme) => {
    const variables = themeVariables(theme)
    const surface = parseColor('var(--surface-2)', variables)
    const raised = parseColor('var(--surface-raised)', variables)
    const info = parseColor('var(--status-info)', variables)
    const handle = parseColor('var(--handle-interactive)', variables)
    const queuedBackground = composite(
      parseColor(propertyForSelector('.status-queued', 'background') ?? '', variables),
      surface,
    )
    const assetBackground = composite(
      parseColor(propertyForSelector('.asset-image', 'background') ?? '', variables),
      surface,
    )
    expect(contrast(info, queuedBackground), `${theme} queued info text`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(info, assetBackground), `${theme} asset info text`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(handle, surface), `${theme} handle on surface-2`).toBeGreaterThanOrEqual(3)
    expect(contrast(handle, raised), `${theme} handle on raised surface`).toBeGreaterThanOrEqual(3)
  })

  it('routes every former blue caller through semantic tokens', () => {
    expect(allCss.toLowerCase().match(/#96bfff/gu)).toHaveLength(1)
    expect(allCss.toLowerCase().match(/#78a8ff/gu)).toHaveLength(1)
    expect(propertyForSelector('.status-queued', 'color')).toBe('var(--status-info)')
    expect(propertyForSelector('.asset-image', 'color')).toBe('var(--status-info)')
    expect(propertyForSelector('.workflow-handle-references', 'background')).toBe('var(--handle-interactive)')
    expect(propertyForSelector('.workflow-handle-image', 'background')).toBe('var(--handle-interactive)')
  })

  it('limits text geometry to text inputs and separately sizes checkbox/radio/range controls', () => {
    const styleRules = ruleBlocks(stylesCss)
    const textInput = 'input:where(:not([type]), [type="text"], [type="number"], [type="search"], [type="email"], [type="password"], [type="url"], [type="tel"], [type="date"], [type="time"], [type="datetime-local"])'
    expect(propertyForSelector('input', 'width', undefined, styleRules)).toBeUndefined()
    expect({
      width: propertyForSelector(textInput, 'width', undefined, styleRules),
      minHeight: propertyForSelector(textInput, 'min-height', undefined, styleRules),
      padding: propertyForSelector(textInput, 'padding', undefined, styleRules),
    }).toEqual({ width: '100%', minHeight: '34px', padding: '0 10px' })
    const choiceInput = 'input:where([type="checkbox"], [type="radio"])'
    expect({
      width: propertyForSelector(choiceInput, 'width', undefined, styleRules),
      height: propertyForSelector(choiceInput, 'height', undefined, styleRules),
      padding: propertyForSelector(choiceInput, 'padding', undefined, styleRules),
    }).toEqual({ width: '16px', height: '16px', padding: '0' })
    expect(propertyForSelector('input[type="range"]', 'height', undefined, styleRules)).toBe('24px')

    expect(
      {
        position: propertyForSelector('.workspace-kind-card input', 'position', undefined, styleRules),
        width: propertyForSelector('.workspace-kind-card input', 'width', undefined, styleRules),
        height: propertyForSelector('.workspace-kind-card input', 'height', undefined, styleRules),
        minHeight: propertyForSelector('.workspace-kind-card input', 'min-height', undefined, styleRules),
        padding: propertyForSelector('.workspace-kind-card input', 'padding', undefined, styleRules),
        border: propertyForSelector('.workspace-kind-card input', 'border', undefined, styleRules),
        clipPath: propertyForSelector('.workspace-kind-card input', 'clip-path', undefined, styleRules),
      },
      'the task-kind card keeps its visually hidden native radio without text-field sizing',
    ).toEqual({
      position: 'absolute',
      width: '1px',
      height: '1px',
      minHeight: '0',
      padding: '0',
      border: '0',
      clipPath: 'inset(50%)',
    })
    expect(propertyForSelector('.toggle-card input', 'width', undefined, styleRules)).toBe('auto')
  })

  it('gives the task chooser fill focus, responsive cards, and minimum action geometry', () => {
    const styleRules = ruleBlocks(stylesCss)
    expect(propertyForSelector('.workspace-kind-card', 'min-height', undefined, styleRules)).toBe('72px')
    expect(propertyForSelector('.workspace-kind-title', 'min-width', undefined, styleRules)).toBe('0')
    expect(propertyForSelector('.workspace-kind-description', 'min-width', undefined, styleRules)).toBe('0')
    expect(
      propertyForSelector('.workspace-kind-card[data-selected="true"]', 'background', undefined, styleRules),
    ).toBe('var(--selection-bg)')
    expect(propertyForSelector('.workspace-kind-card:focus-within', 'outline', undefined, styleRules)).toBe(
      'none',
    )
    expect(
      propertyForSelector('.workspace-kind-card:focus-within', 'border-color', undefined, styleRules),
    ).toBeUndefined()
    expect(propertyForSelector('.new-task-dialog-close', 'width', undefined, styleRules)).toBe('44px')
    expect(propertyForSelector('.new-task-dialog-close', 'height', undefined, styleRules)).toBe('44px')
    expect(propertyForSelector('.new-task-dialog footer button', 'min-height', undefined, styleRules)).toBe('44px')
    expect(
      propertyForSelector('.workspace-kind-grid', 'grid-template-columns', { width: 320, height: 640 }, styleRules),
    ).toBe('1fr')
    expect(
      propertyForSelector('.workspace-kind-grid', 'grid-template-columns', { width: 321, height: 640 }, styleRules),
    ).toBe('repeat(2, minmax(0, 1fr))')

    const dialogCss = stylesCss.slice(
      stylesCss.indexOf('.workspace-dialog'),
      stylesCss.indexOf('.workspace-empty-state'),
    )
    const directColors = ruleBlocks(dialogCss).flatMap((rule) =>
      [...declarations(rule.body)].flatMap(([property, value]) =>
        /#|rgba?\(|\b(?:black|white)\b/iu.test(value) ? [`${rule.selector} ${property}: ${value}`] : [],
      ),
    )
    expect(directColors).toEqual([])
  })

  it('integrates V4 semantic tokens, structural ownership, and critical-label nowrap', () => {
    const styleRules = ruleBlocks(stylesCss)
    const polishRules = ruleBlocks(polishCss)
    const canvasRules = ruleBlocks(canvasCss)
    const sources = [
      ['styles.css', styleRules],
      ['polish.css', polishRules],
      ['canvas.css', canvasRules],
    ] as const
    for (const [selector, expectedOwner] of touchedStructuralOwnership) {
      const owners = sources.flatMap(([file, sourceRules]) =>
        selectorBodies(selector, sourceRules).some((body) => [...declarations(body).keys()].some(isStructuralProperty))
          ? [file]
          : [],
      )
      expect(owners, selector).toEqual([expectedOwner])
    }

    const designSystemRules = ruleBlocks(designSystemCss)
    // Exact component declaration; the shared :where(...) perimeter policy is
    // checked independently below. Commas inside :where are not bare selectors.
    expect(propertyForSelector('.workspace-kind-card', 'border', undefined, designSystemRules)).toBe('0')
    expect(propertyForSelector('.workspace-kind-card', 'background', undefined, designSystemRules)).toBe(
      'var(--surface-control)',
    )
    expect(
      propertyForSelector('.workspace-kind-card[data-selected="true"]', 'background', undefined, designSystemRules),
    ).toContain('var(--selection-bg)')
    expect(propertyForSelector('.canvas-workbench .canvas-reference-picker', 'border', undefined, canvasRules)).toBe(
      '0',
    )
    expect(
      propertyForSelector('.canvas-workbench .canvas-reference-picker', 'background', undefined, canvasRules),
    ).toContain('var(--bg-soft)')

    expect(stateSemanticColorViolations(polishCss)).toEqual([])

    for (const [selector, sourceRules] of [
      ['.workspace-kind-title > strong', styleRules],
      ['.settings-save-button', styleRules],
      ['.canvas-workbench .canvas-reference-picker-header > strong', canvasRules],
    ] as const) {
      expect(propertyForSelector(selector, 'white-space', undefined, sourceRules), selector).toBe('nowrap')
    }
  })

  it.each([
    ['hex color', '#ffffff'],
    ['rgb color', 'rgb(255 255 255)'],
    ['hsl color', 'hsl(120 50% 40%)'],
    ['named color', 'rebeccapurple'],
  ])('rejects %s in a Settings save-state fixture', (_name, value) => {
    const fixture = validSettingsSaveStateCss.replace('color: var(--text-inverse);', `color: ${value};`)
    expect(stateSemanticColorViolations(fixture)).not.toEqual([])
  })

  it.each([
    ['.save-button-saved', 'background'],
    ['.save-button-saved', 'color'],
    ['.save-button-error', 'background'],
    ['.save-button-error', 'color'],
  ])('rejects an unrelated token for %s %s', (selector, property) => {
    const sourceRules = ruleBlocks(validSettingsSaveStateCss)
    const currentValue = declarations(selectorBodies(selector, sourceRules).join('\n')).get(property) ?? ''
    const fixture = validSettingsSaveStateCss.replace(
      `${property}: ${currentValue};`,
      `${property}: var(--surface-app);`,
    )
    expect(stateSemanticColorViolations(fixture)).not.toEqual([])
  })

  it('requires every Settings save-state semantic color declaration', () => {
    const fixture = validSettingsSaveStateCss.replace(
      'background: color-mix(in srgb, var(--primary) 82%, var(--brand-on-solid) 8%);',
      '',
    )
    expect(stateSemanticColorViolations(fixture)).not.toEqual([])
  })

  it('rejects a save-state formula that preserves tokens but changes percentages', () => {
    const fixture = validSettingsSaveStateCss.replace('var(--primary) 82%', 'var(--primary) 0%')
    expect(stateSemanticColorViolations(fixture)).not.toEqual([])
  })

  it('treats positioning, flex, and axis overflow declarations as structural ownership', () => {
    const fixture = `.settings-save-button {
      inset: 0;
      inset-inline-start: 0;
      top: 0;
      right: 0;
      bottom: 0;
      left: 0;
      flex: 0 0 auto;
      flex-basis: auto;
      overflow-x: auto;
      overflow-y: hidden;
    }`
    expect(structuralOwnershipViolations(fixture, ['.settings-save-button'])).toEqual([
      '.settings-save-button:inset',
      '.settings-save-button:inset-inline-start',
      '.settings-save-button:top',
      '.settings-save-button:right',
      '.settings-save-button:bottom',
      '.settings-save-button:left',
      '.settings-save-button:flex',
      '.settings-save-button:flex-basis',
      '.settings-save-button:overflow-x',
      '.settings-save-button:overflow-y',
    ])
  })

  it('rejects structural polish injected into touched descendant selector families', () => {
    const selectors = [
      '.new-task-dialog-close',
      '.workspace-kind-grid',
      '.settings-save-feedback',
      '.canvas-workbench .canvas-reference-picker-close',
      '.canvas-workbench .canvas-reference-picker-options > button',
      '.canvas-workbench .canvas-reference-picker-refresh',
      '.canvas-workbench .workflow-reference-add',
    ] as const
    const fixture = selectors.map((selector) => `${selector} { inset-inline-start: 0; }`).join('\n')
    expect(structuralOwnershipViolations(fixture, selectors)).toEqual(
      selectors.map((selector) => `${selector}:inset-inline-start`),
    )
  })

  it.each(['dark', 'light'] as const)('keeps borderless focus readable and distinct from selection in %s', (theme) => {
    const variables = themeVariables(theme)
    expect(contrast(parseColor('var(--focus-fg)', variables), parseColor('var(--focus-bg)', variables))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(parseColor('var(--field-focus-fg)', variables), parseColor('var(--field-focus-bg)', variables))).toBeGreaterThanOrEqual(4.5)
    expect(parseColor('var(--focus-bg)', variables)).not.toEqual(parseColor('var(--selection-bg)', variables))
    expect(variables.get('border-control')).toBe('transparent')
  })

  it('keeps green selection separate from neutral compact focus without override escalation', () => {
    expect(designSystemCss).not.toContain('!important')
    const tokens = cssByFile.get('styles/tokens.css') ?? ''
    expect(tokens).toContain('--border-control: transparent;')
    expect(tokens).toContain('--selection-bg: #1e4b32;')
    expect(tokens).toContain('--focus-ring: transparent;')
    expect(tokens).toContain('--focus-bg: #525252;')
  })

  it.each(['dark', 'light'] as const)('keeps Inspector disabled fields readable in %s', (theme) => {
    const variables = themeVariables(theme)
    const disabledBackground = parseColor('var(--state-disabled-bg)', variables)
    const disabledText = parseColor('var(--state-disabled-text)', variables)
    expect(contrast(disabledText, disabledBackground), `${theme} disabled text`).toBeGreaterThanOrEqual(3)
    for (const selector of [
      '.workflow-field input:disabled',
      '.workflow-field select:disabled',
      '.workflow-field textarea:disabled',
    ]) {
      const body = selectorBodies(selector, ruleBlocks(canvasCss)).join('\n')
      expect(body).toContain('var(--state-disabled-bg)')
      expect(body).toContain('var(--state-disabled-text)')
      expect(body).toMatch(/cursor\s*:\s*not-allowed/u)
      expect(body).toMatch(/opacity\s*:\s*1/u)
      expect(body).toMatch(/-webkit-text-fill-color\s*:\s*var\(--state-disabled-text\)/u)
    }
  })

  it.each(['dark', 'light'] as const)(
    'gives disabled Canvas checkboxes and labels explicit semantics in %s',
    (theme) => {
      const variables = themeVariables(theme)
      const disabledBackground = parseColor('var(--state-disabled-bg)', variables)
      const disabledText = parseColor('var(--state-disabled-text)', variables)
      expect(contrast(disabledText, disabledBackground), `${theme} disabled checkbox`).toBeGreaterThanOrEqual(3)

      const canvasRules = ruleBlocks(canvasCss)
      const checkbox = declarations(selectorBodies('.workflow-toggle-grid input:disabled', canvasRules).join('\n'))
      expect(checkbox.get('accent-color')).toBe('var(--state-disabled-text)')
      expect(checkbox.get('background')).toBe('var(--state-disabled-bg)')
      expect(checkbox.get('color')).toBe('var(--state-disabled-text)')
      expect(checkbox.get('cursor')).toBe('not-allowed')
      expect(checkbox.get('opacity')).toBe('1')

      const label = declarations(
        selectorBodies('.workflow-toggle-grid label:has(input:disabled)', canvasRules).join('\n'),
      )
      expect(label.get('color')).toBe('var(--state-disabled-text)')
      expect(label.get('cursor')).toBe('not-allowed')
      expect(label.get('opacity')).toBe('1')
    },
  )

  it.each(['dark', 'light'] as const)(
    'prevents disabled Canvas primary actions from retaining green styling in %s',
    (theme) => {
      const variables = themeVariables(theme)
      const disabledBackground = parseColor('var(--state-disabled-bg)', variables)
      const disabledText = parseColor('var(--state-disabled-text)', variables)
      expect(disabledBackground).not.toEqual(parseColor('var(--primary-strong)', variables))
      expect(disabledText).not.toEqual(parseColor('var(--brand-on-solid)', variables))

      const canvasRules = ruleBlocks(canvasCss)
      for (const selector of [
        '.canvas-toolbar .canvas-run-selection:disabled',
        '.workflow-inspector .workflow-primary-action:disabled',
      ]) {
        const disabledRule = declarations(selectorBodies(selector, canvasRules).join('\n'))
        expect(disabledRule.get('border-color'), `${theme} ${selector} border`).toBeUndefined()
        expect(disabledRule.get('background'), `${theme} ${selector} background`).toBe('var(--state-disabled-bg)')
        expect(disabledRule.get('color'), `${theme} ${selector} color`).toBe('var(--state-disabled-text)')
      }
    },
  )

  it('keeps Canvas type, target, and regular control floors', () => {
    const undersizedFonts = [...canvasCss.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gu)]
      .map((match) => Number(match[1]))
      .filter((size) => size > 0 && size < 11)
    expect(undersizedFonts).toEqual([])
    const controls = selectorBodies('.canvas-stage .react-flow__controls-button', ruleBlocks(canvasCss)).join('\n')
    expect(controls).toMatch(/width\s*:\s*32px/u)
    expect(controls).toMatch(/height\s*:\s*32px/u)
    const toolbar = selectorBodies('.canvas-toolbar button', ruleBlocks(canvasCss)).join('\n')
    expect(toolbar).toMatch(/font-size\s*:\s*13px/u)
  })

  it('keeps explicit compact interactive targets at or above 24px', () => {
    const violations = cssFiles.flatMap((file) =>
      ruleBlocks(cssByFile.get(file) ?? '').flatMap((rule) => {
        const targets = rule.selectors.filter((selector) =>
          /(?:^|[.#:[\s>+~])(?:button|[\w-]*button)(?::[\w()-]+)*\s*$/u.test(selector),
        )
        if (targets.length === 0) return []
        return [...rule.body.matchAll(/(?:^|;)\s*(width|height|min-width|min-height)\s*:\s*(\d+(?:\.\d+)?)px/gu)]
          .map((match) => ({ file, selector: targets.join(', '), property: match[1]!, size: Number(match[2]) }))
          .filter(({ size }) => size > 0 && size < 24)
      }),
    )
    expect(violations).toEqual([])
  })

  it('provides a 24px handle hit area and a stable 980x640 single-column canvas', () => {
    const canvasRules = ruleBlocks(canvasCss)
    const hitArea = declarations(selectorBodies('.workflow-handle::after', canvasRules).join('\n'))
    expect(Number.parseFloat(hitArea.get('width') ?? '0')).toBeGreaterThanOrEqual(24)
    expect(Number.parseFloat(hitArea.get('height') ?? '0')).toBeGreaterThanOrEqual(24)
    const localVariables = declarations(selectorBodies('.canvas-workbench', canvasRules)[0] ?? '')
    expect(localVariables.get('--canvas-drawer-width')).toBe('276px')

    const viewport = { width: 980, height: 640 }
    const shellColumns = propertyForSelector('.app-shell', 'grid-template-columns', viewport) ?? ''
    const sidebarWidth = Number.parseFloat(shellColumns.match(/^(\d+(?:\.\d+)?)px/u)?.[1] ?? 'NaN')
    const workbenchWidth = viewport.width - sidebarWidth
    expect({ sidebarWidth, workbenchWidth }).toEqual({ sidebarWidth: 216, workbenchWidth: 764 })
    expect(propertyForSelector('.canvas-workbench', 'grid-template-columns', viewport)).toBe('minmax(0, 1fr)')
    expect(propertyForSelector('.canvas-stage .react-flow__controls-button', 'width', viewport)).toBe('32px')
    expect(propertyForSelector('.canvas-asset-drawer', 'width', viewport)).toBe('var(--canvas-drawer-width)')
    expect(canvasCss).not.toContain('data-inspector-open')
    expect(canvasCss).not.toContain('--canvas-inspector-width')
  })

  it('keeps the compact Run and task-history labels visible without allowing toolbar overflow', () => {
    const viewport = { width: 980, height: 640 }
    expect(propertyForSelector('.canvas-run-selection span', 'display', viewport)).not.toBe('none')
    expect(propertyForSelector('.canvas-toolbar .canvas-active-runs', 'font-size', viewport)).not.toBe('0')
    expect(propertyForSelector('.canvas-run-selection', 'width', viewport)).not.toBe('32px')
    expect(propertyForSelector('.canvas-toolbar', 'overflow', viewport)).toBe('visible')
  })

  it('keeps passive Canvas toast notifications outside controls, Inspector, and click hit-testing', () => {
    const toast = declarations(selectorBodies('.toast', ruleBlocks(polishCss)).join('\n'))
    expect(toast.get('pointer-events')).toBe('none')
    const canvasSafeToast = declarations(
      selectorBodies('.app-shell:has(.canvas-workbench) > .toast', ruleBlocks(polishCss)).join('\n'),
    )
    expect(canvasSafeToast.get('right')).toBe('calc(var(--space-4) + 32px + var(--space-2))')
    expect(canvasSafeToast.get('max-width')).toBe(
      'min(420px, calc(100vw - var(--space-4) - 32px - var(--space-2) - var(--space-4)))',
    )
    const shell = declarations(selectorBodies('.app-shell', ruleBlocks(stylesCss)).join('\n'))
    expect(shell.get('--canvas-overlay-safe-width')).toBeUndefined()
  })

  it('keeps Quick Generate feedback in a reserved non-interactive region above the composer', () => {
    const region = declarations(selectorBodies('.generate-feedback-region', ruleBlocks(polishCss)).join('\n'))
    const inlineToast = declarations(selectorBodies('.generate-inline-toast', ruleBlocks(polishCss)).join('\n'))
    expect(region.get('position')).toBe('relative')
    expect(region.get('z-index')).toBe('1')
    expect(inlineToast.get('position')).toBe('static')
    expect(inlineToast.get('pointer-events')).toBe('none')
  })

  it('uses the danger token and spacing for destructive Canvas menu actions', () => {
    const danger = declarations(
      selectorBodies('.canvas-context-menu button.canvas-context-menu-danger', ruleBlocks(canvasCss)).join('\n'),
    )
    const dangerIcon = declarations(
      selectorBodies('.canvas-context-menu button.canvas-context-menu-danger svg', ruleBlocks(canvasCss)).join('\n'),
    )
    expect(danger.get('color')).toBe('var(--danger)')
    expect(danger.get('border-top')).toBe('0')
    expect(danger.get('margin-top')).toBe('4px')
    expect(dangerIcon.get('color')).toBe('var(--danger)')
  })

  it('keeps shell, Workspace, topbar, API, and modal structural geometry out of polish.css', () => {
    const polishRules = ruleBlocks(polishCss)
    for (const selector of [
      '.app-shell',
      '.sidebar',
      '.workspace',
      '.topbar',
      '.topbar-context',
      '.topbar-actions',
      '.topbar-select',
      '.topbar-select.provider-select',
      '.topbar-select .select-menu-button',
      '.topbar-settings-button',
      '.api-pill',
      '.brand',
      '.brand-mark',
      '.nav-button',
      '.icon-button',
      '.primary-button',
      '.secondary-button',
      '.select-menu-button',
      '.view-stage',
      '.settings-modal',
      '.settings-modal-header',
      '.settings-modal-header h2',
      '.settings-modal-body',
      '.settings-hub',
      '.settings-nav',
      '.settings-nav button',
      '.settings-content',
      '.settings-form-grid',
      '.settings-save-button',
      '.settings-save-button-slot',
      '.settings-panel',
      '.settings-panel-heading',
      '.project-dialog',
      '.project-dialog h2',
      '.project-dialog footer',
      '.asset-upload-modal',
      '.asset-reference-popover',
    ]) {
      const forbidden = selectorBodies(selector, polishRules).flatMap((body) =>
        [...declarations(body).keys()].filter(isStructuralProperty),
      )
      expect(forbidden, selector).toEqual([])
    }
  })

  it('allows only motion and color polish for Settings save and scroll structure', () => {
    expect(settingsPolishOwnershipViolations(polishCss)).toEqual([])
  })

  it('rejects structural Settings declarations injected into polish.css', () => {
    const injectedPolish = `${polishCss}
.settings-save-button { display: grid; }
.settings-save-button-slot { flex: 1 1 auto; }
.settings-content { overflow: auto; }
.settings-panel { height: auto; }
.settings-panel-heading { position: static; top: auto; }
`
    expect(settingsPolishOwnershipViolations(injectedPolish)).toEqual([
      '.settings-save-button:display',
      '.settings-save-button-slot:flex',
      '.settings-content:overflow',
      '.settings-panel:height',
      '.settings-panel-heading:position',
      '.settings-panel-heading:top',
    ])
  })

  it('removes unused legacy Project, Conversation, and New chat selectors from renderer CSS', () => {
    expect(`${stylesCss}\n${polishCss}`).not.toMatch(
      /(?:^|[},])\s*\.(?:project(?:-[\w-]+)?|conversation-[\w-]+|new-chat-[\w-]+)/mu,
    )
  })

  it('owns composer focus without important escalation', () => {
    expect(`${stylesCss}\n${polishCss}\n${canvasCss}`).not.toContain('!important')
    expect(canvasCss).toContain('var(--field-focus-bg)')
  })

  it('owns compact single-line Workspace hierarchy and full-size actions in styles.css', () => {
    const styleRules = ruleBlocks(stylesCss)
    const tree = declarations(selectorBodies('.workspace-tree', styleRules).join('\n'))
    expect(tree.get('--workspace-disclosure-column')).toBeUndefined()
    expect(tree.get('--workspace-child-indent')).toBe('14px')
    for (const selector of ['.workspace-folder-row', '.workspace-item-row']) {
      expect(propertyForSelector(selector, 'grid-template-columns', undefined, styleRules), selector).toBe(
        'minmax(0, 1fr) 32px',
      )
      expect(propertyForSelector(selector, 'min-height', undefined, styleRules), selector).toBe('32px')
    }
    for (const selector of ['.workspace-folder-list', '.workspace-item-list']) {
      expect(propertyForSelector(selector, 'gap', undefined, styleRules), selector).toBe('2px')
    }
    expect(propertyForSelector('.workspace-item-list', 'padding-left', undefined, styleRules)).toBe(
      'var(--workspace-child-indent)',
    )
    expect(propertyForSelector('.workspace-folder-count', 'text-align', undefined, styleRules)).toBe('right')
    expect(propertyForSelector('.workspace-item-title', 'white-space', undefined, styleRules)).toBe('nowrap')
    expect(propertyForSelector('.workspace-item-title', 'text-overflow', undefined, styleRules)).toBe('ellipsis')
    expect(selectorBodies('.workspace-item-meta', styleRules)).toEqual([])
    // Native and Creative trees now use the same WorkspaceItemRow action
    // geometry. Keep the exact 32px contract on its shared production owner.
    const sharedActionSelector = ':is(.workspace-tree, .creative-tree) .workspace-actions .action-menu-trigger'
    for (const selector of ['.workspace-tree-add', sharedActionSelector]) {
      expect(propertyForSelector(selector, 'width', undefined, styleRules), selector).toBe('32px')
      expect(propertyForSelector(selector, 'height', undefined, styleRules), selector).toBe('32px')
    }
    expect(propertyForSelector(sharedActionSelector, 'min-height', undefined, styleRules)).toBe('32px')
    expect(propertyForSelector('.workspace-folder-disclosure', 'width', undefined, styleRules)).toBe('100%')
    expect(propertyForSelector('.workspace-folder-disclosure', 'height', undefined, styleRules)).toBe('32px')
    expect(propertyForSelector('.workspace-folder-disclosure', 'grid-template-columns', undefined, styleRules)).toBe(
      '14px minmax(0, 1fr) auto',
    )
    expect(propertyForSelector('.workspace-item-select', 'min-height', undefined, styleRules)).toBe('32px')
  })

  it('keeps topbar controls inside bounds with exact nowrap and non-shrink contracts', () => {
    const styleRules = ruleBlocks(stylesCss)
    const settings = declarations(selectorBodies('.topbar-settings-button', styleRules).join('\n'))
    expect(settings.get('flex')).toBe('0 0 auto')
    expect(settings.get('white-space')).toBe('nowrap')
    expect(settings.get('min-height')).toBe('36px')
    expect(propertyForSelector('.topbar-settings-button svg', 'flex', undefined, styleRules)).toBe('0 0 auto')
    const api = declarations(selectorBodies('.api-pill', styleRules).join('\n'))
    expect(api.get('display')).toBe('inline-flex')
    expect(api.get('align-items')).toBe('center')
    expect(api.get('line-height')).toBe('1')
    expect(api.get('white-space')).toBe('nowrap')
    for (const selector of ['.topbar-context strong', '.topbar-context span']) {
      expect(propertyForSelector(selector, 'overflow', undefined, styleRules), selector).toBe('hidden')
      expect(propertyForSelector(selector, 'text-overflow', undefined, styleRules), selector).toBe('ellipsis')
      expect(propertyForSelector(selector, 'white-space', undefined, styleRules), selector).toBe('nowrap')
    }
    expect(propertyForSelector('.nav-button', 'white-space', undefined, styleRules)).toBe('nowrap')
  })

  it('gives the Settings save button one stable structural geometry owner', () => {
    const styleRules = ruleBlocks(stylesCss)
    const saveButtonBodies = selectorBodies('.settings-save-button', styleRules)
    expect(saveButtonBodies).toHaveLength(1)
    const saveButton = declarations(saveButtonBodies.join('\n'))
    const saveButtonSlot = declarations(selectorBodies('.settings-save-button-slot', styleRules).join('\n'))
    expect(saveButtonSlot.get('display')).toBe('block')
    expect(saveButtonSlot.get('flex')).toBe('0 0 auto')
    expect(saveButtonSlot.get('line-height')).toBe('0')
    expect(saveButton.get('display')).toBe('inline-flex')
    expect(saveButton.get('align-items')).toBe('center')
    expect(saveButton.get('justify-content')).toBe('center')
    expect(saveButton.get('gap')).toBe('7px')
    expect(saveButton.get('flex')).toBe('0 0 auto')
    expect(saveButton.get('white-space')).toBe('nowrap')
    expect(saveButton.get('line-height')).toBe('1')
    expect(propertyForSelector('.settings-save-button svg', 'flex', undefined, styleRules)).toBe('0 0 auto')
  })

  it('makes settings-content the sole vertical scroll owner with a sticky heading', () => {
    const styleRules = ruleBlocks(stylesCss)
    expect(propertyForSelector('.settings-modal-body', 'overflow', undefined, styleRules)).toBe('hidden')
    expect(propertyForSelector('.settings-hub', 'overflow', undefined, styleRules)).toBe('hidden')
    expect(propertyForSelector('.settings-content', 'overflow', undefined, styleRules)).toBe('auto')
    expect(propertyForSelector('.settings-content', 'height', undefined, styleRules)).toBe('100%')
    expect(propertyForSelector('.settings-panel', 'overflow', undefined, styleRules)).toBe('visible')
    expect(propertyForSelector('.settings-panel', 'overflow-y', undefined, styleRules)).toBeUndefined()
    expect(propertyForSelector('.settings-panel-heading', 'position', undefined, styleRules)).toBe('sticky')
    expect(propertyForSelector('.settings-panel-heading', 'top', undefined, styleRules)).toBe('0')

    const responsiveSettingsLayoutRules = styleRules.filter(
      (rule) => rule.mediaQueries.length > 0 && rule.selectors.includes('.settings-layout'),
    )
    expect(responsiveSettingsLayoutRules).toEqual([])
    expect(
      propertyForSelector(
        '.settings-modal-body .settings-hub',
        'grid-template-columns',
        { width: 980, height: 640 },
        styleRules,
      ),
    ).toBe('132px minmax(0, 1fr)')
    expect(
      propertyForSelector(
        '.settings-modal-body .settings-hub',
        'grid-template-columns',
        { width: 820, height: 640 },
        styleRules,
      ),
    ).toBe('112px minmax(0, 1fr)')
    const compactViewport = { width: 980, height: 640 }
    expect(
      propertyForSelector('.settings-modal-body .model-row', 'grid-template-columns', compactViewport, styleRules),
    ).toBe('repeat(3, minmax(0, 1fr)) 58px 58px 34px')
    expect(
      propertyForSelector(
        '.settings-modal-body .model-row > input:first-child',
        'grid-column',
        compactViewport,
        styleRules,
      ),
    ).toBe('1 / -1')
    expect(
      propertyForSelector('.settings-modal-body .model-row > label', 'min-width', compactViewport, styleRules),
    ).toBe('0')
    expect(
      propertyForSelector(
        '.settings-modal-body .model-row',
        'grid-template-columns',
        { width: 1264, height: 807 },
        styleRules,
      ),
    ).toBe('minmax(220px, 1fr) repeat(3, max-content) 58px 58px 34px')
  })

  it('does not use page-level clipping as the responsive layout contract', () => {
    const styleRules = ruleBlocks(stylesCss)
    expect(propertyForSelector('body', 'overflow', undefined, styleRules)).not.toBe('hidden')
    expect(propertyForSelector('.app-shell', 'overflow', undefined, styleRules)).not.toBe('hidden')
    expect(propertyForSelector('.workspace', 'overflow', undefined, styleRules)).not.toBe('hidden')
    expect(propertyForSelector('.app-shell', 'min-width', { width: 980, height: 640 })).not.toBe('720px')
  })

  it.each([
    [{ width: 1264, height: 807 }, '232px', '112px', '148px', undefined],
    [{ width: 980, height: 640 }, '216px', '96px', '124px', 'none'],
  ] as const)(
    'defines the shell compression order at $width x $height',
    (viewport, sidebarWidth, selectBasis, providerBasis, subtitleDisplay) => {
      const styleRules = ruleBlocks(stylesCss)
      expect(propertyForSelector('.app-shell', '--app-sidebar-width', viewport, styleRules)).toBe(sidebarWidth)
      expect(propertyForSelector('.topbar-select', 'flex-basis', viewport, styleRules)).toBe(selectBasis)
      expect(propertyForSelector('.topbar-select.provider-select', 'flex-basis', viewport, styleRules)).toBe(
        providerBasis,
      )
      expect(propertyForSelector('.topbar-context span', 'display', viewport, styleRules)).toBe(subtitleDisplay)
      expect(propertyForSelector('.topbar-settings-button', 'white-space', viewport, styleRules)).toBe('nowrap')
      expect(propertyForSelector('.nav-button', 'white-space', viewport, styleRules)).toBe('nowrap')
      expect(propertyForSelector('.workspace', 'overflow', viewport, styleRules)).not.toBe('hidden')
    },
  )

  it('roots every Canvas selector in the Canvas workbench', () => {
    const unscoped = ruleBlocks(canvasCss)
      .flatMap((rule) => rule.selectors)
      .map(withoutThemeRoot)
      .filter((selector) => !/^(?:from|to|\d+%)$/u.test(selector))
      .filter((selector) => !selectorIsWithinScope(selector, '.canvas-workbench'))
      .filter((selector) => !isAllowedCanvasPortalSelector(selector))
      .filter((selector) => !/^\.prompt-mention-(?:option|empty)/u.test(selector))
      .filter((selector) => selector !== '.canvas-node-composer-header > svg')
    expect(unscoped).toEqual([])
  })

  it('uses semantic tokens instead of direct Canvas component color literals', () => {
    const directColors = ruleBlocks(canvasCss).flatMap((rule) =>
      [...declarations(rule.body)].flatMap(([property, value]) =>
        /#|rgba?\(|\b(?:black|white)\b/iu.test(value) ? [`${rule.selector} ${property}: ${value}`] : [],
      ),
    )
    expect(directColors).toEqual([])
  })

  it('keeps mixed-media cards, chips, filters, and Inspector controls readable', () => {
    const canvasRules = ruleBlocks(canvasCss)
    for (const selector of [
      '.workflow-node-audio',
      '.workflow-node-prompt',
      '.workflow-node-generator',
      '.workflow-node-result',
    ]) {
      expect(propertyForSelector(selector, 'grid-template-rows', undefined, canvasRules), selector).toMatch(/^40px\b/u)
    }
    expect(propertyForSelector('.workflow-node-asset:not(.workflow-node-audio)', 'grid-template-rows', undefined, canvasRules)).toBe('32px var(--asset-media-height, 256px)')
    expect(propertyForSelector('.workflow-node-generator', 'inline-size', undefined, canvasRules)).toBe('404px')
    expect(propertyForSelector('.workflow-node-generator', 'min-inline-size', undefined, canvasRules)).toBe('404px')
    expect(propertyForSelector('.workflow-node-generator', 'block-size', undefined, canvasRules)).toBe('auto')
    expect(propertyForSelector('.workflow-reference-order button', 'width', undefined, canvasRules)).toBe('32px')
    expect(propertyForSelector('.workflow-reference-order button', 'min-height', undefined, canvasRules)).toBe('32px')
    expect(propertyForSelector('.asset-selection-content .asset-selection-content__filters > button', 'min-height', undefined, ruleBlocks(assetSelectionCss))).toBe('32px')
    expect(propertyForSelector('.prompt-mention-chip', 'overflow', undefined, canvasRules)).toBe('hidden')
    expect(propertyForSelector('.prompt-mention-chip', 'text-overflow', undefined, canvasRules)).toBe('ellipsis')
    expect(canvasCss).toContain('content: attr(data-handle-label)')
    expect(canvasCss).not.toMatch(/content\s*:\s*"[PIVA]"/u)
    for (const selector of [
      '.workflow-handle-prompt::before',
      '.workflow-handle-references::before',
      '.workflow-handle-reference-video::before',
      '.workflow-handle-reference-audio::before',
    ]) {
      expect(propertyForSelector(selector, 'right', undefined, canvasRules), selector).toBe('14px')
      expect(propertyForSelector(selector, 'left', undefined, canvasRules), selector).toBeUndefined()
    }
  })

  it('reuses semantic Task-2 image/card/tray and generated-asset styles for Task 3', () => {
    const messageRules = ruleBlocks(generationMessageCss)
    for (const [selector, sourceRules] of [
      ['.toggle-pill', rules],
      ['.generation-message-entry[data-compact-message]', messageRules],
      ['.generation-message-entry[data-compact-message] .image-task-card__output', messageRules],
      ['.image-reference-tray', rules],
    ] as const) {
      const bodies = selectorBodies(selector, sourceRules)
      expect(bodies.length, `${selector} production rule`).toBeGreaterThan(0)
      const directColorDeclarations = bodies.flatMap((body) =>
        [...declarations(body)].flatMap(([property, value]) =>
          /color|background|border|shadow/iu.test(property) && /#|rgba?\(|\b(?:black|white)\b/iu.test(value)
            ? [`${property}:${value}`]
            : [],
        ),
      )
      expect(directColorDeclarations, selector).toEqual([])
    }
    expect(selectorBodies('.asset-card').length).toBeGreaterThan(0)
    expect(selectorBodies('.asset-preview-frame').length).toBeGreaterThan(0)

    expect(selectorBodies('.image-reference-tray__header')).toEqual([])
    expect(selectorBodies('.image-reference-tray__drop-target')).toEqual([])
    // Result galleries preserve per-artifact rows at every width. Only the
    // reference tray uses the old narrow one-column grid; results scroll.
    const gallery = declarations(selectorBodies(
      '.generation-message-entry[data-compact-message] .image-task-card__outputs',
      messageRules,
    ).join('\n'))
    expect(gallery.get('display')).toBe('flex')
    expect(gallery.get('flex-wrap')).toBe('nowrap')
    expect(gallery.get('overflow-x')).toBe('auto')
    expect(
      rules.some(
        (rule) =>
          rule.selectors.includes('.image-reference-tray__list') &&
          rule.mediaQueries.includes('(max-width: 640px)') &&
          declarations(rule.body).get('grid-template-columns') === '1fr',
      ),
    ).toBe(true)

    expect(generateSource).toContain('<VideoSecondaryOptions')
    expect(generateSource).toContain('<MediaComposer')
    expect(generateSource).toContain('<ImageTaskCard')
    expect(generateSource).toContain('<ReferenceImageTray')
    expect(historySource).toMatch(/['"]task-result-summary['"]/u)
    expect(historySource).toContain('className="row-actions task-row-actions"')
    expect(historySource).not.toContain('className="task-history-image-preview"')
    expect(historySource).not.toContain('className="image-task-card__outputs"')
    expect(assetSource).toContain('className="asset-card compact-asset-card generated-image-card"')
    expect(assetSource).toContain('className="asset-preview-frame"')
  })

  it('keeps the generation stream borderless, responsive, and token-driven in both themes', () => {
    const polishRules = ruleBlocks(polishCss)
    const messageRules = ruleBlocks(generationMessageCss)
    const message = declarations(selectorBodies('.generation-message-entry[data-compact-message]', messageRules).join('\n'))
    const image = declarations(
      selectorBodies('.generation-message-entry[data-compact-message] .image-task-card__open-preview img', messageRules).join('\n'),
    )
    expect(message.get('border')).toBe('0')
    expect(message.get('background')).toBe('transparent')
    expect(message.get('box-shadow')).toBe('none')
    // Parameter-deviating results still show their complete original image.
    expect(image.get('object-fit')).toBe('contain')
    for (const viewport of [{ width: 1264, height: 807 }, { width: 900, height: 700 }, { width: 640, height: 700 }]) {
      const gallerySelector = '.generation-message-entry[data-compact-message] .image-task-card__outputs'
      expect(propertyForSelector(gallerySelector, 'display', viewport, messageRules)).toBe('flex')
      expect(propertyForSelector(gallerySelector, 'flex-wrap', viewport, messageRules)).toBe('nowrap')
      expect(propertyForSelector(gallerySelector, 'overflow-x', viewport, messageRules)).toBe('auto')
      expect(propertyForSelector(gallerySelector, 'grid-template-columns', viewport, messageRules)).toBeUndefined()
    }
    expect(selectorBodies('.generation-media-gallery', polishRules)).toEqual([])
    expect(selectorBodies('.generation-message-entry', polishRules)).toEqual([])

    for (const selector of [
      '.generation-message-entry[data-compact-message]',
      '.generation-date-group__heading',
      '.generation-back-to-bottom',
    ]) {
      const directColors = selectorBodies(selector, [...messageRules, ...polishRules]).flatMap((body) =>
        [...declarations(body)].flatMap(([property, value]) =>
          /color|background|border|shadow/iu.test(property) && /#|rgba?\(|\b(?:black|white)\b/iu.test(value)
            ? [`${property}:${value}`]
            : [],
        ),
      )
      expect(directColors, selector).toEqual([])
    }
  })
})
