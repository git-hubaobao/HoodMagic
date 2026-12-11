import { readFileSync } from 'node:fs'
import type { AssetItem, AssetType } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasReferencePicker } from './CanvasReferencePicker'

const asset = (id: string, assetType: AssetType, status: AssetItem['status'], name = id): AssetItem => ({
  id,
  name,
  assetType,
  status,
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}`,
})

const picker = (
  mediaType: AssetType,
  options: Partial<{
    language: 'zh' | 'en'
    assets: readonly AssetItem[]
    currentCount: number
  }> = {},
): string =>
  renderToStaticMarkup(
    <CanvasReferencePicker
      assets={options.assets ?? []}
      currentCount={options.currentCount ?? 0}
      language={options.language ?? 'en'}
      mediaType={mediaType}
      onClose={() => undefined}
      onRefresh={() => undefined}
      onSelect={() => undefined}
      position={{ x: 24, y: 36 }}
    />,
  )

describe('CanvasReferencePicker', () => {
  it('owns Escape at document scope while keeping panel navigation local', () => {
    const source = readFileSync(new URL('./CanvasReferencePicker.tsx', import.meta.url), 'utf8')
    const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim()
    const handlerMarker = 'const handleDocumentKeyDown'
    const handlerIndex = source.indexOf(handlerMarker)
    const effectStart = handlerIndex === -1 ? -1 : source.lastIndexOf('  useEffect(() => {', handlerIndex)
    const effectTerminator = '\n  }, [onClose])'
    const effectEnd = handlerIndex === -1 ? -1 : source.indexOf(effectTerminator, handlerIndex)
    const documentEscapeEffect =
      effectStart === -1 || effectEnd === -1 ? '' : source.slice(effectStart, effectEnd + effectTerminator.length)
    const expectedDocumentEscapeEffect = normalize(`
			useEffect(() => {
				const handleDocumentKeyDown = (event: globalThis.KeyboardEvent): void => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					onClose();
				};
				document.addEventListener("keydown", handleDocumentKeyDown);
				return () =>
					document.removeEventListener("keydown", handleDocumentKeyDown);
			}, [onClose]);
		`)
    const panelHandler = source.match(
      /const handleKeyDown = \(event: KeyboardEvent<HTMLDivElement>\): void => \{([\s\S]*?)\n {2}\}/,
    )?.[1]

    expect(normalize(documentEscapeEffect)).toContain('handleDocumentKeyDown')
    expect(expectedDocumentEscapeEffect).toContain('handleDocumentKeyDown')
    expect({
      documentHandlerDeclarations:
        source.match(/const\s+handleDocumentKeyDown\s*=\s*\(event:\s*globalThis\.KeyboardEvent\):\s*void\s*=>/g)
          ?.length ?? 0,
      documentKeydownAdds: source.match(/document\.addEventListener\(\s*['"]keydown['"]\s*,/g)?.length ?? 0,
      documentKeydownRemoves: source.match(/document\.removeEventListener\(\s*['"]keydown['"]\s*,/g)?.length ?? 0,
      documentEscapeChecks: source.match(/["']Escape["']/g)?.length ?? 0,
      documentEscapeCloseRoutes:
        source.match(
          /if\s*\(\s*event\.key\s*!==\s*['"]Escape['"]\s*\)\s*return\s*event\.preventDefault\(\)\s*onClose\(\)/g,
        )?.length ?? 0,
      panelKeepsNavigation: ['ArrowDown', 'ArrowUp', 'Enter'].every((key) =>
        new RegExp(`event\\.key !== ['"]${key}['"]`, 'u').test(panelHandler ?? ''),
      ),
      panelDelegatesNavigation: panelHandler?.includes('handleReferencePickerKey(') ?? false,
      panelOwnsEscape: /['"]Escape['"]/u.test(panelHandler ?? ''),
    }).toEqual({
      documentHandlerDeclarations: 1,
      documentKeydownAdds: 1,
      documentKeydownRemoves: 1,
      documentEscapeChecks: 1,
      documentEscapeCloseRoutes: 1,
      panelKeepsNavigation: true,
      panelDelegatesNavigation: true,
      panelOwnsEscape: false,
    })
  })

  it('snapshots the search query before queuing the controller update', () => {
    const source = readFileSync(new URL('./CanvasReferencePicker.tsx', import.meta.url), 'utf8')
    const handler = source.match(
      /const handleQueryChange = \(event: ChangeEvent<HTMLInputElement>\): void => \{[\s\S]*?\n {2}\}/,
    )?.[0]

    expect(handler).toContain('const query = event.currentTarget.value')
    expect(handler).toContain('setController((current) => setReferencePickerQuery(current, query))')
    expect(handler).not.toContain('setReferencePickerQuery(current, event.currentTarget.value)')
  })

  it('renders the localized English dialog, media icon, search, counts, and accessible asset buttons', () => {
    const markup = picker('Image', {
      currentCount: 8,
      assets: [
        asset('image-active', 'Image', 'Active', 'City still'),
        asset('image-processing', 'Image', 'Processing', 'Pending still'),
        asset('video-active', 'Video', 'Active', 'Wrong type'),
      ],
    })

    expect(markup).toContain('role="dialog"')
    expect(markup).toContain('aria-label="Add Image reference"')
    expect(markup).toContain('data-media-icon="Image"')
    expect(markup).toContain('aria-label="Search Image assets"')
    expect(markup).toContain('aria-label="Add Image asset: City still"')
    expect(markup).toContain('1 Image asset processing')
    expect(markup).toContain('8/9 Image references')
    expect(markup).not.toContain('Wrong type')
  })

  it('renders the localized Chinese dialog name', () => {
    const markup = picker('Image', { language: 'zh' })
    expect(markup).toContain('aria-label="添加图片参考"')
    expect(markup).toContain('aria-label="搜索图片素材"')
  })

  it('renders empty, refresh, limit, and Audio-only hint contracts', () => {
    const markup = picker('Audio', { currentCount: 3 })
    expect(markup).toContain('No active Audio assets.')
    expect(markup).toContain('aria-label="Refresh assets"')
    expect(markup).toContain('3/3 Audio references')
    expect(markup).toContain('Audio-only references still require an image or video before Run.')
  })
})
