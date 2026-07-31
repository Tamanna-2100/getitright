const { createOpenAlexAdapter } = require('./openalex');
const { createWikipediaAdapter } = require('./wikipedia');
const { createWorldBankAdapter } = require('./worldbank');

const ADAPTER_FACTORIES = {
  openalex: createOpenAlexAdapter,
  wikipedia: createWikipediaAdapter,
  worldbank: createWorldBankAdapter
};

function createSourceAdapters({ fetchJson, normalizeUrl, userAgentHeaders, enabledSources }) {
  const selected = Array.isArray(enabledSources) && enabledSources.length > 0
    ? enabledSources
    : Object.keys(ADAPTER_FACTORIES);

  return selected
    .map((sourceName) => {
      const factory = ADAPTER_FACTORIES[sourceName];
      if (!factory) {
        return null;
      }

      return factory({ fetchJson, normalizeUrl, userAgentHeaders });
    })
    .filter(Boolean);
}

module.exports = { createSourceAdapters };
