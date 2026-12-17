package org.drony.bridge;

import android.app.Application;
import static android.content.Context.MODE_PRIVATE;
import dji.common.error.DJIError;
import dji.common.error.DJISDKError;
import dji.sdk.base.BaseComponent;
import dji.sdk.base.BaseProduct;
import dji.sdk.sdkmanager.DJISDKInitEvent;
import dji.sdk.sdkmanager.DJISDKManager;

final class DjiRegistration {
    private final Application application;
    volatile String status = "Waiting for registration";
    volatile boolean ready;
    private boolean registering;

    DjiRegistration(Application application) {
        this.application = application;
    }

    synchronized void register() {
        if (ready || registering) return;
        String entered = application.getSharedPreferences("registration", MODE_PRIVATE).getString("key", "");
        if (!entered.isEmpty()) {
            DJISDKManager.setAppKey(entered);
        } else {
            try {
                android.os.Bundle meta = application.getPackageManager().getApplicationInfo(application.getPackageName(),
                        android.content.pm.PackageManager.GET_META_DATA).metaData;
                if (meta == null || meta.getString("com.dji.sdk.API_KEY", "").trim().isEmpty()) {
                    status = "Enter your DJI Android app key";
                    return;
                }
            } catch (android.content.pm.PackageManager.NameNotFoundException ex) {
                status = "Cannot read DJI app key";
                return;
            }
        }
        registering = true;
        status = "Registering DJI SDK…";
        DJISDKManager.getInstance().registerApp(application, new DJISDKManager.SDKManagerCallback() {
            @Override public void onRegister(DJIError error) {
                synchronized (DjiRegistration.this) {
                    ready = error == DJISDKError.REGISTRATION_SUCCESS;
                    registering = false;
                }
                status = ready ? "DJI SDK registered" : "DJI registration: " + (error == null ? "Unknown error" : error.getDescription());
                if (ready) DJISDKManager.getInstance().startConnectionToProduct();
            }
            @Override public void onProductConnect(BaseProduct product) {}
            @Override public void onProductChanged(BaseProduct product) {}
            @Override public void onProductDisconnect() {}
            @Override public void onComponentChange(BaseProduct.ComponentKey key, BaseComponent old, BaseComponent next) {}
            @Override public void onInitProcess(DJISDKInitEvent event, int progress) {}
            @Override public void onDatabaseDownloadProgress(long current, long total) {}
        });
    }
}
