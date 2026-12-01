// Pure tilde tokenizer: `~~text~~` with exactly two tildes on each side, no space inside
// the delimiters and no `~~` in between. Single tildes (`~x~`) stay literal plain text.

export function tokenizeTilde<T>(
  src: string,
  inlineTokens: (inner: string) => T[]
): { type: 'del'; raw: string; text: string; tokens: T[] } | { type: 'text'; raw: string; text: string } | undefined {
  const run = /^~+/.exec(src)?.[0]
  if (!run) return undefined
  if (run.length === 2 && src[2] && !/\s/.test(src[2])) {
    const close = /(?<!~)~~(?!~)/g
    close.lastIndex = 3
    for (let m = close.exec(src); m; m = close.exec(src)) {
      const inner = src.slice(2, m.index)
      if (/(?<!~)~~(?!~)/.test(inner)) break
      if (/\s/.test(inner[inner.length - 1])) continue
      return { type: 'del', raw: src.slice(0, m.index + 2), text: inner, tokens: inlineTokens(inner) }
    }
  }
  return { type: 'text', raw: run, text: run }
}
