export const booleanCapability = (values: Readonly<Record<string, unknown>>, key: string): boolean =>
  values[key] === true

export const positiveIntegerCapability = (
  values: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number,
): number => {
  const value = values[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

export const stringArrayCapability = (values: Readonly<Record<string, unknown>>, key: string): readonly string[] => {
  const value = values[key]
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : []
}
