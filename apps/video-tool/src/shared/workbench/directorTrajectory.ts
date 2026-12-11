import type { DirectorCameraKeyframe, DirectorSceneContent } from './director'
import { evaluateDirectorCamera } from './directorMath'
import { DirectorInputError } from './directorValidation'
/** Every source frame, including interpolated motion and followed-object targets. */
export function sampleDirectorTrajectory(scene: DirectorSceneContent, shotId: string): readonly DirectorCameraKeyframe[] {
  const shot = scene.shots.find((item) => item.id === shotId)
  const camera = scene.cameras.find((item) => item.id === shot?.cameraId)
  if (!shot || !camera) throw new DirectorInputError('director_reference_missing', 'The trajectory shot is unavailable.')
  return Array.from({ length: shot.lastFrame - shot.firstFrame + 1 }, (_, index) => evaluateDirectorCamera(camera, shot.firstFrame + index, scene))
}
export function directorKeyframeName(frame: number, fps: number): string {
  return 'keyframe-' + String(frame).padStart(5, '0') + '-' + (frame / fps).toFixed(3).replace('.', '_') + 's.png'
}
