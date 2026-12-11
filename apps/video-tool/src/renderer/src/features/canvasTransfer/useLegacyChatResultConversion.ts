import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { ActionMenuItem } from '../../components/ActionMenu'
import { legacyCanvasConversionCopy } from '../../i18n/features/legacyCanvasConversion'
import { useImportedCanvasResults } from '../projects/ImportedCanvasResultsContext'
import {
  emptyLegacyConversionNode,
  isLegacyConversionNode,
  type LegacyConversionState,
  legacyConversionVerificationKey,
} from './LegacyChatResultConversionController'

const emptyState: LegacyConversionState = Object.freeze({ nodes: {}, pending: undefined, activeNodeId: undefined })
const noopSubscribe = () => () => {}

/** The nearest node provider supplies identity; no getVideoToolApi/current-project fallback. */
export function useLegacyChatResultConversion(nodeId: string | undefined, disabled = false) {
  const context = useImportedCanvasResults(),
    controller = context?.legacyConversion
  const getSnapshot = useCallback(() => controller?.snapshot() ?? emptyState, [controller])
  const state = useSyncExternalStore(controller?.subscribe ?? noopSubscribe, getSnapshot, getSnapshot)
  const node = nodeId ? context?.workflow.nodes.find((item) => item.id === nodeId) : undefined
  const verificationKey = nodeId && context ? legacyConversionVerificationKey(context.workflow, nodeId) : ''
  const enabled = isLegacyConversionNode(node)
  useEffect(() => {
    if (controller && nodeId && enabled) void controller.verifySource(nodeId, verificationKey)
  }, [controller, nodeId, enabled, verificationKey])
  const current = nodeId ? (state.nodes[nodeId] ?? emptyLegacyConversionNode) : emptyLegacyConversionNode
  const pending = Boolean(nodeId && state.pending?.nodeId === nodeId)
  const busy = current.status === 'preparing' || current.status === 'submitting' || current.status === 'recovering'
  const blocked = Boolean(state.activeNodeId || (state.pending && !pending))
  const c = legacyCanvasConversionCopy(context?.language ?? 'zh')
  const live = useRef({ controller, nodeId, disabled, busy, blocked, enabled, pending, verificationKey })
  live.current = { controller, nodeId, disabled, busy, blocked, enabled, pending, verificationKey }
  const activate = () => {
    const current = live.current
    if (
      !current.controller ||
      !current.nodeId ||
      current.controller !== controller ||
      current.nodeId !== nodeId ||
      current.verificationKey !== verificationKey ||
      current.disabled ||
      current.busy ||
      current.blocked ||
      !current.enabled
    )
      return
    if (current.pending) void current.controller.recover(current.nodeId)
    else void current.controller.submit(current.nodeId)
  }
  const menuItem: ActionMenuItem | undefined =
    !controller || !nodeId || !enabled || current.status === 'published'
      ? undefined
      : pending
        ? {
            id: 'recover-legacy-chat-conversion',
            label: current.error?.retryable === false ? c.check : c.recover,
            disabled: disabled || busy || blocked,
            onSelect: activate,
          }
        : current.sourceStatus === 'verified' && current.source && current.verificationKey === verificationKey
          ? {
              id: 'convert-legacy-chat-result',
              label: busy ? c.converting : c.convert,
              disabled: disabled || busy || blocked,
              onSelect: activate,
            }
          : undefined
  return { current, pending, busy, blocked, menuItem, activate, language: context?.language ?? 'zh', copy: c }
}
