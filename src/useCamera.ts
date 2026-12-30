import { useCallback, useEffect, useRef, useState } from 'react'
import { analyze, type Detection, type FrameResult } from './api'

type CameraState = 'off' | 'starting' | 'live' | 'paused'

export function useCamera() {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const generation = useRef(0)
  const [state, setState] = useState<CameraState>('off')
  const [size, setSize] = useState({ width: 1280, height: 720 })
  const [error, setError] = useState('')
  const [visionError, setVisionError] = useState('')
  const [latest, setLatest] = useState<FrameResult | null>(null)
  const detections: Detection[] = latest?.detections ?? []

  const stop = useCallback(() => {
    generation.current++
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    setLatest(null)
    setVisionError('')
    setState('off')
  }, [])

  useEffect(() => () => {
    generation.current++
    stream.current?.getTracks().forEach(track => track.stop())
  }, [])

  async function start() {
    if (state === 'starting' || state === 'live') return
    const request = ++generation.current
    setError('')
    setState('starting')
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access needs a supported browser on localhost or HTTPS.')
      }
      const current = stream.current ?? await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: 'environment' } },
        audio: false,
      })
      if (request !== generation.current) {
        current.getTracks().forEach(track => track.stop())
        return
      }
      const preview = video.current
      if (!preview) {
        current.getTracks().forEach(track => track.stop())
        throw new Error('The camera preview is unavailable.')
      }
      if (stream.current !== current) {
        stream.current = current
        current.getVideoTracks()[0].addEventListener('ended', () => {
          if (stream.current !== current) return
          stop()
          setError('The camera was disconnected. Start the camera to reconnect.')
        }, { once: true })
      }
      current.getVideoTracks().forEach(track => { track.enabled = true })
      preview.srcObject = current
      await preview.play()
      if (request !== generation.current) return
      setSize({ width: preview.videoWidth, height: preview.videoHeight })
      setState('live')
    } catch (cause) {
      if (request !== generation.current) return
      stop()
      const message = cause instanceof DOMException
        ? cause.name === 'NotAllowedError' ? 'Camera permission was denied. Allow access in your browser and try again.'
          : cause.name === 'NotFoundError' ? 'No camera was found. Connect a webcam and try again.'
            : 'The camera could not start. Check whether another app is using it.'
        : cause instanceof Error ? cause.message : 'The camera could not start.'
      setError(message)
    }
  }

  function pause() {
    if (state !== 'live') return
    video.current?.pause()
    stream.current?.getVideoTracks().forEach(track => { track.enabled = false })
    setState('paused')
  }

  const capture = useCallback((limit: number) => {
    const preview = video.current
    if (!preview?.videoWidth || preview.paused || preview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return Promise.reject(new Error('Start or resume the camera before capturing a frame.'))
    }
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, limit / Math.max(preview.videoWidth, preview.videoHeight))
    canvas.width = Math.max(1, Math.round(preview.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(preview.videoHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return Promise.reject(new Error('Frame capture is unavailable in this browser.'))
    context.drawImage(preview, 0, 0, canvas.width, canvas.height)
    return new Promise<Blob>((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Could not capture a camera frame.')),
      'image/jpeg', 0.9,
    ))
  }, [])

  useEffect(() => {
    if (state !== 'live') return
    const controller = new AbortController()
    let timer = 0
    async function infer() {
      try {
        const frame = await capture(640)
        if (controller.signal.aborted) return
        const result = await analyze('detect', frame, controller.signal)
        if (controller.signal.aborted) return
        setLatest(result)
        setVisionError(result.steps[0]?.state === 'failed' ? result.answer : '')
      } catch (cause) {
        if (controller.signal.aborted) return
        setLatest(null)
        setVisionError(cause instanceof Error ? cause.message : 'Local detection is unavailable.')
      }
      timer = window.setTimeout(infer, 450)
    }
    void infer()
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [state, capture])

  return { video, state, size, error, visionError, latest, detections, start, pause, stop, capture }
}
