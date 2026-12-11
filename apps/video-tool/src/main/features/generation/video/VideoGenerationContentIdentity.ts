const SHA256_CONTENT_IDENTITY = /^sha256:([a-f0-9]{64})$/u

/** A media input must name verified bytes, never a mutable URL or legacy locator. */
export const videoContentIdentitySha256 = (value: unknown): string | undefined =>
  typeof value === 'string' ? SHA256_CONTENT_IDENTITY.exec(value)?.[1] : undefined

export const isCanonicalVideoContentIdentity = (value: unknown): value is string =>
  videoContentIdentitySha256(value) !== undefined
