#!/usr/bin/env node
require('dotenv').config({ path: '.env.local', override: true });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const { createSourceAdapters } = require('./sources');

const DEFAULT_DELAY_MS = 1200;

const USER_AGENT_HEADERS = {
  'User-Agent': process.env.OPENALEX_USER_AGENT || 'getitright-bot/1.0 (mailto:contact@getitright.org)'
};

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    noDelay: argv.includes('--no-delay'),
    limit: parseNumericFlag(argv, '--limit'),
    sources: parseListFlag(argv, '--sources'),
    target: parseStringFlag(argv, '--target') || (process.env.DATABASE_URL ? 'postgres' : 'json')
  };
}

function parseNumericFlag(argv, flagName) {
  const flag = argv.find((item) => item.startsWith(`${flagName}=`));
  if (!flag) {
    return null;
  }

  const value = Number(flag.split('=')[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function parseStringFlag(argv, flagName) {
  const flag = argv.find((item) => item.startsWith(`${flagName}=`));
  return flag ? flag.split('=').slice(1).join('=') : null;
}

function parseListFlag(argv, flagName) {
  const value = parseStringFlag(argv, flagName);
  if (!value) {
    return null;
  }

  const parsed = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return parsed.length > 0 ? parsed : null;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function buildEvidenceSummary(card) {
  const tagText = Array.isArray(card.sub_tags) ? card.sub_tags.join(', ') : '';
  return `Category: ${card.category}. Tags: ${tagText}. Verified citations: ${Array.isArray(card.citations) ? card.citations.length : 0}.`;
}

function inferCitationType(url, title) {
  const lowerUrl = String(url || '').toLowerCase();
  const lowerTitle = String(title || '').toLowerCase();

  if (lowerUrl.includes('doi.org') || lowerTitle.includes('academic study')) {
    return 'paper';
  }

  if (lowerUrl.includes('patent')) {
    return 'patent';
  }

  if (lowerUrl.includes('wikipedia.org')) {
    return 'biography';
  }

  if (lowerTitle.includes('world bank')) {
    return 'dataset';
  }

  if (lowerTitle.includes('museum') || lowerTitle.includes('archive')) {
    return 'archive';
  }

  return 'reference';
}

function detectSourceSlug(url, title) {
  const lowerUrl = String(url || '').toLowerCase();
  const lowerTitle = String(title || '').toLowerCase();

  if (lowerUrl.includes('openalex.org') || lowerTitle.includes('academic study')) {
    return 'openalex-api';
  }

  if (lowerUrl.includes('worldbank.org') || lowerTitle.includes('world bank')) {
    return 'world-bank-gender-data-portal';
  }

  if (lowerUrl.includes('wikipedia.org')) {
    return 'wikipedia-reference';
  }

  if (lowerUrl.includes('wikidata.org')) {
    return 'wikidata-sparql-endpoint';
  }

  if (lowerUrl.includes('si.edu') || lowerTitle.includes('smithsonian')) {
    return 'smithsonian-open-access-api';
  }

  if (lowerUrl.includes('doi.org') || lowerUrl.includes('crossref.org')) {
    return 'crossref-rest-api';
  }

  return 'manual-curation';
}

function hashRecord(card) {
  return crypto.createHash('sha256').update(JSON.stringify(card)).digest('hex');
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

function normalizeUrl(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }

  if (value.startsWith('http://') || value.startsWith('https://')) {
    return value;
  }

  if (value.startsWith('10.')) {
    return `https://doi.org/${value}`;
  }

  return null;
}

function dedupeCitations(citations) {
  const seen = new Set();
  const unique = [];

  for (const citation of citations) {
    if (!citation || !citation.title || !citation.url) {
      continue;
    }

    if (seen.has(citation.url)) {
      continue;
    }

    seen.add(citation.url);
    unique.push(citation);
  }

  return unique;
}

async function hydrateCard(card, adapters) {
  const citations = Array.isArray(card.citations) ? [...card.citations] : [];
  const additions = [];

  for (const adapter of adapters) {
    try {
      const adapterCitations = await adapter.enrich(card);
      if (Array.isArray(adapterCitations) && adapterCitations.length > 0) {
        additions.push(...adapterCitations);
      }
    } catch (error) {
      console.error(`[${adapter.id}] ${error.message}`);
    }
  }

  return {
    ...card,
    citations: dedupeCitations([...citations, ...additions])
  };
}

async function createPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for postgres target.');
  }

  return new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
  });
}

async function ensureSource(client, source) {
  const result = await client.query(
    `
      INSERT INTO sources (
        slug, name, category, description, homepage_url, api_base_url, access_method, requires_api_key, trust_tier, active, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10)
      ON CONFLICT (slug) DO UPDATE
      SET name = EXCLUDED.name,
          category = EXCLUDED.category,
          description = EXCLUDED.description,
          homepage_url = EXCLUDED.homepage_url,
          api_base_url = EXCLUDED.api_base_url,
          access_method = EXCLUDED.access_method,
          requires_api_key = EXCLUDED.requires_api_key,
          trust_tier = EXCLUDED.trust_tier,
          notes = EXCLUDED.notes,
          active = true
      RETURNING id
    `,
    [
      source.slug,
      source.name,
      source.category,
      source.description,
      source.homepage_url,
      source.api_base_url,
      source.access_method,
      source.requires_api_key,
      source.trust_tier,
      source.notes || null
    ]
  );

  return result.rows[0].id;
}

async function seedSources(client) {
  const catalogPath = path.join(__dirname, '../data/source-catalog.json');
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const seeded = new Map();

  for (const source of catalog) {
    const slug = slugify(source.name);
    const id = await ensureSource(client, {
      slug,
      name: source.name,
      category: source.category,
      description: source.description,
      homepage_url: source.url,
      api_base_url: source.url,
      access_method: source.access,
      requires_api_key: /key|token/i.test(source.access),
      trust_tier: 5,
      notes: 'Seeded from source-catalog.json'
    });
    seeded.set(slug, id);
  }

  const manualSourceId = await ensureSource(client, {
    slug: 'manual-curation',
    name: 'Manual Curation',
    category: 'Internal',
    description: 'Seed facts or reviewer-entered records before automated normalization.',
    homepage_url: 'https://getitright.local/manual-curation',
    api_base_url: null,
    access_method: 'Internal editorial workflow',
    requires_api_key: false,
    trust_tier: 4,
    notes: 'Synthetic source for curated seed records.'
  });
  seeded.set('manual-curation', manualSourceId);

  const wikipediaSourceId = await ensureSource(client, {
    slug: 'wikipedia-reference',
    name: 'Wikipedia Reference',
    category: 'Secondary Reference',
    description: 'Secondary discovery and biography surface, not a primary evidence authority.',
    homepage_url: 'https://en.wikipedia.org/',
    api_base_url: 'https://en.wikipedia.org/api/rest_v1',
    access_method: 'REST API',
    requires_api_key: false,
    trust_tier: 2,
    notes: 'Use only as enrichment or discovery.'
  });
  seeded.set('wikipedia-reference', wikipediaSourceId);

  return seeded;
}

async function ensureCategory(client, categoryName) {
  const slug = slugify(categoryName);
  const result = await client.query(
    `
      INSERT INTO categories (slug, name)
      VALUES ($1, $2)
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `,
    [slug, categoryName]
  );

  return result.rows[0].id;
}

async function ensureFact(client, card, categoryId, originSourceId) {
  const result = await client.query(
    `
      INSERT INTO facts (fact_key, category_id, lifecycle_status, origin_source_id)
      VALUES ($1, $2, 'active', $3)
      ON CONFLICT (fact_key) DO UPDATE
      SET category_id = EXCLUDED.category_id,
          origin_source_id = COALESCE(facts.origin_source_id, EXCLUDED.origin_source_id)
      RETURNING id
    `,
    [card.id, categoryId, originSourceId]
  );

  return result.rows[0].id;
}

async function replaceFactRevision(client, factId, card) {
  await client.query(
    `UPDATE fact_revisions SET status = 'superseded' WHERE fact_id = $1 AND status = 'current'`,
    [factId]
  );

  const existing = await client.query(
    `SELECT COALESCE(MAX(revision_number), 0) AS max_revision FROM fact_revisions WHERE fact_id = $1`,
    [factId]
  );
  const revisionNumber = Number(existing.rows[0].max_revision) + 1;

  const result = await client.query(
    `
      INSERT INTO fact_revisions (
        fact_id, revision_number, common_myth, empirical_fact, evidence_summary, provenance_note, status, validation_score, source_confidence
      ) VALUES ($1, $2, $3, $4, $5, $6, 'current', $7, $8)
      RETURNING id
    `,
    [
      factId,
      revisionNumber,
      card.common_myth,
      card.empirical_fact,
      buildEvidenceSummary(card),
      'Hydrated by scripts/harvester.js from curated sources and editorial seed data.',
      100,
      90
    ]
  );

  return result.rows[0].id;
}

async function replaceTags(client, factRevisionId, tags) {
  await client.query(`DELETE FROM fact_revision_tags WHERE fact_revision_id = $1`, [factRevisionId]);

  for (const tagName of tags) {
    const tagResult = await client.query(
      `
        INSERT INTO tags (slug, name)
        VALUES ($1, $2)
        ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
        RETURNING id
      `,
      [slugify(tagName), tagName]
    );

    await client.query(
      `
        INSERT INTO fact_revision_tags (fact_revision_id, tag_id)
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
      `,
      [factRevisionId, tagResult.rows[0].id]
    );
  }
}

async function replaceCitations(client, factRevisionId, citations, sourceIdsBySlug) {
  await client.query(`DELETE FROM fact_revision_citations WHERE fact_revision_id = $1`, [factRevisionId]);

  for (let index = 0; index < citations.length; index += 1) {
    const citation = citations[index];
    const sourceSlug = detectSourceSlug(citation.url, citation.title);
    const sourceId = sourceIdsBySlug.get(sourceSlug) || sourceIdsBySlug.get('manual-curation') || null;
    const citationType = inferCitationType(citation.url, citation.title);

    const citationResult = await client.query(
      `
        INSERT INTO citations (source_id, citation_type, title, normalized_url, metadata)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (normalized_url) DO UPDATE
        SET source_id = COALESCE(citations.source_id, EXCLUDED.source_id),
            citation_type = EXCLUDED.citation_type,
            title = EXCLUDED.title,
            metadata = citations.metadata || EXCLUDED.metadata
        RETURNING id
      `,
      [sourceId, citationType, citation.title, citation.url, JSON.stringify({ imported_by: 'harvester' })]
    );

    await client.query(
      `
        INSERT INTO fact_revision_citations (fact_revision_id, citation_id, is_primary, confidence_score)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (fact_revision_id, citation_id) DO UPDATE
        SET is_primary = EXCLUDED.is_primary,
            confidence_score = EXCLUDED.confidence_score
      `,
      [factRevisionId, citationResult.rows[0].id, index === 0, 90]
    );
  }
}

async function insertRawRecord(client, ingestionRunId, sourceId, card) {
  await client.query(
    `
      INSERT INTO raw_ingestion_records (
        ingestion_run_id, source_id, external_record_id, content_hash, payload, normalized_status, normalization_notes
      ) VALUES ($1, $2, $3, $4, $5::jsonb, 'normalized', $6)
      ON CONFLICT (source_id, external_record_id, content_hash) DO NOTHING
    `,
    [
      ingestionRunId,
      sourceId,
      card.id,
      hashRecord(card),
      JSON.stringify(card),
      'Hydrated and normalized into facts/fact_revisions.'
    ]
  );
}

async function persistToPostgres(cards) {
  const pool = await createPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const sourceIdsBySlug = await seedSources(client);
    const ingestionRun = await client.query(
      `
        INSERT INTO ingestion_runs (source_id, trigger_type, status, metadata)
        VALUES ($1, 'manual', 'running', $2::jsonb)
        RETURNING id
      `,
      [sourceIdsBySlug.get('manual-curation'), JSON.stringify({ pipeline: 'scripts/harvester.js', card_count: cards.length })]
    );

    const ingestionRunId = ingestionRun.rows[0].id;
    let insertedCount = 0;
    let updatedCount = 0;

    for (const card of cards) {
      const categoryId = await ensureCategory(client, card.category);
      const factId = await ensureFact(client, card, categoryId, sourceIdsBySlug.get('manual-curation'));
      const factRevisionId = await replaceFactRevision(client, factId, card);
      await replaceTags(client, factRevisionId, Array.isArray(card.sub_tags) ? card.sub_tags : []);
      await replaceCitations(client, factRevisionId, Array.isArray(card.citations) ? card.citations : [], sourceIdsBySlug);
      await insertRawRecord(client, ingestionRunId, sourceIdsBySlug.get('manual-curation'), card);
      updatedCount += 1;
      insertedCount += 1;
    }

    await client.query(
      `
        UPDATE ingestion_runs
        SET status = 'succeeded',
            completed_at = now(),
            records_fetched = $2,
            records_inserted = $3,
            records_updated = $4
        WHERE id = $1
      `,
      [ingestionRunId, cards.length, insertedCount, updatedCount]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

function writeSnapshot(dbPath, mergedDatabase) {
  fs.writeFileSync(dbPath, JSON.stringify(mergedDatabase, null, 2), 'utf8');
  console.log(`Updated ${dbPath} with refreshed citations.`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dbPath = path.join(__dirname, '../data/facts.json');
  const adapters = createSourceAdapters({
    fetchJson,
    normalizeUrl,
    userAgentHeaders: USER_AGENT_HEADERS,
    enabledSources: options.sources
  });

  if (adapters.length === 0) {
    console.error('No source adapters enabled. Use --sources=openalex,wikipedia,worldbank or omit the flag for defaults.');
    process.exit(1);
  }

  if (!fs.existsSync(dbPath)) {
    console.error(`Master facts database file not found at: ${dbPath}`);
    process.exit(1);
  }

  const rawData = fs.readFileSync(dbPath, 'utf8');
  const database = JSON.parse(rawData);
  const cards = options.limit ? database.slice(0, options.limit) : database;
  const hydratedCards = [];

  for (let index = 0; index < cards.length; index += 1) {
    const card = cards[index];
    console.log(`Hydrating ${card.id} (${index + 1}/${cards.length})`);
    hydratedCards.push(await hydrateCard(card, adapters));

    if (!options.noDelay && index < cards.length - 1) {
      await delay(DEFAULT_DELAY_MS);
    }
  }

  const mergedDatabase = options.limit
    ? [...hydratedCards, ...database.slice(cards.length)]
    : hydratedCards;

  if (options.dryRun) {
    console.log(JSON.stringify(mergedDatabase.slice(0, Math.min(2, mergedDatabase.length)), null, 2));
    return;
  }

  if (options.target === 'postgres') {
    await persistToPostgres(mergedDatabase);
    console.log('Persisted hydrated records to Postgres.');
    return;
  }

  writeSnapshot(dbPath, mergedDatabase);
}

main().catch((error) => {
  console.error('Critical failure during harvesting:', error.message);
  process.exit(1);
});