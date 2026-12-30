"""Local SenseBridge API and optional production web server."""
import asyncio
from pathlib import Path
from time import perf_counter
from urllib.parse import unquote

import cv2
import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import orchestrator
from .agents import reading, scene, vision

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
MAX_FRAME_BYTES = 2_000_000
app = FastAPI(title="SenseBridge AI")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
frame_slots = asyncio.Semaphore(3)


@app.middleware("http")
async def privacy_headers(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(self)"
    return response


@app.get("/api/status")
def status():
    return {"vision": vision.MODEL_PATH.is_file(), "reading": bool(reading.executable()), "scene": scene.configured()}


def process(action, raw, question, consent):
    try:
        frame = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        frame = None
    if frame is None or max(frame.shape[:2]) > 2000:
        raise HTTPException(400, "Invalid frame. Use a JPEG up to 2000 pixels per side.")
    started = perf_counter()
    result = orchestrator.run(action, frame, question, consent)
    return {**result, "elapsedMs": round((perf_counter() - started) * 1000)}


@app.post("/api/frame/{action}")
async def analyze(action: str, request: Request):
    question = unquote(request.headers.get("X-SenseBridge-Question", ""))
    if action not in {"detect", "read", "scene"}:
        raise HTTPException(404, "Unknown frame action.")
    if request.headers.get("content-type") != "image/jpeg":
        raise HTTPException(415, "Expected a JPEG camera frame.")
    if len(question) > 300:
        raise HTTPException(400, "Questions can contain up to 300 characters.")
    if frame_slots.locked():
        raise HTTPException(503, "Frame processing is busy. Try again shortly.")
    async with frame_slots:
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_FRAME_BYTES:
                raise HTTPException(413, "The camera frame is too large.")
            raw.extend(chunk)
        if not raw or not raw.startswith(b"\xff\xd8\xff"):
            raise HTTPException(400, "Expected a valid JPEG camera frame.")
        consent = request.headers.get("X-SenseBridge-Cloud-Consent") == "one-frame"
        return await run_in_threadpool(process, action, raw, question, consent)


if (ROOT / "dist").is_dir():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="web")
