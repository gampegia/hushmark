export interface ClipperOption {
  key: string
  label: string
}

export interface ClipperTabState {
  url: string
  title: string
  selection?: string
  pageText?: string
}

export interface ClipperPopupState {
  tab: ClipperTabState
  lists: ClipperOption[]
  prefs: { lastList?: string; summarize?: boolean }
  queueCount: number
  hostError?: string
}

export interface ClipperSubmitPayload {
  url: string
  title: string
  note: string
  list: string
  summarize: boolean
  pageText: string
  selection: string
}

export interface ClipperBridge {
  getState: () => Promise<ClipperPopupState>
  submitClip: (payload: ClipperSubmitPayload) => Promise<{ ok: boolean; accepted?: boolean; error?: string }>
  close: () => void
}

export function keyAction(e: { key: string; shiftKey?: boolean; isComposing?: boolean }): 'submit' | 'cancel' | 'next' | 'prev' | null
export function isHttpUrl(rawUrl: string): boolean
export function initPopup(
  root: HTMLElement,
  bridge: ClipperBridge
): Promise<{
  select: (index: number) => void
  submit: () => Promise<void>
  getSelected: () => ClipperOption | undefined
  getState: () => { tab: ClipperTabState; lists: ClipperOption[]; selected: number }
}>
