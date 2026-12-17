# Field map

## Mission view

**Auto** keeps video, flight telemetry and the map visible. It adds fire details for a fresh fire or smoke detection or recent camera matches. It shows the flood panel when a receiver connects, so the operator can confirm a drop. Choose **General**, **Fire**, **Flood** or **Both** to pin a layout. This preference stays in this browser. Changing the layout leaves detection and data collection running independently.

## Deploying a floating sensor

With a floating sensor set to water, connect the receiver and check the sensor ID. The station can report signal health while the float is attached. After it enters the water, select **Confirm drop** for that ID. This is a software control only. The next new packet can contribute to depth, GPS tracks, flood estimates and saved readings. Earlier packets are discarded. Each float needs separate confirmation.

Select **End monitoring** before retrieving a float. This clears its current measurements and leaves saved records intact. Confirm again after reconnecting, reloading the app, changing the mounting or medium, or a sensor sequence restart. Air tests and fixed installations report immediately. To rehearse without hardware, open **Testing → Floating sensor**, choose **Practice drop**, then **Confirm simulated drop**. This replay uses sample data only.

## Fire simulation

In **Testing → Fire**, tap land inside a closed street block in 2D or 3D. The offline map supplies street and water boundaries. The simulation assumes a street extends about 2.85 m on each side of its centerline. Boundaries are approximate. Missing streets and blocks extending beyond the local search window can prevent selection. Buildings are optional.

The entire block changes from gray for no detection to purple for smoke or progressively deeper reds for fire severity. **Peak coverage** sets the simulated share of block area affected at the most severe stage. Flames are illustrative. Orange marks downwind blocks and yellow marks other nearby blocks. Try **Eastward**, **Westward** and **Calm** to see how exposure changes. The replay is independent of live detection and weather.

## Live fire watch

**Blocks** is the default live map view. Select Phantom 4, enable fire detection and check camera setup. The app aligns each current fire box with aircraft GPS, altitude and gimbal angles. The projected bottom center of a flame must land within the same enclosed street block in two different frames no more than five seconds apart. A mapped building is optional. Road, water and unresolved locations remain unassigned. Smoke alone cannot identify a block.

The dashboard names the most recently matched block. Select a block in **Map → Fire watch** to zoom to it. Red shades show the detector rating, with a separate red for unrated detections. Orange highlights adjacent blocks downwind within 45° of the wind direction, and yellow shows other neighbors. Wind can change exposure colors without changing coverage.

**Estimated block coverage** is the combined area of repeated fire-box projections inside a block, divided by its entire mapped land area, multiplied by 100. The app projects all four corners of complete boxes for camera pitches of −65° to −90°. This angle cutoff is a heuristic. It intersects projections across distinct frames within five seconds, clips them to the assigned block and combines the resulting patches from the last 30 seconds. A patch counts once even if it appears in multiple boxes. A match with no usable overlapping projections shows **Area unavailable**. Matches expire after 30 seconds without corroboration. Stopping detection, losing current video or pose during a fire detection, or changing camera setup clears the live estimate.

Rectangles can include background. Elevated flames, uneven terrain, aircraft movement, timing error and imprecise street geometry can shift or inflate the estimate. Unseen parts of the block remain unknown. The percentage describes recent projected detections and cannot establish burned area or the number of affected houses. Verify against the camera feed and field reports.

### Buildings view

- Red shows a recent, repeated camera match on the mission map.
- Orange marks other roofs in a downwind sector. Yellow marks other nearby roofs within 20 m of an affected roof anchor.
- Blue-gray shows the remaining roofs in the selected group. A roof without a match might be outside the camera view.

In **Map → Fire watch → Buildings**, the app checks the projected base of each flame against local building polygons. It leaves street positions and ambiguous matches unassigned. Two distinct frame timestamps must match the same footprint within five seconds. Repeated matches stay in the count for 30 seconds from the last sighting while the feed remains current. Stopping analysis, losing the feed or changing the camera calibration clears the matches. Smoke alone cannot add a building.

**Estimated coverage** divides unique recently matched buildings by all eligible mapped buildings in the selected group, even those outside the field of view. For example, nine matches among 18 buildings gives 50%. The percentage says nothing about the area burned on each building. Choose **Locate buildings** to find a roof by its local B-number and see its last match. Numbers are relative to the group, and change when the reference building changes. If a match falls outside the group, choose **Inspect another group**.

### Weather and exposure

In DJI field mode, enable **Online weather in field mode** on the mission map for this session. The station sends a location rounded to about 1 km to [Open-Meteo](https://open-meteo.com/en/docs). It uses the fire area when possible, then the aircraft position or the configured site. The forecast selector applies the next hourly wind to the same set of recent camera matches. Red coverage stays the same. Current precipitation totals are converted to an equivalent hourly rate over the supplied interval.

The downwind overlay uses an illustrative 45° half-angle around the direction toward which the 10 m wind blows. Its reach is 18 m plus 3 m per m/s of wind, capped at 60 m. With missing or stale weather or wind below 1 m/s, only proximity is used. These display thresholds have no field validation. The model excludes construction materials, local turbulence, rain effects, suppression and airborne embers. It cannot establish ignition probability, arrival time, or a safe boundary. Verify against the video and field reports.

In **Testing → Floating sensor**, click a street to generate a short replay along the nearest eligible named road. Its direction follows the geometry stored in the map. The detector still needs matching samples to highlight flooding. Choose **Original route** to return to the three-street replay.

Open **Setup → Testing → Fire** to replay six sample frames. This preview runs independently of the detector and does not save anything. Smoke alone has no ground marker. A missing marker means there is no current location estimate.

For live use, install the updated Drony Bridge APK on the Android phone and start the field station with the updated backend and detector. Choose **Phantom 4** in **Setup → Camera**. Check that camera pitch updates as the gimbal moves. Choose the feed's horizontal field of view, aspect ratio and the elevation of the observed surface relative to takeoff. Settings apply for this browser session. The initial 81° horizontal angle is an approximation for an uncropped camera image. Verify against recognizable landmarks before relying on the display.

Turn on **Fire detection** on the mission dashboard. In **Map → Fire watch**, select a detection to locate it. The detector classifies the strongest fire crop per frame. Other boxes can have their own confidence but no independent severity. The 3D flames are map symbols. They do not measure fire size, spread or perimeter.

The station pairs the detector's frame time with nearby GPS and gimbal samples. It projects the bottom centre of each visible fire box onto a horizontal plane. Terrain, elevated sources, obscured flame bases, camera framing, bank, movement and video delay can cause large errors. The confidence percentage describes fire recognition, not location accuracy. Stale frames, missing angles, near-horizontal rays, retained boxes and boxes cut off at the bottom are excluded. A clear frame only describes the current camera view.

The field launcher serves `frontend/dist` locally. Keep the entire folder together, including `manila.pmtiles`. The local server must support byte ranges. The default Offline mode reads the archive on this computer. Online mode uses [OpenFreeMap Liberty](https://openfreemap.org/quick_start/) and can fall back to the local extract. Both modes use the same local geometry to assign streets.

## Checking a deployment

1. Open Map and tap a named road. The popup should show the street name and coordinates. A popup never creates a report.
2. In Setup → Calibration, choose Floating and Water. Check the depth against a known pool measurement. Changes to calibration apply to new street observations. The history of a moving float can reflect several different depths.
3. Check that the node has a current GPS fix with four or more satellites. Drift needs four consistent fixes spanning at least 20 seconds, with 12 m of net movement in the last minute. A stationary or tethered pool test may show no arrow. Wind and GPS errors can affect drift.
4. Blue marks indicate a possible flood near a sampled position. The app needs two readings at or above the first flood threshold (about 1.64 ft), 3–25 seconds apart and within 30 m of one another on the same named street. It checks for a road within 10 m and rejects close competing names, mapped water bodies and nearby mapped waterways or crossings. Missing map features and inaccurate positions can still produce wrong matches.

The map uses the current session's most recent five minutes of samples. A low reading can clear a nearby section. Missing depth alone cannot clear it. A blank street means insufficient evidence. Raw readings remain in History when saved by the station.

## Refreshing the offline data

The bundled [Protomaps](https://docs.protomaps.com/basemaps/downloads) extract uses the 2026-12-13 build, zooms 0–15, and longitude/latitude bounds 120.89,14.35,121.16,14.82. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The archive SHA-256 is `A9BED0C4D717B8A56CD4882C0B73287CF4EC3724325C10C3AC6575E067B6121D`.

Use the PMTiles CLI to extract the same bounds from a newer compatible Protomaps build. Check the roads and water layers before replacing `frontend/public/manila.pmtiles`. Update the date in MapPage and the checksum here. If changing the region, update the bounds in streetMap.js, the initial site and the archive test coordinates. Run `npm test` and `npm run build` from the frontend directory. Reload the field dashboard.
