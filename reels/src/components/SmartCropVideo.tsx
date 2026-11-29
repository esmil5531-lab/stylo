import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { valueAt, zoomAt } from '../timeline';
import type { ReelProps } from '../types';

/**
 * يملأ إطار 9:16 بالفيديو (cover) ويحرّك «الكاميرا» أفقياً لتتبع وجه المتحدث،
 * مع زوم حول الوجه نفسه.
 */
export const SmartCropVideo: React.FC<Pick<ReelProps, 'video' | 'crop' | 'faceY' | 'zoom'>> = ({ video, crop, faceY, zoom }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;

  const scale = Math.max(width / video.width, height / video.height);
  const sw = video.width * scale;
  const sh = video.height * scale;
  const cx = valueAt(crop, t);
  const left = Math.min(0, Math.max(width - sw, width / 2 - cx * sw));
  const top = (height - sh) / 2;
  const z = zoomAt(zoom, t);

  return (
    <AbsoluteFill style={{ backgroundColor: '#000', overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          width: sw,
          height: sh,
          left,
          top,
          transform: `scale(${z})`,
          transformOrigin: `${cx * sw}px ${faceY * sh}px`,
        }}
      >
        {video.src ? (
          <OffthreadVideo src={staticFile(video.src)} style={{ width: '100%', height: '100%' }} />
        ) : (
          <AbsoluteFill style={{ background: 'linear-gradient(160deg, #13324A, #0B1F2E)' }} />
        )}
      </div>
    </AbsoluteFill>
  );
};
