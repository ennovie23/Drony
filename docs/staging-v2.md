# Fire assessment on staging-v2

The starting point is the preserved staging commit `ed0e7fa`. This update keeps Drony's Python detector, Express API, local MJPEG server, React dashboard and existing [block and building map](field-map.md). There is no migration, retraining or Colab dependency.

See [Recorded flights and verification tests](recorded-flights.md) for local video replay, detector performance and deployment trade-offs.

## Using the station

1. Restart the backend and detector and refresh the frontend after updating. Select the camera in **Station setup → Camera**. Detection and smoke monitoring work without the optional models. Automatic fire mapping requires both optional models.
2. Open **Fire review** with the live stream selected. During a current fire detection, choose **Analyze latest fire**. The result is a frozen sample from the time the station received the request. It can differ from the frame visible when you clicked. A cyan box marks the primary detection. Yellow contours outline the overlapping flame mask. The fraction uses the entire image as its denominator. A missing mask warrants visual review. It cannot clear an alert.
3. For live mapping, select **Phantom 4** with the Android bridge supplying gimbal attitude. Enter the horizontal field of view of the actual video crop, feed aspect ratio, estimated surface elevation relative to takeoff and measured video lag relative to telemetry. Apply these settings for the session. Defaults are 81°, 16∶9, 0 m and 0 ms. These are assumptions until calibrated.
4. Open **Mission map → Fire watch → Estimated flame bases**. Click an estimate to center the map. Dashed lines on the 2D and 3D maps connect the sampled aircraft position to each estimated base. Read the horizontal offset, bearing, projected bottom-edge width where available, and timestamp gap. The latter measures alignment of the samples in milliseconds. It cannot quantify position error in metres. Block or building attribution requires repeat observations.

### Optional local weights

Both files are present on the development station in the ignored `backend/ML/optional` folder. New clones need a separate copy. Use the same Python environment as the detector, including a compatible PyTorch and torchvision installation. From the repository root in PowerShell, substitute the local proof-of-concept path if needed.

```powershell
New-Item -ItemType Directory -Force backend/ML/optional
Copy-Item -LiteralPath 'D:\downloads\Depth-Anything-V2\checkpoints\fire_seg_yolo11n.pt' -Destination backend/ML/optional/
Invoke-WebRequest -Uri 'https://download.pytorch.org/models/ssdlite320_mobilenet_v3_large_coco-a79551df.pth' -OutFile 'backend/ML/optional/ssdlite320_mobilenet_v3_large_coco-a79551df.pth'
Get-FileHash backend/ML/optional/*
```

[scene_review.py](../backend/ML/scene_review.py) pins both SHA-256 hashes and checks each before first load. Obtain the segmentation weights only from the trusted project copy. Check the original model and data licenses before redistribution. The station makes no model download during review. Each optional model can work independently. If both are unavailable the review displays an error and the main detector continues.

## Changes and trade-offs

- The configured detector continues analyzing the newest available live frame. The capture thread still publishes video independently. A fire track needs repeated overlapping boxes (greedy intersection over union ≥ 0.2, one match per frame, default 3 of 5). Independent flashes cannot pool votes. Rapid camera movement can break a track. Overlapping fires can swap identities and persistent lookalikes can still pass. Smoke retains its class-wide vote.
- The strongest confirmed box gets an immediate internal crop classification. Its rating is displayed only after context verification and sufficient severity confidence. Further ratings on that track run at most once per 0.5 s by default. Set `SEVERITY_INTERVAL_S` in `backend/.env` between 0 and 5, where 0 allows every current frame. A switch to a new primary track can trigger an earlier inference. The default nine-sample vote may lag a change by seconds. Held boxes never trigger new classification, manual review or projection. Trend uses the track's observed image-box sizes. Camera motion and zoom can mimic growth. The existing threat score is a visual heuristic.
- A local JSON POST to `/review` on the stream port runs one request at a time, with no queue. It holds a reference to the matching image and assessment, rejects frames aged 3 s or more and uses a separate HTTP worker. The models remain cached until detector exit. A manual review can revoke evidence on the same track. It can never authorize mapping. It can wait up to 1.5 s for the shared worker.
- The YOLO11n segmentation checkpoint reviews a padded crop at 512 pixels, clipped back to the primary box. SSDLite320 MobileNetV3 Large runs on the whole frame. A person or vehicle requires a score of at least 0.50 and overlap with the expanded image box. This is image proximity. It cannot establish involvement, distance, occupancy or absence of people. Building context comes from the existing map. Severity still comes from the existing crop classifier. No component reliably distinguishes a controlled flame from an emergency.

## Context and map eligibility

[Automatic checks](../backend/ML/fire_context.py) run after the normal temporal vote. Strong checks are spaced at least 1.25 s apart. A weak frame can trigger a screen check without delaying the next strong check beyond the time the worker is busy. Each job runs a whole-frame SSDLite pass and at most one cropped segmentation. A track awaiting a second match gets priority. Background and manual review share one exclusive model lock. Jobs never queue. Both models stay resident after use. Contention can slow the primary detector, and competing tracks may lose evidence to expiration.

- **Possible screen image** means a phone, laptop or TV/monitor box with score ≥0.30 overlaps at least 35% of the fire box. This veto lasts for that track. A separate nearby screen alone cannot veto it. A missed screen or false overlap remains possible. A real device fire can also be flagged.
- **Suspected fire** means verification is pending. **Unverified fire** includes missing models, weak or held boxes, mask disagreement and expired evidence. The video retains these candidates. No threat score, growth rating or severity is published for an unverified primary. A manual snapshot can precede the first automatic check.
- **Fire visually corroborated** requires two separate checks on the same spatially consistent track, a current detection score ≥0.70, a matching mask covering ≥5% of the box and ≥16 pixels at each check, and no screen veto. Checked boxes need intersection over union ≥0.45. Checks expire after 3.5 s. The frontend independently checks the verdict and timing for each box before any ground projection. Missing and legacy evidence fail closed. The map still requires valid DJI telemetry. A severity score below 60% or a vote that conflicts with the latest crop leaves the visual tier and threat score unrated.
- People, vehicles and projected width provide scene context for the operator. These cues cannot establish physical exposure or fire intensity. The score thresholds are conservative engineering choices without field calibration. This may withhold genuine fires. Fire imagery on an unrecognized display can still pass. No model was retrained.

## Position estimates

The station timestamps the frame after decode, before JPEG encoding and inference. The API preserves its source. The frontend subtracts the configured relative lag and selects the pose with the smallest worst time gap across GPS and gimbal samples. Both must be within 1.1 s. Frames older than 3 s after correction, missing angles, grounded aircraft, GPS levels below 2, held detections, smoke, non-DJI sources, bottom-clipped boxes and near-horizon rays do not produce new positions. The station never substitutes aircraft heading for camera yaw.

The existing flat-plane projection rotates the bottom-center camera ray by gimbal roll, pitch and earth-relative yaw. It intersects the assumed surface 2–500 m below the aircraft and rejects horizontal offsets over 500 m. Width uses the two projected bottom corners and is withheld for clipped edges or invalid rays. It measures the box on that surface. It cannot establish flame width, height or burned area. The existing 30 s block estimate uses repeated near-downward projected rectangles, independently of the manual mask.

Actual exposure time, receiver buffering, GPS error, lens distortion, sloped terrain, rooftop elevation and occlusion are unresolved. Test first against known stationary landmarks at several altitudes, headings and camera angles. Check the gimbal yaw reference and record offset errors during motion before relying on block attribution. No live aircraft or surveyed ground-truth validation was performed.

## Local checks after adding context

The two supplied screenshot video regions were checked locally with their approximate flame boxes. Both triggered the phone veto and the wider shot also returned a person. The short normal-speed moderate and growing_diminishing replays often failed the 0.70 threshold or second check. A slower replay of 12 consecutive frames from growing_diminishing reached corroboration on frame index 6. This exercises the positive path without implying reliable recognition at full speed. The first 64 frames of no_fire produced no confirmed track. No live-flight accuracy or latency guarantee follows from these checks.

## Earlier baseline before automatic context checks

On the station CPU with `best_v2.pt` at 960, Python replay used the real models and local stream server without posting to mission storage.

| Sample | Observed behavior |
| --- | --- |
| First 24 frames of severe and no_fire | 22 confirmed frames on severe and zero on no_fire. A standalone full-frame mask experiment also found false responses on no_fire. |
| 58 frames of growing_diminishing | 56 confirmed, 19 severity calls. Median processing time was 62.5 ms before review and 78 ms over the next 16 frames. Manual requests took 609 and 234 ms. Process resident memory rose from 456 to 549 MiB over the run. Both reviews returned no matching mask. |
| 58 frames of moderate | 56 confirmed, 14 severity calls. Three requests returned matching masks and one simultaneous request was rejected. Reviews took 172–718 ms. One detector pass reached 469 ms during review. The MJPEG client continued receiving frames. |

These short runs test integration and contention. They do not establish accuracy, guaranteed frame rates, memory attribution or field latency. Automated checks cover track isolation, classification timing, timestamp pairing, model fallback, local HTTP review, source identity, invalid gimbal fields, projection geometry, delay, map visibility and repeated block evidence.

## Deferred

No automatic harmless/dangerous classification, measured physical fire spread, terrain model, metric depth, continuous secondary inference or replacement detector. Depth Anything V2 itself remains outside the live process. Only the proof-of-concept fire segmentation checkpoint is used. The next validation work is a representative UAV replay set with hard negatives and measured field targets, followed by latency profiling with the actual bridge and UI.
