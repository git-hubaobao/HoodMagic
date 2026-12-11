export * from '../../../../shared/workbench/directorEdits'
/** Text fields keep their own keyboard editing; scene shortcuts are canvas-only. */
export function directorTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]')
}
