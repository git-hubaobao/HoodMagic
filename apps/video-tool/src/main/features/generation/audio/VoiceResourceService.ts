import { auxiliaryUsage, publishAuxiliaryUsage } from '../../../usage/AuxiliaryUsage'
import { CanonicalUsageReceiptJournal } from '../../../usage/CanonicalUsageReceiptJournal'
import type { CanonicalUsageStorePort } from '../../../usage/CanonicalUsageStoreContracts'
import type { CanonicalUsageRecord } from '../../../../shared/usage/canonicalUsageTypes'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { VoiceCloneSource, VoiceCloneRequirements, VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import type { AudioRuntimeBindingResolver } from './AudioProviderAdapter'
import { readVoiceCloneSource } from './MiniMaxVoiceClone'
import { publishScopedVoiceResources, systemVoiceOptions, voiceBindingScope } from './VoiceResourceCatalog'
import { OfficialVoiceProviders, type PrivateVoiceResource } from './OfficialVoiceProviders'
import { supportsAudioVoiceDesign, supportsAudioVoiceClone } from './VoiceResourceCapabilities'

const safe = (value: unknown, limit = 256): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= limit && value.trim() === value && ![...value].some(c => c.charCodeAt(0) <= 31 || c.charCodeAt(0) === 127)
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const dto = ({ providerConnectionId, voiceId, label, kind, state, enabled }: VoiceResourceDto): VoiceResourceDto =>
  ({ providerConnectionId, voiceId, label, kind, state, enabled })
type Binding = Awaited<ReturnType<AudioRuntimeBindingResolver>>
export class VoiceResourceService {
  private resources: PrivateVoiceResource[] = []
  private loadPromise: Promise<void> | undefined
  private writes: Promise<void> = Promise.resolve()
  private readonly path: string
  private readonly providers: OfficialVoiceProviders
  private readonly active = new Map<string, Binding>()
  constructor(private readonly options: Readonly<{
    dataDirectory: string; httpClient: ProviderHttpClient; resolveRuntimeBinding: AudioRuntimeBindingResolver
    downloadClient?: ProviderHttpClient
    resolveCloneSource?(source: VoiceCloneSource): Promise<Readonly<{ filePath: string; contentHash: string; sizeBytes: number }>>
    uploadSource?(filePath: string, source: Awaited<ReturnType<typeof readVoiceCloneSource>>): Promise<string>
  }>) {
    this.path = join(options.dataDirectory, 'voice-resources.json')
    this.providers = new OfficialVoiceProviders(options.httpClient)
  }
  load(): Promise<void> {
    this.loadPromise ??= (async () => {
      let parsed: unknown
      try { parsed = JSON.parse(await readFile(this.path, 'utf8')) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw new Error('Voice resource storage could not be read.')
      }
      const document = record(parsed)
      if (![1, 2].includes(Number(document?.version)) || !Array.isArray(document?.resources) || document.resources.length > 10000)
        throw new Error('Voice resource storage is invalid.')
      this.resources = document.resources.map(value => {
        const row = record(value)
        if (!row || !safe(row.providerConnectionId) || !safe(row.voiceId) || !safe(row.label) ||
          !['system', 'cloned', 'designed'].includes(String(row.kind)) ||
          !['ready', 'unavailable', 'creating', 'failed', 'submission_unknown'].includes(String(row.state)) ||
          typeof row.enabled !== 'boolean') throw new Error('Voice resource storage is invalid.')
        // V1 has no key/root proof. Preserve it for audit, never attach it silently to the current account.
        const scope = document.version === 2 && safe(row.scope, 512) ? row.scope : 'legacy-unverified'
        return { providerConnectionId: row.providerConnectionId, voiceId: row.voiceId, label: row.label,
          kind: row.kind as VoiceResourceDto['kind'], state: row.state === 'creating' ? 'submission_unknown' : row.state as VoiceResourceDto['state'],
          enabled: scope !== 'legacy-unverified' && row.enabled, scope,
          ...(safe(row.creationId) ? { creationId: row.creationId } : {}),
          ...(safe(row.taskId) ? { taskId: row.taskId } : {}),
          ...(safe(row.prefix) ? { prefix: row.prefix } : {}),
          ...(typeof row.expiresAt === 'number' && Number.isSafeInteger(row.expiresAt) && row.expiresAt > 0 ? { expiresAt: row.expiresAt } : {}),
          ...(['none','pending','unknown','deleted'].includes(String(row.deletionState)) ? { deletionState: row.deletionState === 'pending' ? 'unknown' as const : row.deletionState as NonNullable<PrivateVoiceResource['deletionState']> } : {}) }
      })
    })()
    return this.loadPromise
  }
  private publish(): void {
    for (const [scope, binding] of this.active)
      publishScopedVoiceResources(binding, this.resources.filter(voice => voice.scope === scope).map(dto))
  }
  private persist(): Promise<void> {
    const contents = JSON.stringify({ version: 2, resources: this.resources })
    const operation = this.writes.then(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      const temporary = this.path + '.' + randomUUID() + '.tmp'
      await writeFile(temporary, contents, { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, this.path)
    })
    this.writes = operation.catch(() => undefined)
    return operation
  }
  /** Called by execution's resolver, so editing a key/root invalidates choices without opening the dialog. */
  async activateBinding(binding: Binding): Promise<void> {
    await this.load()
    const scope = voiceBindingScope(binding)
    this.active.delete(scope)
    this.active.set(scope, binding)
    this.resources = this.resources.map(voice => voice.scope === scope && voice.expiresAt !== undefined && voice.expiresAt <= Date.now() ? { ...voice, state: 'unavailable', enabled: false } : voice)
    if (!this.resources.some(voice => voice.scope === scope)) {
      this.resources.push(...systemVoiceOptions(binding.adapterId, binding.upstreamModel).map(voice => ({
        providerConnectionId: binding.providerConnectionId, voiceId: voice.value, label: voice.label,
        kind: 'system' as const, state: 'ready' as const, enabled: true, scope,
      })))
    }
    publishScopedVoiceResources(binding, this.resources.filter(voice => voice.scope === scope).map(dto))
  }
  private async binding(modelConfigId: string) {
    if (!safe(modelConfigId)) throw new TypeError('Voice model identity is invalid.')
    const binding = await this.options.resolveRuntimeBinding(modelConfigId)
    if (!['minimax.speech', 'bailian.minimax-speech', 'minimax.speech-async', 'volcengine.seed-tts', 'volcengine.seed-audio', 'volcengine.tts-async', 'bailian.speech-synthesizer', 'bailian.cosyvoice', 'google.tts', 'kling.video'].includes(binding.adapterId))
      throw new Error('Voice management is unavailable for this service.')
    if (binding.adapterId === 'kling.video' ? binding.mediaKind !== 'video' : binding.mediaKind !== 'audio')
      throw new Error('Voice service modality mismatch.')
    await this.activateBinding(binding)
    return binding
  }
  async list(modelConfigId: string): Promise<readonly VoiceResourceDto[]> {
    const binding = await this.binding(modelConfigId)
    return this.resources.filter(voice => voice.scope === voiceBindingScope(binding)).map(voice => ({ ...dto(voice),
      previewAvailable: voice.state === 'ready' && (this.providers.hasPreview(binding, voice.voiceId) || (binding.adapterId === 'google.tts' && voice.kind === 'designed' && /^voice_[A-Za-z0-9_-]+$/u.test(voice.voiceId))),
      canDeleteRemote: voice.state === 'ready' && !['pending','unknown','deleted'].includes(voice.deletionState ?? '') && this.providers.canDelete(binding, voice),
    }))
  }
  async sync(modelConfigId: string): Promise<readonly VoiceResourceDto[]> {
    const binding = await this.binding(modelConfigId)
    const scope = voiceBindingScope(binding)
    const previous = this.resources.filter(voice => voice.scope === scope)
    const fetched = await this.providers.sync(binding, previous)
    const reconciled = new Set<string>()
    const rows = fetched.map(voice => {
      const known = previous.find(row => row.voiceId === voice.voiceId ||
        (row.prefix && voice.voiceId.startsWith(binding.upstreamModel + (row.kind === 'designed' ? '-vd-' : '-') + row.prefix + '-')) ||
        (row.creationId && row.creationId === (voice as { creationId?: string }).creationId))
      if (known) reconciled.add(known.voiceId)
      return { ...known, ...voice, scope, deletionState: 'none' as const, enabled: known?.enabled ?? voice.enabled }
    })
    const seen = new Set(rows.map(voice => voice.voiceId))
    const absent = previous.filter(voice => !seen.has(voice.voiceId) && !reconciled.has(voice.voiceId)).map(voice => ({
      ...voice, ...(voice.deletionState === 'unknown' || voice.deletionState === 'pending' ? { deletionState: 'deleted' as const, state: 'unavailable' as const } : { state: voice.state === 'creating' || voice.state === 'submission_unknown' ? voice.state : 'unavailable' as const }),
    }))
    this.resources = [...this.resources.filter(voice => voice.scope !== scope), ...new Map(rows.map(voice => [voice.voiceId, voice])).values(), ...absent]
    await this.persist(); this.publish()
    return this.list(modelConfigId)
  }


  async preview(modelConfigId: string, voiceId: string, expectedScope: string) {
    const binding = await this.binding(modelConfigId); this.assertExpectedScope(binding, expectedScope)
    const voice = this.resources.find(row => row.scope === voiceBindingScope(binding) && row.voiceId === voiceId)
    if (!voice || voice.state !== 'ready') throw new Error('Voice sample is unavailable.')
    const result = await this.providers.preview(binding, voiceId, this.options.downloadClient)
    this.assertExpectedScope(await this.options.resolveRuntimeBinding(modelConfigId), expectedScope)
    return result
  }
  async deleteRemote(modelConfigId: string, voiceId: string, expectedScope: string, confirmed: boolean): Promise<readonly VoiceResourceDto[]> {
    if (confirmed !== true || !safe(voiceId)) throw new TypeError('Explicit remote deletion confirmation is required.')
    const binding = await this.binding(modelConfigId); this.assertExpectedScope(binding, expectedScope)
    const scope = voiceBindingScope(binding)
    const voice = this.resources.find(row => row.scope === scope && row.voiceId === voiceId)
    if (!voice || voice.state !== 'ready' || ['pending','unknown','deleted'].includes(voice.deletionState ?? '') || !this.providers.canDelete(binding, voice))
      throw new Error('Synchronize the voice before remote deletion.')
    const update = (patch: Partial<PrivateVoiceResource>) => { this.resources = this.resources.map(row => row.scope === scope && row.voiceId === voiceId ? { ...row, ...patch } : row) }
    update({ deletionState: 'pending', enabled: false })
    await this.persist(); this.publish()
    try {
      this.assertExpectedScope(await this.options.resolveRuntimeBinding(modelConfigId), expectedScope)
      await this.providers.deleteRemote(binding, voice)
      update({ deletionState: 'deleted', state: 'unavailable', enabled: false })
    } catch {
      update({ deletionState: 'unknown', state: 'submission_unknown', enabled: false })
      await this.persist(); this.publish()
      throw new Error('Remote deletion outcome is unknown. Synchronize before any further action.')
    }
    await this.persist(); this.publish()
    return this.list(modelConfigId)
  }

  async getCloneRequirements(modelConfigId: string): Promise<VoiceCloneRequirements> {
    const binding = await this.binding(modelConfigId)
    if (binding.adapterId !== 'kling.video' && !supportsAudioVoiceClone(binding.adapterId, binding.upstreamModel)) throw new Error('Voice cloning is unavailable.')
    const volc = binding.adapterId.startsWith('volcengine.')
    const bailian = binding.adapterId === 'bailian.speech-synthesizer'
    const kling = binding.adapterId === 'kling.video'
    if (binding.adapterId === 'google.tts') return {
      acceptedMimeTypes: ['audio/wav'], minDurationSeconds: 10, maxDurationSeconds: 30, maxBytes: 20 * 1024 * 1024,
      consentText: '我确认样本与授权录音均为同一位成年声音主体的真实录音，已获授权上传给 Google 并创建持久合成声音。',
      localizedText: { en: {
        consentText: 'I confirm that the sample and consent audio are real recordings of the same adult speaker, with permission to upload them to Google and create a persistent synthetic voice.',
        notes: [
          'After choosing Clone, select a separate consent WAV containing the exact statement shown above. The application will not generate or replace this recording.',
          '24 kHz, mono, 16-bit WAV is recommended for both recordings. The application limits consent audio to 1–60 seconds and 20 MiB.',
          'Voices use store:true. A Google project can store up to 200 voices for one year; the application does not automatically renew or recreate them.',
        ],
      } },
      requiresPrepaidSpeakerId: false, requiresPreviewText: false, requiresConsentAudio: true,
      consentStatement: '我是此声音的拥有者并授权谷歌使用此声音创建语音合成模型',
      notes: ['点击复刻后还须选择单独的授权 WAV，逐字朗读上述声明；不会生成或替代授权录音。', '建议两个录音均使用 24 kHz、单声道、16-bit WAV；授权录音本应用限制为 1–60 秒、20 MiB。', '使用 store:true，Google 项目最多保存 200 个声音，保留期限为一年；不会自动续期或重复创建。'],
    }
    return { acceptedMimeTypes: ['audio/mpeg','audio/wav','audio/mp4'],
      minDurationSeconds: volc || bailian ? 3 : kling ? 5 : 10,
      maxDurationSeconds: volc || bailian || kling ? 30 : 300,
      maxBytes: (volc ? 10 : 20) * 1024 * 1024,
      consentText: '我拥有该声音样本的使用权，并已获得声音主体对本次复刻及向所选供应商上传样本的授权。',
      localizedText: { en: {
        consentText: 'I have the rights to use this voice sample and the speaker’s permission to clone it and upload it to the selected provider.',
        notes: [
          volc ? 'Enter an already purchased S_ SpeakerID. The application will not purchase, renew or activate postpaid service.' : 'Use a clear recording of a single speaker without background music.',
          bailian ? 'The application uses controlled samples of 3–30 seconds and at most 20 MiB. The voice is limited to the target model selected at creation.' : 'The application supports verified MP3, WAV and M4A samples.',
          binding.adapterId === 'bailian.minimax-speech' ? 'Hosted MiniMax cloning also synthesizes the specified preview text and may incur charges. Submission occurs only when you choose Clone.' : 'Speech is not synthesized automatically after creation.',
        ],
      } },
      requiresPrepaidSpeakerId: volc, requiresPreviewText: binding.adapterId === 'bailian.minimax-speech',
      notes: [volc ? '填写已购买的 S_ SpeakerID；不会购买、续费或自动开通后付费。' : '使用单一说话人、清晰且无背景音乐的样本。',
        bailian ? '本应用使用 3–30 秒、20 MiB 以内的受控样本；音色只用于创建时指定的目标模型。' : '样本格式为本应用已验证支持的 MP3/WAV/M4A。',
        binding.adapterId === 'bailian.minimax-speech' ? '托管 MiniMax 复刻接口必须同时生成指定预览文本，可能计费；只有点击复刻时才提交。' : '创建后不会自动合成语音。'],
    }
  }
  async getScope(modelConfigId: string): Promise<string> {
    return this.scopeToken(await this.binding(modelConfigId))
  }
  private scopeToken(binding: Binding): string {
    return createHash('sha256').update(voiceBindingScope(binding)).digest('hex')
  }
  private assertExpectedScope(binding: Binding, expectedScope?: string): void {
    if (expectedScope !== undefined && (!/^[a-f0-9]{64}$/u.test(expectedScope) || expectedScope !== this.scopeToken(binding)))
      throw new Error('Voice account changed. Reopen voice management before creating a resource.')
  }
  async design(modelConfigId: string, voiceId: string, label: string, prompt: string, previewText: string, expectedScope?: string): Promise<readonly VoiceResourceDto[]> {
    if (!/^[A-Za-z][A-Za-z0-9_-]{1,254}[A-Za-z0-9]$/u.test(voiceId) || !safe(label, 128) || !safe(prompt, 500) || !safe(previewText, 500))
      throw new TypeError('Voice design fields are invalid.')
    const binding = await this.binding(modelConfigId)
    this.assertExpectedScope(binding, expectedScope)
    if (!supportsAudioVoiceDesign(binding.adapterId, binding.upstreamModel, binding.endpointSchemaId)) throw new Error('Voice design is unavailable for this service.')
    if (binding.adapterId.startsWith('volcengine.') && (prompt.length > 200 || previewText.length > 300 || !/^S_[A-Za-z0-9_-]{1,253}$/u.test(voiceId)))
      throw new TypeError('Voice design requires a prepaid SpeakerID, prompt up to 200 and preview up to 300 characters.')
    if (binding.adapterId.startsWith('bailian.') && (previewText.length < 15 || previewText.length > 200)) throw new TypeError('Voice preview must contain 15 to 200 characters.')
    const scope = voiceBindingScope(binding)
    if (this.resources.some(voice => voice.scope === scope && (voice.voiceId === voiceId || voice.creationId === voiceId))) throw new Error('Voice identity already exists; synchronize before creating another voice.')
    this.resources.push({ providerConnectionId: binding.providerConnectionId, voiceId, label, kind: 'designed', state: 'creating', enabled: false, scope, creationId: voiceId,
      ...(binding.adapterId === 'google.tts' ? { expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000 } : {}),
      ...(binding.adapterId.startsWith('bailian.') ? { prefix: createHash('sha256').update(voiceId).digest('hex').slice(0, 10) } : {}) })
    await this.persist(); this.publish()
    const update = (patch: Partial<PrivateVoiceResource>) => { this.resources = this.resources.map(voice => voice.scope === scope && voice.creationId === voiceId ? { ...voice, ...patch } : voice) }
    let submitted = false
    const acceptedAt = new Date().toISOString(); let sequence = 0
    const usageStore = { canonicalUsage: async (request: { type: string; input: unknown }) => {
      if (request.type !== 'observe') throw new Error('auxiliary_usage_write_only')
      return publishAuxiliaryUsage(request.input as Parameters<typeof publishAuxiliaryUsage>[0])
    } } as CanonicalUsageStorePort
    const journal = new CanonicalUsageReceiptJournal(this.options.dataDirectory, usageStore)
    const usage = (status: CanonicalUsageRecord['status']) => journal.append(auxiliaryUsage({
      id: voiceId, operation: 'voice_design', providerId: binding.adapterId.split('.')[0]!, providerLabelSnapshot: binding.adapterId.split('.')[0]!,
      connectionId: binding.providerConnectionId, modelConfigId, model: binding.upstreamModel,
      acceptedAt, observedAt: new Date().toISOString(), sequence: ++sequence, status,
    }))
    try {
      this.assertExpectedScope(await this.options.resolveRuntimeBinding(modelConfigId), this.scopeToken(binding))
      const result = await this.providers.design({ binding, voiceId, prompt, previewText, onSubmitted: async () => { await usage('submission_unknown'); submitted = true } })
      if (result.state === 'ready') await usage('succeeded')
      update({ ...result, enabled: result.state === 'ready' })
    } catch (error) {
      const unknown = submitted && !(error as { definitiveRejection?: boolean }).definitiveRejection
      if (submitted) await usage(unknown ? 'submission_unknown' : 'failed')
      update({ state: unknown ? 'submission_unknown' : 'failed', enabled: false })
      await this.persist(); this.publish()
      throw new Error(submitted ? 'Voice design did not complete locally. Synchronize before another request.' : 'Voice design could not be submitted.')
    }
    await this.persist(); this.publish()
    return this.list(modelConfigId)
  }

  async clone(modelConfigId: string, voiceId: string, label: string, sourceSelection: string | VoiceCloneSource, expectedScope?: string, previewText?: string, consentFilePath?: string): Promise<readonly VoiceResourceDto[]> {
    if (!/^[A-Za-z][A-Za-z0-9_-]{1,254}[A-Za-z0-9]$/u.test(voiceId) || !safe(label, 128))
      throw new TypeError('Voice name or identity is invalid.')
    const binding = await this.binding(modelConfigId)
    this.assertExpectedScope(binding, expectedScope)
    if (binding.adapterId !== 'kling.video' && !supportsAudioVoiceClone(binding.adapterId, binding.upstreamModel)) throw new Error('Voice cloning is unavailable for this exact service and model.')
    const scope = voiceBindingScope(binding)
    const duplicate = () => this.resources.some(voice => voice.scope === scope && (voice.voiceId === voiceId || voice.creationId === voiceId))
    if (duplicate()) throw new Error('Voice identity already exists; synchronize its state before creating another voice.')
    const kling = binding.adapterId === 'kling.video'
    if (binding.adapterId === 'bailian.minimax-speech' && (!safe(previewText, 1000) || voiceId.length < 8)) throw new TypeError('Hosted MiniMax clone requires explicit preview text (up to 1000 characters) and an identity of at least 8 characters.')
    if (binding.adapterId !== 'bailian.minimax-speech' && previewText !== undefined) throw new TypeError('This clone operation does not generate preview speech.')
    const resolved = typeof sourceSelection === 'string' ? undefined : await this.options.resolveCloneSource?.(sourceSelection)
    if (typeof sourceSelection !== 'string' && !resolved) throw new Error('Selected voice source is unavailable.')
    const filePath = typeof sourceSelection === 'string' ? sourceSelection : resolved!.filePath
    const google = binding.adapterId === 'google.tts'
    if (google && typeof sourceSelection !== 'string' && sourceSelection.kind === 'generation_artifact') throw new TypeError('Google replication requires real human audio, not generated audio artifacts.')
    if (google && !consentFilePath) throw new TypeError('A separate real adult consent recording is required.')
    if (!google && consentFilePath !== undefined) throw new TypeError('This service does not accept a consent audio field.')
    const consentSource = google ? await readVoiceCloneSource(consentFilePath!, { minSeconds: 1, maxSeconds: 60 }) : undefined
    const source = await readVoiceCloneSource(filePath, google ? { minSeconds: 10, maxSeconds: 30 } : kling ? { minSeconds: 5, maxSeconds: 30 } :
      binding.adapterId.startsWith('volcengine.') ? { minSeconds: 3, maxSeconds: 30, maxBytes: 10 * 1024 * 1024 } :
      binding.adapterId === 'bailian.speech-synthesizer' ? { minSeconds: 3, maxSeconds: 30 } : undefined)
    if (google && (source.mimeType !== 'audio/wav' || consentSource?.mimeType !== 'audio/wav' || createHash('sha256').update(source.bytes).digest('hex') === createHash('sha256').update(consentSource.bytes).digest('hex'))) throw new TypeError('Use distinct WAV source and consent recordings from the same adult.')
    if (resolved && (resolved.sizeBytes !== source.bytes.length || createHash('sha256').update(source.bytes).digest('hex') !== resolved.contentHash))
      throw new Error('Selected voice source changed.')
    this.assertExpectedScope(await this.options.resolveRuntimeBinding(modelConfigId), this.scopeToken(binding))
    if (duplicate()) throw new Error('Voice identity already exists.')
    const resource: PrivateVoiceResource = { providerConnectionId: binding.providerConnectionId, voiceId, label,
      kind: 'cloned', state: 'creating', enabled: false, scope, creationId: voiceId,
      ...(binding.adapterId === 'google.tts' ? { expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000 } : {}),
      ...(binding.adapterId.startsWith('bailian.') ? { prefix: createHash('sha256').update(voiceId).digest('hex').slice(0, 10) } : {}) }
    this.resources.push(resource)
    await this.persist(); this.publish()
    let submitted = false
    const acceptedAt = new Date().toISOString()
    let sequence = 0
    const usageStore = { canonicalUsage: async (request: { type: string; input: unknown }) => {
      if (request.type !== 'observe') throw new Error('auxiliary_usage_write_only')
      return publishAuxiliaryUsage(request.input as Parameters<typeof publishAuxiliaryUsage>[0])
    } } as CanonicalUsageStorePort
    const journal = new CanonicalUsageReceiptJournal(this.options.dataDirectory, usageStore)
    const usage = (status: CanonicalUsageRecord['status']) => journal.append(auxiliaryUsage({
      id: voiceId, operation: 'voice_clone', providerId: binding.adapterId.split('.')[0]!, providerLabelSnapshot: binding.adapterId.split('.')[0]!, connectionId: binding.providerConnectionId, modelConfigId,
      model: binding.upstreamModel, acceptedAt, observedAt: new Date().toISOString(), sequence: ++sequence, status,
    }))
    const update = (patch: Partial<PrivateVoiceResource>) => {
      this.resources = this.resources.map(voice => voice.scope === scope && voice.creationId === voiceId ? { ...voice, ...patch } : voice)
    }
    try {
      const needsUrl = kling || binding.adapterId.startsWith('bailian.')
      const sourceUrl = needsUrl ? await this.options.uploadSource?.(filePath, source) : undefined
      if (needsUrl && !sourceUrl) throw new Error('Voice source transport is unavailable.')
      this.assertExpectedScope(await this.options.resolveRuntimeBinding(modelConfigId), this.scopeToken(binding))
      const result = await this.providers.clone({ binding, voiceId, label, source, ...(sourceUrl ? { sourceUrl } : {}), ...(previewText ? { previewText } : {}), ...(consentSource ? { consentSource } : {}),
        onSubmitted: async () => { await usage('submission_unknown'); submitted = true } })
      if (result.state === 'ready') await usage('succeeded')
      update({ ...result, enabled: result.state === 'ready' })
    } catch (error) {
      const unknown = submitted && !(error as { definitiveRejection?: boolean }).definitiveRejection
      if (submitted) await usage(unknown ? 'submission_unknown' : 'failed')
      update({ state: unknown ? 'submission_unknown' : 'failed', enabled: false })
      await this.persist(); this.publish()
      throw new Error(submitted ? 'Voice creation did not complete locally. Synchronize its state before another request.' : 'Voice source could not be prepared.')
    }
    await this.persist(); this.publish()
    return this.list(modelConfigId)
  }
  async setEnabled(modelConfigId: string, voiceId: string, enabled: boolean): Promise<readonly VoiceResourceDto[]> {
    if (!safe(voiceId) || typeof enabled !== 'boolean') throw new TypeError('Voice selection is invalid.')
    const binding = await this.binding(modelConfigId)
    const index = this.resources.findIndex(voice => voice.scope === voiceBindingScope(binding) && voice.voiceId === voiceId)
    const voice = this.resources[index]
    if (!voice || (enabled && voice.state !== 'ready')) throw new Error('Voice resource is unavailable.')
    this.resources[index] = { ...voice, enabled }
    await this.persist(); this.publish()
    return this.list(modelConfigId)
  }
}
