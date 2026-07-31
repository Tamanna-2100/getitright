# getitright

A source-driven integrity pipeline for maintaining a large, continuously refreshed set of verified facts.

## What it does

- Treats `data/facts.json` as a validated snapshot, not the long-term source of truth.
- Harvests upstream records from trusted institutions and research indexes.
- Validates structural integrity and citation safety with `scripts/validator.js`.
- Exposes the current dataset and source catalog through `scripts/mcp-server.js`.
- Runs validation in CI on every pull request.

## Storage model

This repository should not stay a hand-maintained short JSON list. The intended model is:

- Trusted public APIs are the upstream evidence layer.
- `scripts/harvester.js` pulls and enriches records from those sources.
- `data/facts.json` is a generated snapshot that can be indexed, reviewed, or imported into a managed database.
- A production deployment should store the growing corpus in a managed database service, while this repository keeps the pipeline, schema checks, and reviewable snapshots.

## Verified source catalog

The current catalog lives in `data/source-catalog.json` and includes:

- World Bank Gender Data Portal
- UN Women Data Repository
- Smithsonian Open Access API
- Wikidata SPARQL Endpoint
- OpenAlex API
- Crossref REST API

## Live database design

The Postgres schema for the production ingestion and review pipeline lives in `db/schema.sql`, with a short implementation guide in `db/README.md`.

## Requirements

- Node.js 18 or newer.

## Supabase setup

1. Copy `.env.example` to `.env.local`.
2. In your Supabase dashboard, open the project database settings and copy the Postgres connection string.
3. Set `DATABASE_URL` in `.env.local`.
4. If you are testing against a local non-SSL database, also set `PGSSLMODE=disable`.
5. Apply [supabase/migrations/202607120001_initial_schema.sql](/Users/tamannagaur20/Documents/GitHub/getitright/supabase/migrations/202607120001_initial_schema.sql#L1) to your Supabase project.
6. Run `DATABASE_URL="..." npm run db:health` to verify the connection.

## Usage

Run the frontend (separate from backend API):

```bash
npm run ui:dev
```

The frontend runs on `http://127.0.0.1:5173` and proxies `/api` requests to the backend API server at `http://127.0.0.1:3000`.

Validate the current snapshot:

```bash
npm test
```

Harvest fresh evidence from trusted sources and update the snapshot:

```bash
npm run harvest
```

Run only selected source adapters (pluggable ingestion mode):

```bash
npm run harvest -- --sources=openalex,wikipedia
```

Run scheduler dry-run to see which ingestion jobs are due:

```bash
npm run schedule:dry-run
```

Run scheduled ingestion jobs immediately:

```bash
npm run schedule:run -- --all
```

Force the older JSON snapshot mode explicitly:

```bash
npm run harvest:json
```

Run the database-backed read API without using AI on each request:

```bash
npm run api:server
```

Review queue endpoints:

- `GET /api/review/pending?limit=20&offset=0`
- `POST /api/review/decisions`
- `POST /api/review/stage-new`

Bulk stage helper payload example:

```json
{
	"withinHours": 168,
	"limit": 500,
	"provenanceContains": "Hydrated by scripts/harvester.js"
}
```

This helper moves matching unreviewed ingested revisions from `current` to `staged` and marks related facts as `under_review`, so the review queue is populated immediately.

Decision payload example:

```json
{
	"factRevisionId": "<revision-uuid>",
	"decision": "approved",
	"reviewerEmail": "reviewer@example.com",
	"reviewerName": "Reviewer Name",
	"rationale": "Evidence and citations are sufficient.",
	"checklist": {
		"citation_count_verified": true,
		"source_reliability_checked": true
	}
}
```

Check database connectivity:

```bash
npm run db:health
```

Run the MCP server that exposes fact search and the upstream source catalog:

```bash
npm run mcp:server
```

## Fact format

Each fact should be an object with:

- `id`: unique string identifier
- `category`: high-level grouping
- `sub_tags`: searchable topic tags
- `common_myth`: claim being corrected
- `empirical_fact`: research-grounded corrective statement
- `citations`: array of citation objects

Each citation should include:

- `title`: readable source title
- `url`: `http` or `https` URL
- `note`: optional supporting note

## Contribution guidelines

- Prefer adding or refining harvest rules over manually pasting large batches of facts.
- Add only facts you can source directly from peer-reviewed or institutionally curated records.
- Prefer primary or academically credible sources.
- Keep statements concise and specific.
- Use clean citation metadata with safe URLs only.
- Avoid duplicate facts or duplicate identifiers.
- If a fact cannot be cited clearly, do not add it yet.

## Validation

Run the validator locally before opening a pull request:

```bash
npm run validate
```

## Data pipeline notes

- `scripts/harvester.js` uses low-compute HTTP fetches instead of a generative model.
- Source ingestion is pluggable via adapter modules in `scripts/sources/`.
- Source cadence and job limits are configured in `config/ingestion-schedule.json`.
- Scheduler run-state is persisted to `data/ingestion-state.json`.
- OpenAlex requests include a polite user agent.
- World Bank requests are scoped to source `14` for gender statistics.
- The harvester deduplicates citations while preserving existing reviewed entries.
- With `DATABASE_URL` configured, the harvester writes into Postgres tables for ingestion runs, raw records, canonical facts, revisions, tags, and citations.
- The read path can stay fully non-AI by serving approved records directly from Postgres through `scripts/api-server.js`.
- For Supabase, keep secrets in `.env.local` and do not commit them.
