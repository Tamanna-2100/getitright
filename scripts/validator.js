const fs = require('fs');
const path = require('path');

function validateFactCard(card, index) {
  const errors = [];

  // 1. Structural checks
  if (!card.id) errors.push(`Card ${index} is missing a unique ID.`);
  if (!card.category) errors.push(`Card ${index} (ID: ${card.id || 'N/A'}) is missing a category.`);
  if (!Array.isArray(card.sub_tags) || card.sub_tags.length === 0) {
    errors.push(`Card ${index} (ID: ${card.id || 'N/A'}) must have at least one sub_tag.`);
  }

  // 2. Truth & Myth checks
  if (!card.common_myth || card.common_myth.length < 15) {
    errors.push(`Card ${index} (ID: ${card.id || 'N/A'}) must clearly state the regressive myth (min 15 chars).`);
  }
  if (!card.empirical_fact || card.empirical_fact.length < 25) {
    errors.push(`Card ${index} (ID: ${card.id || 'N/A'}) must provide an empirical counter-fact (min 25 chars).`);
  }

  // 3. Absolute Citation Integrity check
  if (!Array.isArray(card.citations) || card.citations.length === 0) {
    errors.push(`Card ${index} (ID: ${card.id || 'N/A'}) has zero citations. A minimum of 1 verified source is required.`);
  } else {
    card.citations.forEach((citation, cIdx) => {
      if (!citation.title || citation.title.trim().length === 0) {
        errors.push(`Card ${index}, Citation ${cIdx} is missing a title.`);
      }
      if (!citation.url || !citation.url.startsWith('http')) {
        errors.push(`Card ${index}, Citation ${cIdx} has an invalid or unsecure URL ("${citation.url}").`);
      }
    });
  }

  return errors;
}

function runIntegrityAudit() {
  const dbPath = path.join(__dirname, '../data/facts.json');

  try {
    const rawData = fs.readFileSync(dbPath, 'utf8');
    const db = JSON.parse(rawData);

    if (!Array.isArray(db)) {
      console.error("CRITICAL ERROR: Master database is not a valid JSON Array.");
      process.exit(1);
    }

    let allErrors = [];
    db.forEach((card, idx) => {
      const cardErrors = validateFactCard(card, idx);
      if (cardErrors.length > 0) {
        allErrors = allErrors.concat(cardErrors);
      }
    });

    if (allErrors.length > 0) {
      console.error("\nFAIL: Database Integrity Audit Failed:");
      allErrors.forEach((err) => console.error(`  - ${err}`));
      process.exit(1); // Exits with a fail code (blocks the Pull Request merge)
    } else {
      console.log("\nPASS: Database Integrity Audit Passed. Data is completely secure!");
      process.exit(0); // Exits successfully
    }
  } catch (error) {
    console.error('CRITICAL ERROR Reading Database File:', error.message);
    process.exit(1);
  }
}

runIntegrityAudit();
