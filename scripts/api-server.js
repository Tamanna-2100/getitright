#!/usr/bin/env node
require('dotenv').config({ path: '.env.local', override: true });
const http = require('http');
const { URL } = require('url');
const { Pool } = require('pg');

const port = Number(process.env.PORT || 3000);

function createPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to run the read API server.');
  }

  return new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    keepAlive: true,
    keepAliveInitialDelayMillis: Number(process.env.PG_KEEPALIVE_DELAY_MS || 10000)
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readRequestJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Request body too large.'));
      }
    });

    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });

    req.on('error', reject);
  });
}

function parsePaging(url) {
  const limit = Math.min(Number(url.searchParams.get('limit') || 20), 100);
  const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);
  return { limit, offset };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

function normalizeCitationUrl(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function searchWikipediaFacts(query, limit = 3) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return [];
  }

  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=${Math.max(1, Math.min(limit, 5))}&utf8=1`;
  const payload = await fetchJson(searchUrl, {
    headers: { 'User-Agent': 'getitright-api/1.0 (search fallback)' }
  });

  const hits = Array.isArray(payload?.query?.search) ? payload.query.search : [];
  if (hits.length === 0) {
    return [];
  }

  const results = [];
  for (const hit of hits.slice(0, limit)) {
    const title = String(hit.title || '').trim();
    if (!title) {
      continue;
    }

    const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`;

    try {
      const summary = await fetchJson(summaryUrl, {
        headers: { 'User-Agent': 'getitright-api/1.0 (summary fallback)' }
      });

      const extract = String(summary.extract || '').trim();
      if (!extract) {
        continue;
      }

      const pageUrl = normalizeCitationUrl(summary.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${slug}`);
      if (!pageUrl) {
        continue;
      }

      results.push({
        fact_key: `live-${slug.toLowerCase()}`,
        category: 'Live Search',
        common_myth: `No verified local database card found yet for "${cleanQuery}".`,
        empirical_fact: extract,
        evidence_summary: `Live reference pull for "${cleanQuery}". Source: Wikipedia summary for ${summary.title || title}.`,
        sub_tags: ['live-search', 'wikipedia'],
        citations: [
          {
            title: `Wikipedia: ${summary.title || title}`,
            url: pageUrl
          }
        ],
        pioneer: summary.title || title,
        year: null,
        source: 'wikipedia-live'
      });
    } catch {
      // Ignore individual page lookup failures and continue with remaining hits.
    }
  }

  return results;
}

async function searchDuckDuckGoFacts(query, limit = 2) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return [];
  }

  const apiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&no_redirect=1&skip_disambig=0`;
  const payload = await fetchJson(apiUrl, {
    headers: { 'User-Agent': 'getitright-api/1.0 (duckduckgo fallback)' }
  });

  const results = [];
  const abstract = String(payload?.AbstractText || '').trim();
  const abstractUrl = normalizeCitationUrl(payload?.AbstractURL || payload?.Heading ? `https://duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}` : null);

  if (abstract) {
    results.push({
      fact_key: `live-ddg-${encodeURIComponent(cleanQuery.toLowerCase())}`,
      category: 'Live Search',
      common_myth: `No verified local database card found yet for "${cleanQuery}".`,
      empirical_fact: abstract,
      evidence_summary: `Live reference pull for "${cleanQuery}" via DuckDuckGo instant answer.`,
      sub_tags: ['live-search', 'duckduckgo'],
      citations: [
        {
          title: `DuckDuckGo Instant Answer: ${payload?.Heading || cleanQuery}`,
          url: abstractUrl || `https://duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}`
        }
      ],
      pioneer: payload?.Heading || cleanQuery,
      year: null,
      source: 'duckduckgo-live'
    });
  }

  const related = Array.isArray(payload?.RelatedTopics) ? payload.RelatedTopics : [];
  for (const topic of related) {
    if (results.length >= limit) {
      break;
    }

    const text = String(topic?.Text || '').trim();
    const url = normalizeCitationUrl(topic?.FirstURL);
    if (!text || !url) {
      continue;
    }

    const heading = text.split(' - ')[0] || cleanQuery;
    results.push({
      fact_key: `live-ddg-${encodeURIComponent(heading.toLowerCase())}`,
      category: 'Live Search',
      common_myth: `No verified local database card found yet for "${cleanQuery}".`,
      empirical_fact: text,
      evidence_summary: `Live reference pull for "${cleanQuery}" via DuckDuckGo related topic.`,
      sub_tags: ['live-search', 'duckduckgo'],
      citations: [
        {
          title: `DuckDuckGo Topic: ${heading}`,
          url
        }
      ],
      pioneer: heading,
      year: null,
      source: 'duckduckgo-live'
    });
  }

  return results.slice(0, limit);
}

async function searchOpenAlexFacts(query, limit = 2) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return [];
  }

  const apiUrl = `https://api.openalex.org/works?search=${encodeURIComponent(cleanQuery)}&filter=is_oa:true&per_page=${Math.max(1, Math.min(limit, 3))}`;
  const payload = await fetchJson(apiUrl, {
    headers: { 'User-Agent': process.env.OPENALEX_USER_AGENT || 'getitright-api/1.0 (openalex fallback)' }
  });

  const works = Array.isArray(payload?.results) ? payload.results : [];
  return works
    .map((work) => {
      const title = String(work?.display_name || '').trim();
      if (!title) {
        return null;
      }

      const author = work?.authorships?.[0]?.author?.display_name || 'Academic Consortium';
      const year = work?.publication_year || null;
      const journal = work?.primary_location?.source?.display_name || 'Peer-reviewed source';
      const url = normalizeCitationUrl(work?.open_access?.oa_url || work?.doi || work?.id);
      if (!url) {
        return null;
      }

      return {
        fact_key: `live-openalex-${encodeURIComponent(String(work.id || title).toLowerCase())}`,
        category: 'Live Search',
        common_myth: `No verified local database card found yet for "${cleanQuery}".`,
        empirical_fact: `${title}. Lead author: ${author}. ${year ? `Published in ${year}.` : ''} Source: ${journal}.`,
        evidence_summary: `Live academic reference pull for "${cleanQuery}" via OpenAlex.`,
        sub_tags: ['live-search', 'openalex'],
        citations: [
          {
            title: `OpenAlex Study: ${title}`,
            url
          }
        ],
        pioneer: author,
        year,
        source: 'openalex-live'
      };
    })
    .filter(Boolean)
    .slice(0, limit);
}

function dedupeFactsByMeaning(items) {
  const output = [];
  const seen = new Set();

  for (const item of items) {
    const key = `${String(item.fact_key || '').toLowerCase()}|${String(item.empirical_fact || '').toLowerCase()}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(item);
  }

  return output;
}

async function queryFacts(pool, url) {
  const query = (url.searchParams.get('query') || '').trim();
  const category = (url.searchParams.get('category') || '').trim().toLowerCase();
  const tag = (url.searchParams.get('tag') || '').trim().toLowerCase();
  const { limit, offset } = parsePaging(url);

  const sql = `
    SELECT
      f.fact_key,
      c.name AS category,
      fr.common_myth,
      fr.empirical_fact,
      fr.evidence_summary,
      fr.created_at,
      fr.reviewed_at,
      COALESCE(array_agg(DISTINCT t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS sub_tags,
      COALESCE(
        json_agg(DISTINCT jsonb_build_object('title', ci.title, 'url', ci.normalized_url))
        FILTER (WHERE ci.id IS NOT NULL),
        '[]'::json
      ) AS citations
    FROM facts f
    JOIN categories c ON c.id = f.category_id
    JOIN fact_revisions fr ON fr.fact_id = f.id AND fr.status = 'current'
    LEFT JOIN fact_revision_tags frt ON frt.fact_revision_id = fr.id
    LEFT JOIN tags t ON t.id = frt.tag_id
    LEFT JOIN fact_revision_citations frc ON frc.fact_revision_id = fr.id
    LEFT JOIN citations ci ON ci.id = frc.citation_id
    WHERE ($1 = '' OR fr.search_vector @@ plainto_tsquery('english', $1))
      AND ($2 = '' OR lower(c.slug) = $2)
      AND ($3 = '' OR EXISTS (
        SELECT 1
        FROM fact_revision_tags sub_frt
        JOIN tags sub_t ON sub_t.id = sub_frt.tag_id
        WHERE sub_frt.fact_revision_id = fr.id AND lower(sub_t.slug) = $3
      ))
    GROUP BY f.fact_key, c.name, fr.common_myth, fr.empirical_fact, fr.evidence_summary, fr.created_at, fr.reviewed_at
    ORDER BY fr.reviewed_at DESC NULLS LAST, fr.created_at DESC
    LIMIT $4 OFFSET $5
  `;

  const result = await pool.query(sql, [query, category, tag, limit, offset]);
  return result.rows;
}

async function queryFactByKey(pool, factKey) {
  const sql = `
    SELECT
      f.fact_key,
      c.name AS category,
      fr.revision_number,
      fr.common_myth,
      fr.empirical_fact,
      fr.evidence_summary,
      fr.provenance_note,
      fr.created_at,
      fr.reviewed_at,
      COALESCE(array_agg(DISTINCT t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS sub_tags,
      COALESCE(
        json_agg(DISTINCT jsonb_build_object(
          'title', ci.title,
          'url', ci.normalized_url,
          'type', ci.citation_type,
          'publisher', ci.publisher,
          'year', ci.publication_year
        )) FILTER (WHERE ci.id IS NOT NULL),
        '[]'::json
      ) AS citations
    FROM facts f
    JOIN categories c ON c.id = f.category_id
    JOIN fact_revisions fr ON fr.fact_id = f.id AND fr.status = 'current'
    LEFT JOIN fact_revision_tags frt ON frt.fact_revision_id = fr.id
    LEFT JOIN tags t ON t.id = frt.tag_id
    LEFT JOIN fact_revision_citations frc ON frc.fact_revision_id = fr.id
    LEFT JOIN citations ci ON ci.id = frc.citation_id
    WHERE f.fact_key = $1
    GROUP BY f.fact_key, c.name, fr.revision_number, fr.common_myth, fr.empirical_fact, fr.evidence_summary, fr.provenance_note, fr.created_at, fr.reviewed_at
  `;

  const result = await pool.query(sql, [factKey]);
  return result.rows[0] || null;
}

async function queryCategories(pool) {
  const result = await pool.query(`
    SELECT c.slug, c.name, count(f.id) AS fact_count
    FROM categories c
    LEFT JOIN facts f ON f.category_id = c.id AND f.lifecycle_status = 'active'
    GROUP BY c.slug, c.name
    ORDER BY c.name ASC
  `);

  return result.rows;
}

async function querySources(pool) {
  const result = await pool.query(`
    SELECT slug, name, category, access_method, requires_api_key, trust_tier, active
    FROM sources
    WHERE active = true
    ORDER BY trust_tier DESC, name ASC
  `);

  return result.rows;
}

async function queryUnifiedSearch(pool, url) {
  const query = String(url.searchParams.get('query') || '').trim();
  const liveMode = String(url.searchParams.get('live') || '1').toLowerCase();
  const includeLive = !['0', 'false', 'no'].includes(liveMode);
  const liveLimit = Math.max(1, Math.min(Number(url.searchParams.get('liveLimit') || 3), 5));

  let dbResults = [];
  let dbError = null;
  try {
    dbResults = await queryFacts(pool, url);
  } catch (error) {
    dbError = error;
    dbResults = [];
  }

  let liveResults = [];

  if (includeLive && query && dbResults.length < 3) {
    const [wikiResults, ddgResults, openAlexResults] = await Promise.allSettled([
      searchWikipediaFacts(query, liveLimit),
      searchDuckDuckGoFacts(query, Math.max(1, liveLimit - 1)),
      searchOpenAlexFacts(query, Math.max(1, liveLimit - 1))
    ]);

    const collected = [];
    if (wikiResults.status === 'fulfilled') {
      collected.push(...wikiResults.value);
    }
    if (ddgResults.status === 'fulfilled') {
      collected.push(...ddgResults.value);
    }
    if (openAlexResults.status === 'fulfilled') {
      collected.push(...openAlexResults.value);
    }

    liveResults = dedupeFactsByMeaning(collected).slice(0, Math.max(liveLimit * 2, 6));
  }

  const merged = dedupeFactsByMeaning([...dbResults, ...liveResults]);

  return {
    data: merged,
    meta: {
      query,
      dbCount: dbResults.length,
      liveCount: liveResults.length,
      total: merged.length,
      includeLive,
      dbStatus: dbError ? 'unavailable' : 'ok'
    }
  };
}

async function queryPendingRevisions(pool, url) {
  const { limit, offset } = parsePaging(url);

  const sql = `
    SELECT
      fr.id AS revision_id,
      f.fact_key,
      c.name AS category,
      fr.revision_number,
      fr.common_myth,
      fr.empirical_fact,
      fr.evidence_summary,
      fr.created_at,
      COALESCE(array_agg(DISTINCT t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS sub_tags,
      count(DISTINCT ci.id) AS citation_count
    FROM fact_revisions fr
    JOIN facts f ON f.id = fr.fact_id
    JOIN categories c ON c.id = f.category_id
    LEFT JOIN fact_revision_tags frt ON frt.fact_revision_id = fr.id
    LEFT JOIN tags t ON t.id = frt.tag_id
    LEFT JOIN fact_revision_citations frc ON frc.fact_revision_id = fr.id
    LEFT JOIN citations ci ON ci.id = frc.citation_id
    WHERE fr.status = 'staged'
    GROUP BY fr.id, f.fact_key, c.name, fr.revision_number, fr.common_myth, fr.empirical_fact, fr.evidence_summary, fr.created_at
    ORDER BY fr.created_at ASC
    LIMIT $1 OFFSET $2
  `;

  const result = await pool.query(sql, [limit, offset]);
  return result.rows;
}

async function ensureReviewer(client, { email, displayName }) {
  const safeEmail = String(email || '').trim().toLowerCase();
  if (!safeEmail) {
    throw new Error('reviewerEmail is required.');
  }

  const name = String(displayName || safeEmail).trim();
  const result = await client.query(
    `
      INSERT INTO platform_users (email, display_name, role)
      VALUES ($1, $2, 'reviewer')
      ON CONFLICT (email) DO UPDATE
      SET display_name = EXCLUDED.display_name
      RETURNING id
    `,
    [safeEmail, name]
  );

  return result.rows[0].id;
}

async function applyReviewDecision(pool, payload) {
  const factRevisionId = String(payload.factRevisionId || '').trim();
  const decision = String(payload.decision || '').trim();
  const rationale = payload.rationale ? String(payload.rationale) : null;

  if (!factRevisionId) {
    throw new Error('factRevisionId is required.');
  }

  if (!['approved', 'rejected', 'needs_more_evidence'].includes(decision)) {
    throw new Error('decision must be one of: approved, rejected, needs_more_evidence.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const reviewerId = await ensureReviewer(client, {
      email: payload.reviewerEmail,
      displayName: payload.reviewerName
    });

    const revisionQuery = await client.query(
      `
        SELECT fr.id, fr.fact_id, fr.status, f.fact_key
        FROM fact_revisions fr
        JOIN facts f ON f.id = fr.fact_id
        WHERE fr.id = $1
        FOR UPDATE
      `,
      [factRevisionId]
    );

    if (revisionQuery.rowCount === 0) {
      throw new Error('factRevisionId not found.');
    }

    const revision = revisionQuery.rows[0];

    if (decision === 'approved') {
      await client.query(
        `
          UPDATE fact_revisions
          SET status = 'superseded'
          WHERE fact_id = $1 AND status = 'current'
        `,
        [revision.fact_id]
      );

      await client.query(
        `
          UPDATE fact_revisions
          SET status = 'current', reviewed_at = now(), reviewed_by = $2
          WHERE id = $1
        `,
        [revision.id, reviewerId]
      );

      await client.query(
        `UPDATE facts SET lifecycle_status = 'active' WHERE id = $1`,
        [revision.fact_id]
      );
    }

    if (decision === 'rejected') {
      await client.query(
        `
          UPDATE fact_revisions
          SET status = 'rejected', reviewed_at = now(), reviewed_by = $2
          WHERE id = $1
        `,
        [revision.id, reviewerId]
      );
    }

    if (decision === 'needs_more_evidence') {
      await client.query(
        `
          UPDATE fact_revisions
          SET status = 'staged', reviewed_at = now(), reviewed_by = $2
          WHERE id = $1
        `,
        [revision.id, reviewerId]
      );

      await client.query(
        `UPDATE facts SET lifecycle_status = 'under_review' WHERE id = $1`,
        [revision.fact_id]
      );
    }

    const checklist = payload.checklist && typeof payload.checklist === 'object' ? payload.checklist : {};

    await client.query(
      `
        INSERT INTO review_decisions (fact_revision_id, reviewer_id, decision, rationale, checklist)
        VALUES ($1, $2, $3, $4, $5::jsonb)
      `,
      [revision.id, reviewerId, decision, rationale, JSON.stringify(checklist)]
    );

    await client.query(
      `
        INSERT INTO audit_log (actor_user_id, entity_type, entity_id, action, after_state)
        VALUES ($1, 'fact_revision', $2, 'review_decision', $3::jsonb)
      `,
      [reviewerId, revision.id, JSON.stringify({ decision, rationale })]
    );

    await client.query('COMMIT');

    const updated = await pool.query(
      `SELECT id, fact_id, status, reviewed_at, reviewed_by FROM fact_revisions WHERE id = $1`,
      [revision.id]
    );

    return {
      factKey: revision.fact_key,
      revision: updated.rows[0],
      decision
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function stageNewlyIngestedRevisions(pool, payload) {
  const limit = Math.max(1, Math.min(Number(payload.limit || 500), 5000));
  const withinHours = Math.max(1, Math.min(Number(payload.withinHours || 168), 24 * 365));
  const provenanceContains = String(payload.provenanceContains || 'Hydrated by scripts/harvester.js').trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const candidates = await client.query(
      `
        SELECT fr.id, fr.fact_id
        FROM fact_revisions fr
        WHERE fr.status = 'current'
          AND fr.reviewed_at IS NULL
          AND fr.created_at >= now() - make_interval(hours => $1)
          AND fr.provenance_note ILIKE '%' || $2 || '%'
        ORDER BY fr.created_at DESC
        LIMIT $3
        FOR UPDATE
      `,
      [withinHours, provenanceContains, limit]
    );

    if (candidates.rowCount === 0) {
      await client.query('COMMIT');
      return {
        stagedCount: 0,
        factCount: 0,
        withinHours,
        provenanceContains
      };
    }

    const revisionIds = candidates.rows.map((row) => row.id);
    const factIds = [...new Set(candidates.rows.map((row) => row.fact_id))];

    await client.query(
      `
        UPDATE fact_revisions
        SET status = 'staged'
        WHERE id = ANY($1::uuid[])
      `,
      [revisionIds]
    );

    await client.query(
      `
        UPDATE facts
        SET lifecycle_status = 'under_review'
        WHERE id = ANY($1::uuid[])
      `,
      [factIds]
    );

    await client.query(
      `
        INSERT INTO audit_log (entity_type, entity_id, action, after_state)
        SELECT
          'fact_revision',
          fr.id,
          'bulk_stage_new_ingested_revisions',
          jsonb_build_object('status', 'staged', 'reason', 'review_queue_seed')
        FROM fact_revisions fr
        WHERE fr.id = ANY($1::uuid[])
      `,
      [revisionIds]
    );

    await client.query('COMMIT');

    return {
      stagedCount: revisionIds.length,
      factCount: factIds.length,
      withinHours,
      provenanceContains
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const pool = createPool();

  // Supabase poolers can occasionally reset idle sockets. Handle this event so
  // transient DB disconnects do not crash the entire HTTP server process.
  pool.on('error', (error) => {
    const code = error && error.code ? ` (${error.code})` : '';
    console.error(`Database pool idle client error${code}: ${error.message}`);
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/facts') {
        const facts = await queryFacts(pool, url);
        sendJson(res, 200, { data: facts });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/search') {
        const payload = await queryUnifiedSearch(pool, url);
        sendJson(res, 200, payload);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/facts/')) {
        const factKey = decodeURIComponent(url.pathname.replace('/api/facts/', ''));
        const fact = await queryFactByKey(pool, factKey);
        if (!fact) {
          sendJson(res, 404, { error: 'Fact not found.' });
          return;
        }
        sendJson(res, 200, { data: fact });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/categories') {
        const categories = await queryCategories(pool);
        sendJson(res, 200, { data: categories });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/sources') {
        const sources = await querySources(pool);
        sendJson(res, 200, { data: sources });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/review/pending') {
        const pending = await queryPendingRevisions(pool, url);
        sendJson(res, 200, { data: pending });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/review/decisions') {
        const payload = await readRequestJson(req);
        const outcome = await applyReviewDecision(pool, payload);
        sendJson(res, 200, { data: outcome });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/review/stage-new') {
        const payload = await readRequestJson(req);
        const outcome = await stageNewlyIngestedRevisions(pool, payload);
        sendJson(res, 200, { data: outcome });
        return;
      }

      sendError(res, 404, 'Not found.');
    } catch (error) {
      sendError(res, 500, error.message);
    }
  });

  server.on('error', (error) => {
    if (error && error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. The API server may already be running.`);
      console.error('Find current listener: lsof -nP -iTCP:' + port + ' -sTCP:LISTEN');
      console.error('Stop it if needed: kill <PID>');
      console.error('Or run this server on a different port: PORT=3001 npm run api:server');
      process.exit(1);
      return;
    }

    console.error(error.message);
    process.exit(1);
  });

  server.listen(port, () => {
    console.log(`Read API server listening on http://localhost:${port}`);
  });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});