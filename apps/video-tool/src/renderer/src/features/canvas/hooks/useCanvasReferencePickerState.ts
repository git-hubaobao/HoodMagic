import type { RefObject } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  clampReferencePickerPosition,
  type ReferencePickerIntent,
  type ReferencePickerPoint,
} from '../../../workflow/canvasReferencePickerModel'
import { REFERENCE_PICKER_ESTIMATED_SIZE } from '../../../workflow/canvasWorkflowLoader'

export const useCanvasReferencePickerState = (canvasElementRef: RefObject<HTMLDivElement | null>) => {
  const tokenRef = useRef(0)
  const intentRef = useRef<ReferencePickerIntent | undefined>(undefined)
  const focusTargetRef = useRef<HTMLElement | null>(null)
  const focusValidityRef = useRef<(() => boolean) | undefined>(undefined)
  const focusGenerationRef = useRef(0)
  const [intent, setIntent] = useState<ReferencePickerIntent | undefined>(undefined)
  const [position, setPosition] = useState<ReferencePickerPoint>({ x: 12, y: 12 })
  const sizeRef = useRef<Readonly<{ width: number; height: number }>>(REFERENCE_PICKER_ESTIMATED_SIZE)

  const clampToStage = useCallback(
    (
      clientPoint: ReferencePickerPoint,
      pickerSize: Readonly<{ width: number; height: number }>,
    ): ReferencePickerPoint => {
      const stageRect = canvasElementRef.current?.getBoundingClientRect()
      return stageRect
        ? clampReferencePickerPosition(clientPoint, stageRect, pickerSize, 12, {
            width: window.innerWidth,
            height: window.innerHeight,
          })
        : { x: 12, y: 12 }
    },
    [canvasElementRef],
  )

  const close = useCallback(
    (
      { restoreFocus }: Readonly<{ restoreFocus: boolean }> = {
        restoreFocus: true,
      },
    ): void => {
      const closingIntent = intentRef.current
      const closingOpener = focusTargetRef.current
      const canRestoreFocus = focusValidityRef.current
      const focusGeneration = ++focusGenerationRef.current
      tokenRef.current += 1
      intentRef.current = undefined
      focusTargetRef.current = null
      focusValidityRef.current = undefined
      setIntent(undefined)
      if (!restoreFocus || !closingIntent || typeof document === 'undefined') return
      const closingPanel = canvasElementRef.current?.querySelector('.canvas-reference-picker')
      const ownsFocus = () =>
        document.activeElement === document.body ||
        document.activeElement === closingOpener ||
        Boolean(closingPanel?.contains(document.activeElement))
      if (!ownsFocus()) return
      window.requestAnimationFrame(() => {
        if (focusGenerationRef.current !== focusGeneration || (canRestoreFocus && !canRestoreFocus()) || !ownsFocus())
          return
        // A newly opened modal owns focus even before its initial-focus RAF.
        const openerModal = closingOpener?.closest('[aria-modal="true"], dialog')
        if (
          [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some(
            (modal) =>
              modal !== openerModal && modal.getClientRects().length > 0 && !modal.closest('[hidden], [inert]'),
          )
        )
          return
        if (closingOpener?.isConnected && !closingOpener.matches(':disabled') && !closingOpener.closest('[inert]')) {
          closingOpener.focus({ preventScroll: true })
          return
        }
        canvasElementRef.current?.focus({ preventScroll: true })
      })
    },
    [canvasElementRef],
  )

  const open = useCallback(
    (nextIntent: ReferencePickerIntent, opener: HTMLElement, canRestoreFocus?: () => boolean): void => {
      focusGenerationRef.current += 1
      intentRef.current = nextIntent
      focusTargetRef.current = opener
      focusValidityRef.current = canRestoreFocus
      setPosition(clampToStage(nextIntent.clientPoint, REFERENCE_PICKER_ESTIMATED_SIZE))
      sizeRef.current = REFERENCE_PICKER_ESTIMATED_SIZE
      setIntent(nextIntent)
    },
    [clampToStage],
  )

  const measure = useCallback(
    (size: Readonly<{ width: number; height: number }>): void => {
      const currentIntent = intentRef.current
      if (!currentIntent) return
      sizeRef.current = size
      setPosition(clampToStage(currentIntent.clientPoint, size))
    },
    [clampToStage],
  )

  const getIntent = useCallback((): ReferencePickerIntent | undefined => intentRef.current, [])
  const nextToken = useCallback((): number => ++tokenRef.current, [])
  useEffect(() => {
    if (!intent) return
    const reposition = () => {
      const current = intentRef.current
      if (current) setPosition(clampToStage(current.clientPoint, sizeRef.current))
    }
    window.addEventListener('resize', reposition)
    const observer = new ResizeObserver(reposition)
    if (canvasElementRef.current) observer.observe(canvasElementRef.current)
    return () => {
      window.removeEventListener('resize', reposition)
      observer.disconnect()
    }
  }, [intent, canvasElementRef, clampToStage])

  useEffect(
    () => () => {
      focusGenerationRef.current += 1
      tokenRef.current += 1
      intentRef.current = undefined
      focusTargetRef.current = null
      focusValidityRef.current = undefined
    },
    [],
  )

  return { close, getIntent, intent, measure, nextToken, open, position }
}
