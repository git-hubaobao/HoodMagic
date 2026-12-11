import { expect, it } from 'vitest'
import type { StoryboardGenerationView } from '../../../../shared/workbench/storyboardContracts'
import { activeStoryboardGeneration, mergeStoryboardGenerationProjection } from './StoryboardGenerationProjection'
const view = (commandId: string, revision: number, activeCommandId: string | null, active = true): StoryboardGenerationView => ({ commandId, runId: commandId + '-run', target: { bookId:'book',rowId:'row',columnId:'column',cellId:'cell' }, projectionRevision: revision, activeCommandId, state: active ? 'running' : 'succeeded', versionIds:[], execution:{localActive:active,canCancel:active,canRecoverLocal:false,canQueryProvider:false} })
it('old command completion cannot stop the new owner and a late snapshot cannot restart a terminal cell', () => {
  let state = mergeStoryboardGenerationProjection(new Map(), [view('new',5,'new')])
  state = mergeStoryboardGenerationProjection(state, [view('old',6,'new',false)])
  expect(activeStoryboardGeneration(state,'cell')?.commandId).toBe('new')
  state = mergeStoryboardGenerationProjection(state, [view('old',2,'old')])
  expect(activeStoryboardGeneration(state,'cell')?.commandId).toBe('new')
  state = mergeStoryboardGenerationProjection(state, [view('new',7,null,false)])
  state = mergeStoryboardGenerationProjection(state, [view('new',5,'new')])
  expect(activeStoryboardGeneration(state,'cell')).toBeUndefined()
})
it('remote outcome unknown with no Main local activity never spins', () => {
  const unknown = { ...view('unknown',1,'unknown',false), state:'submission_unknown' as const }
  expect(activeStoryboardGeneration(mergeStoryboardGenerationProjection(new Map(),[unknown]),'cell')).toBeUndefined()
})
