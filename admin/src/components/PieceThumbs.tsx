/**
 * Small photos of an order's pieces (orders list, operations, returns, dashboard): staff and
 * stores see what was ordered without opening the order. A piece without any photo gets a
 * neutral tile, never an empty gap.
 */
export function PieceThumbs({ urls, size = 40, label }: { urls: (string | null | undefined)[]; size?: number; label?: string }) {
  if (urls.length === 0) return null;
  return (
    <span className="piece-thumbs" aria-label={label ?? 'صور القطع'}>
      {urls.map((u, i) =>
        u ? (
          <img key={`${u}-${i}`} src={u} alt="" loading="lazy" width={size} height={Math.round(size * 1.25)} />
        ) : (
          <span key={`none-${i}`} className="piece-thumb-none" style={{ width: size, height: Math.round(size * 1.25) }} aria-hidden="true" />
        ),
      )}
    </span>
  );
}
