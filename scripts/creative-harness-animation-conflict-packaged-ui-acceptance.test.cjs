'use strict'

// Pure Node guards only. No Electron launch, App, database or provider request.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { assertConflictFixtureBoundary, assertAgentConflictMerge, assertRetainedDraftCopy } = require('./creative-harness-animation-conflict-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const runtime = { packaged: true, executable: path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe'), profile: path.join(root, 'tmp/creative-runtime/offline-conflict/profile') }

test('conflict acceptance permits only the exact caller packaged executable, isolated profile and loopback model fixture', () => {
  const input = { runtime, profile: runtime.profile, fixtureUrl: 'http://127.0.0.1:43210/' }
  assert.doesNotThrow(() => assertConflictFixtureBoundary(input))
  for (const patch of [{ runtime: { ...runtime, packaged: false } }, { runtime: { ...runtime, executable: path.join(root, 'other.exe') } }, { runtime: { ...runtime, profile: path.join(root, 'user-profile') } }, { profile: path.join(root, 'tmp/other/profile') }, { fixtureUrl: 'https://127.0.0.1:123/' }, { fixtureUrl: 'http://supplier.invalid/' }, { fixtureUrl: 'http://key:secret@localhost:123/' }]) assert.throws(() => assertConflictFixtureBoundary({ ...input, ...patch }))
})

function documents() {
  const original = { id: 'animation-original', revision: 5, content: { title: 'Original', source: 'source-v5', layers: [{ id: 'layer', kind: 'text', visible: true, text: 'Human layer' }], assets: [{ id: 'original-file' }], audio: [{ id: 'original-audio' }] } }
  const human = structuredClone(original); human.revision = 6; human.content.title = 'Human saved'; human.content.source = 'source-v6'
  const merged = structuredClone(human); merged.revision = 7; merged.content.layers[0].text += ' merged'
  const versions = [original, human, merged].map(document => ({ animationId: document.id, revision: document.revision, content: structuredClone(document.content) }))
  return { original, human, merged, versions, suffix: ' merged' }
}
test('merge proof requires exact source identities, one version increment and complete retained source history', () => {
  assert.equal(assertAgentConflictMerge(documents()).mergedRevision, 7)
  const changedSource = documents(); changedSource.merged.content.source = 'overwritten'; assert.throws(() => assertAgentConflictMerge(changedSource), /merge only/u)
  const changedAudio = documents(); changedAudio.merged.content.audio = []; assert.throws(() => assertAgentConflictMerge(changedAudio), /merge only/u)
  const missingVersion = documents(); missingVersion.versions.shift(); assert.throws(() => assertAgentConflictMerge(missingVersion), /recoverable/u)
  const wrongRevision = documents(); wrongRevision.merged.revision = 8; assert.throws(() => assertAgentConflictMerge(wrongRevision))
})
test('recovery proof requires a separate real copy and rejects original overwrite or lost draft content', () => {
  const { merged, human } = documents(), draft = { ...structuredClone(human.content), source: 'retained unsaved human draft' }
  const input = { merged, formalAfterFailure: structuredClone(merged), formalAfterCopy: structuredClone(merged), copy: { id: 'new-native-copy', revision: 2, content: structuredClone(draft) }, draft }
  assert.equal(assertRetainedDraftCopy(input).originalPreserved, true)
  assert.throws(() => assertRetainedDraftCopy({ ...input, copy: { ...input.copy, id: merged.id } }))
  assert.throws(() => assertRetainedDraftCopy({ ...input, copy: { ...input.copy, content: human.content } }))
  assert.throws(() => assertRetainedDraftCopy({ ...input, formalAfterFailure: { ...merged, revision: 8 } }), /must not change/u)
  assert.throws(() => assertRetainedDraftCopy({ ...input, formalAfterCopy: { ...merged, revision: 8 } }), /must not overwrite/u)
})
