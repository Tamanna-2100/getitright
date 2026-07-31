CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE platform_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'editor', 'reviewer', 'harvester')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  category text NOT NULL,
  description text NOT NULL,
  homepage_url text NOT NULL,
  api_base_url text,
  access_method text NOT NULL,
  requires_api_key boolean NOT NULL DEFAULT false,
  trust_tier smallint NOT NULL DEFAULT 1 CHECK (trust_tier BETWEEN 1 AND 5),
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ingestion_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  initiated_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  trigger_type text NOT NULL CHECK (trigger_type IN ('manual', 'scheduled', 'backfill', 'webhook')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'partial')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  records_fetched integer NOT NULL DEFAULT 0,
  records_inserted integer NOT NULL DEFAULT 0,
  records_updated integer NOT NULL DEFAULT 0,
  error_summary text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE raw_ingestion_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ingestion_run_id uuid NOT NULL REFERENCES ingestion_runs(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  external_record_id text NOT NULL,
  content_hash text NOT NULL,
  harvested_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL,
  normalized_status text NOT NULL DEFAULT 'pending' CHECK (normalized_status IN ('pending', 'normalized', 'rejected', 'duplicate')),
  normalization_notes text,
  UNIQUE (source_id, external_record_id, content_hash)
);

CREATE TABLE facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fact_key text NOT NULL UNIQUE,
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  lifecycle_status text NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN ('active', 'under_review', 'archived')),
  origin_source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fact_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fact_id uuid NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
  revision_number integer NOT NULL,
  common_myth text NOT NULL,
  empirical_fact text NOT NULL,
  evidence_summary text,
  provenance_note text,
  status text NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'current', 'rejected', 'superseded')),
  validation_score numeric(5,2),
  source_confidence numeric(5,2),
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(common_myth, '') || ' ' ||
      coalesce(empirical_fact, '') || ' ' ||
      coalesce(evidence_summary, '')
    )
  ) STORED,
  created_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE (fact_id, revision_number)
);

CREATE UNIQUE INDEX fact_revisions_one_current_per_fact_idx
  ON fact_revisions (fact_id)
  WHERE status = 'current';

CREATE INDEX fact_revisions_search_vector_idx
  ON fact_revisions USING gin (search_vector);

CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fact_revision_tags (
  fact_revision_id uuid NOT NULL REFERENCES fact_revisions(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY (fact_revision_id, tag_id)
);

CREATE TABLE citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  citation_type text NOT NULL DEFAULT 'reference' CHECK (citation_type IN ('reference', 'dataset', 'paper', 'biography', 'patent', 'archive')),
  title text NOT NULL,
  normalized_url text NOT NULL UNIQUE,
  publisher text,
  doi text,
  publication_year integer,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX citations_doi_idx ON citations (doi);

CREATE TABLE fact_revision_citations (
  fact_revision_id uuid NOT NULL REFERENCES fact_revisions(id) ON DELETE CASCADE,
  citation_id uuid NOT NULL REFERENCES citations(id) ON DELETE RESTRICT,
  is_primary boolean NOT NULL DEFAULT false,
  locator text,
  excerpt text,
  confidence_score numeric(5,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fact_revision_id, citation_id)
);

CREATE TABLE review_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fact_revision_id uuid NOT NULL REFERENCES fact_revisions(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'needs_more_evidence')),
  rationale text,
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  decided_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE VIEW current_fact_cards AS
SELECT
  f.id AS fact_id,
  f.fact_key,
  c.slug AS category_slug,
  c.name AS category_name,
  fr.id AS revision_id,
  fr.revision_number,
  fr.common_myth,
  fr.empirical_fact,
  fr.evidence_summary,
  fr.provenance_note,
  fr.created_at,
  fr.reviewed_at,
  array_remove(array_agg(DISTINCT t.name), NULL) AS sub_tags,
  array_remove(array_agg(DISTINCT ci.normalized_url), NULL) AS citation_urls,
  count(DISTINCT ci.id) AS citation_count
FROM facts f
JOIN categories c ON c.id = f.category_id
JOIN fact_revisions fr ON fr.fact_id = f.id AND fr.status = 'current'
LEFT JOIN fact_revision_tags frt ON frt.fact_revision_id = fr.id
LEFT JOIN tags t ON t.id = frt.tag_id
LEFT JOIN fact_revision_citations frc ON frc.fact_revision_id = fr.id
LEFT JOIN citations ci ON ci.id = frc.citation_id
GROUP BY f.id, f.fact_key, c.slug, c.name, fr.id, fr.revision_number, fr.common_myth, fr.empirical_fact, fr.evidence_summary, fr.provenance_note, fr.created_at, fr.reviewed_at;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER set_platform_users_updated_at
BEFORE UPDATE ON platform_users
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER set_categories_updated_at
BEFORE UPDATE ON categories
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER set_sources_updated_at
BEFORE UPDATE ON sources
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER set_facts_updated_at
BEFORE UPDATE ON facts
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER set_citations_updated_at
BEFORE UPDATE ON citations
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();
