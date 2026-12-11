export interface ContractDecodeIssue {
  path: string
  expected: string
}

export class ContractDecodeError extends Error {
  readonly code = 'hoodmagic_contract_decode_failed'
  readonly issues: readonly ContractDecodeIssue[]

  constructor(issue: ContractDecodeIssue) {
    super(`HoodMagic contract decode failed at ${issue.path}: expected ${issue.expected}.`)
    this.name = 'ContractDecodeError'
    this.issues = [issue]
  }
}

export const failContractDecode = (path: string, expected: string): never => {
  throw new ContractDecodeError({ path, expected })
}

export const decodeRecord = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return failContractDecode(path, 'object')
  }
  return value as Record<string, unknown>
}

export const optionalRecord = (value: unknown): Record<string, unknown> | undefined => {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

export const decodeString = (value: unknown, path: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    return failContractDecode(path, 'non-empty string')
  }
  return value
}

export const optionalString = (value: unknown, path: string): string | undefined => {
  return value === undefined || value === null ? undefined : decodeString(value, path)
}

export const decodeNumber = (value: unknown, path: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return failContractDecode(path, 'finite number')
  }
  return value
}

export const optionalNumber = (value: unknown, path: string): number | undefined => {
  return value === undefined || value === null ? undefined : decodeNumber(value, path)
}

export const decodeBoolean = (value: unknown, path: string): boolean => {
  if (typeof value !== 'boolean') {
    return failContractDecode(path, 'boolean')
  }
  return value
}

export const optionalBoolean = (value: unknown, path: string): boolean | undefined => {
  return value === undefined || value === null ? undefined : decodeBoolean(value, path)
}

export const decodeArray = (value: unknown, path: string): unknown[] => {
  if (!Array.isArray(value)) {
    return failContractDecode(path, 'array')
  }
  return value
}

export const decodeSuccessEnvelope = (value: unknown): Record<string, unknown> => {
  const root = decodeRecord(value, '$')
  if (root.code !== 'success') {
    return failContractDecode('code', 'literal "success"')
  }
  return root
}
