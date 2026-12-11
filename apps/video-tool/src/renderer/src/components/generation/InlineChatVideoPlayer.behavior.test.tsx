import { Children, isValidElement, type ReactElement, type ReactNode, type RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineChatVideoPlayer, type InlineChatVideoPlayerProps } from './InlineChatVideoPlayer'

type EffectSlot = { deps: readonly unknown[] | undefined; cleanup: (() => void) | undefined }
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  pending: [] as Array<() => void>,
  unsubscribe: vi.fn(),
  notify: vi.fn(async () => undefined),
}))

// Execute the component's own effects/event closures without a DOM, media
// decoder, Electron, or a dependency on a second renderer process. This is
// lifecycle logic evidence, not proof of Chromium resource-cache recovery.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useId: () => 'stable-inline-player',
    useRef: <T,>(initial: T) => {
      const index = hooks.cursor++
      hooks.slots[index] ??= { current: initial }
      return hooks.slots[index] as RefObject<T>
    },
    useState: <T,>(initial?: T | (() => T)) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      return [
        hooks.slots[index],
        (next: T | ((previous: T) => T)) => {
          hooks.slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(hooks.slots[index] as T) : next
        },
      ]
    },
    useEffect: (effect: () => undefined | (() => void), deps?: readonly unknown[]) => {
      const index = hooks.cursor++
      const previous = hooks.slots[index] as EffectSlot | undefined
      if (
        previous &&
        deps &&
        previous.deps &&
        deps.length === previous.deps.length &&
        deps.every((value, i) => Object.is(value, previous.deps?.[i]))
      )
        return
      const slot: EffectSlot = { deps, cleanup: undefined }
      hooks.slots[index] = slot
      hooks.pending.push(() => {
        previous?.cleanup?.()
        slot.cleanup = effect()
      })
    },
  }
})
vi.mock('../../api', () => ({
  getVideoToolApi: () => ({
    notifyChatMediaPlayback: hooks.notify,
    onChatMediaPlayback: () => hooks.unsubscribe,
  }),
}))

type ElementProps = {
  children?: ReactNode
  ref?: RefObject<HTMLVideoElement | null>
  className?: string
  title?: string
  'aria-label'?: string
  'aria-expanded'?: boolean
  disabled?: boolean
  value?: number
  onClick?: () => void
  onClose?: () => void
  onChange?: (event: { currentTarget: { value: string } }) => void
  onError?: (event: { currentTarget: HTMLVideoElement }) => void
  onLoadedMetadata?: (event: { currentTarget: HTMLVideoElement }) => void
  onPlay?: (event: { currentTarget: HTMLVideoElement }) => void
  onVolumeChange?: (event: { currentTarget: HTMLVideoElement }) => void
}
const find = (tree: ReactNode, type: string, label?: string): ReactElement<ElementProps> => {
  let found: ReactElement<ElementProps> | undefined
  const walk = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<ElementProps>(child)) return
      if (child.type === type && (!label || child.props['aria-label'] === label)) found ??= child
      if (!found) walk(child.props.children)
    })
  }
  walk(tree)
  if (!found) throw new Error(`Missing ${type} ${label ?? ''}`)
  return found
}
const controlRows = (tree: ReactNode): ReactElement<ElementProps>[] => {
  const rows: ReactElement<ElementProps>[] = []
  const walk = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<ElementProps>(child)) return
      if (child.props.className === 'chat-inline-video__control-row') rows.push(child)
      walk(child.props.children)
    })
  }
  walk(tree)
  return rows
}
const volumePopover = (tree: ReactNode): ReactElement<ElementProps> => {
  const panel = Children.toArray(isValidElement<ElementProps>(tree) ? tree.props.children : undefined).find(
    (child) => isValidElement<ElementProps>(child) && child.props.className === 'chat-inline-video__volume',
  )
  if (!isValidElement<ElementProps>(panel)) throw new Error('Missing local volume popover')
  return panel
}
const media = (src: string, play = vi.fn(async () => undefined)): HTMLVideoElement =>
  ({
    getAttribute: (name: string) => (name === 'src' ? src : null),
    pause: vi.fn(),
    play,
    paused: true,
    videoWidth: 1920,
    videoHeight: 1080,
    duration: 5,
    currentTime: 0,
    volume: 1,
    muted: false,
    // This Node-only lifecycle stub covers exactly the members read by the
    // component. Actual decoding, gestures and playback have separate Electron tests.
  }) satisfies Pick<
    HTMLVideoElement,
    | 'getAttribute'
    | 'pause'
    | 'play'
    | 'paused'
    | 'videoWidth'
    | 'videoHeight'
    | 'duration'
    | 'currentTime'
    | 'volume'
    | 'muted'
  > as unknown as HTMLVideoElement
const render = (src: string, video: HTMLVideoElement, overrides: Partial<InlineChatVideoPlayerProps> = {}) => {
  hooks.cursor = 0
  const props: InlineChatVideoPlayerProps = {
    taskId: 'unchanged-task-id',
    src,
    language: 'en',
    onOpenPreview: vi.fn(),
    ...overrides,
  }
  const tree = InlineChatVideoPlayer(props)
  const ref = find(tree, 'video').props.ref
  if (!ref) throw new Error('Missing media ref')
  ref.current = video
  for (const effect of hooks.pending.splice(0)) effect()
  return tree
}

describe('inline video Main-resource lifecycle logic', () => {
  beforeEach(() => {
    hooks.cursor = 0
    hooks.slots.length = 0
    hooks.pending.length = 0
    hooks.notify.mockClear()
    hooks.unsubscribe.mockClear()
    vi.stubGlobal('window', { dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(0)
        return 1
      }),
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })
  afterEach(() => {
    for (const slot of hooks.slots) {
      if (slot && typeof slot === 'object' && 'cleanup' in slot) (slot as EffectSlot).cleanup?.()
    }
    vi.unstubAllGlobals()
  })

  it('keeps play, time, preview and volume in the first row, with only progress in the second', () => {
    const src = 'hoodmagic-media://artifact/unchanged-task-id'
    const video = media(src)
    const tree = render(src, video, { dimensions: { width: 720, height: 1280 } })
    const rows = controlRows(tree)
    expect(rows).toHaveLength(2)
    const transport = Children.toArray(rows[0]?.props.children).filter(isValidElement<ElementProps>)
    expect(transport.map((child) => child.type)).toEqual(['button', 'span', 'button', 'button'])
    expect(transport.filter((child) => child.type === 'button').map((child) => child.props['aria-label'])).toEqual([
      'Play video',
      'Open preview',
      'Video volume',
    ])
    expect(transport[1]?.props.title).toBe('0:00 / --:--')
    const progress = Children.toArray(rows[1]?.props.children).filter(isValidElement<ElementProps>)
    expect(progress).toHaveLength(1)
    expect(progress[0]?.type).toBe('input')
    expect(progress[0]?.props['aria-label']).toBe('Video playback position')
    expect(tree.props['data-detached-controls']).toBe(false)
  })

  it('keeps seeking and local volume/mute usable without adding a row, and closes volume before preview', () => {
    const src = 'hoodmagic-media://artifact/unchanged-task-id'
    const video = media(src)
    const onOpenPreview = vi.fn()
    const options = { dimensions: { width: 720, height: 1280 }, onOpenPreview }
    let tree = render(src, video, options)
    find(tree, 'video').props.onLoadedMetadata?.({ currentTarget: video })
    tree = render(src, video, options)
    const progress = find(tree, 'input', 'Video playback position')
    expect(progress.props.disabled).toBe(false)
    progress.props.onChange?.({ currentTarget: { value: '3.25' } })
    expect(video.currentTime).toBe(3.25)

    find(tree, 'button', 'Video volume').props.onClick?.()
    tree = render(src, video, options)
    expect(find(tree, 'button', 'Video volume').props['aria-expanded']).toBe(true)
    const panel = volumePopover(tree)
    find(panel, 'input', 'Video volume').props.onChange?.({ currentTarget: { value: '0.35' } })
    expect(video.volume).toBe(0.35)
    expect(video.muted).toBe(false)
    find(tree, 'video').props.onVolumeChange?.({ currentTarget: video })
    tree = render(src, video, options)
    expect(find(volumePopover(tree), 'input', 'Video volume').props.value).toBe(0.35)
    find(volumePopover(tree), 'button', 'Mute video').props.onClick?.()
    expect(video.muted).toBe(true)
    find(tree, 'video').props.onVolumeChange?.({ currentTarget: video })
    tree = render(src, video, options)
    expect(find(volumePopover(tree), 'button', 'Unmute video')).toBeDefined()
    expect(controlRows(tree)).toHaveLength(2)
    expect(find(controlRows(tree)[0], 'button', 'Video volume')).toBeDefined()
    expect(Children.toArray(controlRows(tree)[1]?.props.children)).toHaveLength(1)

    volumePopover(tree).props.onClose?.()
    tree = render(src, video, options)
    expect(find(tree, 'button', 'Video volume').props['aria-expanded']).toBe(false)
    find(tree, 'button', 'Video volume').props.onClick?.()
    tree = render(src, video, options)
    find(tree, 'button', 'Open preview').props.onClick?.()
    tree = render(src, video, options)
    expect(find(tree, 'button', 'Video volume').props['aria-expanded']).toBe(false)
    expect(() => volumePopover(tree)).toThrow('Missing local volume popover')
    expect(video.pause).toHaveBeenCalled()
    expect(onOpenPreview).toHaveBeenCalledOnce()
  })

  it('clears failed playback only when Main supplies a new resource URL, keeping task/player identity stable', () => {
    const original = 'hoodmagic-media://artifact/unchanged-task-id'
    const recovered = `${original}?recovery=550e8400-e29b-41d4-a716-446655440000`
    const oldVideo = media(original)
    const oldTree = render(original, oldVideo)
    oldVideo.volume = 0.4
    oldVideo.muted = true
    find(oldTree, 'video').props.onVolumeChange?.({ currentTarget: oldVideo })
    find(oldTree, 'video').props.onError?.({ currentTarget: oldVideo })
    expect(find(render(original, oldVideo), 'button', 'Play video').props.disabled).toBe(true)
    const newVideo = media(recovered)
    render(recovered, newVideo)
    const newTree = render(recovered, newVideo)
    expect(find(newTree, 'button', 'Play video').props.disabled).toBe(false)
    expect(find(newTree, 'video').key).toBe(recovered)
    expect(newVideo.volume).toBe(0.4)
    expect(newVideo.muted).toBe(true)
    expect(newTree.props['data-player-id']).toBe(oldTree.props['data-player-id'])
    expect(hooks.unsubscribe).toHaveBeenCalledOnce()
  })

  it('ignores an old native error/play/metadata event and late play rejection after resource replacement', async () => {
    const original = 'hoodmagic-media://artifact/unchanged-task-id'
    const recovered = `${original}?recovery=550e8400-e29b-41d4-a716-446655440000`
    let rejectPlay: (error: Error) => void = () => undefined
    const pending = new Promise<void>((_resolve, reject) => {
      rejectPlay = reject
    })
    const oldVideo = media(
      original,
      vi.fn(() => pending),
    )
    const oldTree = render(original, oldVideo)
    const oldHandlers = find(oldTree, 'video').props
    find(oldTree, 'button', 'Play video').props.onClick?.()
    const newVideo = media(recovered)
    render(recovered, newVideo)
    const newTree = render(recovered, newVideo)
    find(newTree, 'video').props.onLoadedMetadata?.({ currentTarget: newVideo })
    const notices = hooks.notify.mock.calls.length
    oldHandlers.onError?.({ currentTarget: oldVideo })
    oldHandlers.onPlay?.({ currentTarget: oldVideo })
    oldHandlers.onLoadedMetadata?.({ currentTarget: oldVideo })
    rejectPlay(new Error('Retired resource rejected play'))
    await Promise.resolve()
    await Promise.resolve()
    const after = render(recovered, newVideo)
    expect(find(after, 'button', 'Play video').props.disabled).toBe(false)
    expect(hooks.notify).toHaveBeenCalledTimes(notices)
  })
})
