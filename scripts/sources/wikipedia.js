const WIKIPEDIA_API_BASE = 'https://en.wikipedia.org/api/rest_v1';

function extractSubjectName(card) {
  const match = card.empirical_fact?.match(/([A-Z][a-z]+ [A-Z][a-z]+)/);
  return match ? match[1] : null;
}

function createWikipediaAdapter({ fetchJson, normalizeUrl, userAgentHeaders }) {
  return {
    id: 'wikipedia',
    async enrich(card) {
      const subjectName = extractSubjectName(card);
      if (!subjectName) {
        return [];
      }

      const subjectSlug = encodeURIComponent(subjectName.replace(/\s+/g, '_'));
      const url = `${WIKIPEDIA_API_BASE}/page/summary/${subjectSlug}`;
      const data = await fetchJson(url, { headers: userAgentHeaders });
      const pageUrl = data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${subjectSlug}`;

      const citation = {
        title: `Verified Biography: ${data.title}`,
        url: normalizeUrl(pageUrl)
      };

      return citation.url ? [citation] : [];
    }
  };
}

module.exports = { createWikipediaAdapter };
