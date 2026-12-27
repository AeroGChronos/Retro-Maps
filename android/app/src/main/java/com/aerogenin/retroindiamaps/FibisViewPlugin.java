package com.aerogenin.retroindiamaps;

import android.content.Intent;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** v22: opens an original FIBIwiki article in the separate FibisArticleActivity (only from the app's own page). */
@CapacitorPlugin(name = "FibisView")
public class FibisViewPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (!FibisArticleActivity.isFibisUrl(url)) { call.reject("refused: not a FIBIS page"); return; }
        String title = call.getString("title", "");
        try {
            Intent i = new Intent(getActivity(), FibisArticleActivity.class);
            i.putExtra(FibisArticleActivity.EXTRA_URL, url);
            i.putExtra(FibisArticleActivity.EXTRA_TITLE, title == null ? "" : title);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Throwable t) {
            call.reject("could not open the FIBIwiki article");
        }
    }
}
