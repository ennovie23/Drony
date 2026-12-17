package org.drony.bridge;

import android.app.Application;
import android.content.Context;
import com.cySdkyc.clx.Helper;

public final class BridgeApp extends Application {
    DjiRegistration registration;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        // Android loads this class before the DJI loader can provide its SDK callbacks.
        Helper.install(this);
    }

    @Override public void onCreate() {
        super.onCreate();
        registration = new DjiRegistration(this);
    }
}
