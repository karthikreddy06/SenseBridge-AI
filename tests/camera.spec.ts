import { expect, test } from '@playwright/test'

test('camera stream drives actual CPU detections, OCR, local scene answers and camera controls', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera live' })).toBeVisible()
  await expect(page.getByRole('complementary').getByText('person', { exact: true }).first()).toBeVisible()
  await expect(page.locator('.detection-box').first()).toBeVisible()

  await page.getByRole('button', { name: 'Read text' }).click()
  await expect(page.getByRole('heading', { name: 'Extracted text' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Assistant response' })).toContainText('SENSEBRIDGE CAMERA TEST')
  await expect(page.getByRole('region', { name: 'Agent activity' })).toContainText('Reading Agent')

  await page.getByRole('textbox', { name: 'Type a command or visual question' }).fill('Where is the person in the image?')
  await page.getByRole('button', { name: 'Send command' }).click()
  await expect(page.getByRole('region', { name: 'Assistant response' })).toContainText(/I detected .*person.* of the image/)

  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera paused' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Read text' })).toBeDisabled()
  await page.getByRole('button', { name: 'Resume camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera live' })).toBeVisible()

  const track = await page.locator('video').evaluateHandle(node => ((node as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0])
  await page.getByRole('button', { name: 'Stop camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera off' })).toBeVisible()
  expect(await track.evaluate(node => node.readyState)).toBe('ended')
  await expect(page.locator('.detection-box')).toHaveCount(0)
})

test('Groq consent is requested for each scene and sent only on explicit confirmation', async ({ page }) => {
  await page.route('**/api/status', async route => {
    const original = await route.fetch()
    await route.fulfill({ response: original, json: { ...await original.json(), scene: true } })
  })
  const sceneRequests: (string | undefined)[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/frame/scene') {
      sceneRequests.push(request.headers()['x-sensebridge-cloud-consent'])
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Start camera' }).click()
  await page.getByRole('button', { name: 'Describe scene' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(sceneRequests).toHaveLength(0)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(sceneRequests).toHaveLength(0)
  await page.getByRole('button', { name: 'Describe scene' }).click()
  await page.getByRole('button', { name: 'Use local detection' }).click()
  await expect(page.getByRole('heading', { name: 'Local scene summary' })).toBeVisible()
  expect(sceneRequests).toEqual([undefined])

  await page.getByRole('button', { name: 'Describe scene' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  // Strip the consent header at the test boundary. This test never uploads a frame to Groq.
  await page.route('**/api/frame/scene', route => route.continue({
    headers: { ...route.request().headers(), 'x-sensebridge-cloud-consent': undefined },
  }))
  await page.getByRole('button', { name: 'Share one frame' }).click()
  await expect.poll(() => sceneRequests).toEqual([undefined, 'one-frame'])
})

test('voice command routing, speech playback callbacks and keyboard fallback', async ({ page }) => {
  // Browser speech transport is replaced here. The camera, HTTP calls and OCR are real.
  await page.addInitScript(() => {
    const spoken: string[] = []
    Object.assign(window, { testSpoken: spoken })
    class RecognitionFixture {
      onstart?: () => void
      onresult?: (event: { results: { transcript: string }[][] }) => void
      start() {
        this.onstart?.()
        setTimeout(() => this.onresult?.({ results: [[{ transcript: 'Read this document' }]] }), 100)
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: RecognitionFixture })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class { constructor(public text: string) {} },
    })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'en-US' }],
      addEventListener() {},
      removeEventListener() {},
      cancel() {},
      speak(utterance: SpeechSynthesisUtterance) {
        spoken.push(utterance.text)
        setTimeout(() => { utterance.onstart?.({} as SpeechSynthesisEvent); utterance.onend?.({} as SpeechSynthesisEvent) }, 10)
      },
    } })
  })
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to workspace' })).toBeFocused()
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera live' })).toBeVisible()
  await page.getByRole('button', { name: 'Start listening' }).click()
  await expect(page.getByText('Heard: Read this document')).toBeVisible()
  await expect(page.getByText('Finished reading aloud')).toBeVisible()
  expect(await page.evaluate(() => (window as Window & { testSpoken?: string[] }).testSpoken?.join(' '))).toContain('SENSEBRIDGE CAMERA TEST')
  await page.getByRole('button', { name: 'Stop speech' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Speech stopped.' })).toBeVisible()
})

test('mobile layout fits viewport and commands work without speech recognition', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined })
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined })
  })
  await page.goto('/')
  await expect(page.getByText('Voice input unavailable')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await page.getByRole('button', { name: 'Start camera' }).click()
  await page.getByRole('button', { name: 'List objects' }).click()
  await expect(page.getByRole('region', { name: 'Assistant response' })).toContainText('Local detection found:')
})

test('a stalled speech service releases the microphone and suggests typed input', async ({ page }) => {
  await page.addInitScript(() => {
    class StalledRecognition {
      start() {}
      abort() { document.documentElement.dataset.recognitionAborted = 'yes' }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: StalledRecognition })
  })
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('button', { name: 'Start listening' }).click()
  await page.clock.fastForward(10_001)
  await expect(page.getByRole('button', { name: 'Start listening' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Speech recognition timed out.' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-recognition-aborted', 'yes')
})
