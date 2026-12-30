"""Build a deterministic browser camera fixture using an OpenCV sample photo."""
import hashlib
import subprocess
from pathlib import Path
from urllib.request import urlopen

import cv2
import numpy as np

DESTINATION = Path(__file__).resolve().parents[1] / ".test-fixtures"
PHOTO_URL = "https://raw.githubusercontent.com/opencv/opencv/3e802f7333eb5c17ac33eebb0d7162e2cd5b8d0a/samples/data/messi5.jpg"
PHOTO_SHA = "1d570e49654e84c7a943918537bd9e5e1ef82920152e147c834006e235be97c9"

if __name__ == "__main__":
    DESTINATION.mkdir(parents=True, exist_ok=True)
    with urlopen(PHOTO_URL, timeout=20) as response:
        raw = response.read(250_000)
    if hashlib.sha256(raw).hexdigest() != PHOTO_SHA:
        raise SystemExit("Unexpected OpenCV sample photo checksum.")
    photo = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    frame = np.full((480, 768, 3), 255, np.uint8)
    frame[10:310, 30:738] = cv2.resize(photo, (708, 300))
    cv2.putText(frame, "SENSEBRIDGE CAMERA TEST", (36, 405), cv2.FONT_HERSHEY_SIMPLEX, 1.5, (0, 0, 0), 3, cv2.LINE_AA)
    cv2.imwrite(str(DESTINATION / "scene.jpg"), frame)
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-i",
         str(DESTINATION / "scene.jpg"), "-pix_fmt", "yuv420p", "-t", "1",
         str(DESTINATION / "scene.y4m")],
        check=True,
    )
