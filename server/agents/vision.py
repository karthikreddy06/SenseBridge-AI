"""CPU object detection using OpenCV DNN and the OpenCV Zoo NanoDet export."""
# Anchor layout and box decoding adapted from OpenCV Zoo's nanodet.py (Apache-2.0).
import threading
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

MODEL_PATH = Path(__file__).resolve().parents[1] / "models" / "object_detection_nanodet_2022nov.onnx"
LABELS = (
    "person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,"
    "fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,"
    "elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,"
    "skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,"
    "tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,"
    "orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,"
    "dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,"
    "toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush"
).split(",")

SIZE = 416
STRIDES = (8, 16, 32, 64)
MEAN = np.array([103.53, 116.28, 123.675], np.float32)
STD = np.array([57.375, 57.12, 58.395], np.float32)
LOCK = threading.Lock()


@lru_cache(maxsize=1)
def network():
    cv2.setNumThreads(2)
    net = cv2.dnn.readNetFromONNX(str(MODEL_PATH))
    net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    return net


def detect(image):
    height, width = image.shape[:2]
    scale = SIZE / max(height, width)
    resized_width, resized_height = max(1, round(width * scale)), max(1, round(height * scale))
    left, top = (SIZE - resized_width) // 2, (SIZE - resized_height) // 2
    canvas = np.zeros((SIZE, SIZE, 3), np.uint8)
    canvas[top:top + resized_height, left:left + resized_width] = cv2.resize(
        image, (resized_width, resized_height), interpolation=cv2.INTER_AREA
    )
    blob = cv2.dnn.blobFromImage((canvas.astype(np.float32) - MEAN) / STD)
    with LOCK:
        net = network()
        net.setInput(blob)
        outputs = net.forward(net.getUnconnectedOutLayersNames())

    boxes, confidences, classes = [], [], []
    for stride, scores, regressions in zip(STRIDES, outputs[::2], outputs[1::2]):
        scores = scores.reshape(-1, len(LABELS))
        selected = np.flatnonzero(scores.max(axis=1) > 0.35)
        if not selected.size:
            continue
        logits = regressions.reshape(-1, 4, 8)[selected]
        probabilities = np.exp(logits - logits.max(axis=-1, keepdims=True))
        distances = (probabilities @ np.arange(8)) / probabilities.sum(axis=-1) * stride
        center_x = selected % (SIZE // stride) * stride + (stride - 1) / 2
        center_y = selected // (SIZE // stride) * stride + (stride - 1) / 2
        x1 = np.clip((center_x - distances[:, 0] - left) / resized_width, 0, 1)
        y1 = np.clip((center_y - distances[:, 1] - top) / resized_height, 0, 1)
        x2 = np.clip((center_x + distances[:, 2] - left) / resized_width, 0, 1)
        y2 = np.clip((center_y + distances[:, 3] - top) / resized_height, 0, 1)
        valid = (x2 > x1) & (y2 > y1)
        boxes.extend(np.column_stack((x1, y1, x2 - x1, y2 - y1))[valid].tolist())
        confidences.extend(scores[selected].max(axis=1)[valid].tolist())
        classes.extend(scores[selected].argmax(axis=1)[valid].tolist())

    if not boxes:
        return []
    # OpenCV NMS accepts floating-point boxes. Group by class to keep overlapping objects.
    kept = cv2.dnn.NMSBoxesBatched(boxes, confidences, classes, 0.35, 0.6)
    return [
        {"label": LABELS[classes[i]], "confidence": round(confidences[i], 3), "box": boxes[i]}
        for i in sorted(kept, key=lambda i: confidences[i], reverse=True)[:25]
    ]
