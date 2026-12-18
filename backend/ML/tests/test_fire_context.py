import time
import unittest
from datetime import datetime, timezone

import numpy as np

from fire_context import Evidence, mask_matches, surroundings
from scene_review import SceneReview

RECT = (30, 40, 50, 60)
CLEAN = {"objects": [], "screen": None}


def detection(track=1, **extra):
    return dict({"label": "fire", "primary": track == 1, "trackId": track, "confidence": .90,
                 "bboxX1": 30, "bboxY1": 40, "bboxX2": 50, "bboxY2": 60}, **extra)


class ContextTest(unittest.TestCase):
    def test_display_needs_overlap_and_people_use_their_whole_box(self):
        for label in ("tv", "laptop", "cell phone"):
            seen = surroundings(RECT, [(label, .40, (28, 35, 55, 70)), ("person", .8, (0, 0, 34, 48))])
            self.assertEqual(seen["screen"], label)
            self.assertIn("person", seen["objects"])
            self.assertIsNone(surroundings(RECT, [(label, .98, (51, 40, 62, 50))])["screen"])

    def test_tiny_mask_does_not_qualify(self):
        mask = np.zeros((100, 100), np.uint8)
        mask[44:46, 32:40] = 1
        self.assertFalse(mask_matches(mask, RECT))
        mask[40:50, 32:40] = 1
        self.assertTrue(mask_matches(mask, RECT))

    def test_expiration_and_motion_restart_the_vote(self):
        rec = Evidence()
        rec.update(1, RECT, CLEAN, "match")
        rec.update(2.3, RECT, CLEAN, "match")
        self.assertEqual(rec.verdict(2.4, detection())["state"], "corroborated")
        self.assertEqual(rec.verdict(6, detection())["reason"], "expired")
        rec.update(6, RECT, CLEAN, "match")
        self.assertEqual(rec.count, 1)
        rec.update(7.3, (5, 5, 10, 10), CLEAN, "match")
        self.assertEqual(rec.count, 1)

    def setUp(self):
        self.review = SceneReview()
        self.frame = np.zeros((100, 100, 3), np.uint8)
        self.review.detect_objects = lambda _: []
        self.review.segment = lambda *_: np.ones((100, 100), np.uint8)
        self.gate = self.review.gate
        self.generation = object()

    def send(self, *boxes, run=False):
        self.gate.next_at = 0 if run else float('inf')
        payload = {"timestamp": datetime.now(timezone.utc).isoformat(), "boxes": list(boxes),
                   "fireDetected": bool(boxes), "fireSeverity": "Severe", "fireSeverityConf": 88,
                   "threatScore": 90, "source": "dji", "frameIndex": 1}
        self.gate.apply(self.frame, payload, self.generation)
        if run:
            self.assertTrue(self.review.busy.acquire(timeout=2))
            self.review.busy.release()
        self.review.offer(self.frame, payload)
        return payload

    def test_two_samples_required_and_different_tracks_cannot_share(self):
        first = self.send(detection(), run=True)
        self.assertIsNone(first["threatScore"])
        self.assertIsNone(first["fireSeverity"])
        second = self.send(detection(), run=True)
        self.assertEqual(second["boxes"][0]["verification"]["reason"], "repeat")
        approved = self.send(detection(), detection(2))
        self.assertEqual(approved["threatScore"], 90)
        self.assertEqual([b["verification"]["state"] for b in approved["boxes"]],
                         ["corroborated", "suspected"])
        self.assertIsNone(self.send(detection(confidence=.58))["threatScore"])
        self.assertIsNone(self.send(detection(held=True))["threatScore"])
        self.assertIsNone(self.send(detection())["threatScore"])

    def test_manual_screen_revokes_and_cannot_be_cleared_by_one_miss(self):
        for _ in range(2):
            self.send(detection(), run=True)
        self.assertEqual(self.send(detection())["threatScore"], 90)
        self.review.detect_objects = lambda _: [("cell phone", .8, (20, 20, 60, 90))]
        status, result = self.review.request()
        self.assertEqual(status, 200)
        self.assertEqual(result["reason"], "screen")
        self.assertIsNone(result["severity"])
        self.review.detect_objects = lambda _: []
        self.send(detection(), run=True)
        vetoed = self.send(detection())
        self.assertIsNone(vetoed["threatScore"])
        self.assertEqual(vetoed["boxes"][0]["verification"]["screen"], "cell phone")
        self.generation = object()
        self.assertEqual(self.send(detection())["boxes"][0]["verification"]["state"], "suspected")

    def test_missing_model_and_disagreement_fail_closed(self):
        self.review.segment = lambda *_: None
        self.send(detection(), run=True)
        self.assertEqual(self.send(detection())["boxes"][0]["verification"]["reason"], "noMask")
        def fail(_):
            raise RuntimeError("test missing context")
        self.review.detect_objects = fail
        self.send(detection(), run=True)
        self.assertEqual(self.send(detection())["boxes"][0]["verification"]["reason"], "unavailable")

    def test_weak_screen_check_cannot_spend_next_strong_slot(self):
        self.send(detection(confidence=.55), run=True)
        self.assertEqual(self.gate.next_at, 0)
        self.assertGreater(self.gate.next_screen_at, time.monotonic())
        payload = {"timestamp": datetime.now(timezone.utc).isoformat(), "boxes": [detection()]}
        self.gate.apply(self.frame, payload, self.generation)
        self.assertTrue(self.review.busy.acquire(timeout=2))
        self.review.busy.release()
        self.assertEqual(self.gate.records[1].count, 1)
        self.assertGreater(self.gate.next_at, time.monotonic())

    def test_screen_only_cannot_refresh_mask_evidence(self):
        rec = Evidence()
        rec.update(0, RECT, CLEAN, "match")
        rec.update(1.5, RECT, CLEAN, "weak")
        self.assertEqual((rec.checked, rec.count), (0, 1))
        rec.update(3.6, RECT, CLEAN, "match")
        self.assertEqual(rec.count, 1)
        rec.update(4, RECT, {"objects": [], "screen": "tv"}, "weak")
        self.assertEqual(rec.verdict(4, detection())["state"], "screen")

    def test_busy_worker_never_queues_or_authorizes(self):
        with self.review.busy:
            self.gate.next_at = 0
            payload = {"timestamp": datetime.now(timezone.utc).isoformat(), "boxes": [detection()]}
            self.gate.apply(self.frame, payload, self.generation)
            self.assertIsNone(payload["threatScore"])
            self.assertLess(self.gate.next_at, time.monotonic())
