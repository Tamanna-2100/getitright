const OPENALEX_API_BASE = 'https://api.openalex.org';

function buildAcademicQuery(card) {
  const tags = Array.isArray(card.sub_tags) ? card.sub_tags.slice(0, 3).join(' ') : '';
  return `${card.category || ''} ${tags} ${card.common_myth || ''}`.trim();
}

function createOpenAlexAdapter({ fetchJson, normalizeUrl, userAgentHeaders }) {
  return {
    id: 'openalex',
    async enrich(card) {
      const query = buildAcademicQuery(card);
      if (!query) {
        return [];
      }

      const url = `${OPENALEX_API_BASE}/works?search=${encodeURIComponent(query)}&filter=is_oa:true&per_page=3`;
      const data = await fetchJson(url, { headers: userAgentHeaders });

      if (!Array.isArray(data.results)) {
        return [];
      }

      return data.results
        .map((paper) => {
          const author = paper.authorships?.[0]?.author?.display_name || 'Academic Consortium';
          const year = paper.publication_year || 'Unknown Year';
          const journal = paper.primary_location?.source?.display_name || 'Peer-Reviewed Journal';
          const urlValue = paper.open_access?.oa_url || paper.doi || paper.id;

          return {
            title: `Academic Study: ${paper.display_name} (${author}, ${year}, ${journal})`,
            url: normalizeUrl(urlValue)
          };
        })
        .filter((citation) => citation.url);
    }
  };
}

module.exports = { createOpenAlexAdapter };
