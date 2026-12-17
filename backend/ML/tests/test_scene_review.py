import json
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timezone

import numpy as np

from live_stream import LatestFrame, CaptureFlag, start_stream_server
from scene_review import SceneReview, matched_mask, near


class ReviewTest(unittest.TestCase):
    def setUp(self):
        self.review = SceneReview()
        self.frame = np.zeros((100, 100, 3), np.uint8)
        self.payload = {"timestamp": datetime.now(timezone.utc).isoformat(),
                        "source": "dji", "fireDetected": True, "frameIndex": 17,
                        "fireSeverity": "Minor",
                        "boxes": [{"label": "fire", "primary": True, "bboxX1": 20, "bboxX2": 40,
                                   "bboxY1": 30, "bboxY2": 50}]}

    def test_busy_retained_or_old_frames_skipped(self):
        self.assertEqual(self.review.request()[0], 409)
        self.review.offer(self.frame, self.payload)
        with self.review.busy:
            self.assertEqual(self.review.request()[0], 409)
        self.payload["boxes"][0]["held"] = True
        self.assertEqual(self.review.request()[0], 409)
        self.payload["boxes"][0]["held"] = False
        self.payload["timestamp"] = "2020-01-01T00:00:00+00:00"
        self.assertEqual(self.review.request()[0], 409)
        self.assertIsNone(self.review.segmenter)
        self.assertIsNone(self.review.context)

    def test_current_pair_only_and_partial_availability(self):
        def fail(*args):
            raise ValueError("expected missing weights")
        self.review.segment = fail
        self.review.objects = lambda *_: []
        self.review.offer(self.frame, self.payload)
        self.assertIsNone(self.review.request()[1]["framePercent"])
        self.review.offer(self.frame, {"fireDetected": False})
        self.assertEqual(self.review.request()[0], 409)

    def test_local_review_endpoint(self):
        self.review.segment = lambda frame, boxes: matched_mask(np.ones(frame.shape[:2]), boxes)
        self.review.objects = lambda frame, boxes: ["car"] if near(44, 40, boxes) and not near(95, 0, boxes) else []
        latest = LatestFrame()
        latest.set(b"fresh")
        self.review.offer(self.frame, self.payload)
        server = start_stream_server(0, latest, CaptureFlag(), review=self.review)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = "http://127.0.0.1:%d/review" % server.server_port
        request = urllib.request.Request(url, method="POST", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=3) as response:
            result = json.load(response)
        self.assertEqual(result["framePercent"], 4)
        self.assertEqual(result["objects"], ["car"])
        self.assertEqual(result["frameIndex"], 17)
        self.assertTrue(result["jpeg"])
        self.assertEqual(int(self.frame.sum()), 0)
        request.add_header("Origin", "https://example.org")
        with self.assertRaises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(request, timeout=3)
        self.assertEqual(err.exception.code, 403)
