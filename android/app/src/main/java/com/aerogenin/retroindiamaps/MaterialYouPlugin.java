package com.aerogenin.retroindiamaps;

import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lightweight Android 12+ (API 31+) Material You Monet color-token reader.
 * Reads system_accent1/2/3 and system_neutral1/2 tokens with zero external dependencies.
 * On Android < 12, returns { supported: false, isDark } so the web UI uses its clean fallback.
 */
@CapacitorPlugin(name = "MaterialYou")
public class MaterialYouPlugin extends Plugin {

    private static String toHex(int color) {
        return String.format("#%06X", (0xFFFFFF & color));
    }

    @PluginMethod
    public void getColors(PluginCall call) {
      try {
        Context ctx = getContext();
        int uiMode = ctx.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isDark = (uiMode == Configuration.UI_MODE_NIGHT_YES);

        JSObject ret = new JSObject();
        ret.put("isDark", isDark);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            ret.put("supported", false);
            call.resolve(ret);
            return;
        }

        JSObject tokens = new JSObject();
        try {
            tokens.put("accent1_100", toHex(ctx.getColor(android.R.color.system_accent1_100)));
            tokens.put("accent1_300", toHex(ctx.getColor(android.R.color.system_accent1_300)));
            tokens.put("accent1_500", toHex(ctx.getColor(android.R.color.system_accent1_500)));
            tokens.put("accent1_600", toHex(ctx.getColor(android.R.color.system_accent1_600)));
            tokens.put("accent1_700", toHex(ctx.getColor(android.R.color.system_accent1_700)));
            tokens.put("accent1_900", toHex(ctx.getColor(android.R.color.system_accent1_900)));

            tokens.put("accent2_300", toHex(ctx.getColor(android.R.color.system_accent2_300)));
            tokens.put("accent2_600", toHex(ctx.getColor(android.R.color.system_accent2_600)));

            tokens.put("accent3_300", toHex(ctx.getColor(android.R.color.system_accent3_300)));
            tokens.put("accent3_600", toHex(ctx.getColor(android.R.color.system_accent3_600)));

            tokens.put("neutral1_10", toHex(ctx.getColor(android.R.color.system_neutral1_10)));
            tokens.put("neutral1_50", toHex(ctx.getColor(android.R.color.system_neutral1_50)));
            tokens.put("neutral1_800", toHex(ctx.getColor(android.R.color.system_neutral1_800)));
            tokens.put("neutral1_900", toHex(ctx.getColor(android.R.color.system_neutral1_900)));

            tokens.put("neutral2_100", toHex(ctx.getColor(android.R.color.system_neutral2_100)));
            tokens.put("neutral2_200", toHex(ctx.getColor(android.R.color.system_neutral2_200)));
            tokens.put("neutral2_300", toHex(ctx.getColor(android.R.color.system_neutral2_300)));
            tokens.put("neutral2_600", toHex(ctx.getColor(android.R.color.system_neutral2_600)));
            tokens.put("neutral2_700", toHex(ctx.getColor(android.R.color.system_neutral2_700)));
            tokens.put("neutral2_800", toHex(ctx.getColor(android.R.color.system_neutral2_800)));

            ret.put("supported", true);
            ret.put("tokens", tokens);
        } catch (Exception e) {
            ret.put("supported", false);
        }
        call.resolve(ret);
      } catch (Throwable t) {
        JSObject fallback = new JSObject();
        fallback.put("supported", false);
        call.resolve(fallback);
      }
    }
}
