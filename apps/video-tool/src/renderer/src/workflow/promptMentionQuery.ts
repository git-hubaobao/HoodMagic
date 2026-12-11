import { encodeWorkflowAssetMention } from '@hoodmagic/video-core'

export type PromptMentionQuery = Readonly<{
  start: number
  end: number
  text: string
}>

/** Native selections may belong to an older controlled render or an IME draft. */
export const isPromptMentionSelectionCurrent = (
  serializedValue: string,
  selection: Readonly<{ start: number; end: number }>,
): boolean =>
  Number.isInteger(selection.start) &&
  Number.isInteger(selection.end) &&
  selection.start >= 0 &&
  selection.end >= selection.start &&
  selection.end <= serializedValue.length

type PromptMentionSearchCandidate = Readonly<{
  assetId: string
  name: string
}>

export const compareBinary = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

export const comparePromptMentionCandidates = <T extends PromptMentionSearchCandidate>(left: T, right: T): number =>
  compareBinary(left.name, right.name) || compareBinary(left.assetId, right.assetId)

export const findPromptMentionQuery = (
  serializedValue: string,
  caretOffset: number,
): PromptMentionQuery | undefined => {
  if (!Number.isInteger(caretOffset) || caretOffset < 0 || caretOffset > serializedValue.length) {
    throw new RangeError('Prompt caret offset is outside the serialized value.')
  }

  const beforeCaret = serializedValue.slice(0, caretOffset)
  const match = /@([^@\s{}]*)$/u.exec(beforeCaret)
  if (!match) return undefined

  return {
    start: caretOffset - match[0].length,
    end: caretOffset,
    text: match[1] ?? '',
  }
}

export const insertPromptMention = (
  serializedValue: string,
  query: PromptMentionQuery,
  assetId: string,
): { value: string; caretOffset: number } => {
  if (
    !Number.isInteger(query.start) ||
    !Number.isInteger(query.end) ||
    query.start < 0 ||
    query.end < query.start ||
    query.end > serializedValue.length ||
    serializedValue.slice(query.start, query.end) !== `@${query.text}`
  ) {
    throw new Error('Prompt mention query no longer matches the serialized value.')
  }

  const marker = encodeWorkflowAssetMention(assetId)
  return {
    value: `${serializedValue.slice(0, query.start)}${marker}${serializedValue.slice(query.end)}`,
    caretOffset: query.start + marker.length,
  }
}

export const queryPromptMentionCandidates = <T extends PromptMentionSearchCandidate>(
  candidates: readonly T[],
  query: string,
): T[] => {
  const normalizedQuery = query.toLowerCase()
  return candidates
    .filter(
      (candidate) =>
        candidate.name.toLowerCase().includes(normalizedQuery) ||
        candidate.assetId.toLowerCase().includes(normalizedQuery),
    )
    .sort(comparePromptMentionCandidates)
}
