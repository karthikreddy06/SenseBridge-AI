export type Detection = { label: string; confidence: number; box: [number, number, number, number] }
export type Step = { agent: string; state: 'complete' | 'failed'; detail: string }
export type FrameResult = { answer: string; steps: Step[]; detections?: Detection[]; elapsedMs: number }
export type Action = 'detect' | 'read' | 'scene'
export type Services = { vision: boolean; reading: boolean; scene: boolean }

export async function analyze(
  action: Action, frame: Blob, signal: AbortSignal, question = '', consent = false,
): Promise<FrameResult> {
  const headers: Record<string, string> = { 'Content-Type': 'image/jpeg' }
  if (question) headers['X-SenseBridge-Question'] = encodeURIComponent(question)
  if (consent) headers['X-SenseBridge-Cloud-Consent'] = 'one-frame'
  const response = await fetch(`/api/frame/${action}`, { method: 'POST', headers, body: frame, signal })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.detail || 'The local assistant could not process this frame.')
  }
  return response.json()
}
