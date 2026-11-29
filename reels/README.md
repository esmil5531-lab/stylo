# مصنع الريلز (Automated Reels Factory)

يحوّل الفيديوهات الخام في `raw_videos/` إلى ريلز 9:16 (1080×1920) جاهزة للنشر في `final_reels/` بأمر واحد.

```
raw_videos/*.mp4
   │ 1. Whisper (faster-whisper) — تفريغ عربي بتوقيت كل كلمة
   │ 2. اقتراح أقوى المقاطع (30–60 ث بعد حذف الصمت) + عنوان جذاب
   ▼
لكل مقطع:
   │ 3. قص دقيق (FFmpeg)
   │ 4. حذف الصمت (auto-editor) → إيقاع سريع
   │ 5. تنقية الصوت: highpass + afftdn + loudnorm بمرورين (−14 LUFS)
   │ 6. تفريغ المقطع النهائي من جديد (التوقيتات تغيّرت بعد القص)
   │ 7. تتبّع وجه المتحدث (OpenCV) → مسار كاميرا ناعم
   ▼
Remotion (src/Reel.tsx):
   إعادة تأطير ذكية 9:16 · ترجمة 3–4 كلمات مع تمييز الكلمة المنطوقة · عنوان أول 3 ثوانٍ
   · زوم ديناميكي كل ~4 ث · موسيقى من assets/music مع خفض تلقائي أثناء الكلام
   ▼
final_reels/<id>.mp4 + <id>.srt + <id>.json
```

## التثبيت (مرة واحدة)

المتطلبات: **Node 20+**، **Python 3.9+**، **FFmpeg** (`ffmpeg` و `ffprobe` في PATH).

```bash
npm run reels:setup     # من جذر المستودع: يثبّت Remotion وينشئ reels/.venv (faster-whisper + auto-editor + OpenCV)
```

أول تشغيل يحمّل نموذج Whisper من HuggingFace (مرة واحدة، ~1.5 GB للنموذج `medium`).

## الاستخدام

```bash
npm run make-reels      # من جذر المستودع أو من reels/
```

يفحص `raw_videos/`، يطبع المقاطع المقترحة مع درجاتها، ويحفظها في `final_reels/plan.json`، ثم ينتجها كلها.

**مراجعة قبل الإنتاج** (من `reels/`):

```bash
npm run suggest                                   # الاقتراحات فقط → final_reels/plan.json
# عدّلي في plan.json: hookTitle (العنوان)، start/end (بالثواني من الفيديو الأصلي)، enabled: false لاستبعاد مقطع
npm run make-reels -- --plan final_reels/plan.json
```

خيارات: `--count 2` (ريلز لكل فيديو) · `--only <جزء من اسم الملف>` · `--model large-v3-turbo` · `--font cairo` · `--no-music` · `--force` (إعادة التفريغ) · `--clean` (حذف الملفات المؤقتة `.work/`).

لكل ريل: `*.mp4` (H.264 + AAC)، `*.srt` (ترجمة منفصلة لمن يريد رفعها)، `*.json` (المصدر والتوقيت والعنوان والنص).

## الإعدادات — `reels.config.json`

| المفتاح | المعنى |
|---|---|
| `clips.minSeconds/maxSeconds/perVideo` | طول الريل بعد حذف الصمت (30–60) وعدد الريلز لكل فيديو |
| `whisper.model` | `auto` = `large-v3-turbo` على كرت شاشة NVIDIA، وإلا `medium`. للدقة الأعلى على المعالج: `large-v3` (أبطأ) |
| `silence.threshold/margin/minCut` | حساسية حذف الصمت في auto-editor (`0.04` = 4% من أعلى مستوى) |
| `audio.loudness` | مستوى الصوت النهائي (−14 LUFS = معيار إنستغرام/تيك توك) |
| `hook.seconds/maxWords` | مدة العنوان وطوله |
| `captions.maxWords/minWords` | كلمات الترجمة في كل مرة |
| `zoom.every/levels` | الزوم كل كم ثانية ومستوياته |
| `music.volume/duckedVolume` | صوت الموسيقى بدون كلام / أثناء الكلام |
| `style` | الألوان (هوية ستايلو: كحلي/تركوازي/عاجي)، `font`: `brand` (IBM Plex Sans Arabic) أو `cairo`، موضع الترجمة وحجم الخط |
| `render.crf/concurrency/browserExecutable` | جودة الفيديو، عدد الإطارات المتوازية، مسار Chrome (اختياري) |

## كيف يُختار «أقوى مقطع»؟

`scripts/lib/select.mjs` يجرّب كل مقطع يبدأ وينتهي عند حدود جمل Whisper وطوله 30–60 ث كلاماً، ويعطيه درجة:
قوة البداية 30% (سؤال، أرقام، كلمات مثل «كيف/ليش/سر/أفضل/انتبهي/لا تشتري…») · الإيقاع 20% (2.2–3.4 كلمة/ث) · قلة الصمت 15% · وضوح الكلام 15% (ثقة Whisper) · نهاية مكتملة 10% · قرب الطول من 45 ث 10%.
ثم يأخذ الأعلى بدون تداخل. العنوان = الجملة الأولى إن كانت قوية، وإلا أقوى جملة في أول المقطع (≤ 7 كلمات) — راجعيه في `plan.json`، فهو أهم ما يجذب المشاهد.

## التعديل على القالب

```bash
npm run studio       # Remotion Studio (من reels/، بعد تشغيل واحد على الأقل): معاينة حيّة للقالب
```

- `src/components/SmartCropVideo.tsx` — التأطير والزوم
- `src/components/Captions.tsx` — الترجمة المتحركة (RTL)
- `src/components/HookTitle.tsx` — العنوان
- `src/timeline.ts` — منحنيات الزوم وخفض الموسيقى

## اختبارات

```bash
npm test             # منطق الاختيار والترجمة والتأطير
npm run typecheck
```

## ملاحظات

- **رخصة Remotion:** مجانية للأفراد والشركات حتى 3 موظفين؛ الشركات الأكبر تحتاج رخصة شركة (remotion.dev/license).
- **السرعة:** على معالج عادي يأخذ ريل 45 ث ≈ 3–5 دقائق (التفريغ + التصيير). كرت NVIDIA يسرّع Whisper كثيراً.
- **فيديو عمودي أصلاً (9:16):** يُستخدم كما هو (التتبّع لا يقص شيئاً)، مع بقية المؤثرات.
- **أكثر من متحدث:** التتبّع يفضّل أكبر وجه وأقربه للموضع السابق، فلا يقفز بين الأشخاص إلا إذا تغيّر المتحدث بوضوح.
