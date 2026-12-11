import { describe, expect, it } from 'vitest'
import { createDefaultVideoToolSettings, sanitizeVideoToolSettings } from './videoToolDataDefaults'

describe('independent network configuration storage migration', () => {
  it('gives old or new profiles the system mode, without guessing a proxy port', () => {
    expect(createDefaultVideoToolSettings().network).toEqual({ version: 1, mode: 'system', revision: 0 })
    const migrated = sanitizeVideoToolSettings({ appearanceTheme: 'light', interfaceLanguage: 'en' })
    expect(migrated.network).toEqual({ version: 1, mode: 'system', revision: 0 })
    expect(migrated.network).not.toHaveProperty('manualProxy')
    expect(migrated.appearanceTheme).toBe('light')
  })
  it('roundtrips safe manual configuration and credential references but drops entered secrets and unrelated transport fields', () => {
    const stored = sanitizeVideoToolSettings({
      network: { version: 1, mode: 'manual', revision: 7, proxyCredentialId: 'encrypted-vault-reference',
        password: 'fixture-secret', bypassTls: true, manualProxy: {
          protocol: 'https', host: 'proxy.example.test', port: 9443, authEnabled: true,
          username: 'fixture-user', password: 'fixture-secret', authorization: 'fixture-secret',
        } },
    }).network
    expect(stored).toEqual({ version: 1, mode: 'manual', revision: 7,
      proxyCredentialId: 'encrypted-vault-reference', manualProxy: {
        protocol: 'https', host: 'proxy.example.test', port: 9443, authEnabled: true, username: 'fixture-user',
      } })
    expect(JSON.stringify(stored)).not.toContain('fixture-secret')
    expect(sanitizeVideoToolSettings({ network: stored }).network).toEqual(stored)
  })
  it('never converts a malformed saved manual route to direct', () => {
    const stored = sanitizeVideoToolSettings({
      network: { version: 1, mode: 'manual', revision: 3,
        manualProxy: { protocol: 'socks5', host: 'localhost', port: 1080 } },
    }).network
    expect(stored).toEqual({ version: 1, mode: 'manual', revision: 3 })
    // Main rejects manual-without-proxy; this migration cannot silently bypass it.
    expect(stored?.mode).not.toBe('direct')
  })
})
