// Older discovery records sometimes appended the text protocol to the name.
// Keep the original string for editing and for distinguishing protocol variants.
export function modelName(label: string) {
  return label.replace(/ · (Chat Completions|Responses|Anthropic Messages|DashScope)$/u, '') || label
}

export function modelMenuLabels<T extends {label: string; providerLabel: string}>(models: readonly T[]) {
  const seen = new Set<string>(), duplicates = new Set<string>()
  for (const model of models) {
    const name = modelName(model.label)
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  return (model: T) => {
    const label = modelName(model.label)
    if (!duplicates.has(label)) return { label }
    const protocol = model.label.slice(label.length)
    return { label, group: model.providerLabel + protocol }
  }
}
