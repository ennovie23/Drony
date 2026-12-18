# Recorded flights and verification tests

## Test a recording

Use a local, constant-frame-rate video that both OpenCV and the browser can decode. An H.264 MP4 is a practical starting point. Run from the Drony folder with the detector's Python environment and local model files.

```powershell
python backend/ML/replay_flight.py backend/ML/test_video/moderate.mp4
python backend/ML/replay_flight.py "D:/flights/flight.mp4" --poses "D:/flights/poses.json" --output "D:/flights/flight.drony.json"
```

The first command analyzes a bundled clip without telemetry. The second shows the optional input and output arguments for your own recording. Without `--output` the command writes a new `<video stem>.drony.json` in the working directory. It refuses to overwrite existing files. Keep these files private because they can contain GPS tracks. Avoid serving them from a public static folder. Stop other heavy inference jobs for comparable timings.

Open **Testing → Recorded flight** and choose the movie and its analysis separately. The browser checks file size and a fingerprint of the first and last 64 KiB to catch accidental mismatches. Use only trusted local files. Choose **First fire candidate** to jump to the first tracked detection. Orange outlines mark fire candidates and blue outlines mark smoke. The overlays follow sampled frames as results become available, so motion may cause a lag. Use the native playback controls to pause or seek. Seeking restarts block confirmation. Browser time updates can skip brief detections, especially at high playback speed.

Without telemetry the map starts off. **Simulate a hover** explicitly places the camera 45 m above the example block, looking straight down with north up. All resulting locations are fictional. The imported video, assessments and test overlays stay separate from the live detection API, database and mission map. No detector runs in the browser. Preparing a clip runs the existing pipeline at playback speed, skipping frames under load. Use shorter clips if the exported JSON exceeds 64 MiB.

### Recorded pose format

Pass a JSON array with increasing `at` values, for example from a synchronized flight log.

```json
[
  {"at":0,"cameraAt":0,"latitude":14.64454,"longitude":120.96025,"altitudeM":45,"gpsLevel":5,"flying":true,"cameraPitchDeg":-90,"cameraYawDeg":0,"cameraRollDeg":0},
  {"at":500,"cameraAt":505,"latitude":14.64455,"longitude":120.96025,"altitudeM":45,"gpsLevel":5,"flying":true,"cameraPitchDeg":-88,"cameraYawDeg":2,"cameraRollDeg":0}
]
```

Both timestamps are milliseconds from video start, with camera/flight clock offsets already corrected. Use height above local ground in metres, earth-relative camera yaw clockwise from north, measured pitch and roll in degrees, DJI GPS quality and airborne state. Supply actual measurements throughout the clip. Set horizontal field of view to match the recorded crop. The projection assumes flat ground. Missing, stale or invalid telemetry, shallow viewing angles and unverified boxes withhold map points. A point estimates the ground under the bottom of a box. Repeated projections in an offline street block support a block overlay. The percentage measures overlap of projected boxes relative to the block, which can differ substantially from burning area.

## Repeat evaluation on 18 December 2026

The starting point was Drony commit `c6d92ba`. All five weight hashes matched. Both runs used best_v2.pt at 960, a 0.25 detector threshold and 3 hits in 5 analyzed frames. The revised run used the six-thread cap and enabled the detail pass. The same files informed these changes, so treat this as regression testing. Exact video frames depend on inference time.

| Measure | Before | After |
| --- | ---: | ---: |
| Tracked fire in positive clips | 11/11 | 11/11 |
| Tracked fire in negative clips | 4/16 | 3/16 |
| Positive clips with at least one mask match | 5/11 | 7/11 |
| Positive clips passing visual verification | 1/11 | 2/11 |
| Negative clips passing visual verification | 0/16 | 0/16 |
| Phone captures withheld | 2/2 | 2/2 |
| Tracked smoke, positives and false positives | 9/13 and 2/9 | 9/13 and 2/9 |
| Aerial images with fire detected | 92/112 | 92/112 |
| Aerial images with false fire | 2/254 | 2/254 |
| Matched fire boxes | 165/482 | 166/482 |
| Matched tiny flames below 0.1% of image area | 15/161 | 15/161 |
| Matched small flames from 0.1% to below 1% | 59/196 | 60/196 |
| Analyzed frames per second on five bundled clips | 7.33 | 5.42 |
| Median foreground time | 113 ms | 106 ms |
| 95th percentile foreground time | 233 ms | 377 ms |
| Process CPU across 12 logical CPUs | 55.7% | 39.2% |
| Peak resident memory | 684 MiB | 692 MiB |

[FIRESENSE](https://zenodo.org/records/836749) supplied 49 videos. Each score counts at least one qualifying frame in the same central window of up to eight seconds. The [FASDD aerial sample](https://doi.org/10.57760/sciencedb.j00104.00103) contains 366 hash-matched images. A matched box requires a one-to-one overlap of at least 0.50 IoU. The crop pass added one matched box and two unmatched ones. Image-level performance did not change. The two screen tests used different crops of supplied phone screenshots.

The 56 saved windows were also replayed through the map checks with a fictional 45 m hover and 500 ms polling delay after inference. Two positive clips yielded repeated block estimates after the change, up from zero. With no GPS, no clip yielded a point. These tests cannot measure real position error, severity or fire spread. Nine positive clips failed visual verification. Operators should continue monitoring video even when the map is empty.

CPU results varied substantially with machine load. In a separate rotating-order test on 30 identical frames, the detector alone took a median 312 ms at eight threads and 295 ms at six. With the detail pass enabled and a fresh crop budget per image, 17 images triggered crops and the median rose to 452 ms. Live crops are rate limited. Keep the detail pass experimental on staging. Use `FIRE_DETAIL=0` when throughput matters more than the small localization gain. Further evaluation needs unseen UAV clips with synchronized telemetry and labeled ground locations.

## Inference changes

- The background job prioritizes a second mask match. A screen-only check on a weak detection leaves the next strong slot available. A weak frame cannot refresh evidence, supply a mask vote or qualify by itself. A screen veto remains sticky. The 0.70 confidence minimum, two masks, motion checks, 3.5-second evidence lifetime and live DJI requirements still apply.
- With `FIRE_DETAIL=1` the main model can revisit one native-resolution patch around a small fire or a warm cluster near a smoke base on frames at least 1,000 pixels on the long side and 320 on the short side. It runs one 512-pixel crop at a time. New, distinct fire detections at 0.50 or higher can trigger up to two follow-up crops within a 1.5-second interval. They undergo the normal temporal and scene checks. The original full-frame predictions are preserved. The method can miss unseeded flames and produce extra false boxes. Set `FIRE_DETAIL=0` to disable.
- CPU prediction defaults to a cap of six PyTorch intra-op threads, including the optional visual checks. Set `DRONY_CPU_THREADS=0` to retain runtime defaults or specify a lower cap. This is a per-operation limit and does not reserve logical cores. Use backend/.env and restart the detector after a change. No new weights, model training or runtime dependencies are required.
