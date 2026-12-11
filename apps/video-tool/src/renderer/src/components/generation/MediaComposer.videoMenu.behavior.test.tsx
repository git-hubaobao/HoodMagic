import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SelectMenu, type SelectMenuProps } from '../SelectMenu'
import { ComposerSelect } from './MediaComposer'

const hooks = vi.hoisted(() => ({ cursor: 0, states: [] as unknown[] }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useId: () => 'video-choice-list',
    useRef: <T,>(value: T) => ({ current: value }),
    useEffect: () => undefined,
    useState: <T,>(value: T) => {
      const index = hooks.cursor++
      if (!(index in hooks.states)) hooks.states[index] = value
      return [
        hooks.states[index] as T,
        (next: T) => {
          hooks.states[index] = next
        },
      ]
    },
  }
})

type ButtonProps = {
  children?: ReactNode
  role?: string
  'data-value'?: string
  'aria-selected'?: boolean
  'aria-disabled'?: boolean
  disabled?: boolean
  onClick?: () => void
  onKeyDown?: (event: {
    key: string
    nativeEvent: { isComposing: boolean; keyCode: number }
    stopPropagation(): void
  }) => void
}

const find = (tree: ReactNode, predicate: (node: ReactElement<ButtonProps>) => boolean): ReactElement<ButtonProps> => {
  let found: ReactElement<ButtonProps> | undefined
  const walk = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (!isValidElement<ButtonProps>(child)) return
      if (predicate(child)) found ??= child
      if (!found) walk(child.props.children)
    })
  }
  walk(tree)
  if (!found) throw new Error('Expected video choice control was not rendered')
  return found
}

const renderMenu = (props: SelectMenuProps) => {
  hooks.cursor = 0
  return SelectMenu(props)
}
const option = (tree: ReactNode, value: string) =>
  find(tree, (node) => node.type === 'button' && node.props.role === 'option' && node.props['data-value'] === value)

describe('video choices use the shared persistent selection contract', () => {
  beforeEach(() => {
    hooks.states.length = 0
    hooks.cursor = 0
  })

  it('keeps the list open across controlled selections and changing the model presentation', () => {
    let value = 'edit'
    const onChange = vi.fn((next: string) => {
      value = next
    })
    const adapter = (model = false) =>
      ComposerSelect({
        model,
        choice: {
          value,
          label: 'Video operation',
          options: [
            { value: 'edit', label: 'Edit video', group: 'Video operations' },
            { value: 'extend', label: 'Extend video', group: 'Video operations' },
          ],
          onChange,
        },
      }) as ReactElement<SelectMenuProps>
    let tree = renderMenu(adapter().props)
    find(tree, (node) => node.type === 'button' && !node.props.role).props.onClick?.()
    tree = renderMenu(adapter().props)
    option(tree, 'extend').props.onClick?.()
    tree = renderMenu(adapter().props)
    expect(option(tree, 'extend').props['aria-selected']).toBe(true)
    expect(onChange).toHaveBeenCalledExactlyOnceWith('extend')
    option(tree, 'edit').props.onClick?.()
    tree = renderMenu(adapter(true).props)
    expect(option(tree, 'edit').props['aria-selected']).toBe(true)
    expect(onChange.mock.calls).toEqual([['extend'], ['edit']])
    expect(find(tree, (node) => node.props.role === 'listbox')).toBeDefined()
    find(tree, (node) => node.props.role === 'presentation').props.onKeyDown?.({
      key: 'Tab',
      nativeEvent: { isComposing: false, keyCode: 9 },
      stopPropagation: vi.fn(),
    })
    tree = renderMenu(adapter(true).props)
    expect(() => option(tree, 'edit')).toThrow('Expected video choice control')
    expect(value).toBe('edit')
  })

  it('does not select a disabled choice or close the list', () => {
    const onChange = vi.fn()
    const props = (
      ComposerSelect({
        choice: {
          value: 'edit',
          label: 'Video operation',
          options: [
            { value: 'edit', label: 'Edit video' },
            { value: 'later', label: 'Not available', disabled: true, disabledReason: 'Not integrated yet' },
          ],
          onChange,
        },
      }) as ReactElement<SelectMenuProps>
    ).props
    let tree = renderMenu(props)
    find(tree, (node) => node.type === 'button' && !node.props.role).props.onClick?.()
    tree = renderMenu(props)
    const disabled = option(tree, 'later')
    expect(disabled.props.disabled).toBe(true)
    expect(disabled.props['aria-disabled']).toBe(true)
    disabled.props.onClick?.()
    tree = renderMenu(props)
    expect(option(tree, 'edit').props['aria-selected']).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })
})
