export type AppEffectGenerationGuard = Readonly<{
  start(): Readonly<{
    isCurrent(): boolean
    dispose(): void
  }>
}>

export function createAppEffectGenerationGuard(): AppEffectGenerationGuard {
  let generation = 0

  return {
    start: () => {
      generation += 1
      const currentGeneration = generation
      let disposed = false
      return {
        isCurrent: () => !disposed && generation === currentGeneration,
        dispose: () => {
          disposed = true
        },
      }
    },
  }
}
