package com.aerogenin.retroindiamaps;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExportPlugin.class);
        registerPlugin(MaterialYouPlugin.class);
        registerPlugin(ModelManagerPlugin.class);
        registerPlugin(LlmPlugin.class);
        registerPlugin(OcrPlugin.class);
        registerPlugin(LookupPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
