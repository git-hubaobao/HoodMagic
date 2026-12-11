export type MusicCreationContract = Readonly<{
  description: boolean; manualLyrics: boolean; inRequestLyrics: boolean; standaloneLyrics: boolean
  supportsInstrumental: boolean; referenceRequired: boolean; lyricsUsesDescription: boolean
  promptMin: number; promptMax: number; lyricsMin: number; lyricsMax: number; hanLyricsMax?: number
  musicInputModes: readonly ('description' | 'lyrics' | 'auto_lyrics')[]
}>

/** Reviewed protocol capabilities, independent of account entitlement and runtime failures. */
export function musicCreationContract(adapter: string | undefined, model: string | undefined): MusicCreationContract | undefined {
  if (adapter === 'minimax.music' && (model === 'music-3.0' || model === 'music-2.6')) return {
    description: true, manualLyrics: true, inRequestLyrics: true, standaloneLyrics: true,
    supportsInstrumental: true, referenceRequired: false, lyricsUsesDescription: true,
    promptMin: 0, promptMax: 2000, lyricsMin: 1, lyricsMax: 3500,
    musicInputModes: ['description', 'lyrics', 'auto_lyrics'],
  }
  if (adapter === 'minimax.music' && model === 'music-cover') return {
    description: true, manualLyrics: true, inRequestLyrics: false, standaloneLyrics: false,
    supportsInstrumental: false, referenceRequired: true, lyricsUsesDescription: true,
    promptMin: 10, promptMax: 300, lyricsMin: 10, lyricsMax: 1000, musicInputModes: ['description', 'lyrics'],
  }
  if (adapter === 'bailian.fun-music' && (model === 'fun-music-v1' || model === 'fun-music-preview')) return {
    description: true, manualLyrics: true, inRequestLyrics: true, standaloneLyrics: false,
    supportsInstrumental: true, referenceRequired: false, lyricsUsesDescription: model === 'fun-music-preview',
    promptMin: model === 'fun-music-preview' ? 1 : 0, promptMax: 2000,
    lyricsMin: 5, lyricsMax: 2000, hanLyricsMax: 350, musicInputModes: ['description', 'lyrics'],
  }
  return undefined
}

export function musicDescriptionIsDormant(
  schemaId: string | undefined, upstreamModel: string | undefined,
  content: Readonly<{ musicInputMode?: unknown; instrumental?: unknown }> | undefined,
): boolean {
  return schemaId === 'bailian_fun_music_v1' && upstreamModel === 'fun-music-v1' &&
    content?.musicInputMode === 'lyrics' && content.instrumental === false
}
