import { expect, test } from '@playwright/test'

test('physical webcam grants a real frame, runs detection, and releases its track on stop', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera live' })).toBeVisible()
  const preview = page.locator('video')
  expect(await preview.evaluate(video => (video as HTMLVideoElement).videoWidth)).toBeGreaterThan(0)
  await expect(page.getByRole('region', { name: 'Agent activity' })).toContainText('Latest frame')
  const track = await preview.evaluateHandle(video => ((video as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0])
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  expect(await track.evaluate(node => node.enabled)).toBe(false)
  await page.getByRole('button', { name: 'Resume camera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Camera live' })).toBeVisible()
  await page.getByRole('button', { name: 'Stop camera' }).click()
  expect(await track.evaluate(node => node.readyState)).toBe('ended')
})
