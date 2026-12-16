-- Add soft-revoke support for invite cancellation in architect invite management.
ALTER TABLE user_invites
ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_user_invites_cancelled_at
  ON user_invites(cancelled_at);
