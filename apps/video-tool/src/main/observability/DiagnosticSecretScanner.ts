export type DiagnosticPrivacyFindingKind = 'secret' | 'authorization_header' | 'full_url' | 'prompt' | 'media'

export type DiagnosticPrivacyFinding = Readonly<{
  kind: DiagnosticPrivacyFindingKind
  line: number
}>

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bLTAI[A-Za-z0-9]{12,}\b/u,
  /\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/u,
  /\b(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|password|secret|signature|credential)\s*[:=]\s*(?!\[REDACTED)[^\s,;"']+/iu,
  /"(?:api.?key|access.?token|refresh.?token|password|secret|signature|credential)"\s*:\s*"(?!\[REDACTED)[^"]+"/iu,
] as const

const AUTHORIZATION_PATTERN =
  /(?:\bAuthorization\s*[:=]\s*|"(?:authorization|proxy-authorization|cookie|set-cookie)"\s*:\s*")(?!\[REDACTED)(?:Bearer|Basic)?\s*[A-Za-z0-9._~+/=-]+/iu
const FULL_URL_PATTERN = /https?:\/\/[^\s"'<>]+/iu
const PROMPT_PATTERN = /"(?:prompt|negativePrompt|systemPrompt|userPrompt)"\s*:\s*"(?!\[EXCLUDED)[^"]+"/iu
const MEDIA_PATTERN = /data:(?:image|video|audio)\/[a-zA-Z0-9.+-]+[;,]/iu

export const scanDiagnosticText = (
  text: string,
  options: Readonly<{ allowPromptContent?: boolean; allowMediaContent?: boolean }> = {},
): readonly DiagnosticPrivacyFinding[] => {
  const findings: DiagnosticPrivacyFinding[] = []
  for (const [index, line] of text.split(/\r?\n/u).entries()) {
    const lineNumber = index + 1
    if (SECRET_PATTERNS.some((pattern) => pattern.test(line))) findings.push({ kind: 'secret', line: lineNumber })
    if (AUTHORIZATION_PATTERN.test(line)) findings.push({ kind: 'authorization_header', line: lineNumber })
    if (FULL_URL_PATTERN.test(line)) findings.push({ kind: 'full_url', line: lineNumber })
    if (!options.allowPromptContent && PROMPT_PATTERN.test(line)) findings.push({ kind: 'prompt', line: lineNumber })
    if (!options.allowMediaContent && MEDIA_PATTERN.test(line)) findings.push({ kind: 'media', line: lineNumber })
  }
  return findings
}
