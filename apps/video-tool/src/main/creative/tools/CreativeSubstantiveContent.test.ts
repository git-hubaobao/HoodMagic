import { createPrimaryWorkflow, validateWorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { substantiveCanvasContent, substantiveDirectorContent } from './CreativeSubstantiveContent'

describe('actual authored native structure', () => {
  it('requires real content and valid native graph semantics instead of upload slots or node counts', () => {
    const base = { ...createPrimaryWorkflow('native-owner'), nodes: [], edges: [] }
    expect(substantiveCanvasContent(base)).toBe(false)
    const slot = { id: 'slot', type: 'image_asset' as const, position: { x: 0, y: 0 }, data: { placeholder: true as const, assetId: 'placeholder:slot', assetUrl: '', name: 'Upload', status: 'Unknown' as const, namespace: 'hoodmagic' as const } }
    expect(substantiveCanvasContent({ ...base, nodes: [slot] })).toBe(false)
    const { placeholder: _placeholder, ...asset } = slot.data
    const guessedMedia = { ...base, nodes: [{ ...slot, data: { ...asset, assetId: 'model-guessed-asset', assetUrl: 'https://example.invalid/image.png' } }] }
    expect(validateWorkflowDocument(guessedMedia)).toEqual({ ok: true })
    expect(substantiveCanvasContent(guessedMedia)).toBe(false)
    const prompt = { id: 'prompt', type: 'prompt' as const, position: { x: 0, y: 0 }, data: { label: 'Script', text: 'An authored native draft' } }
    expect(substantiveCanvasContent({ ...base, nodes: [slot, prompt] }), JSON.stringify(validateWorkflowDocument({ ...base, nodes: [slot, prompt] }))).toBe(true)
    expect(substantiveCanvasContent({ ...base, nodes: [prompt], edges: [{ id: 'broken', sourceNodeId: prompt.id, sourceHandle: 'text', targetNodeId: 'missing-target', targetHandle: 'prompt', order: 0 }] })).toBe(false)
  })
  it('rejects renamed native Director defaults and broken camera bindings but accepts authored geometry', () => {
    let id = 0
    const scene = createDirectorSceneContent('A different title', () => `stable-${++id}`)
    expect(substantiveDirectorContent(scene)).toBe(false)
    expect(substantiveDirectorContent({ ...scene, objects: scene.objects.map(object => ({ ...object, name: `Renamed ${object.name}` })) })).toBe(false)
    expect(substantiveDirectorContent({ ...scene, objects: scene.objects.map((object, index) => index === 2 ? { ...object, position: [2, 0, 0] } : object) })).toBe(true)
    expect(substantiveDirectorContent({ ...scene, shots: [{ ...scene.shots[0]!, cameraId: 'missing-camera' }] })).toBe(false)
  })
})
