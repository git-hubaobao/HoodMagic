import {Player, type PlayerRef} from '@remotion/player';
import {createRoot} from 'react-dom/client';
import {Fixture, inputProps, video} from './fixture';

declare global {
  interface Window {
    fixturePlayer?: PlayerRef;
    hideFixtureControls?: () => void;
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('Fixture player root missing');
const reactRoot = createRoot(root);
const render = (controls: boolean) => reactRoot.render(
  <Player
    ref={(ref) => { window.fixturePlayer = ref ?? undefined; }}
    component={Fixture}
    inputProps={inputProps}
    compositionWidth={video.width}
    compositionHeight={video.height}
    fps={video.fps}
    durationInFrames={video.durationInFrames}
    controls={controls}
    style={{width: video.width, height: video.height}}
  />,
);
render(true);
window.hideFixtureControls = () => render(false);
