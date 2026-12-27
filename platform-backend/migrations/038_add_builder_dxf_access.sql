-- Allow admins to enable paid DXF Takeoff (and BBS) access for individual builder accounts.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS dxf_takeoff_enabled BOOLEAN NOT NULL DEFAULT FALSE;
