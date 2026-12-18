import unittest
from unittest.mock import Mock
import numpy as np

from detail import DetailPass, region
from pipeline import PipelineSettings, FramePipeline


def fire(box, confidence=.8):
    return {"label": "fire", "box": box, "conf": confidence}


class DetailTest(unittest.TestCase):
    def setUp(self):
        self.frame = np.zeros((720, 1280, 3), np.uint8)
        self.anchor = fire([630, 350, 650, 370])
        self.pass_ = DetailPass()

    def test_no_colour_only_trigger_and_no_low_resolution_enlargement(self):
        self.frame[:] = (0, 80, 220)
        self.assertIsNone(region(self.frame, []))
        self.assertIsNone(region(self.frame[:400, :600], [self.anchor]))
        self.assertIsNone(region(self.frame, [fire([0, 0, 500, 500])]))
        smoke = [{"label": "smoke", "box": [600, 270, 700, 350], "conf": .6}]
        self.assertIsNotNone(region(self.frame, smoke))

    def test_original_preserved_clipped_weak_and_duplicate_rejected(self):
        detect = Mock(return_value=[fire([169, 169, 189, 189]), fire([1, 5, 50, 50]),
                                    fire([20, 20, 40, 40], .49)])
        dets = [self.anchor]
        self.pass_.augment(self.frame, dets, detect, 0)
        self.pass_.augment(self.frame, dets, detect, .3)
        self.assertEqual(detect.call_count, 1)
        self.assertEqual(dets, [self.anchor])

    def test_burst_uses_full_frame_coordinates_and_normal_track_vote(self):
        detect = Mock(return_value=[fire([40, 50, 60, 70])])
        pipe = FramePipeline(None, lambda _: ("Minor", .85),
                             PipelineSettings.from_env({}), 1280, 720)
        for i in range(4):
            dets = [self.anchor]
            self.pass_.augment(self.frame, dets, detect, i/10)
            if i < 3:
                self.assertEqual(dets[-1]["box"], [501, 231, 521, 251])
                payload = pipe.analyze(self.frame, dets, i, "t")
                self.assertEqual(len(payload["boxes"]), 2 if i == 2 else 0)
        self.assertEqual(detect.call_count, 3)
        self.assertEqual(dets, [self.anchor])

    def test_can_disable_detail(self):
        pipe = FramePipeline(None, None, PipelineSettings.from_env({"FIRE_DETAIL": "0"}), 1280, 720)
        pipe._detect = Mock(return_value=[self.anchor])
        pipe.run_detector(self.frame)
        pipe._detect.assert_called_once()
