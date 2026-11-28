// Pure: display numbers for footnotes.

/**
 * Numbers footnote ids by the order of their first reference, starting at 1. Definitions
 * without a reference continue the count in definition order. Repeated ids count once.
 */
export function numberFootnotes(refIds: string[], defIds: string[]): Map<string, number> {
  const numbers = new Map<string, number>()
  for (const id of [...refIds, ...defIds]) if (!numbers.has(id)) numbers.set(id, numbers.size + 1)
  return numbers
}

const RAW_DEF = /^\[\^([^\]\s^]+)\]:/gm

/** Definition ids at line starts in a Markdown raw block (multi-paragraph definitions). */
export function rawDefinitionIds(text: string): string[] {
  return [...text.matchAll(RAW_DEF)].map((m) => m[1])
}
