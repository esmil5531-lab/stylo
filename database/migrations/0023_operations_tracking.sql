-- 0023 — «إدارة العمليات» (owner request, Dec 2026): live map of Tripoli for the general manager and
-- operations staff.
--   * drivers.last_lat / last_lng / last_location_at: the last position the driver app sent (while the
--     driver screen is open and the driver is not offline, and on every pick-up / delivery action).
--   * stores.lat / lng: the store's exact place, set by staff on the operations map (optional; without
--     it the map places the store by its district).
--   * permissions: `operations.view` (super admin, operations manager, dispatcher) and `launch.reset`
--     (super admin only: sees the launch reset plan; the reset itself is a command-line tool).
BEGIN;

ALTER TABLE drivers
  ADD COLUMN last_lat         DOUBLE PRECISION,
  ADD COLUMN last_lng         DOUBLE PRECISION,
  ADD COLUMN last_location_at TIMESTAMPTZ,
  ADD CONSTRAINT drivers_location_range CHECK (
    (last_lat IS NULL AND last_lng IS NULL AND last_location_at IS NULL)
    OR (last_lat BETWEEN -90 AND 90 AND last_lng BETWEEN -180 AND 180 AND last_location_at IS NOT NULL));

ALTER TABLE stores
  ADD COLUMN lat DOUBLE PRECISION,
  ADD COLUMN lng DOUBLE PRECISION,
  ADD CONSTRAINT stores_location_range CHECK (
    (lat IS NULL AND lng IS NULL) OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180));

UPDATE staff_roles SET permissions = array_append(permissions, 'operations.view')
 WHERE key IN ('super_admin', 'operations_manager', 'dispatcher') AND NOT 'operations.view' = ANY (permissions);
UPDATE staff_roles SET permissions = array_append(permissions, 'launch.reset')
 WHERE key = 'super_admin' AND NOT 'launch.reset' = ANY (permissions);

COMMIT;
