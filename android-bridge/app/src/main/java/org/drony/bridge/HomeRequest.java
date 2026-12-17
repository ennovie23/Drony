package org.drony.bridge;

/** Main-thread state for a single confirmed DJI return-home or cancellation request. */
final class HomeRequest {
    private int generation;
    private long sentAt = -1;

    int generation() { return generation; }
    boolean pending() { return sentAt >= 0; }

    void invalidate() {
        generation++;
        sentAt = -1;
    }

    boolean begin(int confirmation, long now) {
        if (pending() || generation != confirmation) return false;
        sentAt = now;
        return true;
    }

    boolean finish(int confirmation) {
        if (!pending() || generation != confirmation) return false;
        invalidate();
        return true;
    }

    boolean timedOut(long now) {
        return pending() && now - sentAt >= 10000 && finish(generation);
    }
}
