"""Run Tesseract using pipes so captured documents stay in memory."""
import csv
import io
import os
import shutil
import subprocess

import cv2


def executable():
    return shutil.which(os.getenv("TESSERACT_COMMAND", "tesseract"))


def readable_lines(tsv):
    lines = {}
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not row["text"].strip():
            continue
        key = tuple(row[field] for field in ("page_num", "block_num", "par_num", "line_num"))
        text = row["text"].strip()
        lines.setdefault(key, []).append((text, float(row["conf"])))

    output = []
    for words in lines.values():
        scores = [confidence for text, confidence in words if any(char.isalnum() for char in text)]
        if scores and sum(scores) / len(scores) >= 45:
            output.append(" ".join(text for text, _ in words))
    return "\n".join(output)


def read(image):
    command = executable()
    if not command:
        raise RuntimeError("Tesseract is unavailable. Install it to read text.")
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    if max(gray.shape) < 1600:
        scale = min(2, 1600 / max(gray.shape))
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    _, encoded = cv2.imencode(".png", gray)
    env = {**os.environ, "OMP_THREAD_LIMIT": "2"}
    language = env.get("OCR_LANGUAGE", "eng")
    try:
        result = subprocess.run(
            [command, "stdin", "stdout", "-l", language, "--psm", "11", "tsv"],
            input=encoded.tobytes(), capture_output=True, timeout=15, check=False, env=env,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("Text recognition timed out. Try moving closer and holding the camera steady.") from None
    if result.returncode:
        raise RuntimeError(f"Tesseract could not read the frame. Check that the {language} language data is installed.")
    return readable_lines(result.stdout.decode("utf-8", errors="replace"))
