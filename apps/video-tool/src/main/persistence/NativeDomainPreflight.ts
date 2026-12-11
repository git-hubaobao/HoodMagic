import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { AnimationError } from '../../shared/animation/model'
import { DirectorInputError } from '../../shared/workbench/directorValidation'
import { StoryboardInputError } from '../../shared/workbench/storyboardValidation'
import { markAuthoritativePreflightRefusal, type AuthoritativePreflightSource } from './AuthoritativePreflightRefusal'

/** Synchronous native parsers and explicitly owned read-only guards only.
 * Never wrap mutation bodies, persistence, imports,
 * provider calls, linking, event publication or callbacks in this boundary. */
export function nativeDomainPreflight<T>(source: AuthoritativePreflightSource, parse: () => T, path?: string): T {
  try { return parse() }
  catch (error) {
    if (source === 'animation' && error instanceof AnimationError || source === 'storyboard' && error instanceof StoryboardInputError || source === 'director' && error instanceof DirectorInputError || source === 'library' && error instanceof WorkbenchInputError) {
      throw markAuthoritativePreflightRefusal(error as Error & { code: string }, source, path ?? (error instanceof AnimationError ? error.path : undefined))
    }
    throw error
  }
}
