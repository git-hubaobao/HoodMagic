import type { InterfaceLanguage } from '@hoodmagic/storage'
import type {
  ChatResultCanvasReceipt,
  ChatResultCanvasTargetOption,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { canvasTransferCopy } from '../../i18n/features/canvasTransfer'

/** Display-only labels, in Main's list order. Identity always remains the option's workspaceItemId. */
export function canvasTransferTargetLabels(
  targets: readonly ChatResultCanvasTargetOption[],
  language: InterfaceLanguage,
): ReadonlyMap<string, string> {
  const copy = canvasTransferCopy(language)
  const titleCounts = new Map<string, number>()
  for (const target of targets) titleCounts.set(target.title, (titleCounts.get(target.title) ?? 0) + 1)
  const baseLabels = targets.map((target) => {
    const folder = target.folderTitle?.trim()
    const context = folder || ((titleCounts.get(target.title) ?? 0) > 1 ? copy.rootFolder : '')
    return `${target.title}${context ? ` · ${context}` : ''}`
  })
  const labelCounts = new Map<string, number>()
  for (const label of baseLabels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  const occurrences = new Map<string, number>()
  return new Map(targets.map((target, index) => {
    const label = baseLabels[index]!
    const ordinal = (occurrences.get(label) ?? 0) + 1
    occurrences.set(label, ordinal)
    // Group by the rendered label as a real folder may itself be named "Root".
    const suffix = (labelCounts.get(label) ?? 0) > 1 ? ` · ${copy.sameName.replace('{number}', String(ordinal))}` : ''
    return [target.workspaceItemId, `${label}${suffix}`]
  }))
}

/** Keep authoritative receipt titles, adding the same display context as the picker when available. */
export function canvasTransferReceiptTargetTitle(
  receipt: ChatResultCanvasReceipt,
  targets: readonly ChatResultCanvasTargetOption[],
  language: InterfaceLanguage,
  capturedTitle?: string,
): string {
  const target = targets.find((item) => item.workspaceItemId === receipt.targetWorkspaceItemId)
  if (!target) return capturedTitle ?? receipt.targetTitle
  const currentTargets = target.title === receipt.targetTitle ? targets : targets.map((item) =>
    item.workspaceItemId === receipt.targetWorkspaceItemId ? { ...item, title: receipt.targetTitle } : item)
  return canvasTransferTargetLabels(currentTargets, language).get(receipt.targetWorkspaceItemId) ?? receipt.targetTitle
}
