export type Word = { text: string; start: number; end: number };
export type CaptionPage = { start: number; end: number; words: Word[] };

export type ReelStyle = {
  /** «brand» = IBM Plex Sans Arabic (خط هوية ستايلو، من الملفات المحلية) أو «cairo» (Google Fonts). */
  font: 'brand' | 'cairo';
  textColor: string;
  highlightColor: string;
  highlightTextColor: string;
  hookBackground: string;
  hookTextColor: string;
  hookAccent: string;
  /** موضع الترجمة عمودياً (0 = أعلى، 1 = أسفل). */
  captionY: number;
  captionFontSize: number;
  hookFontSize: number;
};

export type ReelProps = {
  fps: number;
  durationInFrames: number;
  video: { src: string; width: number; height: number };
  captions: CaptionPage[];
  hook: { text: string; seconds: number };
  /** مركز الوجه (نسبة من عرض المصدر) عبر الزمن. */
  crop: { t: number; x: number }[];
  /** موضع الوجه عمودياً (نسبة) — مركز الزوم. */
  faceY: number;
  zoom: { t: number; scale: number }[];
  music: { src: string | null; volume: number; duckedVolume: number };
  speech: { start: number; end: number }[];
  style: ReelStyle;
  /** شارة الموضوع (مراجعة، عرض، كاميرا…) أو null. */
  topic: { label: string } | null;
  /** بطاقات المواصفات/الأسعار عند نطقها. */
  callouts: Callout[];
  /** اسم المحل أعلى الشاشة (أو null). */
  watermark: string | null;
};

export type Callout = { t: number; until: number; kind: string; text: string };
