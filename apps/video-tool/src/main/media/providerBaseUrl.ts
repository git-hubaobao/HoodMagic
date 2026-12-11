export class ProviderBaseUrlError extends Error {
  constructor() {
    super('Media provider Base URL is invalid.')
    this.name = 'ProviderBaseUrlError'
  }
}

const fail = (): never => {
  throw new ProviderBaseUrlError()
}

export const normalizeProviderBaseUrl = (value: unknown): string => {
  if (typeof value !== 'string') return fail()
  const raw = value.trim()
  if (!raw || raw.length > 2_048) return fail()

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail()
  }

  if (
    url.protocol !== 'https:' ||
    !url.hostname ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.href.includes('?') ||
    url.href.includes('#')
  ) {
    return fail()
  }

  return url.toString().replace(/\/+$/, '')
}
