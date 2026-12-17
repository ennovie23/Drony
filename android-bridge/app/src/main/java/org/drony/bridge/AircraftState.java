package org.drony.bridge;

import android.location.Location;
import android.os.SystemClock;
import dji.common.flightcontroller.FlightMode;
import dji.common.model.LocationCoordinate2D;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.UUID;
import dji.common.flightcontroller.FlightControllerState;
import dji.sdk.battery.Battery;
import dji.sdk.flightcontroller.FlightController;
import dji.sdk.gimbal.Gimbal;
import dji.common.gimbal.Attitude;
import dji.sdk.products.Aircraft;

final class AircraftState {
    private FlightController controller;
    private Battery battery;
    private Gimbal gimbal;
    private Attitude camera;
    private long cameraAt;
    private FlightControllerState flight;
    private Integer percent;
    private long flightAt, batteryAt, sequence;
    private final String session = UUID.randomUUID().toString();

    synchronized void bind(Aircraft aircraft) {
        FlightController next = aircraft == null ? null : aircraft.getFlightController();
        Battery pack = aircraft == null ? null : aircraft.getBattery();
        Gimbal mount = aircraft == null ? null : aircraft.getGimbal();
        if (gimbal != mount) {
            if (gimbal != null) gimbal.setStateCallback(null);
            gimbal = mount;
            camera = null;
            if (mount != null) mount.setStateCallback(state -> {
                synchronized (this) {
                    if (gimbal != mount) return;
                    camera = state.getAttitudeInDegrees();
                    cameraAt = SystemClock.elapsedRealtime();
                }
            });
        }
        if (controller != next) {
            if (controller != null) controller.setStateCallback(null);
            controller = next;
            flight = null;
            if (next != null) next.setStateCallback(state -> {
                synchronized (this) {
                    if (controller != next) return;
                    flight = state;
                    flightAt = SystemClock.elapsedRealtime();
                }
            });
        }
        if (battery != pack) {
            if (battery != null) battery.setStateCallback(null);
            battery = pack;
            percent = null;
            if (pack != null) pack.setStateCallback(state -> {
                synchronized (this) {
                    if (battery != pack) return;
                    percent = state.getChargeRemainingInPercent();
                    batteryAt = SystemClock.elapsedRealtime();
                }
            });
        }
    }

    private static void number(JSONObject out, String key, double value) throws JSONException {
        if (!Double.isNaN(value) && !Double.isInfinite(value)) out.put(key, value);
    }

    synchronized Integer freshBattery(long now) {
        return percent != null && percent >= 0 && percent <= 100 && now - batteryAt < 3000 ? percent : null;
    }

    synchronized FlightControllerState freshFlight(long now) {
        return flight != null && now - flightAt < 3000 ? flight : null;
    }

    static int gpsLevel(FlightControllerState f) {
        if (f == null || f.getGPSSignalLevel() == null) return -1;
        int level = f.getGPSSignalLevel().value();
        return level <= 5 ? level : -1;
    }

    static boolean hasPosition(FlightControllerState f) {
        return gpsLevel(f) >= 2 && f.getAircraftLocation() != null &&
                LocationCoordinate2D.isValid(f.getAircraftLocation().getLatitude(), f.getAircraftLocation().getLongitude());
    }

    static Float distanceHome(FlightControllerState f) {
        if (!hasPosition(f) || !f.isHomeLocationSet() || f.getHomeLocation() == null ||
                !f.getHomeLocation().isValid()) return null;
        float[] result = new float[1];
        Location.distanceBetween(f.getAircraftLocation().getLatitude(), f.getAircraftLocation().getLongitude(),
                f.getHomeLocation().getLatitude(), f.getHomeLocation().getLongitude(), result);
        return result[0];
    }

    synchronized FlightController homeController(boolean cancel) {
        FlightControllerState f = freshFlight(SystemClock.elapsedRealtime());
        if (controller == null || !controller.isConnected() || f == null || !f.isFlying()) return null;
        FlightMode mode = f.getFlightMode();
        if (cancel) return mode == FlightMode.GO_HOME ? controller : null;
        boolean manualFlight = mode == FlightMode.GPS_ATTI || mode == FlightMode.ATTI ||
                mode == FlightMode.GPS_SPORT || mode == FlightMode.GPS_NOVICE;
        return manualFlight && distanceHome(f) != null ? controller : null;
    }

    synchronized JSONObject snapshot() throws JSONException {
        long now = SystemClock.elapsedRealtime();
        JSONObject packet = new JSONObject().put("version", 1).put("session", session)
                .put("seq", ++sequence).put("model", "PHANTOM_4");
        if (freshBattery(now) != null)
            packet.put("battery", new JSONObject().put("ageMs", now - batteryAt).put("percent", percent));
        if (freshFlight(now) == null) return packet;
        JSONObject f = new JSONObject().put("ageMs", now - flightAt)
                .put("mode", flight.getFlightMode() == null ? "UNKNOWN" : flight.getFlightMode().name())
                .put("flying", flight.isFlying()).put("motorsOn", flight.areMotorsOn())
                .put("satellites", flight.getSatelliteCount());
        int level = gpsLevel(flight);
        if (level >= 0) f.put("gpsLevel", level);
        Float distance = distanceHome(flight);
        if (distance != null) number(f, "distanceHomeM", distance);
        if (flight.getAircraftLocation() != null) {
            double lat = flight.getAircraftLocation().getLatitude(), lon = flight.getAircraftLocation().getLongitude();
            number(f, "altitudeM", flight.getAircraftLocation().getAltitude());
            if (hasPosition(flight)) {
                f.put("latitude", lat).put("longitude", lon);
            }
        }
        number(f, "speedMs", Math.hypot(flight.getVelocityX(), flight.getVelocityY()));
        number(f, "climbMs", -flight.getVelocityZ());
        if (flight.getAttitude() != null) number(f, "headingDeg", (flight.getAttitude().yaw + 360) % 360);
        // Keep the camera pose on the same packet as the GPS fix. The SDK
        // reports gimbal attitude in degrees in the earth frame.
        if (camera != null && now - cameraAt < 1500) {
            number(f, "cameraPitchDeg", camera.getPitch());
            number(f, "cameraRollDeg", camera.getRoll());
            number(f, "cameraYawDeg", camera.getYaw());
            f.put("cameraAgeMs", now - cameraAt);
        }
        return packet.put("flight", f);
    }
}
