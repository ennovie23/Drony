"""Bounded, track-specific visual checks. No alert clearance or incident diagnosis."""
import threading
import time
from datetime import datetime

import numpy as np

from fire_tracks import overlap

SCREENS = {"cell phone", "tv", "laptop"}
SURROUNDINGS = {"person", "bicycle", "car", "motorcycle", "bus", "truck", "boat", "train", "airplane"}
MIN_CONF = .70
INTERVAL = 1.25
MAX_AGE = 3.5


def bounds(box):
    return tuple(box[k] for k in ("bboxX1", "bboxY1", "bboxX2", "bboxY2"))


def surroundings(fire, objects):
    """Compare percentage rectangles, including people whose centers lie outside the crop."""
    x, y, r, b = fire
    dx, dy = max(5, (r-x)/2), max(5, (b-y)/2)
    names = set()
    screen = None
    for name, score, (l, t, u, v) in objects:
        if name in SCREENS and score >= .30:
            area = max(0, min(r, u)-max(x, l))*max(0, min(b, v)-max(y, t))
            if area >= .35*max(.0001, (r-x)*(b-y)):
                screen = name
        elif name not in SURROUNDINGS or score < .50:
            continue
        if l <= r+dx and u >= x-dx and t <= b+dy and v >= y-dy:
            names.add(name)
    return {"objects": sorted(names), "screen": screen}


def mask_matches(mask, fire):
    if mask is None:
        return False
    x, y, r, b = fire
    # The input mask has already been clipped to this one detection.
    return np.count_nonzero(mask) >= max(16, mask.size * (r-x)*(b-y) / 10000 * .05)


class Evidence:
    def __init__(self):
        self.checked = None
        self.box = None
        self.count = 0
        self.reason = "checking"
        self.objects = None
        self.screen = None

    def update(self, when, box, scene, reason):
        if self.screen:
            return
        self.objects = scene and scene["objects"]
        self.screen = scene and scene["screen"]
        if self.screen:
            reason = "screen"
        elif reason == "weak" and self.count:
            # A screen-only sample can veto, never refresh or supply a mask vote.
            return
        if self.checked is None or when-self.checked > MAX_AGE or overlap(box, self.box) < .45:
            self.count = 0
        self.checked = when
        self.box = box
        self.reason = reason
        self.count = min(2, self.count+1) if reason == "match" else 0

    def verdict(self, now, detection):
        age = now-self.checked if self.checked is not None else None
        reason = self.reason
        if self.screen:
            reason = "screen"
        elif detection.get("held"):
            reason = "held"
        elif detection["confidence"] < MIN_CONF:
            reason = "weak"
        elif age is not None and (age > MAX_AGE or overlap(bounds(detection), self.box) < .45):
            reason = "expired"
        elif reason == "match" and self.count < 2:
            reason = "repeat"
        state = ("screen" if reason == "screen" else "corroborated" if reason == "match"
                 else "suspected" if reason in ("checking", "repeat") else "unverified")
        return {"state": state, "reason": reason, "checks": self.count,
                "ageMs": round(age*1000) if age is not None else None,
                "objects": self.objects if reason != "expired" else None, "screen": self.screen}


class ContextGate:
    """One background job, no backlog. The manual review shares the same model lock."""
    def __init__(self, review):
        self.review = review
        self.lock = threading.Lock()
        self.records = {}
        self.generation = None
        self.next_at = 0
        self.next_screen_at = 0

    def reset(self):
        with self.lock:
            self.records.clear()

    def apply(self, frame, payload, generation):
        now = time.monotonic()
        current = [b for b in payload["boxes"] if b["label"] == "fire"]
        with self.lock:
            if self.generation is not generation:
                self.records.clear()
                self.generation = generation
            active = {}
            pending = []
            for box in current:
                key = box["trackId"]
                rec = self.records.get(key) or Evidence()
                if not rec.screen and (box.get("held") or (rec.box and overlap(bounds(box), rec.box) < .45)):
                    rec = Evidence()
                active[key] = rec
                verdict = rec.verdict(now, box)
                box["verification"] = verdict
                if not box.get("held") and not rec.screen:
                    pending.append((rec, box))
                if box["primary"]:
                    if verdict["state"] != "corroborated":
                        payload.update(fireSeverity=None, fireSeverityConf=None, fireTrend=None,
                                       fireTrendSlope=None, threatScore=None)
                    elif (payload.get("fireSeverityConf") or 0) < 60:
                        payload.update(fireSeverity=None, fireSeverityConf=None, threatScore=None)
            self.records = active
            if not pending or now < self.next_at or not self.review.busy.acquire(blocking=False):
                return
            strong = any(box["confidence"] >= MIN_CONF for _, box in pending)
            if not strong and now < self.next_screen_at:
                self.review.busy.release()
                return
            self.next_screen_at = now + INTERVAL
            if strong:
                self.next_at = now + INTERVAL
        threading.Thread(target=self._check, args=(frame, payload["timestamp"], pending, now),
                         daemon=True, name="fire-context").start()

    def _check(self, frame, timestamp, pending, when):
        try:
            if not 0 <= time.time()-datetime.fromisoformat(timestamp).timestamp() < 3:
                return
            preview = self.review.preview(frame)
            objects = self.review.detect_objects(preview)
            checks = []
            for rec, box in pending:
                rect = bounds(box)
                scene = surroundings(rect, objects)
                if scene["screen"] or box["confidence"] < MIN_CONF:
                    with self.lock:
                        rec.update(when, rect, scene, "weak")
                else:
                    checks.append((rec, rect, scene))
            if checks:
                # At most one segmentation per tick. Rotate across eligible tracks.
                rec, rect, scene = min(checks, key=lambda item: (
                    not (item[0].count == 1 and when-item[0].checked <= MAX_AGE),
                    item[0].checked or 0))
                try:
                    mask = self.review.segment(preview, [rect])
                    reason = "match" if mask_matches(mask, rect) else "noMask"
                except Exception as exc:
                    print("Automatic mask unavailable:", exc, flush=True)
                    reason = "unavailable"
                with self.lock:
                    rec.update(when, rect, scene, reason)
        except Exception as exc:
            print("Automatic context unavailable:", exc, flush=True)
            with self.lock:
                for rec, box in pending:
                    rec.update(when, bounds(box), None, "unavailable")
        finally:
            self.review.busy.release()
