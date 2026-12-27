import { describe, expect, it, vi } from 'vitest'
import { sendDirectorClip, sendDirectorStill } from './DirectorDelivery'

const project = {id:'timeline', label:'Cut', revision:7}
const target = {bookId:'board', rowId:'shot', columnId:'image', cellId:'cell'}
const cell = {
  ...target, valueRevision:4, revision:9, draftRevision:3, value:{kind:'empty' as const},
  draft:{prompt:'',parameters:{},contextSelections:[],mediaSelections:[]}
}
function setup() {
  const prepareDirectorCanvasAsset = vi.fn().mockResolvedValue({assetId:'asset'})
  const applyEditProjectCommand = vi.fn().mockResolvedValue({receipt:{editProjectId:'timeline',operationId:'op'}})
  const attachStoryboardDirectorExport = vi.fn().mockResolvedValue({bookId:'board',commandId:'cmd'})
  return {prepareDirectorCanvasAsset,applyEditProjectCommand,attachStoryboardDirectorExport,
    listEditProjects:vi.fn(),listStoryboardBooks:vi.fn(),getStoryboardBook:vi.fn()}
}

describe('director delivery', () => {
  it('sends the frozen asset to the selected project revision and preserves retry identity', async () => {
    const api = setup()
    api.applyEditProjectCommand.mockRejectedValueOnce(new Error('conflict'))
    await expect(sendDirectorClip(api,'movie',project,'op')).rejects.toThrow('conflict')
    await sendDirectorClip(api,'movie',project,'op')
    expect(api.prepareDirectorCanvasAsset).toHaveBeenCalledWith('movie')
    for (const [command] of api.applyEditProjectCommand.mock.calls)
      expect(command).toEqual({type:'appendAsset',assetId:'asset',operationId:'op',editProjectId:'timeline',expectedRevision:7})
  })
  it('addresses the exact shot and guards the value revision independently of its draft', async () => {
    const api = setup()
    await sendDirectorStill(api,'still',cell,'cmd')
    expect(api.attachStoryboardDirectorExport).toHaveBeenCalledWith({
      commandId:'cmd', exportId:'still', target, expectedValueRevision:4, role:'reference_image'
    })
    expect(api.prepareDirectorCanvasAsset).not.toHaveBeenCalled()
  })
  it.each(['identity','destination'])('rejects mismatched %s for both commands', async mismatch => {
    const api = setup()
    const wrong = mismatch === 'identity'
    api.applyEditProjectCommand.mockResolvedValue({receipt:{editProjectId:wrong?'timeline':'other',operationId:wrong?'other':'op'}})
    api.attachStoryboardDirectorExport.mockResolvedValue({bookId:wrong?'board':'other',commandId:wrong?'other':'cmd'})
    await expect(sendDirectorClip(api,'movie',project,'op')).rejects.toThrow('director_receipt_invalid')
    await expect(sendDirectorStill(api,'still',cell,'cmd')).rejects.toThrow('director_receipt_invalid')
  })
})
