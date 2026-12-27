// Adapted from Agentic 3D Director, MIT © 2026 YZ. See LICENSE and SOURCE.md.
import { MANNEQUIN_POSE_PRESETS, type PosePresetId } from './poses'
type DirectorTimelineMotion = 'none' | PosePresetId
type Vec3 = [number, number, number]
type DirectorTrajectoryPreset = "custom" | "line" | "circle" | "rectangle" | "arc"
type DirectorTrajectoryWaypoint = { position: Vec3; timeSec: number; interpolation: 'smooth' }
function evenlyTimedWaypoints(positions: Vec3[], durationSec: number): DirectorTrajectoryWaypoint[] {
  const divisor = Math.max(1, positions.length - 1);
  return positions.map((position, index) => ({
    position,
    timeSec: Number(((durationSec * index) / divisor).toFixed(3)),
    interpolation: "smooth",
  }));
}

export function presetWaypoints(
  base: Vec3,
  preset: Exclude<DirectorTrajectoryPreset, "custom">,
  durationSec: number,
  radius: number,
  width: number,
  depth: number
) {
  if (preset === "line") {
    return evenlyTimedWaypoints([base, [base[0] + width, base[1], base[2]]], durationSec);
  }

  if (preset === "rectangle") {
    return evenlyTimedWaypoints(
      [
        base,
        [base[0] + width, base[1], base[2]],
        [base[0] + width, base[1], base[2] + depth],
        [base[0], base[1], base[2] + depth],
        base,
      ],
      durationSec
    );
  }

  const center: Vec3 = [base[0] - radius, base[1], base[2]];
  const segments = preset === "arc" ? 16 : 48;
  const positions = Array.from({ length: segments + 1 }, (_, index): Vec3 => {
    const angle = (index / segments) * Math.PI * (preset === "arc" ? 0.75 : 2);
    return [center[0] + Math.cos(angle) * radius, base[1], center[2] + Math.sin(angle) * radius];
  });
  return evenlyTimedWaypoints(positions, durationSec);
}

export function getTimelineMotionControls(motion: DirectorTimelineMotion, timeSec: number): Record<string, number> | null {
  if (motion === "none") return null;

  if (motion === "walk" || motion === "run") {
    const running = motion === "run";
    const cadenceHz = running ? 2.45 : 1.65;
    const phase = timeSec * cadenceHz * Math.PI * 2;
    const stride = Math.sin(phase);
    const oppositeStride = -stride;
    const footCycle = Math.sin(phase + Math.PI / 2);
    const bounce = Math.abs(Math.sin(phase));
    const armSwing = running ? 48 : 26;
    const hipSwing = running ? 46 : 28;
    const kneeBase = running ? 16 : 4;
    const kneeLift = running ? 48 : 26;

    return {
      "body.offsetY": bounce * (running ? 0.07 : 0.035),
      "body.pitch": running ? 7 : 1.5,
      "torso.yaw": stride * (running ? 5 : 3),
      "leftShoulder.pitch": stride * armSwing,
      "rightShoulder.pitch": oppositeStride * armSwing,
      "leftElbow.bend": running ? 70 + stride * 8 : 8 + Math.max(0, stride) * 12,
      "rightElbow.bend": running ? 70 + oppositeStride * 8 : 8 + Math.max(0, oppositeStride) * 12,
      "leftHip.pitch": oppositeStride * hipSwing,
      "rightHip.pitch": stride * hipSwing,
      "leftKnee.bend": kneeBase + Math.max(0, -footCycle) * kneeLift,
      "rightKnee.bend": kneeBase + Math.max(0, footCycle) * kneeLift,
      "leftFoot.pitch": Math.max(0, footCycle) * (running ? 22 : 12),
      "rightFoot.pitch": Math.max(0, -footCycle) * (running ? 22 : 12),
    };
  }

  return { ...(MANNEQUIN_POSE_PRESETS.find((preset) => preset.id === motion)?.controls ?? {}) };
}
