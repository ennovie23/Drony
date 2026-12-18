"""Analyze a local, constant-frame-rate video without starting any live services."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import time

import cv2
import numpy as np
from dotenv import load_dotenv

from inference_cpu import configure
from pipeline import detector_weights_path, FramePipeline, PipelineSettings
from scene_review import SceneReview


def signature(path):
    # Match pairs in the browser without reading a multi-GB movie into RAM.
    with path.open("rb") as stream:
        first = stream.read(65536)
        stream.seek(max(0, path.stat().st_size-65536))
        return hashlib.sha256(first + stream.read()).hexdigest()


def read_poses(path):
    if path is None:
        return []
    poses = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(poses, list) or not poses:
        raise ValueError("Expected a JSON array of timestamped flight poses")
    previous = -1
    for pose in poses:
        at = pose["at"]
        if not math.isfinite(at) or at < 0 or at <= previous or not math.isfinite(pose["cameraAt"]):
            raise ValueError("Use increasing video-relative milliseconds for at and a finite cameraAt")
        previous = at
    return poses


def analyze(cap, model, classify, settings):
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not cap.isOpened() or not 0 < fps <= 240:
        raise ValueError("Expected a playable constant-frame-rate video")
    review = SceneReview()
    frames = []
    index = -1
    start = time.monotonic()
    while True:
        target = max(index+1, int((time.monotonic()-start)*fps))
        while index < target-1 and cap.grab():
            index += 1
        ok, image = cap.read()
        if not ok:
            break
        index += 1
        if not frames:
            h, w = image.shape[:2]
            pipe = FramePipeline(model, classify, settings, w, h)
        elif image.shape[:2] != (h, w):
            raise ValueError("Video resolution changed. Split it into fixed-resolution clips.")
        time.sleep(max(0, start+index/fps-time.monotonic()))
        at = round(index*1000/fps)
        stamp = datetime.now(timezone.utc).isoformat()
        payload = pipe.process(image, index, stamp)
        review.gate.apply(image, payload, pipe.tracks)
        payload.pop("timestamp")
        ready = max(at, round(1000*(time.monotonic()-start)))
        frames.append(dict(payload, at=at, ready=ready))
    if not frames:
        raise ValueError("No video frames decoded")
    with review.busy:
        pass
    return dict(width=w, height=h, frames=frames)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--poses", type=Path, help="Flight telemetry JSON in video-relative milliseconds")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    video = args.video
    if not video.is_file():
        parser.error("Select a local video file")
    output = args.output or Path(video.stem + ".drony.json")
    if output.exists():
        parser.error("Output already exists. Choose another --output path.")
    poses = read_poses(args.poses)
    base = Path(__file__).resolve().parent
    load_dotenv(base.parent / ".env")
    os.environ["YOLO_OFFLINE"] = "true"
    from ultralytics import YOLO
    from severity import classify_fire_crop
    weights = detector_weights_path(os.environ, base)
    model = configure(YOLO(weights))
    settings = PipelineSettings.from_env(os.environ)
    # Initialize the predictor before starting the recording clock.
    model(np.zeros((540, 960, 3), np.uint8), imgsz=settings.detect_imgsz, verbose=False)
    cap = cv2.VideoCapture(str(video))
    print("Replaying at video speed. Live services are disconnected from this test.", flush=True)
    try:
        data = analyze(cap, model, classify_fire_crop, settings)
    finally:
        cap.release()
    data.update(format="drony-replay-1", video=video.name, bytes=video.stat().st_size,
                signature=signature(video), poses=poses, weights=Path(weights).name)
    result = json.dumps(data, separators=(",", ":"), allow_nan=False)
    with output.open("x", encoding="utf8") as stream:
        stream.write(result)
    print(f"Saved {len(data['frames'])} assessments to {output}")


if __name__ == "__main__":
    main()
