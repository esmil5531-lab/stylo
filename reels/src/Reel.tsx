import { AbsoluteFill, Html5Audio, interpolate, staticFile, useVideoConfig } from 'remotion';
import { Captions } from './components/Captions';
import { HookTitle } from './components/HookTitle';
import { SpecCallouts, TopBar } from './components/Overlays';
import { SmartCropVideo } from './components/SmartCropVideo';
import { useReelFont } from './fonts';
import { duckedVolume } from './timeline';
import type { ReelProps } from './types';

export const Reel: React.FC<ReelProps> = (props) => {
  const { fps, durationInFrames } = useVideoConfig();
  const fontFamily = useReelFont(props.style.font);
  const { music, speech } = props;

  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      <SmartCropVideo video={props.video} crop={props.crop} faceY={props.faceY} zoom={props.zoom} />
      {/* تظليل خفيف أعلى وأسفل لقراءة العنوان والترجمة على أي خلفية */}
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 52%, rgba(0,0,0,0.45) 100%)',
        }}
      />
      <TopBar label={props.topic?.label ?? null} watermark={props.watermark} style={props.style} fontFamily={fontFamily} />
      <HookTitle text={props.hook.text} seconds={props.hook.seconds} style={props.style} fontFamily={fontFamily} />
      <SpecCallouts callouts={props.callouts} style={props.style} fontFamily={fontFamily} avoidUntil={props.hook.seconds} />
      <Captions pages={props.captions} style={props.style} fontFamily={fontFamily} />
      {music.src ? (
        <Html5Audio
          src={staticFile(music.src)}
          loop
          loopVolumeCurveBehavior="extend"
          volume={(f) => {
            const t = f / fps;
            const fade = Math.min(
              interpolate(t, [0, 1], [0, 1], { extrapolateRight: 'clamp' }),
              interpolate(f, [durationInFrames - 1.5 * fps, durationInFrames], [1, 0], { extrapolateLeft: 'clamp' }),
            );
            return duckedVolume(speech, t, music) * fade;
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
