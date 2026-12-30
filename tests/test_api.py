"""Frame validation, local routing, and the Groq boundary without remote traffic."""
import json
import os
import unittest
from unittest.mock import patch

import cv2
import httpx
import numpy as np
from fastapi.testclient import TestClient

from server.agents.scene import DEFAULT_MODEL, URL
from server.main import app


class FrameApiTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        _, encoded = cv2.imencode(".jpg", np.full((80, 120, 3), 255, np.uint8))
        self.jpeg = encoded.tobytes()
        self.headers = {"Content-Type": "image/jpeg"}

    def test_invalid_frames_are_rejected(self):
        self.assertEqual(self.client.post("/api/frame/detect", content=self.jpeg).status_code, 415)
        self.assertEqual(self.client.post("/api/frame/detect", content=b"bad", headers=self.headers).status_code, 400)
        oversized = b"\xff\xd8\xff" + b"x" * 2_000_000
        self.assertEqual(self.client.post("/api/frame/detect", content=oversized, headers=self.headers).status_code, 413)

    def test_local_position_does_not_call_groq_even_with_a_key(self):
        objects = [{"label": "bottle", "confidence": 0.88, "box": [0.72, 0.1, 0.2, 0.5]}]
        with patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}), \
                patch("server.agents.scene.httpx.post") as cloud, \
                patch("server.agents.vision.detect", return_value=objects):
            response = self.client.post("/api/frame/scene", content=self.jpeg, headers={
                **self.headers, "X-SenseBridge-Question": "Where%20is%20the%20bottle%3F",
            })
        cloud.assert_not_called()
        self.assertIn("right of the image", response.json()["answer"])
        self.assertEqual(response.json()["steps"][0]["agent"], "Vision Agent")
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_cloud_request_contains_one_image_and_uses_the_server_key(self):
        def groq(request):
            self.assertEqual(str(request.url), URL)
            self.assertEqual(request.headers["Authorization"], "Bearer test-key")
            payload = json.loads(request.content)
            self.assertEqual(payload["model"], DEFAULT_MODEL)
            self.assertEqual(payload["messages"][1]["content"][0]["text"], "What is visible?")
            images = [item for item in payload["messages"][1]["content"] if item["type"] == "image_url"]
            self.assertEqual(len(images), 1)
            self.assertTrue(images[0]["image_url"]["url"].startswith("data:image/jpeg;base64,"))
            return httpx.Response(200, json={"choices": [{"message": {"content": "The frame appears blank."}}]})

        with httpx.Client(transport=httpx.MockTransport(groq)) as groq_client, \
                patch.dict(os.environ, {"GROQ_API_KEY": "test-key", "GROQ_VISION_MODEL": ""}), \
                patch("server.agents.scene.httpx.post", side_effect=groq_client.post):
            status = self.client.get("/api/status")
            self.assertTrue(status.json()["scene"])
            self.assertNotIn("test-key", status.text)
            response = self.client.post("/api/frame/scene", content=self.jpeg, headers={
                **self.headers, "X-SenseBridge-Question": "What%20is%20visible%3F",
                "X-SenseBridge-Cloud-Consent": "one-frame",
            })
        self.assertEqual(response.json()["steps"][0]["state"], "complete")
        self.assertEqual(response.json()["answer"], "The frame appears blank.")

    def test_cloud_timeout_records_failure_and_uses_local_inference(self):
        with patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}), \
                patch("server.agents.scene.httpx.post", side_effect=httpx.ReadTimeout("fixture")), \
                patch("server.agents.vision.detect", return_value=[]):
            response = self.client.post("/api/frame/scene", content=self.jpeg, headers={
                **self.headers, "X-SenseBridge-Cloud-Consent": "one-frame",
            })
        self.assertEqual([step["state"] for step in response.json()["steps"]], ["failed", "complete"])
        self.assertIn("couldn't identify", response.json()["answer"])


if __name__ == "__main__":
    unittest.main()
