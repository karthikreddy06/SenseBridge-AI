import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'

const physical = process.env.PHYSICAL_CAMERA === '1'

export default defineConfig({
  testDir: './tests',
  testMatch: physical ? 'physical.spec.ts' : 'camera.spec.ts',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:8000',
    channel: process.env.SENSEBRIDGE_CHROME === '1' ? 'chrome' : undefined,
    headless: process.env.HEADED !== '1',
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--enable-speech-dispatcher',
        ...(physical ? [] : [
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-video-capture=${resolve('.test-fixtures/scene.y4m')}`,
        ]),
      ],
    },
  },
})
