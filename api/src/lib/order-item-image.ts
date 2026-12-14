/**
 * Photo of an order piece («صورة القطعة», migrations 0029 + 0033): the product photo tagged with
 * the ordered colour, else the product's main photo (first by sort_order) — read live from the
 * catalogue through the product the piece came from (`order_items.product_id`, kept even when the
 * store deletes the size/colour), else the snapshot taken at the order (`order_items.image_url`),
 * so a piece is never shown without its photo while the product ever had one.
 * `oi` must be the order_items alias in the enclosing query.
 */
export const ORDER_ITEM_IMAGE_SQL = `COALESCE(
    (SELECT i.url
       FROM product_images i
      WHERE i.product_id = COALESCE(oi.product_id, (SELECT iv.product_id FROM product_variants iv WHERE iv.id = oi.variant_id))
      ORDER BY (i.color_name_ar = oi.color_name_ar) IS TRUE DESC, i.sort_order
      LIMIT 1),
    oi.image_url)`;

/** Up to `n` photos of an order's pieces (biggest line first), for order lists. `o` = orders alias. */
export const orderThumbsSql = (n = 3) => `ARRAY(
    SELECT img FROM (
      SELECT ${ORDER_ITEM_IMAGE_SQL} AS img, oi.line_total, oi.id
        FROM order_items oi WHERE oi.order_id = o.id
    ) t WHERE img IS NOT NULL ORDER BY line_total DESC, id LIMIT ${n})`;
