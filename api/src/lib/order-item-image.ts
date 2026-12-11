/**
 * Photo of an order piece («صورة القطعة», migration 0029): the product photo tagged with the
 * ordered colour, else the product's main photo (first by sort_order). Read live from the
 * catalogue through the variant, so a piece whose variant was deleted has none (null).
 * `oi` must be the order_items alias in the enclosing query.
 */
export const ORDER_ITEM_IMAGE_SQL = `(SELECT i.url
     FROM product_variants iv
     JOIN product_images i ON i.product_id = iv.product_id
    WHERE iv.id = oi.variant_id
    ORDER BY (i.color_name_ar = oi.color_name_ar) IS TRUE DESC, i.sort_order
    LIMIT 1)`;
