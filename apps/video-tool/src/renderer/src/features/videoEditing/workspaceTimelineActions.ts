// Referenced OpenCut Classic cf5e79e919144200294fb9fed22a222592a0aeea,
// apps/web/src/actions/definitions.ts. HoodMagic bindings and commands are local.
export type TimelineActionContext = Readonly<{
  disabled: boolean
  canSplit: boolean
  canDelete: boolean
  canCopy: boolean
  canPaste: boolean
  onSplit(): void
  onDelete(ripple: boolean): void
  onCopy(): void
  onPaste(): void
}>

type TimelineKeyEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing' | 'keyCode' | 'defaultPrevented'>
type Shortcut = { key: string; shift?: boolean; control?: boolean; label: string }
type Definition = {
  label: { en: string; zh: string }
  shortcut: Shortcut
  enabled(context: TimelineActionContext): boolean
  execute(context: TimelineActionContext): void
}

export const timelineActions = {
  split: {
    label: { en: 'Split at playhead', zh: '在播放头处分割' }, shortcut: { key: 's', label: 'S' },
    enabled: state => !state.disabled && state.canSplit, execute: state => state.onSplit(),
  },
  delete: {
    label: { en: 'Delete, leave gap', zh: '删除留空' }, shortcut: { key: 'delete', label: 'Del' },
    enabled: state => !state.disabled && state.canDelete, execute: state => state.onDelete(false),
  },
  rippleDelete: {
    label: { en: 'Ripple delete', zh: '波纹删除' }, shortcut: { key: 'delete', shift: true, label: 'Shift+Del' },
    enabled: state => !state.disabled && state.canDelete, execute: state => state.onDelete(true),
  },
  copy: {
    label: { en: 'Copy', zh: '复制' }, shortcut: { key: 'c', control: true, label: 'Ctrl+C' },
    enabled: state => state.canCopy, execute: state => state.onCopy(),
  },
  paste: {
    label: { en: 'Paste at playhead', zh: '粘贴到播放头' }, shortcut: { key: 'v', control: true, label: 'Ctrl+V' },
    enabled: state => !state.disabled && state.canPaste, execute: state => state.onPaste(),
  },
} satisfies Record<string, Definition>

export type TimelineActionId = keyof typeof timelineActions
const actionIds = Object.keys(timelineActions) as TimelineActionId[]

/** Parent still owns focus scope, text selection and the rest of the editor's shortcuts. */
export function timelineActionForKey(event: TimelineKeyEvent): TimelineActionId | undefined {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return
  return actionIds.find(id => {
    const shortcut: Shortcut = timelineActions[id].shortcut
    return event.key.toLowerCase() === shortcut.key && event.shiftKey === Boolean(shortcut.shift) &&
      (event.ctrlKey || event.metaKey) === Boolean(shortcut.control)
  })
}

/** The same eligibility and command are used by the toolbar and editor shortcuts. */
export function runTimelineAction(id: TimelineActionId, context: TimelineActionContext): boolean {
  const action = timelineActions[id]
  if (!action.enabled(context)) return false
  action.execute(context)
  return true
}
