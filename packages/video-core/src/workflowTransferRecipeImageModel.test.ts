import { describe, expect, it } from 'vitest'
import type { WorkflowImageGenerationNode } from './shared/types/workflow'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'
import { completeWorkflowTransferRecipeFields } from './workflowTransferRecipe'

const restoredImage = (): WorkflowImageGenerationNode => ({
  id: 'restored-image',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image',
    labelMode: 'default',
    prompt: 'Complete historical prompt',
    providerProfileId: 'historical-provider',
    modelConfigId: '',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 4,
    transferRecipe: { version: 1, source: 'chat_result', missingFields: ['modelConfigId'], inputs: [] },
  },
})

describe('image transfer with a historically missing model identity', () => {
  it('preserves the historical provider and empty model only under a validated explicit missing-model marker', () => {
    const node = restoredImage()
    const parsed = sanitizeWorkflowNodeValue(JSON.parse(JSON.stringify(node)))
    expect(parsed).toEqual({ node })
    expect(JSON.stringify(node)).toContain('historical-provider')
  })

  it('still rejects an ordinary image node with provider-only configuration', () => {
    const { transferRecipe: _marker, ...data } = restoredImage().data
    expect(sanitizeWorkflowNodeValue({ ...restoredImage(), data })).toEqual({ code: 'invalid_image_node' })
  })

  it.each([{ missingFields: [] }, { missingFields: ['providerProfileId'] }, { missingFields: ['modelConfigId.other'] }])(
    'does not treat missingFields=$missingFields as permission for a missing model',
    ({ missingFields }) => {
      const node = restoredImage()
      expect(sanitizeWorkflowNodeValue({
        ...node, data: { ...node.data, transferRecipe: { ...node.data.transferRecipe, missingFields } },
      })).toEqual({ code: 'invalid_image_node' })
    },
  )

  it.each([
    { version: 2, source: 'chat_result', missingFields: ['modelConfigId'], inputs: [] },
    { version: 1, source: 'not_chat', missingFields: ['modelConfigId'], inputs: [] },
    { version: 1, source: 'chat_result', missingFields: ['modelConfigId', 'modelConfigId'], inputs: [] },
    { version: 1, source: 'chat_result', missingFields: ['modelConfigId'], inputs: [
      { key: 'image:0', mediaKind: 'image', role: 'image', order: 0, state: 'retained' },
    ] },
  ])('rejects a malformed marker before allowing an incomplete model', transferRecipe => {
    const node = restoredImage()
    expect(sanitizeWorkflowNodeValue({ ...node, data: { ...node.data, transferRecipe } })).toEqual({ code: 'invalid_node' })
  })

  it.each([
    { providerProfileId: 'https://untrusted.test/profile' },
    { modelConfigId: 'C:\\outside\\model' },
    { count: 0 },
    { outputFormat: 'gif' },
  ])('does not bypass existing image-field validation: %j', patch => {
    const node = restoredImage()
    expect(sanitizeWorkflowNodeValue({ ...node, data: { ...node.data, ...patch } })).toEqual({ code: 'invalid_image_node' })
  })

  it('returns to ordinary model validation after explicit user completion without losing the historical provider', () => {
    const node = restoredImage()
    const transferRecipe = completeWorkflowTransferRecipeFields(node.data.transferRecipe, { modelConfigId: 'chosen-model' })
    const completed = { ...node, data: { ...node.data, modelConfigId: 'chosen-model', transferRecipe } }
    expect(sanitizeWorkflowNodeValue(completed)).toMatchObject({
      node: { data: { providerProfileId: 'historical-provider', modelConfigId: 'chosen-model', transferRecipe: { missingFields: [] } } },
    })
    expect(sanitizeWorkflowNodeValue({ ...completed, data: { ...completed.data, modelConfigId: '' } }))
      .toEqual({ code: 'invalid_image_node' })
  })
})
