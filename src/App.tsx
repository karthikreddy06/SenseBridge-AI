import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  Activity, AudioLines, ArrowUpRight, Box, Camera, CircleHelp, Eye, Focus, LockKeyhole, Mic,
  MicOff, Pause, Play, ScanLine, Send, ShieldCheck, Square, Volume2, VolumeX,
} from 'lucide-react'
import { analyze, type Services, type Step } from './api'
import { useCamera } from './useCamera'
import { localVoice, recognitionConstructor, routeCommand, type Intent } from './voice'

type CameraIntent = Exclude<Intent, { action: 'stop' }>
type Entry = Step & { id: number; time: string }

const ACTION_LABEL = { scene: 'Scene description', detect: 'Detected objects', read: 'Extracted text' } as const

export function App() {
  const camera = useCamera()
  const [services, setServices] = useState<Services | null>(null)
  const [response, setResponse] = useState<{ label: string; text: string } | null>(null)
  const [activity, setActivity] = useState<Entry[]>([])
  const [pending, setPending] = useState<CameraIntent | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [transcript, setTranscript] = useState('')
  const [question, setQuestion] = useState('')
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(true)
  const [hasVoice, setHasVoice] = useState(() => Boolean(localVoice()))
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | null>(null)
  const speech = useRef(0)
  const speechAllowed = useRef(true)
  const autoSpeakEnabled = useRef(true)
  const commandHandler = useRef<(intent: Intent) => void>(() => {})
  const activityId = useRef(0)
  const recognition = useRef<InstanceType<NonNullable<ReturnType<typeof recognitionConstructor>>> | null>(null)
  const recognitionTimer = useRef(0)
  const Recognition = recognitionConstructor()

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/status', { signal: controller.signal })
      .then(result => result.ok ? result.json() : null)
      .then(setServices)
      .catch(() => {})
    const synth = window.speechSynthesis
    const update = () => setHasVoice(Boolean(localVoice()))
    synth?.addEventListener('voiceschanged', update)
    return () => {
      controller.abort()
      window.clearTimeout(recognitionTimer.current)
      request.current?.abort()
      const listener = recognition.current
      recognition.current = null
      listener?.abort()
      speech.current++
      synth?.cancel()
      synth?.removeEventListener('voiceschanged', update)
    }
  }, [])

  useEffect(() => {
    if (pending && !dialog.current?.open) dialog.current?.showModal()
    if (!pending && dialog.current?.open) dialog.current.close()
  }, [pending])

  useEffect(() => {
    if (camera.state === 'live') return
    if (request.current) {
      request.current.abort()
      request.current = null
      setBusy(false)
      setNotice('Capture cancelled because the camera is inactive.')
    }
    setPending(null)
  }, [camera.state])

  function record(...steps: Step[]) {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const entries = steps.map(step => ({ ...step, time, id: ++activityId.current }))
    setActivity(previous => [...entries.reverse(), ...previous].slice(0, 12))
  }

  function stopSpeaking() {
    speechAllowed.current = false
    speech.current++
    window.speechSynthesis?.cancel()
    setSpeaking(false)
  }

  function say(text: string) {
    const voice = localVoice()
    if (!voice || !window.speechSynthesis) return
    const sequence = ++speech.current
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel()
    setSpeaking(false)
    const cleaned = text.replace(/\s+/g, ' ').trim()
    const chunks = (cleaned.match(/.{1,180}(?:\s|$)|\S{1,180}/gu) ?? [])
      .filter(chunk => /[\p{L}\p{N}]/u.test(chunk))
    if (!chunks.length) return
    let index = 0
    function next() {
      if (sequence !== speech.current) return
      if (index === chunks.length) {
        setSpeaking(false)
        record({ agent: 'Voice Agent', state: 'complete', detail: 'Finished reading aloud' })
        return
      }
      const utterance = new SpeechSynthesisUtterance(chunks[index++])
      utterance.voice = voice!
      utterance.lang = voice!.lang
      utterance.rate = 0.95
      utterance.onstart = () => { if (sequence === speech.current) setSpeaking(true) }
      utterance.onend = next
      utterance.onerror = () => {
        if (sequence !== speech.current) return
        setSpeaking(false)
        setNotice('The browser could not play the spoken response. The text is still available.')
        record({ agent: 'Voice Agent', state: 'failed', detail: 'Speech playback failed' })
      }
      window.speechSynthesis.speak(utterance)
    }
    next()
  }

  async function execute(intent: CameraIntent, consent = false) {
    if (camera.state !== 'live' || request.current) return
    setPending(null)
    setNotice('')
    setResponse(null)
    setBusy(true)
    speechAllowed.current = true
    const controller = new AbortController()
    request.current = controller
    try {
      const frame = await camera.capture(intent.action === 'read' ? 1600 : intent.action === 'scene' ? 960 : 640)
      if (controller.signal.aborted) return
      const result = await analyze(
        intent.action, frame, controller.signal, intent.action === 'scene' ? intent.question : '', consent,
      )
      if (controller.signal.aborted) return
      record(...result.steps)
      const failed = result.steps.at(-1)?.state === 'failed'
      const label = failed ? 'Analysis unavailable'
        : intent.action === 'scene' && result.detections ? 'Local scene summary' : ACTION_LABEL[intent.action]
      setResponse({ label, text: result.answer })
      if (autoSpeakEnabled.current && speechAllowed.current && !recognition.current) say(result.answer)
    } catch (cause) {
      if (controller.signal.aborted) return
      setNotice(cause instanceof Error ? cause.message : 'The frame could not be processed.')
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  function dispatch(intent: Intent) {
    if (intent.action === 'stop') {
      stopSpeaking()
      setNotice('Speech stopped.')
      return
    }
    if (camera.state !== 'live') {
      setNotice('Start or resume the camera to use this command.')
      return
    }
    if (request.current) return
    if (intent.action === 'scene' && services?.scene) {
      setNotice('')
      setPending(intent)
    } else {
      void execute(intent)
    }
  }

  useLayoutEffect(() => { commandHandler.current = dispatch })

  function finishListening() {
    window.clearTimeout(recognitionTimer.current)
    recognition.current = null
    setListening(false)
  }

  function recognitionFailed(message: string) {
    setNotice(message)
    record({ agent: 'Voice Agent', state: 'failed', detail: message })
  }

  function toggleMic() {
    if (!Recognition) return
    if (recognition.current) {
      const listener = recognition.current
      finishListening()
      listener.abort()
      return
    }
    stopSpeaking()
    setNotice('')
    setTranscript('')
    const listener = new Recognition()
    recognition.current = listener
    listener.lang = 'en-US'
    listener.continuous = false
    listener.interimResults = false
    listener.onstart = () => { if (recognition.current === listener) setListening(true) }
    listener.onend = () => {
      if (recognition.current !== listener) return
      finishListening()
      recognitionFailed('No command was heard. Try again or type a command.')
    }
    listener.onerror = event => {
      if (recognition.current !== listener) return
      finishListening()
      const message = event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'Microphone or speech recognition access was denied. You can type a command.'
        : event.error === 'no-speech' ? 'No speech was heard. Try again or type a command.'
          : 'Speech recognition is unavailable right now. You can type a command.'
      recognitionFailed(message)
    }
    listener.onresult = event => {
      if (recognition.current !== listener) return
      finishListening()
      const command = event.results[0]?.[0]?.transcript.trim().slice(0, 300)
      if (!command) return
      setTranscript(command)
      record({ agent: 'Voice Agent', state: 'complete', detail: 'Voice command recognized' })
      commandHandler.current(routeCommand(command))
    }
    try {
      setListening(true)
      recognitionTimer.current = window.setTimeout(() => {
        if (recognition.current !== listener) return
        finishListening()
        listener.abort()
        recognitionFailed('Speech recognition timed out. Try again or type a command.')
      }, 10_000)
      listener.start()
    } catch {
      finishListening()
      recognitionFailed('The microphone could not start. You can type a command.')
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (question.trim()) dispatch(routeCommand(question))
  }

  const active = camera.state === 'live'
  const paused = camera.state === 'paused'
  const visionStep = camera.latest?.steps[0]
  const analysisDisabled = !active || busy
  const cameraLabel = { off: 'Camera off', starting: 'Connecting', live: 'Camera live', paused: 'Camera paused' }[camera.state]

  return (
    <>
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      <header className="topbar">
        <div className="shell flex items-center justify-between gap-3">
          <div className="brand">
            <span className="brand-mark"><Eye size={23} aria-hidden="true" /><span /></span>
            <span><strong>SenseBridge<span className="brand-ai"> AI</span></strong><small>Visual accessibility assistant</small></span>
          </div>
          <div className="header-tools">
            <span className="privacy-pill"><ShieldCheck size={15} aria-hidden="true" /> Local vision</span>
            <button className="icon-button help-link" type="button" aria-label="Privacy and limitations" onClick={() => document.getElementById('privacy')?.focus()}><CircleHelp size={21} /></button>
          </div>
        </div>
      </header>

      <main id="workspace" className="shell workspace">
        <div className="intro">
          <div>
            <h1>Vision workspace</h1>
            <p>Explore your surroundings, read text, or ask about what’s in view.</p>
          </div>
          <span className={`status-pill ${active ? 'status-live' : ''}`} role="status"><i />{cameraLabel}</span>
        </div>

        <div className="workspace-grid">
          <div className="main-column">
            <section className="card camera-card" aria-labelledby="camera-title">
              <div className="card-bar">
                <h2 id="camera-title"><Camera size={18} /> Camera preview</h2>
                <span className="micro-label"><LockKeyhole size={13} /> On-device feed</span>
              </div>
              <div className="stage">
                <div className="stage-grid" aria-hidden="true" />
                <div className={`stage-view ${active || paused ? 'visible' : ''}`} style={{ aspectRatio: camera.size.width / camera.size.height, width: `${Math.min(100, camera.size.width / camera.size.height * 56.25)}%` }}>
                  <video ref={camera.video} muted playsInline aria-label="Live webcam preview" />
                  {camera.detections.map(({ label, box: [x, y, w, h], confidence }, index) => (
                    <div className="detection-box" aria-hidden="true" key={index} style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}>
                      <span>{label} {Math.round(confidence * 100)}%</span>
                    </div>
                  ))}
                </div>
                <div className="viewfinder" aria-hidden="true"><i /><i /><i /><i /></div>
                {(!active && !paused) && (
                  <div className="stage-empty">
                    <span className="camera-glyph"><Camera size={29} strokeWidth={1.65} /></span>
                    <strong>{camera.state === 'starting' ? 'Connecting to your camera…' : 'Your camera is off'}</strong>
                    <span>{camera.state === 'starting' ? 'Allow access when your browser asks.' : 'Start the camera to see what’s in view.'}</span>
                  </div>
                )}
                {paused && <span className="stage-tag"><Pause size={14} /> Paused</span>}
                {active && <span className="stage-tag"><i /> Live</span>}
              </div>
              <div className="camera-controls">
                <div className="flex flex-wrap gap-2">
                  <button className="button primary" disabled={active || camera.state === 'starting'} onClick={() => void camera.start()}>
                    <Play size={15} />{paused ? 'Resume camera' : 'Start camera'}
                  </button>
                  <button className="button secondary" disabled={!active} onClick={camera.pause}><Pause size={15} /> Pause</button>
                  <button className="button secondary" disabled={camera.state === 'off'} onClick={camera.stop}><Square size={14} /> Stop camera</button>
                </div>
                {active && camera.latest && visionStep?.state === 'complete' && <span className="micro-label">{camera.latest.elapsedMs} ms inference</span>}
              </div>
              {camera.error && <p className="inline-error" role="alert">{camera.error}</p>}
              {camera.visionError && <p className="inline-error" role="status">{camera.visionError}</p>}
            </section>

            <section className="card actions-card" aria-labelledby="actions-title">
              <div className="card-bar"><h2 id="actions-title"><Focus size={18} /> Quick actions</h2></div>
              <div className="action-grid">
                <button disabled={analysisDisabled} onClick={() => dispatch({ action: 'scene', question: '' })}><Eye size={19} /> Describe scene</button>
                <button disabled={analysisDisabled} onClick={() => dispatch({ action: 'detect' })}><Box size={18} /> List objects</button>
                <button disabled={analysisDisabled} onClick={() => dispatch({ action: 'read' })}><ScanLine size={19} /> Read text</button>
              </div>
              <form onSubmit={submit} className="command-form">
                <label className="sr-only" htmlFor="command">Type a command or visual question</label>
                <input id="command" maxLength={300} placeholder="Ask a question or type a command…" value={question} onChange={event => setQuestion(event.target.value)} />
                <button className="icon-button send" type="submit" aria-label="Send command" disabled={!question.trim()}><Send size={18} /></button>
              </form>
            </section>

            <section className="card response-card" aria-labelledby="response-title">
              <div className="card-bar">
                <h2 id="response-title"><AudioLines size={18} /> Assistant response</h2>
                <button className="button compact secondary" disabled={!response || !hasVoice || speaking} onClick={() => response && say(response.text)}><Volume2 size={16} /> Read aloud</button>
              </div>
              <div className="response-body" aria-live="polite" aria-atomic="true">
                {busy ? <p>Analyzing a camera frame…</p> : response ? <><h3>{response.label}</h3><p>{response.text}</p></> : <p>Descriptions and extracted text appear here.</p>}
              </div>
            </section>
          </div>

          <aside className="side-column" aria-label="Voice and detection tools">
            <section className="card voice-card" aria-labelledby="voice-title">
              <div className="card-bar"><h2 id="voice-title"><Mic size={18} /> Voice control</h2></div>
              <div className="voice-center">
                <button type="button" className={`mic-button ${listening ? 'listening' : ''}`} disabled={!Recognition} aria-pressed={listening} aria-label={listening ? 'Cancel listening' : 'Start listening'} onClick={toggleMic}>
                  {listening || !Recognition ? <MicOff size={26} /> : <Mic size={28} />}
                </button>
                <strong>{listening ? 'Listening…' : Recognition ? 'Tap to speak' : 'Voice input unavailable'}</strong>
                <p>{Recognition ? 'Try “Describe my surroundings.”' : 'Use quick actions or type a command.'}</p>
                {transcript && <p className="transcript" aria-live="polite">Heard: {transcript}</p>}
              </div>
              <div className="voice-options">
                <label className="switch-label"><input type="checkbox" checked={autoSpeak} onChange={event => {
                  autoSpeakEnabled.current = event.target.checked
                  setAutoSpeak(event.target.checked)
                  if (!event.target.checked) stopSpeaking()
                }} /> Auto-speak</label>
                <button className="button compact secondary" onClick={() => dispatch({ action: 'stop' })}><VolumeX size={16} /> Stop speech</button>
              </div>
              <p className="voice-note">{!hasVoice ? 'Install a local system voice to enable speech output.' : speaking ? 'Reading aloud…' : 'Speech output uses a local system voice.'}</p>
            </section>

            <section className="card object-card" aria-labelledby="objects-title">
              <div className="card-bar"><h2 id="objects-title"><Box size={18} /> Detected objects</h2><span className="count" aria-label={`${camera.detections.length} detections`}>{camera.detections.length}</span></div>
              {camera.detections.length ? (
                <ul className="object-list">
                  {camera.detections.map(({ label, confidence }, index) =>
                    <li key={index}><span><i /> {label}</span><strong aria-label={`${Math.round(confidence * 100)} percent confidence`}>{Math.round(confidence * 100)}%</strong></li>)}
                </ul>
              ) : (
                <div className="panel-empty"><ScanLine size={21} /><p>{!active && !paused ? 'Start the camera to detect objects.' : camera.visionError ? 'Detection is currently unavailable.' : camera.latest ? 'No confident detections in this frame.' : paused ? 'Resume the camera to detect objects.' : 'Looking for objects…'}</p></div>
              )}
            </section>

            <section className="card activity-card" aria-labelledby="activity-title">
              <div className="card-bar"><h2 id="activity-title"><Activity size={18} /> Agent activity</h2></div>
              {activity.length || visionStep ? (
                <ul className="activity-list">
                  {visionStep && <li><i className={visionStep.state} /><div><strong>Vision Agent</strong><p>{visionStep.detail}</p></div><small>{paused ? 'Paused' : 'Latest frame'}</small></li>}
                  {activity.map(entry => <li key={entry.id}><i className={entry.state} /><div><strong>{entry.agent}</strong><p>{entry.detail}</p></div><time>{entry.time}</time></li>)}
                </ul>
              ) : (
                <div className="panel-empty"><Activity size={21} /><p>Agent activity appears as tasks run.</p></div>
              )}
            </section>
          </aside>
        </div>

        <p className="notice" role="status">{notice}</p>
        <footer id="privacy" tabIndex={-1} className="privacy-footer">
          <ShieldCheck size={20} />
          <div><strong>Privacy and limitations</strong><p>Detection and reading run on this device. Cloud descriptions require permission for each Groq frame. Your browser may use an online service for voice recognition. Results can miss objects or misread text. Never rely on them for navigation or emergencies.</p></div>
        </footer>
      </main>

      <dialog ref={dialog} onCancel={() => setPending(null)} aria-labelledby="consent-title" aria-describedby="consent-description">
        <div className="dialog-icon"><ShieldCheck size={24} /></div>
        <h2 id="consent-title">Share one frame with Groq?</h2>
        <p id="consent-description">Send the next camera snapshot and your question to Groq for a scene response. You can use on-device detection instead.</p>
        <div className="dialog-actions">
          <button className="button secondary" onClick={() => setPending(null)}>Cancel</button>
          <button className="button secondary" autoFocus onClick={() => pending && void execute(pending)}>Use local detection</button>
          <button className="button primary" onClick={() => pending && void execute(pending, true)}>Share one frame <ArrowUpRight size={16} /></button>
        </div>
      </dialog>
    </>
  )
}
