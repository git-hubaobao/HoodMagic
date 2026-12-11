import { describe, expect, it, vi } from 'vitest'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { canvasAvBlocker, canvasAvFilm } from './canvasAvRoutes'
import { filmLinks, filmRoutes, filmWorkflow } from './canvasAvTestFixture'
import { coordinateCanvasConnectionAttempt, isCanvasConnectionValid } from './canvasConnectionFeedback'
import { toFlowEdges } from './workflowAdapter'

const picture = { source: 'split', sourceHandle: 'silentVideo', target: 'cut', targetHandle: 'sequencePicture' }
const audio = { source: 'split', sourceHandle: 'separatedAudio', target: 'cut', targetHandle: 'sequenceAudio' }

describe('Canvas A/V film routes', () => {
  it('accepts and round-trips the two symbolic handles without inserting clips', () => {
    let workflow: WorkflowDocument = { ...filmWorkflow, edges: filmLinks }
    const onError = vi.fn()
    for (const connection of [picture, audio]) {
      expect(isCanvasConnectionValid(workflow, connection)).toBe(true)
      expect(coordinateCanvasConnectionAttempt({ workflow, connection, language: 'en', commit: value => { workflow = value }, onError })).toBe('connected')
    }
    expect(onError).not.toHaveBeenCalled()
    expect(toFlowEdges(workflow.edges).slice(-2)).toMatchObject([picture, audio])
    const film = canvasAvFilm(workflow, 'film')
    expect(film).toMatchObject({ ready: true, nonempty: false })
    expect(film?.timeline.data.sequence.tracks.every(track => !track.clips.length)).toBe(true)
    expect(isCanvasConnectionValid(workflow, picture)).toBe(false)
  })

  it('rejects crossed and generic handles, not ordinary sequence links', () => {
    const workflow = { ...filmWorkflow, edges: [] }
    expect(isCanvasConnectionValid(workflow, { ...picture, targetHandle: audio.targetHandle })).toBe(false)
    expect(isCanvasConnectionValid(workflow, { ...picture, targetHandle: 'sequenceMedia' })).toBe(false)
    expect(isCanvasConnectionValid(workflow, { ...picture, source: 'source', sourceHandle: 'reference-out' })).toBe(false)
    expect(isCanvasConnectionValid(workflow, { source: 'cut', sourceHandle: 'sequence', target: 'film', targetHandle: 'localMedia' })).toBe(true)
  })

  it('distinguishes incomplete routes from an ordinary render and recognizes subtitle cues as non-empty', () => {
    expect(canvasAvFilm({ ...filmWorkflow, edges: filmLinks }, 'film')).toBeUndefined()
    expect(canvasAvFilm({ ...filmWorkflow, edges: [...filmLinks, filmRoutes[0]!] }, 'film')?.ready).toBe(false)
    const withCue: WorkflowDocument = { ...filmWorkflow, nodes: filmWorkflow.nodes.map(node => node.type !== 'edit_sequence' ? node : {
      ...node, data: { ...node.data, sequence: { ...node.data.sequence, tracks: [...node.data.sequence.tracks,
        { id: 'subtitle', kind: 'subtitle', clips: [], cues: [{ id: 'cue', startMs: 0, endMs: 1000, text: 'Subtitle' }] }] } },
    }) }
    expect(canvasAvFilm(withCue, 'film')).toMatchObject({ ready: true, nonempty: true })
  })

  it('has distinct actionable messages for all agreed blockers in both languages', () => {
    const codes = ['upstream_not_run', 'no_audio_track', 'artifact_missing', 'revision_outdated', 'track_routes_invalid', 'timeline_not_empty', 'receipt_pending']
    for (const language of ['en', 'zh'] as const) {
      const labels = codes.map(code => canvasAvBlocker(`workflow_av_${code}`, language))
      expect(labels.every(Boolean)).toBe(true)
      expect(new Set(labels).size).toBe(codes.length)
    }
  })
})
