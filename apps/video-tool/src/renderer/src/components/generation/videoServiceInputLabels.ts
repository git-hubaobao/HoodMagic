export type VideoServiceInputLabel = Readonly<{ kind: 'image' | 'video' | 'audio'; label: string }>
/** Presentation follows frozen input order; never manufactures provider URLs or resource IDs. */
export const videoServiceInputLabels = (
  inputs: readonly Readonly<{ kind: string; label: string }>[],
): readonly VideoServiceInputLabel[] =>
  inputs.flatMap((input) => {
    const kind = input.kind.toLowerCase()
    return kind === 'image' || kind === 'video' || kind === 'audio' ? [{ kind, label: input.label }] : []
  })
