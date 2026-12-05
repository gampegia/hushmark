// Pure, zero-dependency local semantic search over Markdown notes.
// Provides DE+EN normalization/stemming, stopword filtering, concept clusters,
// Markdown-aware passage chunking, BM25 + TF-IDF cosine + proximity scoring, and safe highlighting.
import type { SemanticSearchHit } from './api'
import { fold, foldWithMap } from './search-match'

export interface MarkdownPassage {
  heading: string
  text: string
}

export interface SemanticPassageRecord {
  heading: string
  text: string
  tf: Record<string, number>
  len: number
}

export interface SemanticNoteRecord {
  path: string
  title: string
  folder: string
  mtimeMs: number
  size: number
  titleTf: Record<string, number>
  folderTf: Record<string, number>
  headingTf: Record<string, number>
  passages: SemanticPassageRecord[]
}

export interface SemanticIndexData {
  version: 1
  notes: Record<string, SemanticNoteRecord>
}

export interface ParsedSemanticQuery {
  /** Deduplicated stems of kept query terms. */
  originalStems: string[]
  /** Deduplicated normalized (unstemmed) kept query tokens. */
  originalNormalized: string[]
  /** Whitespace-joined folded phrase of kept query terms. */
  phrase: string
  /** Stems mapped to weight (1.0 original, 0.45 curated synonym). */
  weightedTerms: Map<string, number>
  /** Maps each expanded stem back to its source concept index(es) for coverage & passage scoring. */
  termSources: Map<string, Set<number>>
}

interface NoteDerivedInfo {
  key: string
  bodyTf: Record<string, number>
  combinedTf: Record<string, number>
  combinedLen: number
  tfIdfNorm: number
}

export interface DerivedSemanticIndex {
  docCount: number
  avgDocLen: number
  avgPassageLen: number
  df: Map<string, number>
  idf: Map<string, number>
  postings: Map<string, Set<string>>
  vocabulary: string[]
  notes: Map<string, NoteDerivedInfo>
}

const BM25_K1 = 1.2
const BM25_B = 0.75
const MIN_CHUNK_CHARS = 40
const MAX_CHUNK_CHARS = 500
const DISPLAY_SNIPPET_MAX = 220
const SYNONYM_WEIGHT = 0.45
const COMPOUND_MIN_LEN = 5
const DEFAULT_LIMIT = 50
const deCollator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

const WORD_RE = /[\p{L}\p{N}]+/gu
const FM_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

// DE + EN function stopwords (already folded + digraph-normalized).
const STOPWORDS = new Set([
  // German
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines', 'einem', 'einen',
  'und', 'oder', 'aber', 'doch', 'als', 'am', 'an', 'auf', 'aus', 'bei', 'bin', 'bis', 'bist',
  'da', 'damit', 'dann', 'dass', 'dazu', 'dein', 'deine', 'deiner', 'deines', 'deinem', 'deinen',
  'dich', 'dir', 'du', 'durch', 'er', 'es', 'etwas', 'euch', 'euer', 'eure', 'fur', 'gegen',
  'gewesen', 'hab', 'habe', 'haben', 'habt', 'hat', 'hatte', 'hatten', 'hier', 'hin', 'hinter',
  'ich', 'ihm', 'ihn', 'ihnen', 'ihr', 'ihre', 'ihrem', 'ihren', 'ihrer', 'ihres', 'im', 'in',
  'indem', 'ins', 'ist', 'ja', 'je', 'jede', 'jedem', 'jeden', 'jeder', 'jedes', 'jetzt',
  'kein', 'keine', 'keinem', 'keinen', 'keiner', 'keines', 'konnen', 'kann', 'man', 'mein',
  'meine', 'meinem', 'meinen', 'meiner', 'meines', 'mich', 'mir', 'mit', 'nach', 'nicht',
  'nichts', 'noch', 'nun', 'nur', 'ob', 'ohne', 'sehr', 'sein', 'seine', 'seinem', 'seinen',
  'seiner', 'seines', 'seit', 'sich', 'sie', 'sind', 'so', 'soll', 'sollen', 'sondern', 'sonst',
  'uber', 'um', 'uns', 'unser', 'unsere', 'unserem', 'unseren', 'unserer', 'unter', 'viel',
  'viele', 'vom', 'von', 'vor', 'wann', 'war', 'waren', 'warst', 'was', 'weg', 'weil', 'weiter',
  'welche', 'welchem', 'welchen', 'welcher', 'welches', 'wenn', 'wer', 'werden', 'wie', 'wieder',
  'will', 'wir', 'wird', 'wirst', 'wo', 'wohl', 'wollen', 'wollte', 'wurde', 'wurden', 'zu',
  'zum', 'zur', 'zwar', 'zwischen',
  // English
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where', 'why', 'how',
  'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those', 'am', 'is', 'are', 'was',
  'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing',
  'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'i', 'me', 'my',
  'myself', 'we', 'our', 'ours', 'ourselves', 'you', 'your', 'yours', 'yourself', 'he', 'him',
  'his', 'she', 'her', 'hers', 'it', 'its', 'itself', 'they', 'them', 'their', 'theirs', 'of',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through', 'during', 'before',
  'after', 'above', 'below', 'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over',
  'under', 'again', 'further', 'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so',
  'than', 'too', 'very', 'just', 'now'
])

// Curated DE+EN concept clusters; stemmed at module load time so keys always match stemToken().
const RAW_CONCEPT_CLUSTERS: readonly (readonly string[])[] = [
  [
    'finance', 'finanzen', 'finanziell', 'budget', 'kosten', 'geld', 'money', 'ausgabe',
    'ausgaben', 'expense', 'expenses', 'preis', 'price', 'rechnung', 'invoice', 'zahlung',
    'payment', 'gehalt', 'salary', 'einkommen', 'income', 'umsatz', 'revenue', 'gewinn',
    'profit', 'steuer', 'steuern', 'tax', 'taxes', 'sparen', 'savings', 'bank', 'konto'
  ],
  [
    'meeting', 'meetings', 'termin', 'termine', 'besprechung', 'treffen', 'call', 'anruf',
    'sync', 'standup', 'retro', 'retrospektive', 'workshop', 'agenda', 'protokoll', 'minutes',
    'einladung', 'invitation', 'kalender', 'calendar'
  ],
  [
    'task', 'tasks', 'aufgabe', 'aufgaben', 'todo', 'todos', 'action', 'aktion', 'aktionen',
    'erledigen', 'erledigt', 'done', 'deadline', 'frist', 'faellig', 'due', 'prioritaet',
    'priority', 'ziel', 'goal', 'meilenstein', 'milestone', 'checklist', 'checkliste'
  ],
  [
    'idea', 'ideas', 'idee', 'ideen', 'gedanke', 'gedanken', 'thought', 'thoughts', 'think',
    'denken', 'gedacht', 'ueberlegung', 'brainstorm', 'brainstorming', 'konzept', 'concept',
    'entwurf', 'draft', 'einfall', 'vorschlag', 'suggestion', 'inspiration', 'hypothese'
  ],
  [
    'project', 'projekt', 'projekte', 'plan', 'planung', 'planen', 'roadmap', 'zeitplan',
    'schedule', 'strategie', 'strategy', 'vorhaben', 'initiative', 'uebersicht', 'overview'
  ],
  [
    'work', 'arbeit', 'arbeiten', 'job', 'beruf', 'karriere', 'career', 'buero', 'office',
    'firma', 'company', 'unternehmen', 'team', 'kollege', 'kollegin', 'colleague',
    'mitarbeiter', 'chef', 'manager', 'kunde', 'kunden', 'client', 'customer'
  ],
  [
    'bug', 'bugs', 'fehler', 'error', 'issue', 'problem', 'stoerung', 'crash', 'absturz',
    'fix', 'beheben', 'loesung', 'solution', 'debug', 'debugging', 'workaround'
  ],
  [
    'code', 'coding', 'programmieren', 'software', 'app', 'anwendung', 'system',
    'architektur', 'architecture', 'api', 'schnittstelle', 'datenbank', 'database',
    'backend', 'frontend', 'deploy', 'deployment', 'release', 'version', 'test', 'testing'
  ],
  [
    'summary', 'zusammenfassung', 'fazit', 'conclusion', 'forschung', 'research', 'analyse',
    'analysis', 'bericht', 'report', 'studie', 'study', 'doku', 'dokumentation', 'docs',
    'documentation', 'artikel', 'article', 'buch', 'book', 'buecher', 'lesen', 'reading'
  ],
  [
    'einkauf', 'einkaufen', 'einkaufe', 'shopping', 'supermarkt', 'supermarket',
    'lebensmittel', 'groceries', 'kaufen', 'buy', 'bestellen', 'order', 'bestellung',
    'wunschliste', 'wishlist', 'geschenk', 'gift'
  ],
  [
    'reise', 'reisen', 'travel', 'urlaub', 'vacation', 'ferien', 'trip', 'ausflug', 'flug',
    'flight', 'hotel', 'unterkunft', 'zug', 'train', 'bahn', 'packliste', 'packing'
  ],
  [
    'gesundheit', 'health', 'arzt', 'aerzte', 'doctor', 'medizin', 'medicine', 'sport',
    'fitness', 'training', 'workout', 'laufen', 'running', 'ernaehrung', 'nutrition',
    'schlaf', 'sleep'
  ],
  [
    'wohnung', 'apartment', 'haus', 'house', 'miete', 'rent', 'umzug', 'move', 'reparatur',
    'repair', 'haushalt', 'household', 'putzen', 'cleaning', 'garten', 'garden'
  ],
  [
    'lernen', 'learn', 'learning', 'studium', 'kurs', 'course', 'pruefung', 'exam',
    'uebung', 'exercise', 'vorlesung', 'lecture', 'wissen', 'knowledge'
  ],
  [
    'sicherheit', 'security', 'passwort', 'password', 'zugang', 'access', 'login',
    'datenschutz', 'privacy', 'backup', 'sicherung'
  ],
  [
    'rezept', 'rezepte', 'recipe', 'recipes', 'kochen', 'cooking', 'essen', 'food', 'meal',
    'mahlzeit', 'restaurant', 'abendessen', 'dinner', 'mittagessen', 'lunch', 'fruehstueck',
    'breakfast', 'kaffee', 'coffee'
  ],
  [
    'entscheidung', 'decision', 'entscheiden', 'decide', 'frage', 'fragen', 'question',
    'questions', 'antwort', 'answer', 'diskussion', 'discussion', 'option', 'optionen',
    'alternativen', 'abwaegung'
  ],
  [
    'schreiben', 'write', 'writing', 'entwurf', 'blog', 'beitrag', 'post', 'newsletter',
    'email', 'mail', 'nachricht', 'message', 'praesentation', 'presentation', 'vortrag',
    'talk', 'folien', 'slides'
  ],
  [
    'woche', 'week', 'wochenplan', 'weekly', 'monat', 'month', 'monthly', 'quartal',
    'quarter', 'jahr', 'year', 'annual', 'heute', 'today', 'morgen', 'tomorrow', 'gestern',
    'yesterday', 'rueckblick', 'review'
  ],
  [
    'tagebuch', 'journal', 'reflexion', 'reflection', 'gefuehl', 'feeling', 'stimmung',
    'mood', 'dankbarkeit', 'gratitude', 'stress', 'fokus', 'focus', 'ruhe', 'calm'
  ]
]

/** Folds diacritics/ß and normalizes ae/oe/ue digraphs while preserving qu/eu sequences. */
export function normalizeSemanticToken(raw: string): string {
  return fold(raw)
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/(^|[^qe])ue/g, '$1u')
}

function reduceDoubleConsonant(base: string): string {
  if (base.length < 4) return base
  const last = base[base.length - 1]
  const prev = base[base.length - 2]
  if (last === prev && 'bcdfghjkmnpqrstvwx'.includes(last)) {
    return base.slice(0, -1)
  }
  return base
}

/** Lightweight rule-based DE/EN stemmer operating on normalized tokens. */
export function stemToken(normalized: string): string {
  let s = normalized
  if (s.length <= 3) return s

  if (s.endsWith('sses') && s.length >= 6) {
    s = s.slice(0, -2)
  } else if (s.endsWith('ies') && s.length >= 5) {
    s = s.slice(0, -3) + 'i'
  } else if (s.endsWith('ied') && s.length >= 5) {
    s = s.slice(0, -3) + 'i'
  } else if (/(?:ch|sh|x|z)es$/.test(s) && s.length >= 5) {
    s = s.slice(0, -2)
  } else if (s.endsWith('een') && s.length >= 5) {
    s = s.slice(0, -1)
  } else if (s.endsWith('s') && s.length >= 4 && s !== 'news' && !/(?:ss|us|is|as|os)$/.test(s)) {
    s = s.slice(0, -1)
  }

  if (s.endsWith('innen') && s.length >= 9) return s.slice(0, -5)
  if ((s.endsWith('heiten') || s.endsWith('keiten')) && s.length >= 10) return s.slice(0, -6)
  if ((s.endsWith('heit') || s.endsWith('keit')) && s.length >= 8) return s.slice(0, -4)
  if (s.endsWith('ungen') && s.length >= 9) return s.slice(0, -5)
  if (s.endsWith('ung') && s.length >= 7) return s.slice(0, -3)
  if (s.endsWith('ement') && s.length >= 9) return s.slice(0, -5)
  if (s.endsWith('ment') && s.length >= 8) return s.slice(0, -4)
  if (s.endsWith('ness') && s.length >= 8) return s.slice(0, -4)
  if (s.endsWith('ally') && s.length >= 8) return s.slice(0, -2)
  if (s.endsWith('fully') && s.length >= 9) return s.slice(0, -2)

  if (s.endsWith('ing') && s.length >= 7 && /[aeiouy]/.test(s.slice(0, -3))) {
    return reduceDoubleConsonant(s.slice(0, -3))
  }
  if (s.endsWith('ed') && s.length >= 6 && /[aeiouy]/.test(s.slice(0, -2))) {
    return reduceDoubleConsonant(s.slice(0, -2))
  }

  if (s.endsWith('ern') && s.length >= 7) return s.slice(0, -3)
  if (s.endsWith('en') && s.length >= 6) return s.slice(0, -2)
  if (s.endsWith('es') && s.length >= 6) return s.slice(0, -2)
  if (s.endsWith('em') && s.length >= 6) return s.slice(0, -2)
  if (s.endsWith('er') && s.length >= 6) return s.slice(0, -2)
  if (s.endsWith('e') && s.length >= 5) return s.slice(0, -1)

  if (s.endsWith('y') && s.length >= 4 && !/[aeiouy]/.test(s[s.length - 2])) {
    return s.slice(0, -1) + 'i'
  }
  return s
}

const SYNONYM_MAP: Map<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>()
  for (const cluster of RAW_CONCEPT_CLUSTERS) {
    const stems = cluster.map((w) => stemToken(normalizeSemanticToken(w))).filter((w) => w.length >= 2)
    const unique = [...new Set(stems)]
    for (const s of unique) {
      let bucket = map.get(s)
      if (!bucket) {
        bucket = new Set<string>()
        map.set(s, bucket)
      }
      for (const peer of unique) {
        if (peer !== s) bucket.add(peer)
      }
    }
  }
  return map
})()

function extractNormalizedWords(text: string): string[] {
  const folded = fold(text)
  const raw = folded.match(WORD_RE)
  if (!raw) return []
  const out: string[] = []
  for (const token of raw) {
    const norm = normalizeSemanticToken(token)
    if (norm.length >= 2) out.push(norm)
  }
  return out
}

/** Tokenizes text into normalized, stemmed tokens (`length >= 2`). */
export function tokenizeSemanticText(text: string): string[] {
  return extractNormalizedWords(text).map(stemToken)
}

function addSource(map: Map<string, Set<number>>, term: string, idx: number): void {
  let set = map.get(term)
  if (!set) {
    set = new Set<number>()
    map.set(term, set)
  }
  set.add(idx)
}

/** Parses a user query: filters DE/EN stopwords (falling back if all are stopwords) and expands synonyms. */
export function parseSemanticQuery(query: string): ParsedSemanticQuery {
  const allNorm = extractNormalizedWords(query)
  const weightedTerms = new Map<string, number>()
  const termSources = new Map<string, Set<number>>()
  if (allNorm.length === 0) {
    return { originalStems: [], originalNormalized: [], phrase: '', weightedTerms, termSources }
  }

  const nonStop = allNorm.filter((t) => !STOPWORDS.has(t))
  const kept = nonStop.length > 0 ? nonStop : allNorm

  const originalStems: string[] = []
  const originalNormalized: string[] = []
  const seenStem = new Set<string>()
  const seenNorm = new Set<string>()

  for (const norm of kept) {
    if (!seenNorm.has(norm)) {
      seenNorm.add(norm)
      originalNormalized.push(norm)
    }
    const stem = stemToken(norm)
    if (!seenStem.has(stem)) {
      seenStem.add(stem)
      originalStems.push(stem)
    }
  }

  originalStems.forEach((stem, idx) => {
    weightedTerms.set(stem, 1.0)
    addSource(termSources, stem, idx)
    const peers = SYNONYM_MAP.get(stem)
    if (peers) {
      for (const peer of peers) {
        if (!weightedTerms.has(peer)) weightedTerms.set(peer, SYNONYM_WEIGHT)
        addSource(termSources, peer, idx)
      }
    }
  })

  return {
    originalStems,
    originalNormalized,
    phrase: kept.join(' '),
    weightedTerms,
    termSources
  }
}

function stripLeadingFrontmatter(raw: string): string {
  const m = FM_RE.exec(raw)
  if (!m) return raw
  // Only strip when the frontmatter block looks like YAML metadata rather than a horizontal-rule section.
  const lines = m[1].split(/\r?\n/)
  const looksLikeYaml = lines.some((l) => /^[A-Za-z0-9_-]+[ \t]*:/.test(l)) && !lines.some((l) => l.trim() === '')
  if (!looksLikeYaml) return raw
  return raw.slice(m[0].length).replace(/^\r?\n/, '')
}

function cleanMarkdownText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[^\n]*/g, ' ')
    .replace(/~~~[^\n]*/g, ' ')
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/^[ \t]*>[ \t]?\[![A-Za-z0-9_-]+\][ \t]*/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/^[ \t]*\d+[.)][ \t]+/gm, '')
    .replace(/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/gm, ' ')
    .replace(/\$\$/g, ' ')
    .replace(/[*_`~$]/g, '')
    .replace(/==/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitOversizedText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text]
  const sentences = text.split(/(?<=[.!?])\s+/)
  const out: string[] = []
  let cur = ''
  const pushHard = (piece: string) => {
    let rest = piece.trim()
    while (rest.length > maxLen) {
      let cut = rest.lastIndexOf(' ', maxLen)
      if (cut < Math.floor(maxLen * 0.5)) cut = maxLen
      out.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) out.push(rest)
  }

  for (const sent of sentences) {
    if (!sent) continue
    if (sent.length > maxLen) {
      if (cur) {
        out.push(cur)
        cur = ''
      }
      pushHard(sent)
      continue
    }
    const candidate = cur ? `${cur} ${sent}` : sent
    if (candidate.length <= maxLen) {
      cur = candidate
    } else {
      if (cur) out.push(cur)
      cur = sent
    }
  }
  if (cur) out.push(cur)
  return out
}

/**
 * Splits a Markdown note into ~40-500 character cleaned plain-text passages carrying the nearest
 * heading breadcrumb. Ignores frontmatter and tracks fenced code blocks so `# comments` stay text.
 */
export function chunkMarkdownPassages(rawMarkdown: string): MarkdownPassage[] {
  const body = stripLeadingFrontmatter(rawMarkdown)
  if (!body.trim()) return []

  const headingStack: string[] = []
  const sections: Array<{ heading: string; blocks: string[] }> = []
  let currentHeading = ''
  let currentBlocks: string[] = []
  let blockLines: string[] = []
  let fenceChar: '`' | '~' | null = null

  const flushBlock = () => {
    if (blockLines.length === 0) return
    const cleaned = cleanMarkdownText(blockLines.join('\n'))
    blockLines = []
    if (cleaned) currentBlocks.push(cleaned)
  }

  const flushSection = () => {
    flushBlock()
    if (currentBlocks.length > 0) {
      sections.push({ heading: currentHeading, blocks: currentBlocks })
      currentBlocks = []
    }
  }

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~'
      if (fenceChar === null) {
        fenceChar = marker
        blockLines.push(line)
        continue
      } else if (fenceChar === marker && trimmed.replace(marker === '`' ? /`/g : /~/g, '') === '') {
        fenceChar = null
        blockLines.push(line)
        continue
      }
    }

    if (fenceChar === null) {
      const hMatch = /^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(line)
      if (hMatch) {
        flushSection()
        const level = hMatch[1].length
        const headingText = cleanMarkdownText(hMatch[2])
        headingStack.length = level - 1
        headingStack[level - 1] = headingText
        currentHeading = headingStack.filter(Boolean).join(' › ')
        continue
      }
      if (trimmed === '') {
        flushBlock()
        continue
      }
    }

    blockLines.push(line)
  }
  flushSection()

  const passages: MarkdownPassage[] = []
  for (const sec of sections) {
    let buffer = ''
    const emit = (text: string) => {
      if (!text) return
      for (const piece of splitOversizedText(text, MAX_CHUNK_CHARS)) {
        passages.push({ heading: sec.heading, text: piece })
      }
    }

    for (const block of sec.blocks) {
      if (block.length > MAX_CHUNK_CHARS) {
        if (buffer) {
          emit(buffer)
          buffer = ''
        }
        emit(block)
        continue
      }
      if (!buffer) {
        buffer = block
      } else {
        const joined = `${buffer} ${block}`
        if (joined.length <= MAX_CHUNK_CHARS && (buffer.length < MIN_CHUNK_CHARS || joined.length <= MAX_CHUNK_CHARS)) {
          buffer = joined
        } else {
          emit(buffer)
          buffer = block
        }
      }
    }
    if (buffer) emit(buffer)
  }

  return passages
}

function tfGet(tf: Record<string, number>, term: string): number {
  return Object.hasOwn(tf, term) ? tf[term] : 0
}

function buildTfMap(tokens: readonly string[]): Record<string, number> {
  const tf: Record<string, number> = Object.create(null)
  for (const t of tokens) tf[t] = (tf[t] ?? 0) + 1
  return tf
}

function mergeTfMaps(maps: readonly Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = Object.create(null)
  for (const m of maps) {
    for (const [k, v] of Object.entries(m)) {
      out[k] = (out[k] ?? 0) + v
    }
  }
  return out
}

function extractHeadingLines(rawMarkdown: string): string[] {
  const body = stripLeadingFrontmatter(rawMarkdown)
  const out: string[] = []
  let fenceChar: '`' | '~' | null = null
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~'
      if (fenceChar === null) {
        fenceChar = marker
        continue
      } else if (fenceChar === marker && trimmed.replace(marker === '`' ? /`/g : /~/g, '') === '') {
        fenceChar = null
        continue
      }
    }
    if (fenceChar === null) {
      const hMatch = /^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(line)
      if (hMatch) {
        const cleaned = cleanMarkdownText(hMatch[2])
        if (cleaned) out.push(cleaned)
      }
    }
  }
  return out
}

/** Builds a serializable `SemanticNoteRecord` from note metadata and raw body text. */
export function buildSemanticNoteRecord(input: {
  path: string
  title: string
  folder: string
  body: string
  mtimeMs: number
  size: number
}): SemanticNoteRecord {
  const passagesRaw = chunkMarkdownPassages(input.body)
  const seenHeadings = new Set<string>(extractHeadingLines(input.body))
  const passages: SemanticPassageRecord[] = []

  for (const p of passagesRaw) {
    if (p.heading) seenHeadings.add(p.heading)
    const tokens = tokenizeSemanticText(p.text)
    passages.push({
      heading: p.heading,
      text: p.text,
      tf: buildTfMap(tokens),
      len: tokens.length
    })
  }

  return {
    path: input.path,
    title: input.title,
    folder: input.folder,
    mtimeMs: input.mtimeMs,
    size: input.size,
    titleTf: buildTfMap(tokenizeSemanticText(input.title)),
    folderTf: buildTfMap(tokenizeSemanticText(input.folder)),
    headingTf: buildTfMap(tokenizeSemanticText([...seenHeadings].join(' '))),
    passages
  }
}

export function createEmptySemanticIndexData(): SemanticIndexData {
  return { version: 1, notes: {} }
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function isValidTfMap(v: unknown): v is Record<string, number> {
  if (!isPlainRecord(v)) return false
  for (const val of Object.values(v)) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return false
  }
  return true
}

/** Validates persisted `SemanticIndexData` (`version: 1`) before trusting JSON on disk. */
export function isValidSemanticIndexData(raw: unknown): raw is SemanticIndexData {
  if (!isPlainRecord(raw)) return false
  if (raw.version !== 1 || !isPlainRecord(raw.notes)) return false
  for (const rec of Object.values(raw.notes)) {
    if (!isPlainRecord(rec)) return false
    if (
      typeof rec.path !== 'string' ||
      typeof rec.title !== 'string' ||
      typeof rec.folder !== 'string' ||
      typeof rec.mtimeMs !== 'number' ||
      !Number.isFinite(rec.mtimeMs) ||
      rec.mtimeMs < 0 ||
      typeof rec.size !== 'number' ||
      !Number.isFinite(rec.size) ||
      rec.size < 0 ||
      !isValidTfMap(rec.titleTf) ||
      !isValidTfMap(rec.folderTf) ||
      !isValidTfMap(rec.headingTf) ||
      !Array.isArray(rec.passages)
    ) {
      return false
    }
    for (const p of rec.passages) {
      if (
        !isPlainRecord(p) ||
        typeof p.heading !== 'string' ||
        typeof p.text !== 'string' ||
        typeof p.len !== 'number' ||
        !Number.isFinite(p.len) ||
        p.len < 0 ||
        !isValidTfMap(p.tf)
      ) {
        return false
      }
    }
  }
  return true
}

/** Builds an in-memory inverted index, IDF table, and document TF-IDF norms from `SemanticIndexData`. */
export function buildDerivedSemanticIndex(data: SemanticIndexData): DerivedSemanticIndex {
  const noteEntries = Object.entries(data.notes)
  const docCount = noteEntries.length
  const df = new Map<string, number>()
  const postings = new Map<string, Set<string>>()
  const perNoteTmp: Array<{ key: string; bodyTf: Record<string, number>; combinedTf: Record<string, number>; combinedLen: number }> = []

  let totalDocLen = 0
  let totalPassageLen = 0
  let passageCount = 0

  for (const [key, note] of noteEntries) {
    const bodyTf = mergeTfMaps(note.passages.map((p) => p.tf))
    const combinedTf = mergeTfMaps([note.titleTf, note.folderTf, note.headingTf, bodyTf])
    let combinedLen = 0
    for (const [term, count] of Object.entries(combinedTf)) {
      combinedLen += count
      df.set(term, (df.get(term) ?? 0) + 1)
      let pSet = postings.get(term)
      if (!pSet) {
        pSet = new Set<string>()
        postings.set(term, pSet)
      }
      pSet.add(key)
    }
    for (const p of note.passages) {
      totalPassageLen += p.len
      passageCount++
    }
    totalDocLen += combinedLen
    perNoteTmp.push({ key, bodyTf, combinedTf, combinedLen })
  }

  const idf = new Map<string, number>()
  for (const [term, freq] of df) {
    idf.set(term, Math.log(1 + (docCount - freq + 0.5) / (freq + 0.5)))
  }

  const notes = new Map<string, NoteDerivedInfo>()
  for (const item of perNoteTmp) {
    let normSq = 0
    for (const [term, count] of Object.entries(item.combinedTf)) {
      const w = (1 + Math.log(count)) * (idf.get(term) ?? 0)
      normSq += w * w
    }
    notes.set(item.key, {
      key: item.key,
      bodyTf: item.bodyTf,
      combinedTf: item.combinedTf,
      combinedLen: item.combinedLen,
      tfIdfNorm: Math.sqrt(normSq)
    })
  }

  return {
    docCount,
    avgDocLen: docCount > 0 ? totalDocLen / docCount : 1,
    avgPassageLen: passageCount > 0 ? totalPassageLen / passageCount : 1,
    df,
    idf,
    postings,
    vocabulary: [...postings.keys()],
    notes
  }
}

function windowPassageSnippet(text: string, matchedTerms: readonly string[]): string {
  if (text.length <= DISPLAY_SNIPPET_MAX) return text
  const { folded, map } = foldWithMap(text)
  const termSet = new Set(matchedTerms)
  let firstOrigStart = -1

  for (const match of folded.matchAll(WORD_RE)) {
    const token = match[0]
    const norm = normalizeSemanticToken(token)
    const stem = stemToken(norm)
    const hit =
      termSet.has(stem) ||
      termSet.has(norm) ||
      matchedTerms.some((m) => m.length >= COMPOUND_MIN_LEN && (norm.startsWith(m) || norm.endsWith(m)))
    if (hit) {
      const idx = match.index ?? 0
      if (idx < map.length) {
        firstOrigStart = map[idx][0]
        break
      }
    }
  }

  if (firstOrigStart < 0) return text.slice(0, DISPLAY_SNIPPET_MAX - 1).trimEnd() + '…'

  let start = Math.max(0, firstOrigStart - 45)
  if (start > 0) {
    const space = text.indexOf(' ', start)
    if (space >= 0 && space < firstOrigStart) start = space + 1
  }
  let end = Math.min(text.length, start + DISPLAY_SNIPPET_MAX)
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end)
    if (space > firstOrigStart + 10) end = space
  }
  const slice = text.slice(start, end).trim()
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`
}

function countPhraseAndProximity(text: string, parsed: ParsedSemanticQuery): number {
  if (!text || parsed.originalNormalized.length === 0) return 0
  const normText = normalizeSemanticToken(fold(text))
  if (parsed.originalNormalized.length >= 2 && parsed.phrase && normText.includes(parsed.phrase)) {
    return 1.0
  }
  const hits: number[] = []
  for (const t of parsed.originalNormalized) {
    const idx = normText.indexOf(t)
    if (idx >= 0) hits.push(idx)
  }
  if (hits.length >= 2) {
    const span = Math.max(...hits) - Math.min(...hits)
    if (span <= 80) return 0.75
    if (span <= 160) return 0.45
  }
  return 0
}

/**
 * Queries the semantic index using inverted postings, BM25 (`k1=1.2, b=0.75`),
 * TF-IDF cosine similarity, phrase/proximity bonuses, and title/heading/folder boosts.
 */
export function searchSemanticIndex(
  data: SemanticIndexData,
  derived: DerivedSemanticIndex,
  query: string,
  limit = DEFAULT_LIMIT
): SemanticSearchHit[] {
  const parsed = parseSemanticQuery(query)
  if (parsed.originalStems.length === 0 || derived.docCount === 0) return []

  // Expand compound vocabulary terms (length >= 5) so German Komposita such as Budgetplanung match.
  const effectiveWeights = new Map(parsed.weightedTerms)
  const effectiveSources = new Map<string, Set<number>>()
  for (const [k, v] of parsed.termSources) effectiveSources.set(k, new Set(v))

  for (const vocabTerm of derived.vocabulary) {
    if (effectiveWeights.has(vocabTerm)) continue
    for (const [qTerm, qWeight] of parsed.weightedTerms) {
      if (qTerm.length < COMPOUND_MIN_LEN) continue
      if (vocabTerm.startsWith(qTerm) || vocabTerm.endsWith(qTerm)) {
        const cw = qWeight * 0.65
        if (cw > (effectiveWeights.get(vocabTerm) ?? 0)) {
          effectiveWeights.set(vocabTerm, cw)
        }
        const sources = parsed.termSources.get(qTerm)
        if (sources) {
          for (const srcIdx of sources) addSource(effectiveSources, vocabTerm, srcIdx)
        }
      }
    }
  }

  const candidates = new Set<string>()
  for (const term of effectiveWeights.keys()) {
    const post = derived.postings.get(term)
    if (post) for (const k of post) candidates.add(k)
  }
  if (candidates.size === 0) return []

  const avgIdf =
    parsed.originalStems.reduce((sum, s) => sum + (derived.idf.get(s) ?? Math.log(2)), 0) /
    parsed.originalStems.length
  const idealBm25 = parsed.originalStems.reduce((sum, s) => {
    const termIdf = derived.idf.get(s) ?? avgIdf
    return sum + termIdf * ((3 * (BM25_K1 + 1)) / (3 + BM25_K1))
  }, 0)
  const bm25Denom = Math.max(0.25, idealBm25)

  let qNormSq = 0
  const qVec = new Map<string, number>()
  for (const [term, qWeight] of effectiveWeights) {
    const termIdf = derived.idf.get(term) ?? avgIdf * 0.5
    const v = qWeight * termIdf
    if (v > 0) {
      qVec.set(term, v)
      qNormSq += v * v
    }
  }
  const qNorm = Math.sqrt(qNormSq)

  const scored: Array<{ hit: SemanticSearchHit; rawScore: number }> = []

  for (const key of candidates) {
    const note = Object.hasOwn(data.notes, key) ? data.notes[key] : undefined
    const info = derived.notes.get(key)
    if (!note || !info) continue

    let bm25 = 0
    let dot = 0
    const matchedTerms: string[] = []
    const directConceptHit = new Set<number>()
    const conceptStrength = new Map<number, number>()
    const titleMatched = new Set<number>()
    const headingMatched = new Set<number>()
    const folderMatched = new Set<number>()

    const dl = Math.max(1, info.combinedLen)
    const dlNorm = 1 - BM25_B + BM25_B * (dl / Math.max(1, derived.avgDocLen))

    for (const [term, qWeight] of effectiveWeights) {
      const tf = tfGet(info.combinedTf, term)
      if (tf <= 0) continue

      matchedTerms.push(term)
      const termIdf = derived.idf.get(term) ?? avgIdf * 0.5
      bm25 += qWeight * termIdf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * dlNorm))

      const dVec = (1 + Math.log(tf)) * termIdf
      dot += (qVec.get(term) ?? 0) * dVec

      const sources = effectiveSources.get(term)
      if (sources) {
        const isOriginal = parsed.weightedTerms.get(term) === 1.0
        for (const idx of sources) {
          if (isOriginal) directConceptHit.add(idx)
          conceptStrength.set(idx, Math.max(conceptStrength.get(idx) ?? 0, qWeight >= 1.0 ? 1.0 : 0.6))
          if (tfGet(note.titleTf, term) > 0) titleMatched.add(idx)
          if (tfGet(note.headingTf, term) > 0) headingMatched.add(idx)
          if (tfGet(note.folderTf, term) > 0) folderMatched.add(idx)
        }
      }
    }

    if (matchedTerms.length === 0) continue

    const conceptCount = parsed.originalStems.length
    const directCoverage = directConceptHit.size / conceptCount
    let conceptSum = 0
    for (const val of conceptStrength.values()) conceptSum += val
    const conceptCoverage = conceptSum / conceptCount

    const bm25Norm = Math.min(1, bm25 / bm25Denom)
    const cosine = qNorm > 0 && info.tfIdfNorm > 0 ? Math.min(1, dot / (qNorm * info.tfIdfNorm)) : 0
    const titleBoost = titleMatched.size / conceptCount
    const headingBoost = headingMatched.size / conceptCount
    const folderBoost = folderMatched.size / conceptCount

    // Best passage selection per note
    let bestPassage: SemanticPassageRecord | null = null
    let bestPassageScore = 0
    for (const p of note.passages) {
      let pBm25 = 0
      const pConcepts = new Set<number>()
      const pHeadingTokens = p.heading ? tokenizeSemanticText(p.heading) : []
      const pLenNorm = 1 - BM25_B + BM25_B * (Math.max(1, p.len) / Math.max(1, derived.avgPassageLen))

      for (const [term, qWeight] of effectiveWeights) {
        const ptf = tfGet(p.tf, term) + (pHeadingTokens.includes(term) ? 1 : 0)
        if (ptf <= 0) continue
        const termIdf = derived.idf.get(term) ?? avgIdf * 0.5
        pBm25 += qWeight * termIdf * ((ptf * (BM25_K1 + 1)) / (ptf + BM25_K1 * pLenNorm))
        const sources = effectiveSources.get(term)
        if (sources) for (const idx of sources) pConcepts.add(idx)
      }

      if (pBm25 > 0) {
        const pProx = countPhraseAndProximity(p.text, parsed)
        const pScore = pBm25 + (pConcepts.size / conceptCount) * 0.8 + pProx * 0.6
        if (pScore > bestPassageScore) {
          bestPassageScore = pScore
          bestPassage = p
        }
      }
    }

    const phraseBonus = Math.max(
      countPhraseAndProximity(note.title, parsed),
      bestPassage ? countPhraseAndProximity(bestPassage.text, parsed) : 0
    )

    const rawScore =
      0.42 * bm25Norm +
      0.22 * cosine +
      0.20 * conceptCoverage +
      0.16 * directCoverage +
      0.26 * titleBoost +
      0.12 * headingBoost +
      0.06 * folderBoost +
      0.14 * phraseBonus

    // Keep matchedTerms deduplicated and include original query tokens so direct non-stemmed forms highlight too
    const uniqueMatched = [...new Set([...matchedTerms, ...parsed.originalNormalized])]
    const score = Math.round(Math.min(100, Math.max(1, rawScore * 88)))
    const snippet = bestPassage ? windowPassageSnippet(bestPassage.text, uniqueMatched) : ''
    const heading = bestPassage?.heading || undefined

    scored.push({
      rawScore,
      hit: {
        path: note.path,
        title: note.title,
        score,
        snippet,
        ...(heading ? { heading } : {}),
        matchedTerms: uniqueMatched
      }
    })
  }

  scored.sort(
    (a, b) =>
      b.rawScore - a.rawScore ||
      deCollator.compare(a.hit.title, b.hit.title) ||
      deCollator.compare(a.hit.path, b.hit.path)
  )

  return scored.slice(0, limit).map((s) => s.hit)
}

/**
 * Highlights words in `text` matching `matchedTerms` (by normalized form, stem, or long compound)
 * using `<mark>...</mark>`, escaping every text slice via `escapeHtml` so raw HTML never executes.
 */
export function highlightSemanticMatchesHtml(
  text: string,
  matchedTerms: readonly string[],
  escapeHtml: (s: string) => string
): string {
  if (!text) return ''
  if (matchedTerms.length === 0) return escapeHtml(text)

  const termSet = new Set(matchedTerms.map((t) => stemToken(normalizeSemanticToken(t))).concat(matchedTerms))
  const longTerms = [...termSet].filter((t) => t.length >= COMPOUND_MIN_LEN)
  const { folded, map } = foldWithMap(text)
  const intervals: Array<[number, number]> = []

  for (const match of folded.matchAll(WORD_RE)) {
    const word = match[0]
    const norm = normalizeSemanticToken(word)
    const stem = stemToken(norm)
    const matched =
      termSet.has(norm) ||
      termSet.has(stem) ||
      longTerms.some((lt) => norm.startsWith(lt) || norm.endsWith(lt))
    if (!matched) continue
    const startIdx = match.index ?? 0
    const endIdx = startIdx + word.length - 1
    if (startIdx < map.length && endIdx < map.length) {
      intervals.push([map[startIdx][0], map[endIdx][1]])
    }
  }

  if (intervals.length === 0) return escapeHtml(text)

  intervals.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: Array<[number, number]> = [intervals[0]]
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1]
    const cur = intervals[i]
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1]
    } else {
      merged.push([cur[0], cur[1]])
    }
  }

  let out = ''
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) out += escapeHtml(text.slice(cursor, start))
    out += `<mark>${escapeHtml(text.slice(start, end))}</mark>`
    cursor = end
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor))
  return out
}
