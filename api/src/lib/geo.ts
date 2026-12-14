/**
 * Map positions for «إدارة العمليات» without paid geocoding: customer addresses have no coordinates,
 * so an order is placed at the centre of its district (approximate, flagged `approx`), and a store
 * at its own saved point (`stores.lat/lng`) or else its district. Positions are approximate
 * neighbourhood centres — good enough to see where the work is, never for navigation.
 */
export interface LatLng {
  lat: number;
  lng: number;
}
export interface MapPoint extends LatLng {
  /** true = district/city centre, not an exact address. */
  approx: boolean;
}

/**
 * Tripoli neighbourhoods (approximate centres), with their written names. The first of two names
 * for one place (أبو سليم / بوسليم) is the one shown. Looked up through `normaliseArea`.
 */
const TRIPOLI_AREAS: [string, LatLng][] = [
  ['ميدان الشهداء', { lat: 32.8945, lng: 13.1802 }],
  ['المدينة القديمة', { lat: 32.897, lng: 13.177 }],
  ['ذات العماد', { lat: 32.897, lng: 13.188 }],
  ['الظهرة', { lat: 32.892, lng: 13.193 }],
  ['شارع الجمهورية', { lat: 32.883, lng: 13.182 }],
  ['المنصورة', { lat: 32.879, lng: 13.19 }],
  ['الدريبي', { lat: 32.885, lng: 13.197 }],
  ['فشلوم', { lat: 32.88, lng: 13.196 }],
  ['بن عاشور', { lat: 32.879, lng: 13.2 }],
  ['زاوية الدهماني', { lat: 32.889, lng: 13.205 }],
  ['النوفليين', { lat: 32.884, lng: 13.212 }],
  ['راس حسن', { lat: 32.888, lng: 13.215 }],
  ['سيدي المصري', { lat: 32.878, lng: 13.224 }],
  ['الهاني', { lat: 32.882, lng: 13.23 }],
  ['سوق الجمعة', { lat: 32.892, lng: 13.24 }],
  ['عرادة', { lat: 32.887, lng: 13.255 }],
  ['تاجوراء', { lat: 32.882, lng: 13.35 }],
  ['باب بن غشير', { lat: 32.87, lng: 13.185 }],
  ['الفلاح', { lat: 32.858, lng: 13.17 }],
  ['أبو سليم', { lat: 32.856, lng: 13.179 }],
  ['بوسليم', { lat: 32.856, lng: 13.179 }],
  ['الهضبة', { lat: 32.844, lng: 13.199 }],
  ['الهضبة الخضراء', { lat: 32.844, lng: 13.199 }],
  ['الفرناج', { lat: 32.855, lng: 13.205 }],
  ['النجيلة', { lat: 32.865, lng: 13.22 }],
  ['صلاح الدين', { lat: 32.83, lng: 13.215 }],
  ['خلة الفرجان', { lat: 32.825, lng: 13.201 }],
  ['عين زارة', { lat: 32.818, lng: 13.258 }],
  ['السبعة', { lat: 32.805, lng: 13.265 }],
  ['طريق المطار', { lat: 32.815, lng: 13.18 }],
  ['قرجي', { lat: 32.869, lng: 13.15 }],
  ['قرقارش', { lat: 32.864, lng: 13.13 }],
  ['الأندلس', { lat: 32.874, lng: 13.116 }],
  ['السياحية', { lat: 32.876, lng: 13.123 }],
  ['غوط الشعال', { lat: 32.856, lng: 13.122 }],
  ['الحشان', { lat: 32.846, lng: 13.133 }],
  ['السراج', { lat: 32.84, lng: 13.105 }],
  ['الكريمية', { lat: 32.81, lng: 13.105 }],
  ['جنزور', { lat: 32.828, lng: 13.02 }],
  ['قصر بن غشير', { lat: 32.69, lng: 13.18 }],
];
const TRIPOLI: Record<string, LatLng> = {};
for (const [name, point] of TRIPOLI_AREAS) TRIPOLI[normaliseArea(name)] ??= point;

/** City centres (fallback when the district is unknown). */
const CITIES: Record<string, LatLng> = {
  'طرابلس': { lat: 32.8872, lng: 13.1913 },
  'بنغازي': { lat: 32.1167, lng: 20.0667 },
  'مصراته': { lat: 32.3754, lng: 15.0925 },
  'الزاويه': { lat: 32.7571, lng: 12.7276 },
  'زليتن': { lat: 32.4674, lng: 14.5687 },
  'الخمس': { lat: 32.6486, lng: 14.2619 },
  'سبها': { lat: 27.0377, lng: 14.4283 },
  'البيضاء': { lat: 32.7627, lng: 21.7551 },
  'طبرق': { lat: 32.0836, lng: 23.9764 },
  'درنه': { lat: 32.767, lng: 22.6367 },
  'غريان': { lat: 32.1722, lng: 13.0203 },
  'صبراته': { lat: 32.7933, lng: 12.4885 },
  'سرت': { lat: 31.2089, lng: 16.5887 },
};

/** Same idea as the search normaliser: أ/إ/آ → ا, ة → ه, ى → ي, no harakat/tatweel, no «حي»/«منطقة». */
export function normaliseArea(s: string): string {
  return s
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/^\s*(حي|منطقه|منطقة)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function findDistrict(district: string): LatLng | null {
  const d = normaliseArea(district);
  if (!d) return null;
  if (TRIPOLI[d]) return TRIPOLI[d];
  const bare = d.replace(/^ال/, '');
  // Longest key first, so «الهضبه الخضراء» wins over «الهضبه».
  for (const key of Object.keys(TRIPOLI).sort((a, b) => b.length - a.length)) {
    const k = key.replace(/^ال/, '');
    if (d.includes(key) || bare.includes(k) || (bare.length >= 3 && k.includes(bare))) return TRIPOLI[key]!;
  }
  return null;
}

/** Small stable offset (≈ ±250 m) so several orders of one district do not hide each other. */
function spread(seed: string): LatLng {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const a = ((h >>> 0) % 1000) / 1000;
  const b = (((h >>> 10) >>> 0) % 1000) / 1000;
  return { lat: (a - 0.5) * 0.005, lng: (b - 0.5) * 0.005 };
}

/**
 * Where to draw something: an exact point when known, else its district (Tripoli), else its city
 * centre; `seed` (an id) spreads approximate points a little. null = nothing sensible to draw.
 */
export function placeOnMap(input: {
  exact?: LatLng | null;
  city?: string | null;
  district?: string | null;
  seed: string;
}): MapPoint | null {
  if (input.exact) return { ...input.exact, approx: false };
  const city = input.city ? normaliseArea(input.city) : '';
  const base = (city === 'طرابلس' || !city) && input.district ? findDistrict(input.district) : null;
  const centre = base ?? (city ? CITIES[city] : null);
  if (!centre) return null;
  const o = spread(input.seed);
  return { lat: centre.lat + o.lat, lng: centre.lng + o.lng, approx: true };
}

/**
 * «منطقة التوصيل» on the map: Greater Tripoli (Janzour → Tajoura, the sea → Qasr Bin Ghashir).
 * A pin outside this box is refused when an address is saved (Tripoli only at launch).
 */
export const TRIPOLI_BOUNDS = { south: 32.62, north: 32.97, west: 12.9, east: 13.48 } as const;

export function inTripoli(p: LatLng): boolean {
  return (
    p.lat >= TRIPOLI_BOUNDS.south &&
    p.lat <= TRIPOLI_BOUNDS.north &&
    p.lng >= TRIPOLI_BOUNDS.west &&
    p.lng <= TRIPOLI_BOUNDS.east
  );
}

/** The closest named Tripoli neighbourhood to a pin (its written name), for the driver and the store. */
export function nearestDistrict(p: LatLng): string | null {
  if (!inTripoli(p)) return null;
  let best: string | null = null;
  let bestD = Infinity;
  const k = Math.cos((p.lat * Math.PI) / 180);
  for (const [name, c] of TRIPOLI_AREAS) {
    const d = (c.lat - p.lat) ** 2 + ((c.lng - p.lng) * k) ** 2;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}

/** A pin to 6 decimals (~10 cm): what is stored and shared. */
export const roundPoint = (p: LatLng): LatLng => ({
  lat: Math.round(p.lat * 1e6) / 1e6,
  lng: Math.round(p.lng * 1e6) / 1e6,
});

/** One-tap link that opens Google Maps (app or site) at the pin. */
export function googleMapsUrl(p: LatLng): string {
  const r = roundPoint(p);
  return `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`;
}
