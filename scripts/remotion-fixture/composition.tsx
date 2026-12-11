import {Composition, registerRoot} from 'remotion';
import {Fixture, inputProps, video} from './fixture';

function Root() {
  return <Composition id="TrustedFixture" component={Fixture} {...video} defaultProps={inputProps} />;
}

registerRoot(Root);
