"""تتبّع وجه المتحدث لإعادة التأطير 9:16.

الاستخدام:
  python facetrack.py <input> <output.json> [--fps 5]

المخرج:
  { "width", "height", "duration",
    "samples": [ { "t", "x", "y", "size" } | { "t", "x": null } ] }
  x و y مركز الوجه نسبةً لعرض/ارتفاع الإطار (0..1)، size = عرض الوجه / عرض الإطار.
"""
import argparse
import json
import sys

import cv2


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--fps", type=float, default=5.0)
    ap.add_argument("--work-width", type=int, default=480)
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        # مثلاً مسار فيه حروف عربية على Windows: نكمل بتأطير في المنتصف بدل إيقاف الإنتاج
        print(f"[face] cannot open {args.input} - using a centred crop", file=sys.stderr)
        with open(args.output, "w", encoding="utf-8") as f:
            json.dump({"width": 0, "height": 0, "duration": 0, "samples": []}, f)
        return 0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = frames / src_fps if frames > 0 else 0

    base = cv2.data.haarcascades
    frontal = cv2.CascadeClassifier(base + "haarcascade_frontalface_default.xml")
    profile = cv2.CascadeClassifier(base + "haarcascade_profileface.xml")

    scale = min(1.0, args.work_width / max(width, 1))
    step = max(1, round(src_fps / args.fps))
    samples = []
    prev = None
    idx = 0
    while True:
        ok = cap.grab()
        if not ok:
            break
        if idx % step == 0:
            ok, frame = cap.retrieve()
            if not ok:
                break
            small = cv2.resize(frame, None, fx=scale, fy=scale) if scale < 1 else frame
            gray = cv2.equalizeHist(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY))
            sw, sh = gray.shape[1], gray.shape[0]
            min_side = max(24, int(sw * 0.06))
            faces = list(frontal.detectMultiScale(gray, 1.1, 5, minSize=(min_side, min_side)))
            if not faces:
                faces = list(profile.detectMultiScale(gray, 1.1, 5, minSize=(min_side, min_side)))
                # الوجه الجانبي الآخر: اقلب الصورة
                if not faces:
                    flipped = cv2.flip(gray, 1)
                    for (x, y, w, h) in profile.detectMultiScale(flipped, 1.1, 5, minSize=(min_side, min_side)):
                        faces.append((sw - x - w, y, w, h))
            t = round(idx / src_fps, 3)
            if faces:
                # الأكبر هو المتحدث غالباً؛ ونفضّل القريب من الموضع السابق لتجنّب القفز بين الأشخاص
                def score(f):
                    x, y, w, h = f
                    s = w * h
                    if prev is not None:
                        cx = (x + w / 2) / sw
                        s *= 1.0 / (1.0 + 4.0 * abs(cx - prev))
                    return s

                x, y, w, h = max(faces, key=score)
                cx = (x + w / 2) / sw
                cy = (y + h / 2) / sh
                prev = cx
                samples.append({"t": t, "x": round(cx, 4), "y": round(cy, 4), "size": round(w / sw, 4)})
            else:
                samples.append({"t": t, "x": None})
        idx += 1
    cap.release()

    if duration <= 0 and samples:
        duration = samples[-1]["t"]
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump({"width": width, "height": height, "duration": round(duration, 3), "samples": samples}, f)
    found = sum(1 for s in samples if s["x"] is not None)
    print(f"[face] {found}/{len(samples)} frames with a face", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
