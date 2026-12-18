import os
import time
from dataclasses import dataclass

from stabilizer import PresenceVote, filter_by_confidence, pad_box
from fire_tracks import FireTracks
from detail import DetailPass
from inference_cpu import configure
from temporal_behavior import TemporalGrowthClassifier
from threat_fusion import calculate_urgency_score


def _setting(env, name, default, cast, check, range_text):
    raw = env.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        value = cast(raw.strip())
    except ValueError:
        raise ValueError(f"{name} must be {range_text} (got {raw!r})") from None
    if not check(value):
        raise ValueError(f"{name} must be {range_text} (got {raw!r})")
    return value


def detector_weights_path(env, base_dir, override=None):
    """
    Path of the detector weights: `override`, else DETECTOR_WEIGHTS, else best.pt,
    as a file name inside base_dir. Fails fast when the file is missing.
    """
    name = (override or env.get("DETECTOR_WEIGHTS") or "").strip() or "best.pt"
    path = os.path.join(base_dir, name)
    if not os.path.isfile(path):
        raise ValueError(f"DETECTOR_WEIGHTS file not found: {path}")
    return path


@dataclass(frozen=True)
class PipelineSettings:
    """Tuning for FramePipeline; see backend/.env for the variables."""

    fire_conf_min: float
    smoke_conf_min: float
    vote_k: int
    vote_n: int
    severity_window: int
    crop_pad: float
    detect_imgsz: int
    severity_interval: float = 0.5
    fire_detail: bool = True

    @classmethod
    def from_env(cls, env):
        vote_n = _setting(env, "VOTE_N", 5, int, lambda v: v >= 1, "an integer >= 1")
        return cls(
            severity_interval=_setting(env, "SEVERITY_INTERVAL_S", .5, float,
                                       lambda v: 0 <= v <= 5, "seconds in [0, 5]"),
            fire_conf_min=_setting(env, "FIRE_CONF_MIN", 0.25, float,
                                   lambda v: 0 < v <= 1, "a number in (0, 1]"),
            smoke_conf_min=_setting(env, "SMOKE_CONF_MIN", 0.25, float,
                                    lambda v: 0 < v <= 1, "a number in (0, 1]"),
            vote_k=_setting(env, "VOTE_K", 3, int, lambda v: 1 <= v <= vote_n,
                            f"an integer from 1 to VOTE_N ({vote_n})"),
            vote_n=vote_n,
            fire_detail=bool(_setting(env, "FIRE_DETAIL", 1, int, lambda v: v in (0, 1), "0 or 1")),
            severity_window=_setting(env, "SEVERITY_WINDOW", 9, int,
                                     lambda v: v >= 1, "an integer >= 1"),
            crop_pad=_setting(env, "CROP_PAD", 0.0, float,
                              lambda v: 0 <= v <= 1, "a number in [0, 1]"),
            detect_imgsz=_setting(env, "DETECT_IMGSZ", 640, int,
                                  lambda v: v >= 320 and v % 32 == 0,
                                  "an integer >= 320 and a multiple of 32"),
        )

    @classmethod
    def baseline(cls):
        """The behaviour before stabilization: every raw detection counts."""
        return cls(0.25, 0.25, 1, 1, 1, 0.0, 640, severity_interval=0, fire_detail=False)


class FramePipeline:
    """
    Turns one video frame into the assessment payload sent to the backend:
    detection, confidence filtering, K-of-N confirmation, smoothed severity,
    growth trend and threat score.
    """

    def __init__(self, detector, classify, settings, frame_width, frame_height, clock=time.monotonic):
        self.detector = configure(detector)
        self.classify = classify
        self.settings = settings
        self.frame_width = frame_width
        self.frame_height = frame_height
        self.clock = clock
        self.last_frame = None
        self.reset()

    def reset(self):
        self.detail = DetailPass()
        self.tracks = FireTracks(self.settings)
        self.smoke_vote = PresenceVote(self.settings.vote_k, self.settings.vote_n)
        self.growth_tracker = TemporalGrowthClassifier(window_size=15)
        self.last_smoke = None

    def run_detector(self, frame):
        detections = self._detect(frame, self.settings.detect_imgsz)
        if self.settings.fire_detail:
            self.detail.augment(frame, detections, self._detect, self.clock())
        return detections

    def _detect(self, frame, size):
        s = self.settings
        results = self.detector(frame, conf=min(s.fire_conf_min, s.smoke_conf_min),
                                imgsz=size, verbose=False)
        detections = []
        for result in results:
            for box in result.boxes:
                detections.append({
                    "label": self.detector.names[int(box.cls[0])],
                    "conf": float(box.conf[0]),
                    "box": [float(v) for v in box.xyxy[0].tolist()],
                })
        return detections

    def process(self, frame, frame_index, timestamp):
        return self.analyze(frame, self.run_detector(frame), frame_index, timestamp)

    def analyze(self, frame, detections, frame_index, timestamp):
        s = self.settings
        detections = filter_by_confidence(detections, s.fire_conf_min, s.smoke_conf_min)

        now = self.clock()
        if self.last_frame is not None and now - self.last_frame > 3:
            self.reset()
        self.last_frame = now
        tracks = self.tracks.update(d for d in detections if d["label"] == "fire")
        primary = tracks[0] if tracks else None
        fire = primary.last if primary else None
        smoke_boxes = [d for d in detections if d["label"] == "smoke"]
        if smoke_boxes:
            self.last_smoke = max(smoke_boxes, key=lambda d: d["conf"])
        smoke = self.last_smoke if self.smoke_vote.update(bool(smoke_boxes)) else None
        behavior = self.growth_tracker.update_and_evaluate(
            [{"class": "smoke", "box": d["box"]} for d in smoke_boxes])

        if primary:
            behavior["fire_behavior"] = primary.behavior
            elapsed = now - primary.rated_at if primary.rated_at is not None else float("inf")
            if primary.current and elapsed >= s.severity_interval:
                if elapsed > max(3, s.severity_interval * 2):
                    primary.severity.reset()
                bounds = pad_box(fire["box"], s.crop_pad, self.frame_width, self.frame_height)
                x1, y1, x2, y2 = map(int, bounds)
                raw_label, raw_conf = self.classify(frame[y1:y2, x1:x2])
                label = primary.severity.update(raw_label)
                confidence = round(raw_conf * 100 if raw_conf <= 1 else raw_conf, 2)
                primary.rating = (label, confidence if label == raw_label else None)
                primary.rated_at = now
        fire_severity, fire_severity_conf = primary.rating if primary else (None, None)
        threat_score = 0
        if fire:
            threat_score = calculate_urgency_score(
                detection={"severity": fire_severity,
                           "confidence": round(fire["conf"] * 100, 2),
                           "box": fire["box"]},
                behavior=behavior["fire_behavior"])
        elif smoke:
            threat_score = calculate_urgency_score(
                detection={"severity": "Minor",
                           "confidence": round(smoke["conf"] * 100, 2),
                           "box": smoke["box"]},
                behavior=behavior["smoke_behavior"])

        boxes = [{**self._box_payload(t.last, i), "trackId": t.number,
                  "primary": t is primary, "held": not t.current}
                 for i, t in enumerate(tracks) if t.current or t is primary]
        if smoke:
            boxes.extend(self._box_payload(d, i) for i, d in enumerate(smoke_boxes))
            if not smoke_boxes:
                boxes.append({**self._box_payload(smoke, 0), "held": True})

        return {
            "timestamp": timestamp,
            "fireDetected": fire is not None,
            "fireConfidence": round(fire["conf"] * 100, 2) if fire else None,
            "fireSeverity": fire_severity,
            "fireSeverityConf": fire_severity_conf,
            "fireTrend": behavior["fire_behavior"]["status"] if fire else None,
            "fireTrendSlope": behavior["fire_behavior"]["trend_slope"] if fire else None,
            "smokeDetected": smoke is not None,
            "smokeConfidence": round(smoke["conf"] * 100, 2) if smoke else None,
            "smokeTrend": behavior["smoke_behavior"]["status"] if smoke else None,
            "smokeTrendSlope": behavior["smoke_behavior"]["trend_slope"] if smoke else None,
            "threatScore": int(threat_score),
            "frameIndex": frame_index,
            "boxes": boxes,
        }

    def _box_payload(self, d, idx):
        x1, y1, x2, y2 = d["box"]
        return {
            "id": f"{d['label']}_{idx}",
            "label": d["label"],
            "confidence": round(d["conf"], 4),
            "bboxX1": round(x1 / self.frame_width * 100, 4),
            "bboxY1": round(y1 / self.frame_height * 100, 4),
            "bboxX2": round(x2 / self.frame_width * 100, 4),
            "bboxY2": round(y2 / self.frame_height * 100, 4),
        }
