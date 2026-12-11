import { expect, it } from 'vitest'
import type { StoryboardGenerationView } from '../../../../shared/workbench/storyboardContracts'
import { storyboardGenerationActions } from './storyboardGenerationActions'

it('keeps old unknown records inactive and exposes only verified local recovery', () => {
  expect(storyboardGenerationActions({ state: 'submission_unknown', runId: 'legacy' } as StoryboardGenerationView)).toEqual({ localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false })
  expect(storyboardGenerationActions({ state: 'materialization_pending', recoveryAvailable: true } as StoryboardGenerationView)).toMatchObject({ localActive: false, canRecoverLocal: true, canQueryProvider: false })
})
