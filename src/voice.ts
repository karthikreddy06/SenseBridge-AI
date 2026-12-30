export type Intent =
  | { action: 'stop' }
  | { action: 'read' | 'detect' }
  | { action: 'scene'; question: string }

export function routeCommand(command: string): Intent {
  const normalized = command.trim().toLowerCase().replace(/[.!?]+$/, '')
  if (/^(?:please )?(?:stop (?:speaking|talking|reading|speech)|be quiet|silence|mute)(?: please)?$/.test(normalized)) return { action: 'stop' }
  if (/^(?:please )?(?:read|scan|extract|recognize)\b/.test(normalized)) return { action: 'read' }
  if (/^(?:please )?(?:(?:what|which) objects|(?:list|detect|identify|show)(?: me)?(?: the)? objects)\b/.test(normalized)) return { action: 'detect' }
  return { action: 'scene', question: command.trim() }
}

type Recognition = EventTarget & {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  start(): void
  abort(): void
}

export function recognitionConstructor() {
  const browser = window as Window & {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

export function localVoice() {
  const voices = window.speechSynthesis?.getVoices().filter(voice => voice.localService) ?? []
  return voices.find(voice => voice.lang.toLowerCase().startsWith('en')) ?? voices[0]
}
