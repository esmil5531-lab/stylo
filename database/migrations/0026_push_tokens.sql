-- Push notifications («الإشعارات الفورية»): one row per device (Expo push token).
-- A device belongs to the account signed in on it (signing in with another account moves it);
-- signing out or deleting the account removes it; Expo's «DeviceNotRegistered» drops it too.
BEGIN;

CREATE TABLE push_tokens (
  token        TEXT PRIMARY KEY CHECK (token ~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,200}\]$'),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform     TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);

ALTER TABLE push_tokens ENABLE ROW LEVEL SECURITY;

COMMIT;
