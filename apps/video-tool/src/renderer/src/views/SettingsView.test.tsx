import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { getCopy } from '../i18n'

const source = readFileSync(new URL('./SettingsView.tsx', import.meta.url), 'utf8')

describe('SettingsView dynamic media management', () => {
  it('delegates providers and models to the unified catalog service', () => {
    expect(source).toMatch(
      /import \{ MediaCatalogSettings \} from ['"]\.\.\/components\/settings\/MediaCatalogSettings['"]/u,
    )
    expect(source).toMatch(
      /section=\{lastCatalogSection.current === ['"]api['"] \? ['"]providers['"] : ['"]models['"]\}/u,
    )
    expect(source).toContain("hidden={selectedSection !== 'api' && selectedSection !== 'models'}")
    expect(source.match(/<MediaCatalogSettings\b/gu)).toHaveLength(1)
    expect(source).toContain('visitedSections.current.add(selectedSection)')
    expect(source).not.toContain('ImageProviderSettings')
    expect(source).not.toContain('SettingsSaveButton')
  })

  it('keeps nine visible sections and resolves legacy links inside one Settings session', () => {
    expect(source).toMatch(
      /type SettingsSection = ['"]assistant['"] \| ['"]extensions['"] \| ['"]animation['"] \| ['"]general['"] \| ['"]api['"] \| ['"]models['"] \| ['"]storage['"] \| ['"]network['"] \| ['"]diagnostics['"] \| ['"]tasks['"] \| ['"]usage['"]/u,
    )
    expect(source).toContain('className="settings-nav"')
    expect(source).toContain('className="settings-content"')
    expect(source).toContain('<ObjectStorageSettings')
    expect(source).toContain('<GenerationStorageMaintenanceSettingsPanel')
    expect(source).toContain('<NetworkSettingsPanel')
    expect(source).toContain("selectedSection === 'network'")
    expect(source).toContain('onObjectStorageSaved(objectStorage)')
    expect(source).toContain("section === 'api' ? t.providers")
    expect(source).not.toContain('{t.configuration}')
    expect(getCopy('zh').settings.providers).toBe('供应商')
    expect(getCopy('zh').settings.tasks).toBe('任务')
    expect(getCopy('en').settings.tasks).toBe('Tasks')
    expect(source).toContain("section === 'usage' ? 'tasks' : section")
    expect(source).toContain("section === 'diagnostics' ? 'general'")
    expect(source).not.toContain('DiagnosticsSettingsPanel')
    expect(source).not.toContain('{t.diagnostics.nav}')
    expect(source).not.toContain("setSelectedSection('diagnostics')")
    expect(source).toContain('<PopoverBoundaryProvider boundaryRef={contentRef}>')
    expect(source).toContain('className="settings-content" ref={contentRef}')
    expect(source).not.toContain("key: 'usage'")
    expect(source).toContain("initialSection = 'general'")
    expect(source).toContain('useState<SettingsSection>(() => resolveSettingsSection(initialSection))')
    expect(source).toMatch(/\(\['tasks'\] as const\)\.map\(\(section\) =>\s+visitedSections\.current\.has\(section\)/u)
    expect(source).toContain('mode={section}')
    expect(source).toContain('enabled={selectedSection === section}')
    expect(source).toContain('draftSession?.hasChanges || draftSession?.hasPendingSave')
  })

  it('has no fixed provider templates or legacy settings mutation path', () => {
    // A label ternary such as `t.providers : ...` is not a provider object.
    expect(source).not.toMatch(/(?:["'](?:hoodmagic|volcengine)["']|activeProvider|\bproviders\s*:\s*[{[])/u)
    expect(source).not.toContain('onSave(draft)')
  })
})
