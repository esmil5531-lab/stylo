// تحويل عينات موضع الوجه إلى مسار كاميرا ناعم لإعادة التأطير 9:16.

/**
 * @param {{width:number,height:number,duration:number,samples:Array<{t:number,x:number|null}>}} track
 * @returns {Array<{t:number,x:number}>} مركز الإطار المطلوب (نسبة من عرض المصدر) عبر الزمن
 */
export function cropPath(track, { deadZone = 0.06, follow = 0.35, fastFollow = 0.6, window = 5 } = {}) {
  const samples = track.samples ?? [];
  if (!samples.length) return [{ t: 0, x: 0.5 }];
  // 1) سدّ الفجوات: آخر موضع معروف، أو أول موضع لاحق، أو المنتصف
  const xs = samples.map((s) => s.x);
  const firstKnown = xs.find((x) => x != null);
  let last = firstKnown ?? 0.5;
  const filled = xs.map((x) => (x == null ? last : (last = x)));
  // 2) مرشّح وسيط لإزالة الاكتشافات الخاطئة اللحظية
  const half = Math.floor(window / 2);
  const median = filled.map((_, i) => {
    const w = filled.slice(Math.max(0, i - half), i + half + 1).sort((a, b) => a - b);
    return w[Math.floor(w.length / 2)];
  });
  // 3) كاميرا «كسولة»: لا تتحرك إلا إذا خرج الوجه من المنطقة الميتة، ثم تلحق به بنعومة
  let cam = median[0];
  let target = cam;
  const path = [];
  for (let i = 0; i < median.length; i++) {
    if (Math.abs(median[i] - target) > deadZone) target = median[i];
    // قفزة كبيرة (لقطة جديدة / شخص آخر): نلحق أسرع
    cam += (target - cam) * (Math.abs(target - cam) > 0.25 ? fastFollow : follow);
    path.push({ t: samples[i].t, x: Math.round(cam * 10000) / 10000 });
  }
  // 4) تقليل النقاط: نحذف النقاط داخل فترات الثبات فقط، ونُبقي بداية كل حركة ونهايتها
  //    (وإلا انزلقت الكاميرا ببطء طوال الفترة الثابتة السابقة للحركة)
  const still = (a, b) => Math.abs(a.x - b.x) < 0.0005;
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const prev = path[i - 1];
    const next = path[i + 1];
    if (!prev || !next || !still(prev, path[i]) || !still(path[i], next)) out.push(path[i]);
  }
  return out;
}

/**
 * لحظات الزوم: كل «every» ثانية تقريباً، تُزاح إلى أقرب بداية صفحة ترجمة لتبدو مقصودة.
 * @returns {Array<{t:number, scale:number}>}
 */
export function zoomKeyframes(duration, pageStarts, { every = 4, levels = [1.0, 1.12, 1.0, 1.18] } = {}) {
  const out = [{ t: 0, scale: levels[0] }];
  let k = 1;
  for (let t = every; t < duration - 1.5; t += every) {
    const near = pageStarts.reduce((best, s) => (Math.abs(s - t) < Math.abs(best - t) ? s : best), Infinity);
    const at = Math.abs(near - t) <= 1.2 ? near : t;
    if (at - out[out.length - 1].t < 2) continue;
    out.push({ t: Math.round(at * 1000) / 1000, scale: levels[k % levels.length] });
    k += 1;
  }
  return out;
}
