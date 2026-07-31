import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Menu,
  X,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Leaf,
  Clock,
  ArrowRight,
  BookOpen,
  Tag,
  Loader2,
  AlertCircle,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  Database,
  Pause,
  Play,
  Info,
  Mail,
  Lock
} from 'lucide-react';

const API_FACTS_ENDPOINT = '/api/facts';
const API_SEARCH_ENDPOINT = '/api/search';
const FALLBACK_STATIC_ENDPOINT = 'https://tamanna-2100.github.io/getitright/data/facts.json';

const QUERY_STOP_WORDS = new Set([
  'who', 'what', 'when', 'where', 'why', 'how', 'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'at',
  'for', 'from', 'with', 'by', 'is', 'are', 'was', 'were', 'did', 'does', 'do', 'can', 'could', 'would', 'should',
  'please', 'about', 'tell', 'me', 'into', 'between', 'than', 'then'
]);

const TERM_ALIASES = {
  invented: ['created', 'pioneer', 'discovered', 'developed'],
  invention: ['innovation', 'discovery', 'development'],
  created: ['invented', 'developed', 'built'],
  gps: ['satellite', 'navigation', 'geoid', 'gladys', 'west'],
  wifi: ['wireless', 'hedy', 'lamarr', 'spread', 'spectrum'],
  women: ['female', 'gender', 'stem', 'scientist', 'scientists'],
  protest: ['activism', 'rights', 'equality', 'equity', 'women'],
  space: ['satellite', 'orbit', 'navigation', 'gps'],
  history: ['historical', 'timeline', 'pioneer', 'pioneers']
};

function toQueryTokens(value) {
  return value
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ''))
    .filter((token) => token.length > 1 && !QUERY_STOP_WORDS.has(token));
}

function expandQueryTokens(tokens) {
  const expanded = new Set(tokens);
  for (const token of tokens) {
    const aliases = TERM_ALIASES[token] || [];
    for (const alias of aliases) expanded.add(alias);
  }
  return [...expanded];
}

function normalizeCitationUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

const HISTORICAL_STOPS = [
  {
    id: 'stop-stevens',
    year: '1905',
    pioneer: 'Nettie Stevens',
    title: 'Discovery of Sex Chromosomes',
    tagline: 'Bryn Mawr Laboratory - Cytogenetics Revolution',
    bgColor: 'from-slate-900 via-indigo-950 to-slate-900',
    fact: 'Proved through microscopic study of mealworms that sex is determined by X and Y chromosomes.'
  },
  {
    id: 'stop-curie',
    year: '1911',
    pioneer: 'Marie Curie',
    title: 'Isolation of Radium & Polonium',
    tagline: 'Sorbonne Paris - Physics & Chemistry Nobel Laureate',
    bgColor: 'from-amber-950 via-slate-900 to-amber-900',
    fact: 'First person to win two Nobel Prizes in two different scientific fields.'
  },
  {
    id: 'stop-hopper',
    year: '1947',
    pioneer: 'Grace Hopper',
    title: 'First Computer Compiler & COBOL',
    tagline: 'Harvard Mark II - Computer Science Blueprint',
    bgColor: 'from-blue-950 via-slate-900 to-blue-900',
    fact: 'Created the A-0 system compiler, enabling code written in human words to run on machines.'
  },
  {
    id: 'stop-franklin',
    year: '1952',
    pioneer: 'Rosalind Franklin',
    title: 'Photo 51 & DNA Double Helix',
    tagline: "King's College London - X-Ray Crystallography",
    bgColor: 'from-purple-950 via-slate-900 to-pink-950',
    fact: 'Captured the precise physical diffraction pattern that proved the helical structure of DNA.'
  },
  {
    id: 'stop-wu',
    year: '1956',
    pioneer: 'Chien-Shiung Wu',
    title: 'The Wu Experiment (Parity Violation)',
    tagline: 'Columbia University - Subatomic Physics',
    bgColor: 'from-emerald-950 via-slate-900 to-teal-950',
    fact: 'Disproved the Law of Conservation of Parity in weak nuclear interactions with cobalt-60.'
  },
  {
    id: 'stop-west',
    year: '1978',
    pioneer: 'Gladys West & Hedy Lamarr',
    title: 'GPS Modeling & Spread Spectrum Wi-Fi',
    tagline: 'Naval Proving Ground & Wireless Systems',
    bgColor: 'from-cyan-950 via-slate-900 to-blue-950',
    fact: 'Programmed the satellite geoid calculations that created modern GPS.'
  }
];

function normalizeFact(raw, index) {
  const normalizedCitations = Array.isArray(raw.citations)
    ? raw.citations
        .map((citation) => {
          const safeUrl = normalizeCitationUrl(citation?.url);
          if (!safeUrl) return null;
          return {
            title: citation?.title || 'Source',
            url: safeUrl
          };
        })
        .filter(Boolean)
    : [];

  return {
    id: raw.id || raw.fact_key || `fact-${index + 1}`,
    category: raw.category || 'Uncategorized',
    common_myth: raw.common_myth || '',
    empirical_fact: raw.empirical_fact || '',
    evidence_summary: raw.evidence_summary || '',
    sub_tags: Array.isArray(raw.sub_tags) ? raw.sub_tags : [],
    citations: normalizedCitations,
    year: raw.year,
    pioneer: raw.pioneer,
    source: raw.source || raw.fact_type || null
  };
}

export default function App() {
  const [currentPage, setCurrentPage] = useState('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeStop, setActiveStop] = useState(0);
  const [isTrainMoving, setIsTrainMoving] = useState(true);

  const [factsDatabase, setFactsDatabase] = useState([]);
  const [isLoadingFacts, setIsLoadingFacts] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [isRemoteSearchLoading, setIsRemoteSearchLoading] = useState(false);
  const [remoteSearchResults, setRemoteSearchResults] = useState(null);
  const [remoteSearchMeta, setRemoteSearchMeta] = useState(null);
  const [remoteSearchUnavailable, setRemoteSearchUnavailable] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedTag, setSelectedTag] = useState(null);
  const [detailLevel, setDetailLevel] = useState(50);
  const [copiedId, setCopiedId] = useState(null);
  const [expandedCard, setExpandedCard] = useState(null);

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterSuccess, setNewsletterSuccess] = useState(false);

  useEffect(() => {
    let mounted = true;

    async function loadFacts() {
      setIsLoadingFacts(true);
      setFetchError(null);
      try {
        let response;
        try {
          response = await fetch(API_FACTS_ENDPOINT);
        } catch {
          response = null;
        }

        if (!response || !response.ok) {
          response = await fetch(FALLBACK_STATIC_ENDPOINT);
        }

        if (!response.ok) {
          throw new Error(`Server returned status ${response.status}`);
        }

        const payload = await response.json();
        const list = Array.isArray(payload)
          ? payload
          : Array.isArray(payload.data)
            ? payload.data
            : Array.isArray(payload.facts)
              ? payload.facts
              : [];

        if (mounted) {
          setFactsDatabase(list.map(normalizeFact));
        }
      } catch (error) {
        if (mounted) {
          setFetchError('Unable to connect to live fact engine. Please verify backend service.');
          setFactsDatabase([]);
        }
      } finally {
        if (mounted) {
          setIsLoadingFacts(false);
        }
      }
    }

    loadFacts();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let interval;
    if (isTrainMoving && currentPage === 'home') {
      interval = setInterval(() => {
        setActiveStop((prev) => (prev + 1) % HISTORICAL_STOPS.length);
      }, 5000);
    }

    return () => clearInterval(interval);
  }, [isTrainMoving, currentPage]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setRemoteSearchResults(null);
      setRemoteSearchMeta(null);
      setRemoteSearchUnavailable(false);
      setIsRemoteSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsRemoteSearchLoading(true);

      try {
        const params = new URLSearchParams({
          query: q,
          limit: '24',
          live: '1',
          liveLimit: '3'
        });

        if (selectedCategory !== 'All') {
          params.set('category', selectedCategory.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
        }

        if (selectedTag) {
          params.set('tag', selectedTag.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
        }

        const response = await fetch(`${API_SEARCH_ENDPOINT}?${params.toString()}`, {
          signal: controller.signal
        });

        if (!response.ok) {
          throw new Error(`Search API returned ${response.status}`);
        }

        const payload = await response.json();
        const list = Array.isArray(payload?.data) ? payload.data : [];
        setRemoteSearchResults(list.map(normalizeFact));
        setRemoteSearchMeta(payload?.meta || null);
        setRemoteSearchUnavailable(false);
      } catch (error) {
        if (error?.name === 'AbortError') {
          return;
        }
        setRemoteSearchResults(null);
        setRemoteSearchMeta(null);
        setRemoteSearchUnavailable(true);
      } finally {
        setIsRemoteSearchLoading(false);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, selectedCategory, selectedTag]);

  useEffect(() => {
    const fontLink = document.createElement('link');
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap';
    document.head.appendChild(fontLink);

    return () => {
      fontLink.remove();
    };
  }, []);

  const categories = useMemo(
    () => ['All', ...new Set(factsDatabase.map((item) => item.category).filter(Boolean))],
    [factsDatabase]
  );

  const popularTags = useMemo(
    () => [...new Set(factsDatabase.flatMap((item) => item.sub_tags || []))].slice(0, 8),
    [factsDatabase]
  );

  const {
    filteredFacts,
    usedFallbackResults,
    hasActiveQuery,
    queryTokens
  } = useMemo(() => {
    const scopedFacts = factsDatabase.filter((fact) => {
      const matchesCategory = selectedCategory === 'All' || fact.category === selectedCategory;
      const matchesTag = !selectedTag || fact.sub_tags.includes(selectedTag);
      return matchesCategory && matchesTag;
    });

    const q = searchQuery.toLowerCase().trim();
    if (!q) {
      return {
        filteredFacts: scopedFacts,
        usedFallbackResults: false,
        hasActiveQuery: false,
        queryTokens: []
      };
    }

    const tokens = toQueryTokens(q);
    const expandedTokens = expandQueryTokens(tokens);

    const scoredFacts = scopedFacts
      .map((fact) => {
        const searchable = [
          fact.common_myth,
          fact.empirical_fact,
          fact.evidence_summary,
          fact.pioneer || '',
          fact.category,
          ...(fact.sub_tags || [])
        ]
          .join(' ')
          .toLowerCase();

        const words = searchable.split(/\W+/).filter(Boolean);
        let score = 0;
        const matchedRootTokens = new Set();

        if (searchable.includes(q)) {
          score += 28;
        }

        for (const token of expandedTokens) {
          const isExactWord = new RegExp(`\\b${token}\\b`).test(searchable);
          const isPhraseInText = searchable.includes(token);
          const hasWordPrefix = words.some((word) => word.startsWith(token));

          if (isExactWord) {
            score += 14;
          } else if (isPhraseInText) {
            score += 9;
          } else if (hasWordPrefix) {
            score += 5;
          }

          if (tokens.some((root) => root === token || (TERM_ALIASES[root] || []).includes(token))) {
            if (isExactWord || isPhraseInText || hasWordPrefix) {
              const rootToken = tokens.find((root) => root === token || (TERM_ALIASES[root] || []).includes(token));
              if (rootToken) matchedRootTokens.add(rootToken);
            }
          }
        }

        const coverage = tokens.length ? matchedRootTokens.size / tokens.length : 0;
        score += Math.round(coverage * 20);

        return {
          fact,
          score,
          coverage
        };
      })
      .sort((a, b) => b.score - a.score || b.coverage - a.coverage);

    const strongMatches = scoredFacts.filter((entry) => entry.score >= 18 || entry.coverage >= 0.5);
    if (strongMatches.length > 0) {
      return {
        filteredFacts: strongMatches.map((entry) => entry.fact),
        usedFallbackResults: false,
        hasActiveQuery: true,
        queryTokens: tokens
      };
    }

    const softMatches = scoredFacts.filter((entry) => entry.score > 0).slice(0, 6).map((entry) => entry.fact);
    return {
      filteredFacts: softMatches,
      usedFallbackResults: softMatches.length > 0,
      hasActiveQuery: true,
      queryTokens: tokens
    };
  }, [factsDatabase, searchQuery, selectedCategory, selectedTag]);

  const hasSearchQuery = searchQuery.trim().length > 0;
  const usingRemoteSearch = hasSearchQuery && Array.isArray(remoteSearchResults);
  const displayedFacts = usingRemoteSearch ? remoteSearchResults : filteredFacts;

  const currentStopData = HISTORICAL_STOPS[activeStop];

  const handleCopyCitation = (fact) => {
    const citationText = `[FACT RECEIPT] ${fact.empirical_fact}\n\nVerified Citations:\n${(fact.citations || [])
      .map((c) => `- ${c.title}: ${c.url}`)
      .join('\n')}\n(Source: getitright database)`;

    navigator.clipboard.writeText(citationText);
    setCopiedId(fact.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-indigo-500 selection:text-white relative overflow-x-hidden">
      <nav className="fixed top-0 left-0 right-0 z-50 px-4 sm:px-8 py-4 transition-all duration-300">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <button onClick={() => { setCurrentPage('home'); setMobileMenuOpen(false); }} className="flex items-center gap-3 group text-left focus:outline-none">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-500 via-purple-500 to-pink-500 flex items-center justify-center p-[1px] shadow-lg shadow-indigo-500/20 group-hover:scale-105 transition-transform">
              <div className="w-full h-full bg-slate-950 rounded-full flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-indigo-400 group-hover:text-indigo-300" />
              </div>
            </div>
            <div>
              <span className="font-serif-instrument italic text-2xl sm:text-3xl text-white tracking-wide block leading-none">getitright</span>
              <span className="text-[10px] uppercase tracking-widest text-slate-400 font-mono block">Empirical Fact Receipts</span>
            </div>
          </button>

          <div className="hidden md:flex items-center gap-1 liquid-glass rounded-full px-4 py-2 border border-white/10 shadow-2xl">
            {['home', 'research', 'newsletter', 'about', 'privacy'].map((page) => (
              <button
                key={page}
                onClick={() => setCurrentPage(page)}
                className={`px-4 py-1.5 rounded-full text-xs font-medium transition-all ${
                  currentPage === page ? 'bg-white text-slate-950 shadow-md font-semibold' : 'text-slate-300 hover:text-white'
                }`}
              >
                {page === 'home' && 'Time Stop Journey'}
                {page === 'research' && 'Search Receipts'}
                {page === 'newsletter' && 'Early Access'}
                {page === 'about' && 'About'}
                {page === 'privacy' && 'Privacy'}
              </button>
            ))}
          </div>

          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden liquid-glass p-2.5 rounded-full text-white border border-white/20 focus:outline-none"
            aria-label="Toggle Navigation Menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </nav>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 bg-slate-950/95 backdrop-blur-xl md:hidden flex flex-col justify-center px-8 py-16 animate-fadeIn">
          <div className="space-y-6 text-center max-w-sm mx-auto w-full">
            <p className="text-xs uppercase tracking-widest text-indigo-400 font-mono">Navigation</p>
            {['home', 'research', 'newsletter', 'about', 'privacy'].map((page, idx) => (
              <button
                key={page}
                onClick={() => {
                  setCurrentPage(page);
                  setMobileMenuOpen(false);
                }}
                className={`block w-full text-2xl font-serif-instrument italic transition-colors ${
                  currentPage === page ? 'text-indigo-400 font-bold' : 'text-slate-200'
                }`}
              >
                {`0${idx + 1}. ${page === 'home' ? 'Time Stop Journey' : page === 'research' ? 'Research & Receipts Engine' : page === 'newsletter' ? 'Early Access Newsletter' : page === 'about' ? 'About & Green Tech' : 'Privacy Policy'}`}
              </button>
            ))}
          </div>
        </div>
      )}

      {currentPage === 'home' && (
        <section className="relative w-full min-h-screen overflow-hidden bg-slate-950 flex flex-col justify-between">
          <div className={`absolute inset-0 bg-gradient-to-b ${currentStopData.bgColor} transition-colors duration-1000 opacity-90`} />
          <div className="absolute inset-0 opacity-20 pointer-events-none">
            <div className="absolute inset-0 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:24px_24px] train-bob" />
          </div>

          <div className="relative z-20 flex-1 flex flex-col items-center justify-center text-center px-4 sm:px-6 pt-24 pb-12 max-w-5xl mx-auto">
            <div className="mb-6 inline-flex items-center gap-2 liquid-glass px-4 py-1.5 rounded-full border border-white/20 shadow-xl animate-fadeIn">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              <span className="text-xs sm:text-sm font-medium tracking-wide text-slate-200">Time Stop {activeStop + 1} of 6 • Year <strong className="text-white">{currentStopData.year}</strong> ({currentStopData.pioneer})</span>
            </div>

            <h1 className="font-serif-instrument italic text-4xl sm:text-6xl md:text-7xl lg:text-8xl text-white leading-[1.05] tracking-tight max-w-4xl mb-6">
              Empirical Facts for <br className="hidden sm:block" />
              <span className="bg-gradient-to-r from-indigo-200 via-white to-pink-200 bg-clip-text text-transparent">Unassailable Truth.</span>
            </h1>

            <p className="text-sm sm:text-base md:text-lg text-slate-300 max-w-2xl leading-relaxed mb-8 font-light">
              Debunk regressive myths, misogynistic arguments, and stolen historical credits in seconds.
            </p>

            <div className="w-full max-w-xl liquid-glass-dark rounded-2xl p-6 text-left border border-white/15 mb-8 shadow-2xl relative overflow-hidden">
              <span className="text-xs uppercase tracking-widest text-indigo-400 font-mono font-semibold">{currentStopData.tagline}</span>
              <h3 className="font-serif-instrument italic text-2xl text-white font-normal mt-2 mb-2">{currentStopData.title}</h3>
              <p className="text-xs sm:text-sm text-slate-300 font-light leading-relaxed mb-4">"{currentStopData.fact}"</p>
              <button
                onClick={() => {
                  setSelectedCategory('All');
                  setSearchQuery(currentStopData.pioneer);
                  setCurrentPage('research');
                }}
                className="text-indigo-300 hover:text-white font-medium flex items-center gap-1 transition-colors"
              >
                <span>View Fact Card</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl w-full">
              {HISTORICAL_STOPS.map((stop, index) => (
                <button
                  key={stop.id}
                  onClick={() => {
                    setActiveStop(index);
                    setIsTrainMoving(false);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all flex items-center gap-1.5 ${activeStop === index ? 'bg-white text-slate-950 font-semibold shadow-lg shadow-white/20' : 'liquid-glass text-slate-300 hover:text-white hover:bg-white/10'}`}
                >
                  <Clock className="w-3 h-3 opacity-70" />
                  <span>{stop.year}</span>
                </button>
              ))}

              <button
                onClick={() => setIsTrainMoving(!isTrainMoving)}
                className="liquid-glass p-1.5 rounded-full text-slate-300 hover:text-white ml-2 border border-white/20"
                title={isTrainMoving ? 'Pause Journey' : 'Play Journey'}
              >
                {isTrainMoving ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="relative z-20 w-full px-6 py-4 border-t border-white/10 bg-slate-950/80 backdrop-blur-md">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400 font-mono">
              <div className="flex items-center gap-6">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>100% Peer-Reviewed</span>
                </span>
                <span className="hidden sm:inline flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-indigo-400" />
                  <span>Database-backed facts</span>
                </span>
                <span className="hidden sm:inline flex items-center gap-1.5">
                  <Leaf className="w-4 h-4 text-teal-400" />
                  <span>Low compute retrieval</span>
                </span>
              </div>
              <button onClick={() => setCurrentPage('research')} className="text-white hover:text-indigo-300 font-sans font-semibold flex items-center gap-1.5 transition-colors ml-auto">
                <span>Launch Search Engine</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}

      {currentPage === 'research' && (
        <main className="pt-28 pb-20 px-4 sm:px-8 max-w-7xl mx-auto min-h-screen">
          <div className="mb-8">
            <div className="flex items-center gap-2 text-indigo-400 text-xs font-mono uppercase tracking-widest mb-2">
              <Sparkles className="w-4 h-4" />
              <span>Live Empirical Database</span>
            </div>
            <h1 className="font-serif-instrument italic text-4xl sm:text-5xl text-white mb-3">Fact Receipts & Debunking Engine</h1>
            <p className="text-slate-400 text-sm sm:text-base max-w-2xl font-light">Search by myth, tag, or pioneer to pull verified citations quickly.</p>
          </div>

          <div className="liquid-glass-dark rounded-2xl p-6 mb-8 border border-white/10 shadow-2xl space-y-6">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by topic or myth..."
                className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl pl-12 pr-10 py-3.5 text-sm sm:text-base text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
              <span className="text-xs text-slate-400 font-mono mr-2">Category:</span>
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${selectedCategory === cat ? 'bg-indigo-500 text-white shadow-md shadow-indigo-500/20' : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white'}`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 font-mono mr-2 flex items-center gap-1">
                <Tag className="w-3 h-3" />
                <span>Tags:</span>
              </span>
              {popularTags.map((tag) => (
                <button
                  key={tag}
                  onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-all ${selectedTag === tag ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50' : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'}`}
                >
                  #{tag}
                </button>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-400" />
                <span className="text-xs text-slate-300 font-medium">Receipt Depth Level:</span>
              </div>
              <div className="flex items-center gap-3 w-full sm:w-auto">
                <span className="text-xs text-slate-400">Quick</span>
                <input type="range" min="0" max="100" step="50" value={detailLevel} onChange={(e) => setDetailLevel(Number(e.target.value))} className="w-32 accent-indigo-500 cursor-pointer" />
                <span className="text-xs text-slate-400">Academic</span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between mb-6 px-1">
            <span className="text-xs font-mono text-slate-400">Showing <strong className="text-white">{displayedFacts.length}</strong> verified receipt cards</span>
            {(searchQuery || selectedCategory !== 'All' || selectedTag) && (
              <button onClick={() => { setSearchQuery(''); setSelectedCategory('All'); setSelectedTag(null); }} className="text-xs text-indigo-400 hover:text-indigo-300 font-medium flex items-center gap-1">
                <RotateCcw className="w-3 h-3" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          {isRemoteSearchLoading && (
            <div className="mb-6 rounded-xl border border-indigo-500/30 bg-indigo-950/20 px-4 py-3 text-xs text-indigo-200 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Searching database and live sources...</span>
            </div>
          )}

          {usingRemoteSearch && remoteSearchMeta && remoteSearchMeta.liveCount > 0 && (
            <div className="mb-6 rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-4 py-3 text-xs text-cyan-200">
              Added {remoteSearchMeta.liveCount} live source result{remoteSearchMeta.liveCount === 1 ? '' : 's'} for "{searchQuery}".
            </div>
          )}

          {usingRemoteSearch && remoteSearchMeta && remoteSearchMeta.dbStatus === 'unavailable' && (
            <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
              Database is temporarily unavailable. Showing live web and academic sources only.
            </div>
          )}

          {hasSearchQuery && remoteSearchUnavailable && (
            <div className="mb-6 rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3 text-xs text-rose-200">
              Live/database search is unavailable right now. Start the backend API server to query beyond local cards.
            </div>
          )}

          {!usingRemoteSearch && usedFallbackResults && hasActiveQuery && (
            <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
              No exact match for "{searchQuery}". Showing closest verified receipt cards.
            </div>
          )}

          {isLoadingFacts && (
            <div className="text-center py-20 liquid-glass-dark rounded-2xl p-8 border border-white/10 flex flex-col items-center justify-center">
              <Loader2 className="w-10 h-10 text-indigo-400 animate-spin mb-4" />
              <h3 className="text-xl font-serif-instrument italic text-white mb-2">Connecting to Fact Backend...</h3>
            </div>
          )}

          {fetchError && !isLoadingFacts && (
            <div className="text-center py-12 liquid-glass-dark rounded-2xl p-8 border border-red-500/30 flex flex-col items-center justify-center mb-8">
              <AlertCircle className="w-10 h-10 text-red-400 mb-3" />
              <h3 className="text-lg font-serif-instrument italic text-white mb-1">Backend Connectivity Notice</h3>
              <p className="text-xs text-slate-400 max-w-md mb-4">{fetchError}</p>
            </div>
          )}

          {!isLoadingFacts && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {displayedFacts.map((fact) => {
                const isExpanded = expandedCard === fact.id;
                const isCopied = copiedId === fact.id;
                const isLiveSearchFact = String(fact.source || '').toLowerCase().includes('live');

                return (
                  <div key={fact.id} className="liquid-glass-dark rounded-2xl p-6 border border-white/10 hover:border-white/20 transition-all flex flex-col justify-between shadow-xl relative group">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <div className="flex items-center gap-2">
                          <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono px-2.5 py-0.5 rounded-full font-semibold">{fact.category}</span>
                        </div>
                        {fact.pioneer && <span className="text-xs font-semibold text-slate-300 font-serif-instrument italic">{fact.pioneer}</span>}
                      </div>

                      {!isLiveSearchFact && (
                        <div className="bg-red-950/30 border border-red-500/20 rounded-xl p-3.5 mb-4">
                          <span className="text-[10px] font-mono uppercase tracking-widest text-red-400 block mb-1 font-semibold flex items-center gap-1"><X className="w-3 h-3" /><span>The Regressive Myth</span></span>
                          <p className="text-xs sm:text-sm text-red-200/90 font-light leading-relaxed">"{fact.common_myth}"</p>
                        </div>
                      )}

                      <div className="bg-emerald-950/30 border border-emerald-500/20 rounded-xl p-4 mb-4">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-400 block mb-1 font-semibold flex items-center gap-1"><Check className="w-3 h-3" /><span>The Empirical Fact Receipt</span></span>
                        <p className="text-sm sm:text-base text-emerald-100 font-medium leading-relaxed">{detailLevel === 0 ? fact.evidence_summary || fact.empirical_fact : fact.empirical_fact}</p>
                      </div>

                      {fact.sub_tags && (
                        <div className="flex flex-wrap gap-1.5 mb-4">
                          {fact.sub_tags.map((tag) => (
                            <span key={tag} className="text-[10px] font-mono bg-slate-900 text-slate-400 px-2 py-0.5 rounded border border-slate-800">#{tag}</span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-4 border-t border-slate-800/80 space-y-3">
                      <div>
                        <button onClick={() => setExpandedCard(isExpanded ? null : fact.id)} className="text-xs text-indigo-300 hover:text-white font-medium flex items-center justify-between w-full py-1">
                          <span className="flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5" /><span>Verified Primary Sources ({(fact.citations || []).length})</span></span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </button>

                        {isExpanded && fact.citations && (
                          <div className="mt-3 space-y-2 pl-2 border-l-2 border-indigo-500/40 text-xs animate-fadeIn">
                            {fact.citations.map((citation, idx) => (
                              <a key={`${fact.id}-c-${idx}`} href={citation.url} target="_blank" rel="noopener noreferrer" className="block text-slate-300 hover:text-indigo-300 transition-colors py-1 flex items-start gap-1.5 group">
                                <ExternalLink className="w-3 h-3 text-slate-500 group-hover:text-indigo-400 shrink-0 mt-0.5" />
                                <span className="underline underline-offset-2">{citation.title}</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      <button onClick={() => handleCopyCitation(fact)} className={`w-full py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${isCopied ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700 text-white'}`}>
                        {isCopied ? <><Check className="w-4 h-4" /><span>Citation Copied to Clipboard!</span></> : <><Copy className="w-4 h-4 text-indigo-400" /><span>Copy Citation Receipt</span></>}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!isLoadingFacts && displayedFacts.length === 0 && (
            <div className="text-center py-20 liquid-glass-dark rounded-2xl p-8 border border-white/10">
              <Info className="w-12 h-12 text-slate-500 mx-auto mb-4" />
              <h3 className="text-xl font-serif-instrument italic text-white mb-2">No Verified Receipts Found</h3>
              {hasActiveQuery && queryTokens.length > 0 && (
                <p className="text-xs text-slate-400 mb-4">Try a broader phrase or one of these tags:</p>
              )}
              {hasActiveQuery && popularTags.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {popularTags.slice(0, 6).map((tag) => (
                    <button
                      key={`suggest-${tag}`}
                      onClick={() => {
                        setSearchQuery(tag);
                        setSelectedTag(null);
                        setSelectedCategory('All');
                      }}
                      className="px-2.5 py-1 rounded-md text-[11px] font-mono bg-slate-900 text-slate-300 border border-slate-700 hover:text-white"
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      )}

      {currentPage === 'newsletter' && (
        <main className="pt-28 pb-20 px-4 sm:px-8 max-w-3xl mx-auto min-h-screen flex items-center justify-center">
          <div className="w-full liquid-glass-dark rounded-3xl p-8 sm:p-12 border border-white/15 shadow-2xl relative overflow-hidden">
            <div className="text-center max-w-xl mx-auto mb-8">
              <div className="inline-flex items-center gap-2 bg-indigo-500/20 text-indigo-300 text-xs font-mono px-3 py-1 rounded-full mb-4 border border-indigo-500/30">
                <Mail className="w-3.5 h-3.5" />
                <span>Early Access Dispatch</span>
              </div>
              <h1 className="font-serif-instrument italic text-4xl sm:text-5xl text-white mb-4">Weekly Fact Receipts in Your Inbox.</h1>
            </div>

            {newsletterSuccess ? (
              <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-2xl p-6 text-center animate-fadeIn">
                <div className="w-12 h-12 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Check className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-serif-instrument italic text-white mb-1">You are on the list!</h3>
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); if (newsletterEmail) setNewsletterSuccess(true); }} className="space-y-6">
                <input type="email" required value={newsletterEmail} onChange={(e) => setNewsletterEmail(e.target.value)} placeholder="your.email@academic.org" className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500" />
                <button type="submit" className="w-full bg-white hover:bg-slate-100 text-slate-950 font-semibold py-3.5 rounded-xl text-xs uppercase tracking-wider transition-all shadow-xl">Join Early Access Dispatch</button>
                <p className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-1"><Lock className="w-3 h-3" /><span>100% Privacy Guarantee.</span></p>
              </form>
            )}
          </div>
        </main>
      )}

      {(currentPage === 'about' || currentPage === 'privacy') && (
        <main className="pt-28 pb-20 px-4 sm:px-8 max-w-4xl mx-auto min-h-screen">
          <div className="liquid-glass-dark rounded-3xl p-8 sm:p-12 border border-white/10 space-y-4">
            <h1 className="font-serif-instrument italic text-4xl sm:text-5xl text-white mb-2">{currentPage === 'about' ? 'About getitright' : 'Privacy Policy'}</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              {currentPage === 'about'
                ? 'getitright provides peer-reviewed, citation-backed fact receipts with database-first retrieval and low-compute architecture.'
                : 'We use a minimal-data approach and focus on transparent, source-backed records.'}
            </p>
          </div>
        </main>
      )}

      <footer className="border-t border-slate-800/80 bg-slate-950 py-12 px-4 sm:px-8">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6 text-xs text-slate-400 font-mono">
          <div className="flex items-center gap-3">
            <span className="font-serif-instrument italic text-xl text-white">getitright</span>
            <span>Empirical Fact Receipts</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
