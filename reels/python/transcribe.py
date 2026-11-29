"""تفريغ الصوت بالكلمة: faster-whisper → JSON.

الاستخدام:
  python transcribe.py <input> <output.json> [--model auto] [--language ar] [--device auto]

المخرج:
  { "language", "duration", "model",
    "segments": [ { "start", "end", "text", "words": [ { "text", "start", "end", "prob" } ] } ] }
"""
import argparse
import json
import sys
import time


def pick_device(requested: str) -> str:
    if requested != "auto":
        return requested
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() > 0:
            return "cuda"
    except Exception:
        pass
    return "cpu"


def pick_model(requested: str, device: str) -> str:
    if requested != "auto":
        return requested
    # العربية تحتاج نموذجاً متوسطاً على الأقل؛ large-v3-turbo أدق وأسرع على كرت الشاشة
    return "large-v3-turbo" if device == "cuda" else "medium"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--model", default="auto")
    ap.add_argument("--language", default="ar")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--compute-type", default="auto")
    ap.add_argument("--beam-size", type=int, default=5)
    args = ap.parse_args()

    from faster_whisper import WhisperModel

    device = pick_device(args.device)
    model_name = pick_model(args.model, device)
    compute = args.compute_type
    if compute == "auto":
        compute = "float16" if device == "cuda" else "int8"

    t0 = time.time()
    print(f"[whisper] model={model_name} device={device} compute={compute}", file=sys.stderr, flush=True)
    model = WhisperModel(model_name, device=device, compute_type=compute)
    segments, info = model.transcribe(
        args.input,
        language=None if args.language == "auto" else args.language,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 400},
        beam_size=args.beam_size,
        condition_on_previous_text=False,
    )

    out_segments = []
    for seg in segments:
        words = [
            {
                "text": w.word.strip(),
                "start": round(w.start, 3),
                "end": round(w.end, 3),
                "prob": round(w.probability, 3),
            }
            for w in (seg.words or [])
            if w.word.strip()
        ]
        if not words:
            continue
        out_segments.append(
            {"start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text.strip(), "words": words}
        )
        print(f"\r[whisper] {seg.end:7.1f}s / {info.duration:.1f}s", end="", file=sys.stderr, flush=True)

    result = {
        "language": info.language,
        "duration": round(info.duration, 3),
        "model": model_name,
        "segments": out_segments,
    }
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print(f"\r[whisper] done in {time.time() - t0:.1f}s, {len(out_segments)} segments", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
