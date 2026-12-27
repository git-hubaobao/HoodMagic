import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryCard } from './LibraryCard'
import { libraryCopy } from './libraryCopy'
import type { LibraryRow } from './libraryPresentation'

// Exercise the component's actual image-error callback without launching a
// competing Electron renderer. Only hook scheduling and the unrelated menu are replaced.
const hook = vi.hoisted(() => ({ initialized: false, value: undefined as unknown }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useState: (initial: unknown) => {
  if (!hook.initialized) { hook.value = initial; hook.initialized = true }
  return [hook.value, (value: unknown) => { hook.value = value }]
} }))
vi.mock('./LibraryMenu', async original => ({ ...await original<typeof import('./LibraryMenu')>(), LibraryMenu: () => null }))
beforeEach(() => { hook.initialized = false; hook.value = undefined })
function imageIn(node: ReactNode): ReactElement<{ onError(): void }> | undefined {
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined
  if (node.type === 'img') return node as ReactElement<{ onError(): void }>
  return Children.toArray(node.props.children).map(imageIn).find(Boolean)
}
function render(availability: 'available' | 'missing' | 'remote' = 'available', url = 'hoodmagic-image://artifact/image-A', kind: 'image' | 'video' | 'audio' = 'image') {
  const row = { entry: { id: 'entry-A', title: 'Original A', contentKind: kind, availability, previewUrl: kind === 'image' ? url : undefined, thumbnailUrl: kind === 'audio' ? undefined : url, sizeBytes: 103 }, placement: { id: 'placement-A', scope: availability === 'remote' ? { kind: 'cloud', connectionId: 'cloud-A' } : { kind: 'local' } } } as LibraryRow
  const noop = () => {}
  return LibraryCard({ row, selected: false, busy: false, t: libraryCopy.zh, language: 'zh', onSelect: noop, onPreview: noop, onRename: noop, onMove: noop, onTrash: noop, onRestore: noop, onUpload: noop, onCopy: noop, onExport: noop, onDrag: noop })
}
describe('library thumbnail failure and authoritative original availability', () => {
  it('keeps the normal second line restricted to type, actual placement source and original format', () => {
    const html = renderToStaticMarkup(render('remote'))
    expect(html).toContain('图片·云端·未知格式</small>')
    expect(html).not.toContain('data-asset-status')
    expect(html).not.toContain('103 B <span')
  })
  it('does not label an available original missing when its thumbnail fails', () => {
    imageIn(render())!.props.onError()
    const html = renderToStaticMarkup(render())
    expect(html).toContain('原件可用')
    expect(html).not.toContain('原件缺失')
    expect(html).toContain('预览')
  })
  it('keeps an ordinary file without a thumbnail at two metadata lines with preview help in a tooltip', () => {
    const noop = () => {}
    const html = renderToStaticMarkup(LibraryCard({ row: { entry: { id: 'plain', title: 'Notes renamed.png', source: { kind: 'managed_file', fileId: `${'a'.repeat(64)}.txt` }, contentKind: 'text', availability: 'available', previewState: 'unsupported', mimeType: 'text/plain', revision: 1, createdAt: '', updatedAt: '' }, placement: { id: 'local', entryId: 'plain', scope: { kind: 'local' }, folderId: null, revision: 1 } }, selected: false, busy: false, t: libraryCopy.zh, language: 'zh', onSelect: noop, onPreview: noop, onRename: noop, onMove: noop, onTrash: noop, onRestore: noop, onUpload: noop, onCopy: noop, onExport: noop, onDrag: noop }))
    expect(html).toContain('文本·本地·txt</small>')
    expect(html).not.toContain('data-asset-status')
    expect(html).toContain(`title="${libraryCopy.zh.unsupportedPreview}"`)
  })
  it('tries a replacement preview URL after a previous thumbnail fails', () => {
    imageIn(render())!.props.onError()
    expect(imageIn(render('available', `hoodmagic-image://workbench/${'a'.repeat(64)}.png`))).toBeDefined()
  })
  it('still reports an original that Main marks missing', () => {
    expect(renderToStaticMarkup(render('missing'))).toContain('原件缺失')
  })
  it('mounts Main controlled covers for cloud images and videos, but never remote URLs or an audio player in cards', () => {
    const url = 'hoodmagic-image://library-thumbnail/entry/placement/connection/1/1'
    expect(imageIn(render('remote', url))).toBeDefined()
    expect(imageIn(render('remote', url, 'video'))).toBeDefined()
    expect(imageIn(render('remote', 'https://cloud.invalid/image.png'))).toBeUndefined()
    expect(renderToStaticMarkup(render('remote', url, 'audio'))).not.toMatch(/<(img|video|audio)/u)
  })
  it('keeps failed cloud thumbnails retryable without declaring their originals missing', () => {
    const url = 'hoodmagic-image://library-thumbnail/entry/placement/connection/1/1'
    imageIn(render('remote', url))!.props.onError()
    const html = renderToStaticMarkup(render('remote', url))
    expect(html).toContain('远端暂时无法访问')
    expect(html).not.toContain('原件缺失')
  })
})
