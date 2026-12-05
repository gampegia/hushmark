// Curated zero-dependency GitHub/Slack/Markdown emoji shortcode table and scanner.
// Shared by the TipTap editor node and the main-process HTML/PDF export pipeline.

export const EMOJI_SHORTCODE_RE = /^:([a-z0-9_+-]+):/

export const EMOJI_SHORTCODES: Readonly<Record<string, string>> = Object.freeze({
  // Faces and expressions
  smile: '😄',
  smiley: '😃',
  grinning: '😀',
  grin: '😁',
  joy: '😂',
  rofl: '🤣',
  relaxed: '☺️',
  blush: '😊',
  innocent: '😇',
  wink: '😉',
  heart_eyes: '😍',
  kissing_heart: '😘',
  yum: '😋',
  stuck_out_tongue: '😛',
  sunglasses: '😎',
  smirk: '😏',
  neutral_face: '😐',
  expressionless: '😑',
  unamused: '😒',
  sweat_smile: '😅',
  pensive: '😔',
  confused: '😕',
  disappointed: '😞',
  worried: '😟',
  angry: '😠',
  rage: '😡',
  cry: '😢',
  sob: '😭',
  scream: '😱',
  flushed: '😳',
  sleeping: '😴',
  zzz: '💤',
  thinking: '🤔',
  rolling_eyes: '🙄',
  exploding_head: '🤯',
  partying_face: '🥳',
  nerd_face: '🤓',
  facepalm: '🤦',
  shrug: '🤷',
  skull: '💀',
  ghost: '👻',
  robot: '🤖',
  alien: '👽',
  eyes: '👀',
  brain: '🧠',

  // Hands and reactions
  thumbsup: '👍',
  '+1': '👍',
  thumbsdown: '👎',
  '-1': '👎',
  ok_hand: '👌',
  clap: '👏',
  raised_hands: '🙌',
  pray: '🙏',
  wave: '👋',
  handshake: '🤝',
  muscle: '💪',
  point_right: '👉',
  point_left: '👈',
  point_up: '☝️',
  point_down: '👇',
  v: '✌️',
  crossed_fingers: '🤞',
  writing_hand: '✍️',

  // Hearts and emphasis
  heart: '❤️',
  yellow_heart: '💛',
  green_heart: '💚',
  blue_heart: '💙',
  broken_heart: '💔',
  '100': '💯',
  boom: '💥',
  sparkles: '✨',
  speech_balloon: '💬',

  // Status, checks, and symbols
  white_check_mark: '✅',
  heavy_check_mark: '✔️',
  ballot_box_with_check: '☑️',
  x: '❌',
  cross_mark: '❌',
  heavy_plus_sign: '➕',
  heavy_minus_sign: '➖',
  question: '❓',
  exclamation: '❗',
  warning: '⚠️',
  no_entry_sign: '🚫',
  stop_sign: '🛑',
  red_circle: '🔴',
  yellow_circle: '🟡',
  green_circle: '🟢',
  info: 'ℹ️',
  information_source: 'ℹ️',

  // Arrows
  arrow_right: '➡️',
  arrow_left: '⬅️',
  arrow_up: '⬆️',
  arrow_down: '⬇️',
  arrows_counterclockwise: '🔄',
  repeat: '🔁',
  left_right_arrow: '↔️',

  // Work, notes, and objects
  bulb: '💡',
  fire: '🔥',
  rocket: '🚀',
  star: '⭐',
  star2: '🌟',
  tada: '🎉',
  confetti_ball: '🎊',
  trophy: '🏆',
  medal: '🏅',
  crown: '👑',
  gem: '💎',
  memo: '📝',
  pencil2: '✏️',
  book: '📖',
  bookmark: '🔖',
  clipboard: '📋',
  pushpin: '📌',
  paperclip: '📎',
  file_folder: '📁',
  calendar: '📆',
  clock: '🕐',
  alarm_clock: '⏰',
  hourglass: '⌛',
  bell: '🔔',
  mag: '🔍',
  lock: '🔒',
  key: '🔑',
  wrench: '🔧',
  gear: '⚙️',
  link: '🔗',
  package: '📦',
  email: '✉️',
  computer: '💻',
  bug: '🐛',
  chart_with_upwards_trend: '📈',
  chart_with_downwards_trend: '📉',
  gift: '🎁',
  dart: '🎯',
  checkered_flag: '🏁',

  // Weather, nature, and food
  sunny: '☀️',
  cloud: '☁️',
  snowflake: '❄️',
  zap: '⚡',
  rainbow: '🌈',
  earth_europe: '🌍',
  seedling: '🌱',
  four_leaf_clover: '🍀',
  coffee: '☕',
  cake: '🍰'
})

const BLOCKED_BEFORE = /[A-Za-z0-9_:/]/
const BLOCKED_AFTER = /[A-Za-z0-9_]/

export interface EmojiShortcodeHit {
  raw: string
  shortcode: string
  emoji: string
}

/** Returns the Unicode emoji for a known shortcode, or undefined for unknown/prototype keys. */
export function lookupEmoji(shortcode: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(EMOJI_SHORTCODES, shortcode) ? EMOJI_SHORTCODES[shortcode] : undefined
}

/**
 * Matches a recognized `:shortcode:` at the start of `src`.
 * Rejects shortcodes touching word characters, slashes, or a literal colon (such as `foo:smile:`,
 * `std::x:`, `https://example.com/:smile:/test`, or `12:100:00`), while allowing consecutive emoji
 * shortcodes (`:smile::rocket:`).
 */
export function scanEmojiShortcode(src: string, prevChar?: string, prevIsEmoji = false): EmojiShortcodeHit | null {
  if (src[0] !== ':') return null
  if (!prevIsEmoji && prevChar !== undefined && BLOCKED_BEFORE.test(prevChar)) return null
  const match = EMOJI_SHORTCODE_RE.exec(src)
  if (!match) return null
  const raw = match[0]
  const shortcode = match[1]
  const nextChar = src[raw.length]
  if (nextChar !== undefined && BLOCKED_AFTER.test(nextChar)) return null
  const emoji = lookupEmoji(shortcode)
  if (!emoji) return null
  return { raw, shortcode, emoji }
}

/**
 * Finds the earliest index in `src` where a recognized emoji shortcode starts, or -1.
 * Returning -1 for non-shortcode colons avoids splitting text before URLs or times in marked.
 */
export function findEmojiShortcodeStart(src: string): number {
  for (let i = src.indexOf(':'); i >= 0; i = src.indexOf(':', i + 1)) {
    const prev = i > 0 ? src[i - 1] : undefined
    if (scanEmojiShortcode(src.slice(i), prev)) return i
  }
  return -1
}
