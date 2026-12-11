import type { KeyboardEvent, MouseEvent } from 'react'

type WorkflowNodeKeyboardActivatorProps = Readonly<{
  label: string
  onActivate: (opener: HTMLButtonElement) => void
}>

/** Provides a real keyboard control without turning a rich React Flow card into invalid nested-button markup. */
export const WorkflowNodeKeyboardActivator = ({ label, onActivate }: WorkflowNodeKeyboardActivatorProps) => {
  const activate = (event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>): void => {
    onActivate(event.currentTarget)
  }
  return (
    <button
      aria-label={label}
      className="workflow-node-keyboard-activation nodrag nopan nowheel"
      data-focus-surface="content"
      onClick={activate}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'F2') return
        event.preventDefault()
        activate(event)
      }}
      type="button"
    />
  )
}
