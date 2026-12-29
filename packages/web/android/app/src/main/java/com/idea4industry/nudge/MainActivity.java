package com.idea4industry.nudge;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(PushToTalkPlugin.class);
        super.onCreate(state);
    }
}
