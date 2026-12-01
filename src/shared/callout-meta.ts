// Shared callout icon SVG paths, icon mapping, and German default titles.
import type { CalloutKind } from './syntax/callout-scan'

export const CALLOUT_ICON_PATHS = {
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  messageAlert: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v2"/><path d="M12 13h.01"/>',
  alertTriangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  octagonAlert:
    '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>'
} as const

export type CalloutIconName = keyof typeof CALLOUT_ICON_PATHS

export const CALLOUT_KIND_ICON: Record<CalloutKind, CalloutIconName> = {
  note: 'info',
  tip: 'lightbulb',
  important: 'messageAlert',
  warning: 'alertTriangle',
  caution: 'octagonAlert',
  other: 'info'
}

export const CALLOUT_KIND_LABEL: Partial<Record<CalloutKind, string>> = {
  note: 'Hinweis',
  tip: 'Tipp',
  important: 'Wichtig',
  warning: 'Warnung',
  caution: 'Vorsicht'
}

export function calloutDefaultLabel(kind: CalloutKind, rawType: string): string {
  return CALLOUT_KIND_LABEL[kind] ?? rawType
}

export function calloutIconSvg(kind: CalloutKind, size = 16): string {
  const path = CALLOUT_ICON_PATHS[CALLOUT_KIND_ICON[kind]]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}
