package org.drony.bridge;

import org.junit.Test;
import static org.junit.Assert.*;

public class HomeRequestTest {
    @Test public void requiresNewConfirmationAfterDisconnectOrLeavingActivity() {
        HomeRequest request = new HomeRequest();
        int confirmation = request.generation();
        request.invalidate();
        assertFalse(request.begin(confirmation, 0));
    }

    @Test public void blocksDuplicateRequestsAndLateCallbacks() {
        HomeRequest request = new HomeRequest();
        int first = request.generation();
        assertTrue(request.begin(first, 0));
        assertFalse(request.begin(first, 1));
        assertFalse(request.timedOut(9999));
        assertTrue(request.timedOut(10000));
        assertFalse(request.pending());
        assertFalse(request.begin(first, 10001));
        int next = request.generation();
        assertTrue(request.begin(next, 10002));
        assertFalse(request.finish(first));
        assertTrue(request.pending());
        assertTrue(request.finish(next));
        assertFalse(request.finish(next));
    }
}
