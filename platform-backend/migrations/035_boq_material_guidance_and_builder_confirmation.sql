-- Add architect material guidance fields to BOQ versions.
ALTER TABLE boqs
  ADD COLUMN IF NOT EXISTS material_specification TEXT,
  ADD COLUMN IF NOT EXISTS brand_guidance TEXT,
  ADD COLUMN IF NOT EXISTS spec_document_url TEXT;

-- Builder confirmation that BOQ guidance/specs were reviewed before estimate submission.
CREATE TABLE IF NOT EXISTS boq_builder_spec_confirmations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  boq_id UUID NOT NULL REFERENCES boqs(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  builder_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  confirmed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmation_message TEXT NOT NULL,
  comments TEXT,
  has_substitutes BOOLEAN NOT NULL DEFAULT false,
  substitute_details TEXT,
  confirmed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_boq_builder_spec_confirmations
  ON boq_builder_spec_confirmations (boq_id, builder_org_id);

CREATE INDEX IF NOT EXISTS idx_boq_builder_spec_confirmations_project_org
  ON boq_builder_spec_confirmations (project_id, builder_org_id);
