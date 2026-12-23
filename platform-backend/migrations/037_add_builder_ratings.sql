-- Migration 037: Builder ratings based on awarded projects
-- Lets architects rate the awarded builder on a project (1-5 overall + optional categories),
-- aggregated across awarded projects on the platform for the Builder Directory.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS builder_ratings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  award_id UUID REFERENCES awards(id) ON DELETE SET NULL,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  builder_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  rated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rated_by_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  quality_rating SMALLINT CHECK (quality_rating IS NULL OR quality_rating BETWEEN 1 AND 5),
  timeliness_rating SMALLINT CHECK (timeliness_rating IS NULL OR timeliness_rating BETWEEN 1 AND 5),
  budget_rating SMALLINT CHECK (budget_rating IS NULL OR budget_rating BETWEEN 1 AND 5),
  communication_rating SMALLINT CHECK (communication_rating IS NULL OR communication_rating BETWEEN 1 AND 5),
  review_comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, builder_org_id, rated_by_org_id)
);

CREATE INDEX IF NOT EXISTS idx_builder_ratings_builder_org ON builder_ratings(builder_org_id);
CREATE INDEX IF NOT EXISTS idx_builder_ratings_project ON builder_ratings(project_id);
CREATE INDEX IF NOT EXISTS idx_builder_ratings_award ON builder_ratings(award_id);
