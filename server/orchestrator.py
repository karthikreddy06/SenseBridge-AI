"""Route frame requests and report only work attempted by each agent."""
import re
from collections import Counter

import cv2
import httpx

from .agents import reading, scene, vision


def position(box):
    center = box[0] + box[2] / 2
    return "left" if center < 1 / 3 else "right" if center > 2 / 3 else "center"


def object_answer(detections, question):
    if not detections:
        return "I couldn't identify any supported objects confidently in this frame."
    if re.match(r"^\s*(where|locate|find)\b", question, re.I):
        target = next(
            (label for label in sorted(vision.LABELS, key=len, reverse=True)
             if re.search(r"\b" + re.escape(label) + r"(?:s|es)?\b", question, re.I)),
            None,
        )
        matches = [d for d in detections if d["label"] == target]
        if not matches:
            return "I couldn't locate the requested object confidently in this frame."
        locations = ", ".join(dict.fromkeys(position(d["box"]) for d in matches))
        return f"I detected {len(matches)} matching {target} item{'s' if len(matches) > 1 else ''} in the {locations} of the image."
    counts = Counter(d["label"] for d in detections)
    summary = ", ".join(f"{label} ({count})" if count > 1 else label for label, count in counts.items())
    return f"Local detection found: {summary}. Other objects may be present."


def run(action, image, question="", consent=False):
    steps = []
    if action == "read":
        try:
            text = reading.read(image)
        except (RuntimeError, OSError, cv2.error) as error:
            message = str(error) if isinstance(error, RuntimeError) else "Text recognition failed. Try another frame."
            return {"answer": message, "steps": [{"agent": "Reading Agent", "state": "failed", "detail": message}]}
        steps.append({"agent": "Reading Agent", "state": "complete", "detail": "Text extracted" if text else "No readable text found"})
        return {"answer": text or "I couldn't read any text. Try moving closer, holding steady, or adding light.", "steps": steps}

    if action == "scene" and consent and scene.configured():
        try:
            answer = scene.describe(image, question)
            return {"answer": answer, "steps": [{"agent": "Scene Agent", "state": "complete", "detail": "One frame analyzed by Groq"}]}
        except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError):
            steps.append({"agent": "Scene Agent", "state": "failed", "detail": "Groq was unavailable. Switched to local detection."})

    try:
        detections = vision.detect(image)
    except cv2.error:
        message = "Object detection is unavailable. Check the NanoDet model installation."
        steps.append({"agent": "Vision Agent", "state": "failed", "detail": message})
        return {"answer": message, "steps": steps}
    steps.append({"agent": "Vision Agent", "state": "complete", "detail": f"{len(detections)} objects identified locally"})
    answer = object_answer(detections, question)
    if action == "scene" and not re.match(r"^\s*(where|locate|find)\b", question, re.I):
        answer = "I can report detected objects in local mode. " + answer
    return {"answer": answer, "detections": detections, "steps": steps}
