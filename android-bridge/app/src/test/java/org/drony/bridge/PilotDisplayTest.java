package org.drony.bridge;

import org.junit.Test;
import static org.junit.Assert.assertArrayEquals;

public class PilotDisplayTest {
    @Test public void fitsDecodedFrameInsideViewport() {
        assertArrayEquals(new int[] {640, 480}, PilotDisplay.fitInside(1280, 480, 640, 480));
        assertArrayEquals(new int[] {800, 450}, PilotDisplay.fitInside(800, 600, 1920, 1080));
        assertArrayEquals(new int[] {360, 203}, PilotDisplay.fitInside(360, 800, 1280, 720));
        assertArrayEquals(new int[] {1280, 720}, PilotDisplay.fitInside(1280, 720, 1920, 1080));
    }

    @Test public void providesSurfaceBeforeDecoderKnowsDimensions() {
        assertArrayEquals(new int[] {800, 480}, PilotDisplay.fitInside(800, 480, 0, 0));
    }
}
