import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from inference_cpu import configure, limit_threads
from replay_flight import read_poses


class ReplayTest(unittest.TestCase):
    def test_telemetry_optional_but_never_assumed(self):
        self.assertEqual(read_poses(None), [])
        with patch.object(Path, "read_text", return_value='[{"at":0,"cameraAt":12}]'):
            self.assertEqual(read_poses(Path("poses.json"))[0]["cameraAt"], 12)
        with patch.object(Path, "read_text", return_value='[{"at":1,"cameraAt":0},{"at":0,"cameraAt":0}]'):
            with self.assertRaises(ValueError):
                read_poses(Path("poses.json"))

    def test_reused_predictor_has_one_callback_and_cap_can_be_disabled(self):
        model = SimpleNamespace(add_callback=Mock())
        configure(configure(model))
        model.add_callback.assert_called_once_with("on_predict_start", limit_threads)
        torch = Mock()
        torch.get_num_threads.return_value = 8
        with patch.dict("sys.modules", torch=torch), patch.dict(os.environ, DRONY_CPU_THREADS="0"):
            limit_threads()
            torch.set_num_threads.assert_not_called()
            os.environ["DRONY_CPU_THREADS"] = "1"
            limit_threads(SimpleNamespace(device=SimpleNamespace(type="cuda")))
            torch.set_num_threads.assert_not_called()
            limit_threads()
            torch.set_num_threads.assert_called_once_with(1)
