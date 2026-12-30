# SenseBridge AI

SenseBridge AI is a voice-controlled visual accessibility assistant that runs on your computer. It uses a webcam to identify common objects, extract text, and answer questions about a captured frame. No account is needed for local features.

## Run locally

Install Python 3.11 or later, Node.js 22.12 or later, a webcam, and Tesseract with English language data.

| System | Install Tesseract |
| --- | --- |
| Debian or Ubuntu | `sudo apt install tesseract-ocr tesseract-ocr-eng` |
| macOS | `brew install tesseract` |
| Windows | Follow the [Tesseract installation guide](https://tesseract-ocr.github.io/tessdoc/Installation.html) and add `tesseract.exe` to PATH. |

From the repository root:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python scripts/download_model.py
npm ci
npm run build
python -m uvicorn server.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

On Windows PowerShell use `py -m venv .venv` and `.venv\Scripts\Activate.ps1`. Open [http://127.0.0.1:8000](http://127.0.0.1:8000), select **Start camera**, and grant access. For frontend development, keep the API running and run `npm run dev` in another terminal. Open [http://127.0.0.1:5173](http://127.0.0.1:5173).

- **Pause** freezes the preview and suspends detection. **Stop camera** releases the webcam track and clears detection overlays.
- Select the microphone and say “Describe my surroundings,” “What objects can you see?”, “Read this document,” “Where is the bottle in the image?”, or “Stop speaking.” You can also use the quick actions or type the same commands.
- **Auto-speak** reads responses using an installed local system voice. **Stop speech** stops the current playback and suppresses speech for an in-progress response. On Linux, Chrome may need the `--enable-speech-dispatcher` launch flag plus Speech Dispatcher and an installed voice. If the browser exposes no local voice, responses remain available as text.
- For OCR, bring the text into focus, use even lighting, and hold it steady. To use another installed Tesseract language, set `OCR_LANGUAGE` in `.env`. If Tesseract is outside PATH, set `TESSERACT_COMMAND` to its executable.
- If the detector is unavailable, re-run the model download. A fresh install needs internet access for packages and weights. After setup, detection, OCR, and installed local speech output work offline.

## Optional Groq vision

Copy `.env.example` to `.env` and put a **Groq Free plan** API key in `GROQ_API_KEY`. Restart the API after changes. The default model is `qwen/qwen3.8-27b`, which Groq lists for image inputs and Free plan use. Free availability and limits may change by account. See [Groq vision documentation](https://console.groq.com/docs/vision) and [Free plan limits](https://console.groq.com/docs/rate-limits).

Every cloud description or visual question opens a confirmation. **Share one frame** sends one current image and the question. **Use local detection** runs NanoDet on the frame and reports common objects and approximate image positions. Missing credentials, rate limits, and network failures fall back to local detection. No paid service is necessary.

## How it works

| Component | Work performed |
| --- | --- |
| Vision Agent | Runs the 3.8 MB, 416-pixel NanoDet model in OpenCV DNN on the CPU. The browser submits one reduced frame at a time and waits before sampling again. The overlay maps normalized boxes back to the preview. |
| Reading Agent | Processes one image with OpenCV and pipes it through Tesseract in memory. |
| Scene Agent | Sends one consented JPEG to Groq. It asks for visible details, image-relative directions, and explicit uncertainty where applicable. |
| Voice Agent | Uses browser speech recognition after the mic button is pressed. Browser speech synthesis plays responses with a local voice, when available. |
| Orchestrator | Routes voice and typed intents to the same frame actions. The API reports the agents that actually ran and whether each completed or failed. |

The local API listens on loopback. Frames, OCR responses, and transcripts are held in memory. The app does not save images or recordings. The Groq key stays on the Python server. Browser speech recognition may send microphone audio to a browser service according to that browser’s settings and terms.

NanoDet covers 80 COCO classes. It can miss or mislabel objects. A detection confidence is a model score. OCR can misread text and cloud descriptions can be wrong. Image-relative directions are approximate. Never rely on SenseBridge for navigation, obstacle avoidance, emergencies, or other safety decisions.

## Verification

Run backend tests with the virtual environment active:

```sh
python -m unittest discover -s tests -v
```

For browser tests, install FFmpeg and Playwright Chromium, leave the built app running on port 8000, and run:

```sh
npx playwright install chromium
python scripts/test_camera_fixture.py
npm test
```

The fixture feeds a reference photo and printed text through Chromium’s webcam interface. The tests use real OpenCV inference and Tesseract. Speech callbacks and Groq traffic are controlled in automated tests. This approach checks routing, rendering, and consent without sending a camera image to an external service.

To test your physical camera separately, run `PHYSICAL_CAMERA=1 npm test` on macOS or Linux. Add `SENSEBRIDGE_CHROME=1` to use installed Chrome. The test grants camera permission for its own browser session and releases the camera when finished.

## License

SenseBridge AI is Apache-2.0 licensed. The OpenCV Zoo NanoDet model and detector code also use Apache-2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE), and [third-party-licenses.txt](third-party-licenses.txt).
