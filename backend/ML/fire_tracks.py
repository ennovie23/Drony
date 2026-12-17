"""Short image-space tracks. No additional model or persistent identities."""
from stabilizer import PresenceVote, SeverityVote
from temporal_behavior import TemporalGrowthClassifier


def overlap(a, b):
    x, y, r, s = a
    u, v, w, h = b
    common = max(0, min(r, w) - max(x, u)) * max(0, min(s, h) - max(y, v))
    return common / max(1, (r-x)*(s-y) + (w-u)*(h-v) - common)


class Track:
    def __init__(self, settings, number):
        self.number = number
        self.vote = PresenceVote(settings.vote_k, settings.vote_n)
        self.severity = SeverityVote(settings.severity_window)
        self.rating = (None, None)
        self.rated_at = None
        self.growth = TemporalGrowthClassifier(window_size=15)

    def update(self, detection):
        self.current = detection is not None
        self.confirmed = self.vote.update(self.current)
        if self.current:
            self.last = detection
            self.behavior = self.growth.update_and_evaluate(
                [{"class": "fire", "box": detection["box"]}])["fire_behavior"]
        if not self.confirmed:
            self.severity.reset()
            self.rated_at = None
            self.rating = (None, None)


class FireTracks:
    def __init__(self, settings):
        self.settings = settings
        self.tracks = []
        self.next_id = 0

    def update(self, detections):
        unmatched = self.tracks.copy()
        for d in sorted(detections, key=lambda d: -d["conf"]):
            def score(track):
                return overlap(track.last["box"], d["box"])
            match = max(unmatched, key=score, default=None)
            if match and score(match) >= .2:
                unmatched.remove(match)
            else:
                self.next_id += 1
                match = Track(self.settings, self.next_id)
                self.tracks.append(match)
            match.update(d)
        for track in unmatched:
            track.update(None)
        self.tracks = [t for t in self.tracks if any(t.vote.history)]
        return sorted((t for t in self.tracks if t.confirmed),
                      key=lambda t: (t.current, t.last["conf"]), reverse=True)
