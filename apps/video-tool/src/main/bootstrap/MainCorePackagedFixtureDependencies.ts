import { resolveB12PackagedFixtureDoubaoEndpoint } from './b12PackagedFixtureDoubaoEndpoint'
import { resolveB15PackagedFixtureAudioTimeout } from './b15PackagedFixtureAudioTimeout'

export { resolveB15PackagedFixtureImageTimeout } from './b15PackagedFixtureImageTimeout'

export const resolveMainCorePackagedFixtures = () => ({
  b12FixtureDoubaoEndpoint: resolveB12PackagedFixtureDoubaoEndpoint(),
  b15FixtureAudioTimeoutMs: resolveB15PackagedFixtureAudioTimeout(),
})
