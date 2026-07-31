# Database Schema

This directory defines the live Postgres storage model for `getitright`.

## Core design

- `sources`: trusted upstream institutions and APIs.
- `ingestion_runs`: each harvester execution, whether scheduled or manual.
- `raw_ingestion_records`: immutable harvested payloads before normalization and review.
- `facts`: canonical fact entities.
- `fact_revisions`: versioned claims and evidence summaries, with exactly one current revision per fact.
- `citations`: normalized citation ledger shared across revisions.
- `review_decisions`: reviewer approvals and rejections.
- `audit_log`: change history for compliance and traceability.

## Why versioned revisions exist

A large evidence platform should not overwrite published claims in place. Revisions let you:

- queue new harvested evidence without immediately publishing it,
- compare old and new interpretations of a claim,
- preserve reviewer rationale, and
- expose only approved content to end users.

## Typical ingestion flow

1. Harvester pulls records from trusted sources.
2. Raw payloads land in `raw_ingestion_records`.
3. A normalizer maps upstream data into `facts`, `fact_revisions`, `tags`, and `citations`.
4. Reviewers approve or reject revisions.
5. The app serves only `current_fact_cards` or equivalent approved-query surfaces.

## Recommended next step

Pair this schema with a managed Postgres deployment such as Supabase or Cloud SQL, then move `scripts/harvester.js` to write into staging tables instead of only updating `data/facts.json`.

## Files added for the database-backed path

- `db/schema.sql`: canonical schema definition.
- `supabase/migrations/202607120001_initial_schema.sql`: Supabase-compatible migration entrypoint.
- `scripts/harvester.js`: dual-mode harvester that writes to Postgres when `DATABASE_URL` is set.
- `scripts/api-server.js`: non-AI read API for direct fact retrieval.

## Environment variables

- `DATABASE_URL`: Postgres connection string for ingestion and the read API.
- `PGSSLMODE=disable`: optional for local non-SSL Postgres.
- `PORT`: optional API server port, default `3000`.

## Connecting Supabase

Use the pooled or direct Postgres connection string from your Supabase project settings. Once it is available locally:

1. Copy `.env.example` to `.env.local`.
2. Fill in `DATABASE_URL`.
3. Apply the migration in `supabase/migrations/202607120001_initial_schema.sql`.
4. Run `npm run db:health`.
5. Run `npm run harvest` to write hydrated records into Postgres.
6. Run `npm run api:server` for non-AI retrieval.
