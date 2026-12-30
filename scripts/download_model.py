"""Install the Apache-2.0 OpenCV Zoo NanoDet weights at the pinned revision."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

REVISION = "48b10fa505aeb51fbd127fc60a5c660040e823b7"
NAME = "object_detection_nanodet_2022nov.onnx"
SHA256 = "4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186"
TARGET = Path(__file__).resolve().parents[1] / "server" / "models" / NAME

if __name__ == "__main__":
    if TARGET.exists() and hashlib.sha256(TARGET.read_bytes()).hexdigest() == SHA256:
        print(f"Model already installed: {TARGET}")
    else:
        url = f"https://media.githubusercontent.com/media/opencv/opencv_zoo/{REVISION}/models/object_detection_nanodet/{NAME}"
        with urlopen(url, timeout=30) as response:
            data = response.read(4_000_000)
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise SystemExit("Model checksum mismatch.")
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        temporary = TARGET.with_suffix(".download")
        temporary.write_bytes(data)
        temporary.replace(TARGET)
        print(f"Model installed: {TARGET}")
