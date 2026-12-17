package org.drony.bridge;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.SurfaceTexture;
import android.hardware.usb.UsbManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.TextureView;
import android.view.View;
import android.widget.ScrollView;
import android.widget.Toast;
import java.util.Locale;
import dji.common.flightcontroller.FlightControllerState;
import dji.common.util.CommonCallbacks;
import dji.sdk.flightcontroller.FlightController;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import dji.common.product.Model;
import dji.sdk.base.BaseProduct;
import dji.sdk.camera.VideoFeeder;
import dji.sdk.codec.DJICodecManager;
import dji.sdk.products.Aircraft;
import dji.sdk.sdkmanager.DJISDKManager;
import dji.sdk.sdkmanager.LiveStreamManager;

public final class BridgeActivity extends Activity implements TextureView.SurfaceTextureListener {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AircraftState state = new AircraftState();
    private final ScheduledExecutorService network = Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService video = Executors.newSingleThreadScheduledExecutor();
    private TextureView preview;
    private PilotDisplay display;
    private TextView details;
    private AlertDialog settings;
    private long displayedAt, decoderOpenedAt;
    private long lastCapturedAt;
    private int telemetryFailures;
    private final HomeRequest homeRequest = new HomeRequest();
    private Aircraft boundAircraft;
    private Button publish;
    private DJICodecManager decoder;
    private VideoFeeder.VideoFeed feed;
    private volatile boolean foreground;
    private volatile boolean enabled, aircraftConnected;
    private volatile Station station;
    private volatile long frameAt, receiverAt, receiptAt;
    private volatile String delivery = "Idle", media = "Idle";
    private String profileError = "";
    private long startedAt, nextAttempt;
    private boolean publisherStarted;
    private Station uploadingTo, publishingTo;
    private String publishingAddress;
    private long nextDiscovery;
    private volatile String addressHint;

    private final VideoFeeder.VideoDataListener input = (bytes, size) -> {
        synchronized (this) {
            if (decoder != null && size > 0) {
                decoder.sendDataToDecoder(bytes, size);
                frameAt = SystemClock.elapsedRealtime();
            }
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams window = getWindow().getAttributes();
            window.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(window);
        }
        display = new PilotDisplay(this, v -> showSettings(), v -> confirmHome());
        preview = display.preview;
        preview.setSurfaceTextureListener(this);
        setContentView(display);
        immersive();
        addressHint = getPreferences(0).getString("addressHint", null);
        String profile = getPreferences(0).getString("profile", null);
        if (profile != null) loadProfile(profile);
        refreshButton();
        forwardUsb(getIntent());
        String[] permissions = {Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.READ_PHONE_STATE};
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(permissions, 2);
        else registration().register();
        network.scheduleWithFixedDelay(this::sendTelemetry, 0, 200, TimeUnit.MILLISECONDS);
        video.scheduleWithFixedDelay(this::updatePublisher, 0, 40, TimeUnit.MILLISECONDS);
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN |
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }

    private void showSettings() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        details = new TextView(this);
        details.setPadding(24, 12, 24, 12);
        layout.addView(details);
        publish = new Button(this);
        publish.setOnClickListener(v -> {
            enabled = !enabled;
            receiptAt = receiverAt = 0;
            delivery = "Waiting";
            if (enabled) registration().register();
            refreshButton();
        });
        layout.addView(publish);
        Button register = new Button(this);
        register.setText("DJI app key");
        register.setOnClickListener(v -> { settings.dismiss(); editAppKey(); });
        layout.addView(register);
        Button pair = new Button(this);
        pair.setText("Import station pairing file");
        pair.setOnClickListener(v -> { settings.dismiss(); startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 1); });
        layout.addView(pair);
        Button address = new Button(this);
        address.setText("Station address hint");
        address.setEnabled(station != null);
        address.setOnClickListener(v -> {
            android.widget.EditText field = new android.widget.EditText(this);
            field.setSingleLine();
            field.setHint("PC Wi-Fi IPv4 address");
            field.setText(addressHint);
            new AlertDialog.Builder(this).setTitle("Address if discovery is blocked").setView(field)
                    .setNegativeButton("Back", null).setPositiveButton("Save", (dialog, which) -> {
                        String value = field.getText().toString().trim();
                        if (!value.isEmpty() && !android.util.Patterns.IP_ADDRESS.matcher(value).matches()) {
                            notifyPilot("Enter a valid IP address"); return;
                        }
                        addressHint = value.isEmpty() ? null : value;
                        getPreferences(0).edit().putString("addressHint", addressHint).apply();
                    }).show();
        });
        layout.addView(address);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(layout);
        settings = new AlertDialog.Builder(this).setTitle("Bridge settings").setView(scroll)
                .setPositiveButton("Back to FPV", null).create();
        settings.setOnDismissListener(dialog -> { settings = null; details = null; publish = null; });
        updateDetails();
        refreshButton();
        settings.show();
    }

    private void updateDetails() {
        if (details == null) return;
        details.setText(registration().status + "\n" +
                (station == null ? "Station unpaired" : station.verifiedHost == null ? "Searching for paired station…" : "Station verified: " + station.verifiedHost + " (" + station.discoveredBy + ")") + "\n" +
                (enabled ? "Video: " + media + " · Telemetry: " + delivery : "Publishing stopped") +
                (profileError.isEmpty() ? "" : "\n" + profileError) +
                "\nTap the video to hide or restore the instruments. Fly with the controller sticks. Use the gimbal wheel to tilt the camera.");
    }

    private void confirmHome() {
        boolean cancel = state.homeController(true) != null;
        FlightController target = state.homeController(cancel);
        if (target == null || homeRequest.pending()) return;
        int confirmation = homeRequest.generation();
        String action = cancel ? "Cancel return home" : "Return home";
        new AlertDialog.Builder(this).setTitle(action + "?")
                .setMessage(cancel ? "Interrupt the current return and resume pilot control?" :
                        "Start the aircraft’s return-home procedure for its recorded home point?")
                .setNegativeButton("Back", null).setPositiveButton(action, (dialog, which) -> {
                    BaseProduct current = DJISDKManager.getInstance().getProduct();
                    if (!foreground || current == null || current != boundAircraft || !current.isConnected() ||
                            target != state.homeController(cancel) ||
                            !homeRequest.begin(confirmation, SystemClock.elapsedRealtime())) {
                        notifyPilot("Flight state changed. Command withheld.");
                        return;
                    }
                    display.home.setEnabled(false);
                    CommonCallbacks.CompletionCallback callback = error -> main.post(() -> {
                        if (!foreground || !homeRequest.finish(confirmation)) return;
                        notifyPilot(error == null ? action + " command accepted" : error.getDescription());
                    });
                    if (cancel) target.cancelGoHome(callback);
                    else target.startGoHome(callback);
                }).show();
    }

    private void notifyPilot(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private DjiRegistration registration() {
        return ((BridgeApp)getApplication()).registration;
    }

    private void editAppKey() {
        android.widget.EditText key = new android.widget.EditText(this);
        key.setSingleLine();
        key.setInputType(android.text.InputType.TYPE_CLASS_TEXT |
                android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        new android.app.AlertDialog.Builder(this).setTitle("DJI Android app key")
                .setMessage("Use the key registered to org.drony.bridge.")
                .setView(key).setNegativeButton("Cancel", null)
                .setPositiveButton("Register", (dialog, which) -> {
                    String value = key.getText().toString().trim();
                    if (value.isEmpty()) return;
                    getSharedPreferences("registration", MODE_PRIVATE).edit().putString("key", value).apply();
                    DjiRegistration app = registration();
                    if (app.ready) android.widget.Toast.makeText(this,
                            "Restart the app to register the new key", android.widget.Toast.LENGTH_LONG).show();
                    else app.register();
                }).show();
    }

    private void refreshButton() {
        if (publish == null) return;
        publish.setEnabled(station != null);
        publish.setText(enabled ? "Stop publishing" : "Start publishing");
    }

    private boolean loadProfile(String profile) {
        try {
            station = new Station(this, profile);
            profileError = "";
            return true;
        } catch (Exception ex) {
            profileError = "Invalid pairing file: " + ex.getClass().getSimpleName();
            return false;
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != 1 || result != RESULT_OK || data == null) return;
        try (InputStream stream = getContentResolver().openInputStream(data.getData())) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] chunk = new byte[2048];
            int count;
            while ((count = stream.read(chunk)) != -1) {
                if (bytes.size() + count > 16384) throw new IllegalArgumentException("Profile too large");
                bytes.write(chunk, 0, count);
            }
            String profile = bytes.toString("UTF-8");
            if (loadProfile(profile)) getPreferences(0).edit().putString("profile", profile).apply();
        } catch (Exception ex) { profileError = "Could not read pairing file"; }
        refreshButton();
        notifyPilot(profileError.isEmpty() ? "Station paired" : profileError);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 2) registration().register();
    }
    private void forwardUsb(Intent intent) {
        if (intent != null && UsbManager.ACTION_USB_ACCESSORY_ATTACHED.equals(intent.getAction()))
            sendBroadcast(new Intent(DJISDKManager.USB_ACCESSORY_ATTACHED).setPackage(getPackageName()));
    }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); forwardUsb(intent); }

    private final Runnable update = new Runnable() {
        @Override public void run() {
            if (!foreground) return;
            DjiRegistration app = registration();
            BaseProduct product = app.ready ? DJISDKManager.getInstance().getProduct() : null;
            Aircraft aircraft = product instanceof Aircraft && product.isConnected() &&
                    product.getModel() == Model.PHANTOM_4 ? (Aircraft)product : null;
            if (boundAircraft != aircraft) {
                bindFeed(null);
                closeDecoder();
                homeRequest.invalidate();
                receiptAt = receiverAt = 0;
                delivery = "Waiting";
                boundAircraft = aircraft;
            }
            aircraftConnected = aircraft != null;
            state.bind(aircraft);
            VideoFeeder feeder = aircraft == null ? null : VideoFeeder.getInstance();
            if (aircraft != null && decoder == null && preview.isAvailable())
                openDecoder(preview.getSurfaceTexture(), preview.getWidth(), preview.getHeight());
            bindFeed(feeder == null ? null : feeder.getPrimaryVideoFeed());
            if (aircraft == null) closeDecoder();
            long now = SystemClock.elapsedRealtime();
            boolean sized = false;
            if (decoder != null) {
                Integer w = decoder.getVideoWidth(), h = decoder.getVideoHeight();
                sized = w != null && h != null && w > 0 && h > 0;
                if (sized) display.videoSize(w, h);
                if (frameAt > 0 && now - frameAt < 1000 && now - Math.max(decoderOpenedAt, displayedAt) > 5000)
                    closeDecoder(); // Encoded bytes are arriving but the preview has stopped rendering.
            }
            boolean fresh = sized && displayedAt > 0 && now - displayedAt < 2000;
            String link = aircraftConnected ? "Phantom 4 connected" :
                    product != null && product.isConnected() ? "Unsupported aircraft" : "Aircraft disconnected";
            FlightControllerState f = state.freshFlight(now);
            String mode = "";
            if (aircraftConnected) mode = f == null || f.getFlightMode() == null ? " · Awaiting flight state" :
                    " · " + f.getFlightMode().name().replace('_', ' ');
            String waiting = !app.ready ? app.status : !aircraftConnected ?
                    (product != null && product.isConnected() ? "This app supports the original Phantom 4" :
                            "Connect the Phantom 4 controller via USB") :
                    displayedAt == 0 ? "Waiting for camera" : "Camera feed interrupted";
            display.status(link + mode, fresh ? null : waiting);
            Integer battery = state.freshBattery(now);
            int gps = AircraftState.gpsLevel(f);
            display.readings(battery == null ? "—" : battery + "%",
                    measure(f == null || f.getAircraftLocation() == null ? null : f.getAircraftLocation().getAltitude(), "m"),
                    measure(AircraftState.distanceHome(f), "m"), gps < 0 ? "—" : gps + "/5",
                    measure(f == null ? null : Math.hypot(f.getVelocityX(), f.getVelocityY()), "m/s"));
            if (homeRequest.timedOut(now)) {
                notifyPilot("No command acknowledgement. Check the flight mode.");
            }
            boolean cancel = state.homeController(true) != null;
            display.home.setVisibility(cancel || state.homeController(false) != null ? View.VISIBLE : View.GONE);
            display.home.setEnabled(!homeRequest.pending());
            display.home.setText(cancel ? "Cancel return" : "Return home");
            updateDetails();
            main.postDelayed(this, 500);
        }
    };

    private static String measure(Number value, String unit) {
        if (value == null || Double.isNaN(value.doubleValue()) || Double.isInfinite(value.doubleValue())) return "—";
        return String.format(Locale.getDefault(), "%.1f %s", value.doubleValue(), unit);
    }

    private void bindFeed(VideoFeeder.VideoFeed next) {
        if (next == feed) return;
        if (feed != null) feed.removeVideoDataListener(input);
        frameAt = 0;
        feed = next;
        if (feed != null) feed.addVideoDataListener(input);
    }

    private void sendTelemetry() {
        Station target = station;
        if (!foreground || target == null) return;
        long now = SystemClock.elapsedRealtime();
        try {
            if (target.verifiedHost == null || !enabled || !aircraftConnected) {
                if (now < nextDiscovery) return;
                nextDiscovery = now + 4000;
                String hint = addressHint;
                target.locate(hint == null ? target.host : hint);
            }
            if (!enabled || !aircraftConnected || target != station) return;
            boolean receiving = target.send(state.snapshot(), target.verifiedHost);
            if (!enabled || !aircraftConnected || station != target) return;
            telemetryFailures = 0;
            receiptAt = SystemClock.elapsedRealtime();
            if (receiving) receiverAt = receiptAt;
            delivery = "Received";
        } catch (Exception ex) {
            if (++telemetryFailures >= 3) target.verifiedHost = null;
            delivery = "Retrying (" + ex.getClass().getSimpleName() + ")";
        }
    }

    private void stopVideo() {
        if (uploadingTo != null) {
            uploadingTo.closeUpload();
            uploadingTo = null;
        }
        if (publisherStarted) {
            DJISDKManager.getInstance().getLiveStreamManager().stopStream();
            publisherStarted = false;
        }
        media = "Idle";
    }

    // Copy only a newly rendered camera texture, before HUD composition. Limit the
    // readback size and keep compression and HTTPS off the pilot's UI thread.
    private void sendPreview(Station target, String address) throws Exception {
        java.util.concurrent.FutureTask<android.graphics.Bitmap> capture = new java.util.concurrent.FutureTask<>(() -> {
            if (!foreground || !enabled || station != target || !preview.isAvailable() ||
                    decoder == null || displayedAt == 0 || displayedAt == lastCapturedAt ||
                    SystemClock.elapsedRealtime() - displayedAt > 1200) return null;
            Integer w = decoder.getVideoWidth(), h = decoder.getVideoHeight();
            if (w == null || h == null || w <= 0 || h <= 0) return null;
            double scale = Math.min(1.0, 640.0 / Math.max(w, h));
            lastCapturedAt = displayedAt;
            return preview.getBitmap(Math.max(1, (int)Math.round(w * scale)), Math.max(1, (int)Math.round(h * scale)));
        });
        main.post(capture);
        android.graphics.Bitmap frame;
        try { frame = capture.get(900, TimeUnit.MILLISECONDS); }
        finally { main.removeCallbacks(capture); }
        if (frame == null) { media = "Waiting for camera frame"; return; }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try {
            if (!frame.compress(android.graphics.Bitmap.CompressFormat.JPEG, 75, bytes)) return;
        } finally { frame.recycle(); }
        if (!foreground || !enabled || !aircraftConnected || station != target || !address.equals(target.verifiedHost)) return;
        if (target.acceptsStream) {
            if (uploadingTo != null && uploadingTo != target) uploadingTo.closeUpload();
            uploadingTo = target;
            target.streamFrame(bytes.toByteArray(), address);
            media = receiverAt > 0 && SystemClock.elapsedRealtime() - receiverAt < 3000 ?
                    "Preview received" : "Sending preview";
        } else {
            target.sendPreview(bytes.toByteArray(), address);
            media = "Preview received";
        }
    }

    private void updatePublisher() {
        try {
            long now = SystemClock.elapsedRealtime();
            Station target = station;
            String address = target == null ? null : target.verifiedHost;
            if (!enabled || !aircraftConnected || address == null || frameAt == 0 || now - frameAt > 3000) {
                stopVideo();
                return;
            }
            if (target.acceptsPreview) {
                if (publisherStarted) stopVideo();
                sendPreview(target, address);
                return;
            }
            if (receiptAt == 0 || now - receiptAt > 3000) { stopVideo(); return; }
            LiveStreamManager manager = DJISDKManager.getInstance().getLiveStreamManager();
            if (manager == null) { media = "Waiting for SDK publisher"; return; }
            boolean receiving = receiverAt >= startedAt && receiverAt > 0 && now - receiverAt < 3000;
            if (publisherStarted && (!manager.isStreaming() || publishingTo != target || !address.equals(publishingAddress) ||
                    (now - startedAt > 10000 && now - receiptAt < 3000 && !receiving))) stopVideo();
            if (publisherStarted) {
                media = receiving ? "Received" : "Waiting for receiver";
                return;
            }
            if (now < nextAttempt) return;
            nextAttempt = now + 3000;
            manager.setVideoSource(LiveStreamManager.LiveStreamVideoSource.Primary);
            manager.setAudioStreamingEnabled(false);
            manager.setLiveUrl(target.videoUrl(address));
            int code = manager.startStream();
            publisherStarted = code == 0;
            if (publisherStarted) {
                manager.setStartTime();
                startedAt = now;
                publishingTo = target;
                publishingAddress = address;
            }
            media = publisherStarted ? "Waiting for receiver" : "DJI publisher error " + code;
        } catch (Exception ex) { media = "Video retry (" + ex.getClass().getSimpleName() + ")"; }
    }

    @Override protected void onStart() { super.onStart(); foreground = true; main.post(update); }
    @Override protected void onStop() {
        foreground = false;
        boundAircraft = null;
        homeRequest.invalidate();
        enabled = false;
        aircraftConnected = false;
        main.removeCallbacks(update);
        bindFeed(null);
        state.bind(null);
        closeDecoder();
        refreshButton();
        video.execute(this::stopVideo);
        super.onStop();
    }
    @Override protected void onDestroy() {
        network.shutdownNow();
        video.shutdown();
        super.onDestroy();
    }

    private synchronized void openDecoder(SurfaceTexture surface, int width, int height) {
        if (decoder == null && surface != null && width > 0 && height > 0) {
            decoderOpenedAt = SystemClock.elapsedRealtime();
            decoder = new DJICodecManager(this, surface, width, height);
        }
    }
    private synchronized void closeDecoder() {
        displayedAt = frameAt = 0;
        if (decoder != null) { display.videoSize(0, 0); decoder.cleanSurface(); decoder.destroyCodec(); decoder = null; }
    }
    @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
        if (aircraftConnected) openDecoder(surface, width, height);
    }
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
        closeDecoder();
        return true;
    }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
        if (decoder != null) decoder.onSurfaceSizeChanged(width, height, 0);
    }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) {
        if (decoder != null && frameAt > 0) displayedAt = SystemClock.elapsedRealtime();
    }
}
