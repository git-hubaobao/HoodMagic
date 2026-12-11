import { describe, expect, it } from 'vitest'
import { createAnimationContent } from '../../../shared/animation/model'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { CreativeDomainInputError, creativeAnimationContentSchema, creativeDirectorContentSchema, creativeDirectorEditsSchema, creativeStoryboardOperationSchema, validateCreativeDomainToolInput, validateNativeDomainSchema } from './CreativeDomainToolContract'

describe('native domain tool contracts', () => {
  it('accepts real native Director and Animation editor documents without losing their nested fields', () => {
    let sequence = 0
    const scene = createDirectorSceneContent('Native scene', () => `entity-${++sequence}`)
    const animation = createAnimationContent('Native animation', 'product', label => `native-${label}`)
    expect(() => validateNativeDomainSchema(creativeDirectorContentSchema, scene)).not.toThrow()
    expect(() => validateNativeDomainSchema(creativeAnimationContentSchema, animation)).not.toThrow()
    expect(() => validateCreativeDomainToolInput('director_save', { content: scene })).not.toThrow()
    expect(() => validateCreativeDomainToolInput('animation_save', { content: animation })).not.toThrow()
  })

  it('distinguishes scalar, inherited, media and motion cell values and requires matching native revision guards', () => {
    const values = [
      { kind: 'scalar', value: 42 }, { kind: 'inherited', value: { mode: 'inherit' } },
      { kind: 'inherited', value: { mode: 'value', value: false } },
      { kind: 'media', slots: [{ slotId: 'slot-A', selectedVersionId: 'version-A', role: 'reference_image', order: 0, includedInVideoInput: true }] },
      { kind: 'motion', text: 'Move slowly', slots: [] },
    ]
    for (const value of values) expect(() => validateCreativeDomainToolInput('storyboard_apply', { bookId: 'book-A', guard: { cells: [{ cellId: 'cell-A', expectedValueRevision: 3 }] }, operation: { kind: 'setCellValue', cellId: 'cell-A', value } })).not.toThrow()
    expect(() => validateCreativeDomainToolInput('storyboard_apply', { bookId: 'book-A', guard: {}, operation: { kind: 'setCellValue', cellId: 'cell-A', value: { kind: 'text', text: 'changed' } } })).toThrow('expected revision')
  })

  it('reports the precise malformed nested field and rejects unsupported variant fields', () => {
    try { validateNativeDomainSchema(creativeDirectorEditsSchema, [{ type: 'change_object', objectId: 'object-A', patch: { position: [1, 'bad', 3] } }], '$.edits') }
    catch (error) { expect(error).toBeInstanceOf(CreativeDomainInputError); expect(error).toMatchObject({ path: '$.edits[0].patch.position[1]', effect: 'none', recovery: 'after_correction', diagnostics: [{ path: '$.edits[0].patch.position[1]', effect: 'none', category: 'parameter', recovery: 'after_correction' }] }) }
    expect(() => validateNativeDomainSchema(creativeStoryboardOperationSchema, { kind: 'renameBook', title: 'Name', content: {} }, '$.operation')).toThrow('$.operation.content')
    expect(() => validateNativeDomainSchema(creativeDirectorEditsSchema, [{ type: 'add_object', kind: 'image_plane' }])).toThrow('supported enum')
  })

  it('rejects unsafe dimensions, missing original assets and cross-field timeline errors before dispatch', () => {
    const content = createAnimationContent('Editable', 'title', label => `native-${label}`)
    for (const invalid of [
      { ...content, width: 641 },
      { ...content, layers: [{ ...content.layers[0]!, kind: 'image', assetId: 'missing-original' }] },
      { ...content, layers: [{ ...content.layers[0]!, endFrame: content.frameCount + 1 }] },
      { ...content, parameters: [{ key: 'rate', label: 'Rate', type: 'number', default: 8, min: 10, max: 5 }] },
    ]) expect(() => validateCreativeDomainToolInput('animation_save', { content: invalid })).toThrow(CreativeDomainInputError)
  })

  it('accepts native source parameter bounds and refuses arbitrary object-shaped patches', () => {
    const content = createAnimationContent('Editable', 'title', label => `native-${label}`)
    expect(() => validateCreativeDomainToolInput('animation_save', { content: { ...content, parameters: [{ key: 'caption', label: 'Caption', type: 'string', default: 'Text', min: 0, max: 10 }], values: { caption: 'Text' } } })).not.toThrow()
    expect(() => validateNativeDomainSchema(creativeDirectorEditsSchema, [{ type: 'change_camera', cameraId: 'camera-A', patch: { credential: 'not-a-field' } }])).toThrow('credential')
  })
})
