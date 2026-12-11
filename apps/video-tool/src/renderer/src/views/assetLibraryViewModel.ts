import type { InterfaceLanguage } from '@hoodmagic/storage'

import { formatMessage, formatNumber } from '../i18n'

export const compareCodePointStrings = (left: string, right: string): number => {
  const leftCodePoints = Array.from(left, (character) => character.codePointAt(0) ?? 0)
  const rightCodePoints = Array.from(right, (character) => character.codePointAt(0) ?? 0)
  const sharedLength = Math.min(leftCodePoints.length, rightCodePoints.length)

  for (let index = 0; index < sharedLength; index += 1) {
    const difference = (leftCodePoints[index] ?? 0) - (rightCodePoints[index] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }

  return leftCodePoints.length - rightCodePoints.length
}

export const assetDecodeWarning = (
  rejectedCount: number,
  language: InterfaceLanguage,
  template: string,
): string | undefined =>
  rejectedCount > 0 ? formatMessage(template, { count: formatNumber(rejectedCount, language) }) : undefined
