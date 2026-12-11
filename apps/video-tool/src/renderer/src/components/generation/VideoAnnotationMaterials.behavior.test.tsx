import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoAnnotationMaterials } from './VideoAnnotationMaterials'

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[] }))
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useImperativeHandle: (ref: { current: unknown }, create: () => unknown) => {
      if (ref) ref.current = create()
    },
    useRef: (value: unknown) => {
      const index = hooks.cursor++
      hooks.slots[index] ??= { current: value }
      return hooks.slots[index]
    },
    useState: (value: unknown) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = value
      return [
        hooks.slots[index],
        (next: unknown) => {
          hooks.slots[index] =
            typeof next === 'function' ? (next as (value: unknown) => unknown)(hooks.slots[index]) : next
        },
      ]
    },
  }
})

type Control = {
  children?: ReactNode
  onClick?: () => void
  'aria-label'?: string
  className?: string
  contentEditable?: boolean | string
}
function elements(tree: ReactNode) {
  const result: ReactElement<Control>[] = []
  const walk = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Control>(child)) return
      result.push(child)
      walk(child.props.children)
    })
  walk(tree)
  return result
}
const controls = (tree: ReactNode) => elements(tree).filter((element) => element.type === 'button')
const initial = [
  {
    entryId: 'stable-a',
    frameId: 'frame-a',
    timestamp: 0,
    description: '用户说明',
    imageAssetId: 'a',
    previewUrl: 'a',
  },
]

describe('external annotation actions share the prompt history', () => {
  beforeEach(() => {
    hooks.slots.length = 0
    hooks.cursor = 0
  })
  const harness = (remove: () => Promise<void>) => {
    const ref = {
      current: undefined as
        | { flush(): Promise<void>; openActions(id: string, anchor: HTMLButtonElement): void }
        | undefined,
    }
    const props = { materials: initial, chinese: true, onOpen: vi.fn(), onRemove: remove }
    const render = () => {
      hooks.cursor = 0
      return (
        VideoAnnotationMaterials as unknown as { render(input: typeof props, controller: typeof ref): ReactNode }
      ).render(props, ref)
    }
    render()
    ref.current!.openActions('stable-a', {} as HTMLButtonElement)
    const click = (label: string) =>
      controls(render())
        .find((button) => button.props.children === label)
        ?.props.onClick?.()
    return { render, click, ref, props }
  }
  it('renders no independent text source, placeholder block or undo button', () => {
    const h = harness(vi.fn(async () => {}))
    expect(elements(h.render()).some((element) => element.props.contentEditable)).toBe(false)
    expect(controls(h.render()).some((button) => button.props.children === '撤销删除')).toBe(false)
    h.click('移除标注图片')
  })
  it('keeps flush blocked after an action failure and retries exactly once', async () => {
    let failure = true
    const remove = vi.fn(async () => {
      if (failure) throw Error('target revision conflict')
    })
    const h = harness(remove)
    h.click('移除标注图片')
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce())
    await new Promise((resolve) => setTimeout(resolve, 0))
    await expect(h.ref.current?.flush()).rejects.toThrow('failed')
    failure = false
    h.click('重试')
    h.click('重试')
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(2))
    await expect(h.ref.current?.flush()).resolves.toBeUndefined()
  })
  it('awaits a pending removal before allowing submission and never edits a legacy description', async () => {
    let release!: () => void
    const remove = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const h = harness(remove)
    h.click('移除标注图片')
    let flushed = false
    const pending = h.ref.current!.flush().then(() => {
      flushed = true
    })
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce())
    expect(flushed).toBe(false)
    release()
    await pending
    expect(flushed).toBe(true)
    expect(initial[0]?.description).toBe('用户说明')
  })
})
