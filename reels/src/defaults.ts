import type { ReelProps } from './types';

// ألوان هوية ستايلو (brand/tokens.json): كحلي + تركوازي هادئ + عاجي
export const defaultStyle: ReelProps['style'] = {
  font: 'brand',
  textColor: '#FFFFFF',
  highlightColor: '#355E5A',
  highlightTextColor: '#FFFFFF',
  hookBackground: 'rgba(11, 31, 46, 0.92)',
  hookTextColor: '#F8F6F1',
  hookAccent: '#355E5A',
  captionY: 0.66,
  captionFontSize: 76,
  hookFontSize: 62,
};

// خصائص تجريبية لـ Remotion Studio فقط
export const previewProps: ReelProps = {
  fps: 30,
  durationInFrames: 30 * 8,
  video: { src: '', width: 1920, height: 1080 },
  captions: [
    { start: 0.2, end: 1.6, words: [{ text: 'كل', start: 0.2, end: 0.5 }, { text: 'ستايل', start: 0.55, end: 1.0 }, { text: 'في', start: 1.05, end: 1.2 }, { text: 'مكان', start: 1.25, end: 1.6 }] },
    { start: 1.7, end: 2.6, words: [{ text: 'واحد', start: 1.7, end: 2.1 }, { text: 'مع', start: 2.15, end: 2.3 }, { text: 'ستايلو', start: 2.35, end: 2.6 }] },
  ],
  hook: { text: 'كيف تختارين إطلالة العيد؟', seconds: 3 },
  crop: [{ t: 0, x: 0.5 }],
  faceY: 0.4,
  zoom: [{ t: 0, scale: 1 }, { t: 4, scale: 1.12 }],
  music: { src: null, volume: 0.18, duckedVolume: 0.05 },
  speech: [{ start: 0.2, end: 2.6 }],
  style: defaultStyle,
  topic: { label: 'بطارية' },
  callouts: [{ t: 3.2, until: 5.6, kind: 'battery', text: '5000 mAh' }],
  watermark: 'LY MOBILE',
};
