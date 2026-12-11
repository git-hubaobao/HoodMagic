export type GenerationIdentityScope = 'artifact' | 'event' | 'run' | 'selection'

export interface IdGenerator {
  nextId(scope: GenerationIdentityScope): string
}
