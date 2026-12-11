import { Children, isValidElement, type ReactNode } from 'react'
import { SelectMenu, type SelectMenuOption } from './SelectMenu'

type ValueChange = Readonly<{ target: Readonly<{ value: string }>; currentTarget: Readonly<{ value: string }> }>
type FormSelectProps = Readonly<{
  children: ReactNode
  value: string | number | undefined
  onChange: (event: ValueChange) => void
  disabled?: boolean
  id?: string
  title?: string
  className?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'data-disabled-reason'?: string | undefined
}>

function textOf(node: ReactNode): string {
  return Children.toArray(node).map((child) => isValidElement<{ children?: ReactNode }>(child)
    ? textOf(child.props.children) : typeof child === 'string' || typeof child === 'number' ? String(child) : '').join('')
}

/** Adapts existing form values to the shared selection surface without changing business callbacks. */
export function FormSelect({ children, value, onChange, disabled, id, title, className, ...aria }: FormSelectProps) {
  const options: SelectMenuOption[] = []
  const collect = (nodes: ReactNode, groupDisabled = false): void => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean; label?: string }>(child)) return
      if (child.type === 'option') {
        const label = child.props.label ?? textOf(child.props.children)
        options.push({ value: String(child.props.value ?? label), label, disabled: groupDisabled || child.props.disabled })
      } else collect(child.props.children, groupDisabled || Boolean(child.props.disabled))
    })
  }
  collect(children)
  return <div className="form-select" data-disabled-reason={aria['data-disabled-reason']}><SelectMenu value={String(value ?? '')} options={options} onChange={(next) => onChange({ target: { value: next }, currentTarget: { value: next } })}
    disabled={disabled} id={id} title={title} className={className}
    ariaLabel={aria['aria-label']} ariaDescribedBy={aria['aria-describedby']} /></div>
}
