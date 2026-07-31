const WORLDBANK_API_BASE = 'https://api.worldbank.org/v2';

function createWorldBankAdapter({ fetchJson }) {
  return {
    id: 'worldbank',
    async enrich(card) {
      const isSocioEconomic = String(card.category || '').toLowerCase() === 'socioeconomics';
      const hasWageGapTag = Array.isArray(card.sub_tags) && card.sub_tags.includes('Wage Gap');

      if (!isSocioEconomic && !hasWageGapTag) {
        return [];
      }

      const countryCode = 'USA';
      const indicator = 'SL.TLF.CACT.FM.ZS';
      const url = `${WORLDBANK_API_BASE}/country/${countryCode}/indicator/${indicator}?format=json&source=14&per_page=5`;
      const data = await fetchJson(url);
      const record = data?.[1]?.find((item) => item.value !== null);

      if (!record) {
        return [];
      }

      return [
        {
          title: `World Bank Group - ${record.indicator.value} (${record.country.value}, ${record.date})`,
          url: 'https://databank.worldbank.org/embed/Gender-Statistics/id/3576f3f0'
        }
      ];
    }
  };
}

module.exports = { createWorldBankAdapter };
