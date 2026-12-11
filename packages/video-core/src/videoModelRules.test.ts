import { expect, it } from 'vitest'
import { getVideoOperationAvailability, getReviewedVideoModelCapabilities, getVideoOperationDurationPolicy, getVideoModelInputRules } from './videoModelRules'
it('projects the same factual output budget for all operations without inventing 30-second minimums', () => {
  for (const mode of ['text_only', 'reference', 'edit', 'extend']) {
    expect(getVideoOperationDurationPolicy('wan3.0-video', mode, 14.25)).toMatchObject({min: 2, max: 15, supportsAuto: true})
    expect(getVideoOperationDurationPolicy('wan3.0-video-prime', mode, 8)).toMatchObject({min: 2, max: 22})
  }
  expect(getVideoOperationDurationPolicy('doubao-seedance-2-5-260628', 'extend', 30)).toMatchObject({min: 4, max: 30, followsSource: false})
  expect(getVideoOperationDurationPolicy('doubao-seedance-2-5-260628', 'edit')).toMatchObject({fixedValue: -1, followsSource: true})
  expect(getVideoModelInputRules('wan3.0-video').operationRatioFollowsSource).toEqual({edit: false, extend: true})
})

it.each(['doubao-seedance-2-0-260128','doubao-seedance-2-0-fast-260128','doubao-seedance-2-0-mini-260615'])('%s admits prompt-directed edit/extend without borrowing 2.5 source constraints', model => {
  expect(getReviewedVideoModelCapabilities(model)).toMatchObject({supportsEdit:true,supportsExtend:true})
  for(const mode of ['edit','extend']) {
    expect(getVideoOperationAvailability(model,mode)).toBe('ready')
    expect(getVideoOperationDurationPolicy(model,mode)).toMatchObject({min:4,max:15,supportsAuto:true,followsSource:false})
  }
  expect(getVideoModelInputRules(model).operationRatioFollowsSource).toEqual({edit:false,extend:false})
})
it('keeps multi-elements an edit-only opaque-session service, not text generation', () => {
  expect(getVideoOperationAvailability('kling-multi-elements','edit')).toBe('ready')
  expect(getVideoOperationAvailability('kling-multi-elements','text_only')).toBe('unsupported')
  expect(getVideoModelInputRules('kling-multi-elements')).toMatchObject({imageMax:2,videoMax:1,audioMax:0,operationRatioFollowsSource:{edit:true}})
  expect(getReviewedVideoModelCapabilities('kling-multi-elements')).toMatchObject({supportsTextToVideo:false,supportsWatermark:false})
})
