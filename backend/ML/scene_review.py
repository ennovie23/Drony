"""One local review of a single matched frame. Never runs in the capture loop."""
import base64
import hashlib
import threading
import time
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

WEIGHTS = Path(__file__).resolve().parent / "optional"
MASK = "fire_seg_yolo11n.pt"
CONTEXT = "ssdlite320_mobilenet_v3_large_coco-a79551df.pth"
HASHES = {
    MASK: "51f50926a8170b97a12da0c44a8e4e7fd38196c1284ea8459ab21287f0ae0c28",
    CONTEXT: "a79551df90c79834bcd3bb3845ef9d966b5449a3a9b2833ae8404778ca5d65d2",
}
OBJECTS = {"person", "bicycle", "car", "motorcycle", "bus", "truck", "boat", "train", "airplane"}


def verified(name):
    path = WEIGHTS / name
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != HASHES[name]:
        raise ValueError("Missing or unverified weights")
    return path


def near(x, y, boxes):
    # Image proximity only, within half a box dimension (minimum 5% margin).
    for x1, y1, x2, y2 in boxes:
        dx, dy = max(5, (x2-x1)/2), max(5, (y2-y1)/2)
        if x1-dx <= x <= x2+dx and y1-dy <= y <= y2+dy:
            return True
    return False


def matched_mask(mask, boxes):
    h, w = mask.shape
    result = np.zeros((h, w), np.uint8)
    for x1, y1, x2, y2 in boxes:
        rect = np.s_[int(y1*h/100):int(np.ceil(y2*h/100)), int(x1*w/100):int(np.ceil(x2*w/100))]
        result[rect] = mask[rect]
    return result


class SceneReview:
    def __init__(self):
        self.lock = threading.Lock()
        self.busy = threading.Lock()
        self.latest = None
        self.segmenter = None
        self.context = None

    def offer(self, frame, payload):
        with self.lock:
            self.latest = (frame, payload) if payload["fireDetected"] else None

    def clear(self):
        with self.lock:
            self.latest = None

    def request(self):
        if not self.busy.acquire(blocking=False):
            return 409, {"error": "Review already running."}
        try:
            with self.lock:
                pair = self.latest
            if pair:
                frame, payload = pair
                age = time.time() - datetime.fromisoformat(payload["timestamp"]).timestamp()
                boxes = [[b[k] for k in ("bboxX1", "bboxY1", "bboxX2", "bboxY2")]
                         for b in payload["boxes"] if b["label"] == "fire" and b.get("primary") and not b.get("held")]
                if 0 <= age < 3 and boxes:
                    return 200, self.analyze(frame, payload, boxes)
            return 409, {"error": "Waiting for a current confirmed fire box."}
        finally:
            self.busy.release()

    def segment(self, frame, boxes):
        if self.segmenter is None:
            from ultralytics import YOLO
            self.segmenter = YOLO(str(verified(MASK)))
        # Small flames can vanish when the entire scene is resized to 512 px.
        h, w = frame.shape[:2]
        x, y, r, b = boxes[0]
        pad = max(20, round(max((r-x)*w, (b-y)*h)/200))
        roi = np.s_[max(0, int(y*h/100)-pad):int(b*h/100)+pad,
                    max(0, int(x*w/100)-pad):int(r*w/100)+pad]
        result = self.segmenter.predict(frame[roi], imgsz=512, conf=.35, device="cpu",
                                        verbose=False, retina_masks=True, max_det=8)[0]
        mask = np.zeros((h, w), np.uint8)
        if result.masks is not None:
            mask[roi] = result.masks.data.any(dim=0).cpu().numpy()
        return matched_mask(mask, boxes)

    def objects(self, frame, boxes):
        import torch
        from torchvision.models.detection import (
            ssdlite320_mobilenet_v3_large, SSDLite320_MobileNet_V3_Large_Weights)
        if self.context is None:
            path = verified(CONTEXT)
            net = ssdlite320_mobilenet_v3_large(weights=None, weights_backbone=None)
            net.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
            self.context = net.eval()
        labels = SSDLite320_MobileNet_V3_Large_Weights.DEFAULT.meta["categories"]
        rgb = cv2.cvtColor(cv2.resize(frame, (320, 320)), cv2.COLOR_BGR2RGB)
        with torch.inference_mode():
            image = torch.from_numpy(rgb).permute(2, 0, 1).float() / 255
            output = self.context([image])[0]
        found = set()
        for box, score, label in zip(output["boxes"], output["scores"], output["labels"]):
            if score < .6:
                break
            name = labels[int(label)]
            x1, y1, x2, y2 = box.tolist()
            if name in OBJECTS and near((x1+x2)/6.4, (y1+y2)/6.4, boxes):
                found.add(name)
        return sorted(found)

    def analyze(self, frame, payload, boxes):
        start = time.monotonic()
        # Bound full-resolution mask allocation even for large source files.
        h, w = frame.shape[:2]
        scale = min(1, 1920/max(w, h))
        preview = cv2.resize(frame, (round(w*scale), round(h*scale)))
        response = {"timestamp": payload["timestamp"], "severity": payload["fireSeverity"],
                    "source": payload["source"], "frameIndex": payload["frameIndex"],
                    "objects": None, "framePercent": None}
        try:
            mask = self.segment(preview, boxes)
            response["framePercent"] = float(np.count_nonzero(mask)*100/mask.size)
        except Exception as exc:
            print("Review segmentation unavailable:", exc, flush=True)
            mask = None
        try:
            response["objects"] = self.objects(preview, boxes)
        except Exception as exc:
            print("Review context unavailable:", exc, flush=True)
        if mask is None and response["objects"] is None:
            return {"error": "Optional models unavailable. Check ML/optional and the detector log."}
        if mask is not None:
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(preview, contours, -1, (0, 230, 255), 2)
        x, y, r, b = boxes[0]
        ph, pw = preview.shape[:2]
        cv2.rectangle(preview, (int(x*pw/100), int(y*ph/100)), (int(r*pw/100), int(b*ph/100)), (255, 225, 30), 1)
        if pw > 960:
            preview = cv2.resize(preview, (960, round(ph*960/pw)), interpolation=cv2.INTER_AREA)
        ok, jpg = cv2.imencode(".jpg", preview, [cv2.IMWRITE_JPEG_QUALITY, 78])
        if ok:
            response["jpeg"] = base64.b64encode(jpg).decode("ascii")
        response["elapsedMs"] = round((time.monotonic()-start)*1000)
        return response
