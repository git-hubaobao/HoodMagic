/** Local receipts only: never a remote session, URL, token or model name. */
export type KlingEditSessionSettings = Readonly<{
  receiptId: string
  selectionRevision: number
  editMode: 'addition' | 'swap' | 'removal'
  quality: 'std' | 'pro'
  negativePrompt?: string
}>
export const parseKlingEditSessionSettings = (value: unknown): KlingEditSessionSettings => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid edit session settings.')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(k => !['receiptId','selectionRevision','editMode','quality','negativePrompt'].includes(k)) ||
      typeof v.receiptId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(v.receiptId) ||
      !Number.isSafeInteger(v.selectionRevision) || Number(v.selectionRevision) < 0 ||
      !['addition','swap','removal'].includes(String(v.editMode)) || !['std','pro'].includes(String(v.quality)) ||
      (v.negativePrompt !== undefined && (typeof v.negativePrompt !== 'string' || v.negativePrompt.length > 2500)))
    throw new TypeError('Invalid edit session settings.')
  return structuredClone(v) as KlingEditSessionSettings
}
