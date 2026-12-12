package com.fermmanager.dz;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FarmUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
