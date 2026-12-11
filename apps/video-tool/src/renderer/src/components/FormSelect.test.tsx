import { describe, expect, it, vi } from 'vitest'
import { FormSelect } from './FormSelect'

describe('FormSelect business value compatibility', () => {
  it('retains numeric, empty, disabled and duplicate-label identities without substituting missing values', () => {
    const onChange = vi.fn()
    const tree = FormSelect({ value: 'historic-missing', onChange, children: <>
      <option value="">Root</option>
      <option value={24}>24 fps</option>
      <option value="model-a">Same model</option>
      <option value="model-b" disabled>Same model</option>
    </> })
    const selection = tree.props.children
    expect(selection.props.value).toBe('historic-missing')
    expect(selection.props.options).toEqual([
      { value: '', label: 'Root', disabled: undefined },
      { value: '24', label: '24 fps', disabled: undefined },
      { value: 'model-a', label: 'Same model', disabled: undefined },
      { value: 'model-b', label: 'Same model', disabled: true },
    ])
    expect(onChange).not.toHaveBeenCalled()
    selection.props.onChange('24')
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ target: { value: '24' }, currentTarget: { value: '24' } })
  })

  it('preserves composite folder labels, unavailable groups and accessible reasons', () => {
    const tree = FormSelect({ value: 'nested', disabled: true, 'aria-label': 'Folder', 'data-disabled-reason': 'Loading', onChange: vi.fn(), children: <optgroup disabled label="Archived"><option value="nested">{'　'.repeat(2)}Folder · {2}</option></optgroup> })
    expect(tree.props['data-disabled-reason']).toBe('Loading')
    expect(tree.props.children.props.ariaLabel).toBe('Folder')
    expect(tree.props.children.props.disabled).toBe(true)
    expect(tree.props.children.props.options).toEqual([{ value: 'nested', label: '　　Folder · 2', disabled: true }])
  })
})
