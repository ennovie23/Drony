"""One native-resolution region per pass, reusing the main fire model."""
import cv2


def region(frame, detections):
    h, w = frame.shape[:2]
    if max(w, h) < 1000 or min(w, h) < 320:
        return None
    side = min(w, h, max(320, int(max(w, h) * .28)))
    for det in sorted(detections, key=lambda d: -d["conf"]):
        x, y, r, b = map(int, det["box"])
        if det["label"] == "fire":
            if (r-x)*(b-y) > w*h*.01:
                continue
            cx, cy = (x+r)//2, (y+b)//2
        elif det["label"] == "smoke":
            # Look around the plume base. Colour only selects a crop.
            left, top = max(0, x-side//3), max(0, (y+b)//2)
            roi = frame[top:min(h, b+side//2), left:min(w, r+side//3)]
            if not roi.size:
                continue
            hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
            warm = cv2.inRange(hsv, (0, 95, 145), (28, 255, 255))
            density = cv2.boxFilter(warm, cv2.CV_32F, (9, 9), normalize=False)
            _, peak, _, (dx, dy) = cv2.minMaxLoc(density)
            if peak < 255*8:
                continue
            cx, cy = left+dx, top+dy
        else:
            continue
        return max(0, min(cx-side//2, w-side)), max(0, min(cy-side//2, h-side)), side


def duplicate(a, b):
    x, y, r, bot = a
    l, t, u, v = b
    area = min((r-x)*(bot-y), (u-l)*(v-t))
    return max(0, min(r, u)-max(x, l))*max(0, min(bot, v)-max(y, t)) >= area*.4


class DetailPass:
    def __init__(self):
        self.next_at = 0
        self.remaining = 0
        self.crop = None

    def augment(self, frame, detections, detect, now):
        if now >= self.next_at:
            self.crop = region(frame, detections)
            if not self.crop:
                return
            self.next_at = now + 1.5
            self.remaining = 3
        if not self.remaining:
            return
        self.remaining -= 1
        x, y, side = self.crop
        found = False
        for d in detect(frame[y:y+side, x:x+side], 512):
            if d["label"] != "fire" or d["conf"] < .5:
                continue
            l, t, r, b = d["box"]
            if min(l, t, side-r, side-b) < 2:
                continue
            box = [l+x, t+y, r+x, b+y]
            if any(f["label"] == "fire" and duplicate(box, f["box"]) for f in detections):
                continue
            detections.append({**d, "box": box})
            found = True
        if not found:
            self.remaining = 0
