import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from 'remotion';

export const compositionId = 'TrustedFixture';
export const video = {width: 320, height: 180, fps: 24, durationInFrames: 48};
export const inputProps = {background: '#13243a'};

export function Fixture({background}: typeof inputProps) {
  const frame = useCurrentFrame();
  const left = interpolate(frame, [0, video.durationInFrames - 1], [24, 232]);
  return (
    <AbsoluteFill style={{backgroundColor: background}}>
      <Img src={staticFile('fixture-mark.svg')} style={{position: 'absolute', left: 16, top: 16, width: 24, height: 24}} />
      <div style={{position: 'absolute', left, top: 72, width: 64, height: 48, backgroundColor: '#e77532'}} />
    </AbsoluteFill>
  );
}
