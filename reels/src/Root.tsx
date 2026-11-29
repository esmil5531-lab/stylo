import { Composition } from 'remotion';
import { Reel } from './Reel';
import { previewProps } from './defaults';
import type { ReelProps } from './types';

export const RemotionRoot: React.FC = () => (
  <Composition
    id="Reel"
    component={Reel}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={previewProps.durationInFrames}
    defaultProps={previewProps}
    calculateMetadata={({ props }: { props: ReelProps }) => ({
      durationInFrames: props.durationInFrames,
      fps: props.fps,
    })}
  />
);
