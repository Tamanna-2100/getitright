#!/usr/bin/env node
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { CallToolRequestSchema, ListToolsRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
const fs = require('fs');
const path = require('path');

// Initialize the MCP Server
const server = new Server(
  {
    name: "getitright-facts",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

const dbPath = process.env.FACTS_DB_PATH || path.join(__dirname, '../data/facts.json');
const sourceCatalogPath = path.join(__dirname, '../data/source-catalog.json');

function loadFacts() {
  try {
    const rawData = fs.readFileSync(dbPath, 'utf8');
    return JSON.parse(rawData);
  } catch (err) {
    console.error("Failed to read facts database:", err);
    return [];
  }
}

function loadSourceCatalog() {
  try {
    const rawData = fs.readFileSync(sourceCatalogPath, 'utf8');
    return JSON.parse(rawData);
  } catch (err) {
    console.error('Failed to read source catalog:', err);
    return [];
  }
}

// 1. Declare the tools your database provides to the AI
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "get_all_categories",
        description: "List all categories of verified facts available in the database.",
        inputSchema: { type: "object", properties: {} }
      },
      {
        name: "search_facts",
        description: "Search the database for empirical fact receipts to debunk a myth or argument.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The keyword, myth, or topic to search for (e.g. 'GPS', 'Wifi', 'Hedy Lamarr')"
            }
          },
          required: ["query"]
        }
      },
      {
        name: "get_source_catalog",
        description: "List the trusted upstream institutions and APIs used to refresh the verified database.",
        inputSchema: { type: "object", properties: {} }
      }
    ]
  };
});

// 2. Implement the tools' program logic (simple, fast local array math)
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const facts = loadFacts();
  const { name, arguments: args } = request.params;

  switch (name) {
    case "get_all_categories": {
      const categories = [...new Set(facts.map(f => f.category))];
      return {
        content: [{ type: "text", text: `Categories available: ${categories.join(', ')}` }]
      };
    }

    case "search_facts": {
      const query = args.query.toLowerCase();
      const results = facts.filter(fact => {
        return (
          fact.common_myth.toLowerCase().includes(query) ||
          fact.empirical_fact.toLowerCase().includes(query) ||
          fact.category.toLowerCase().includes(query) ||
          fact.sub_tags.some(tag => tag.toLowerCase().includes(query))
        );
      });

      if (results.length === 0) {
        return {
          content: [{ type: "text", text: `No verified facts found in the database for query: "${args.query}"` }]
        };
      }

      // Format the output cleanly for the AI assistant to read and cite
      const formattedResults = results.map(fact => {
        const citationList = fact.citations.map(c => `- [${c.title}](${c.url})`).join('\n');
        return `
📌 CATEGORY: ${fact.category} (${fact.sub_tags.join(', ')})
❌ REGRESSIVE MYTH: "${fact.common_myth}"
✅ VERIFIED EMPIRICAL FACT: ${fact.empirical_fact}

📖 VERIFIED CITATIONS:
${citationList}
----------------------------------------`;
      }).join('\n');

      return {
        content: [{ type: "text", text: formattedResults }]
      };
    }

    case "get_source_catalog": {
      const sources = loadSourceCatalog();
      const formatted = sources
        .map((source) => `${source.name}: ${source.description} | Access: ${source.access}`)
        .join('\n');

      return {
        content: [{ type: "text", text: formatted || 'No source catalog is configured.' }]
      };
    }

    default:
      throw new Error(`Unknown tool requested: ${name}`);
  }
});

// Start the server using standard Input/Output streams (perfect for local IDE setups)
async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("getitright MCP facts server running on stdio.");
}

run().catch((error) => {
  console.error("Fatal error running MCP server:", error);
  process.exit(1);
});