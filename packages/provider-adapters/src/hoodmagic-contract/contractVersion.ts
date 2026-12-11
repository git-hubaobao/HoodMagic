export interface ProviderContractIdentity {
  provider: 'hoodmagic'
  contractVersion: string
  openApiSha256: string
  capturedAt: string
}

export interface ProviderDocumentationCaptureIdentity extends Omit<ProviderContractIdentity, 'openApiSha256'> {
  openApiSha256: null
  sourceDocumentSha256: Readonly<Record<string, string>>
  openApiUnavailableReason: 'http_404'
  fixtureProvenance?: string
}

export const HOODMAGIC_DOCUMENTATION_CAPTURE = {
  provider: 'hoodmagic',
  contractVersion: 'docs-2026-07-28',
  openApiSha256: null,
  capturedAt: '2026-07-28T02:51:36+08:00',
  // Historical contract identity is retained; the current source is a local decoder specification.
  fixtureProvenance: 'local-synthetic-2026-10-28',
  sourceDocumentSha256: {
    'decoder-fixture-schema.md': '7e1003a630b13e09371c71d3fd84a48a1080fac472d9a18c1672d179c7d2e74e',
  },
  openApiUnavailableReason: 'http_404',
} as const satisfies ProviderDocumentationCaptureIdentity
