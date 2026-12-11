import type { ImageArtifact, ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'

import { sanitizeImageProviderProfile } from './imageProviderProfileData'
import { sanitizeImageArtifact, sanitizeImageTask } from './imageTaskArtifactData'
import type { VideoToolData } from './schema/types'

const upsertById = <T extends { id: string }>(items: readonly T[], item: T): T[] => {
  const existingIndex = items.findIndex((candidate) => candidate.id === item.id)
  return existingIndex < 0
    ? [...items, item]
    : items.map((candidate, index) => (index === existingIndex ? item : candidate))
}

export const upsertImageProviderProfile = (data: VideoToolData, profile: ImageProviderProfile): VideoToolData => {
  const safeProfile = sanitizeImageProviderProfile(profile)
  if (!safeProfile) {
    throw new TypeError('Image provider profile is invalid.')
  }
  return { ...data, imageProviderProfiles: upsertById(data.imageProviderProfiles, safeProfile) }
}

export const removeImageProviderProfile = (data: VideoToolData, profileId: string): VideoToolData => ({
  ...data,
  imageProviderProfiles: data.imageProviderProfiles.filter((profile) => profile.id !== profileId),
})

export const upsertImageTask = (data: VideoToolData, task: ImageTask): VideoToolData => {
  const safeTask = sanitizeImageTask(task)
  if (!safeTask) {
    throw new TypeError('Image task is invalid.')
  }
  return { ...data, imageTasks: upsertById(data.imageTasks, safeTask) }
}

export const upsertImageArtifact = (data: VideoToolData, artifact: ImageArtifact): VideoToolData => {
  const safeArtifact = sanitizeImageArtifact(artifact)
  if (!safeArtifact) {
    throw new TypeError('Image artifact is invalid.')
  }
  return { ...data, imageArtifacts: upsertById(data.imageArtifacts, safeArtifact) }
}

export const commitImageTaskArtifacts = (
  data: VideoToolData,
  task: ImageTask,
  artifacts: readonly ImageArtifact[],
): VideoToolData => {
  const safeTask = sanitizeImageTask(task)
  const safeArtifacts = artifacts.map(sanitizeImageArtifact)
  if (!safeTask || safeArtifacts.some((artifact) => !artifact)) {
    throw new TypeError('Image task artifact commit is invalid.')
  }
  const committedArtifacts = safeArtifacts as ImageArtifact[]
  if (safeTask.status !== 'succeeded' || !safeTask.result) {
    throw new TypeError('Only a succeeded image task with a result can commit artifacts.')
  }
  if (committedArtifacts.some((artifact) => artifact.taskId !== safeTask.id)) {
    throw new TypeError('Every image artifact must belong to the committed task.')
  }

  const artifactIds = committedArtifacts.map((artifact) => artifact.id)
  const outputIds = committedArtifacts.map((artifact) => artifact.outputId)
  const outputIndexes = committedArtifacts.map((artifact) => artifact.outputIndex)
  if (
    new Set(artifactIds).size !== artifactIds.length ||
    new Set(outputIds).size !== outputIds.length ||
    new Set(outputIndexes).size !== outputIndexes.length
  ) {
    throw new TypeError('Committed image artifact and output identities must be unique.')
  }
  if (
    safeTask.result.artifactIds.length !== artifactIds.length ||
    safeTask.result.artifactIds.some((artifactId, index) => artifactId !== artifactIds[index])
  ) {
    throw new TypeError('The task result must name the exact committed artifacts in order.')
  }

  const retainedArtifacts = data.imageArtifacts.filter((artifact) => artifact.taskId !== safeTask.id)
  const retainedIds = new Set(retainedArtifacts.map((artifact) => artifact.id))
  if (artifactIds.some((artifactId) => retainedIds.has(artifactId))) {
    throw new TypeError('An artifact identity is already owned by another task.')
  }

  return {
    ...data,
    imageTasks: upsertById(data.imageTasks, safeTask),
    imageArtifacts: [...retainedArtifacts, ...committedArtifacts],
  }
}
