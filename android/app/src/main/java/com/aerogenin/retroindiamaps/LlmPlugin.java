package com.aerogenin.retroindiamaps;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Main-process Capacitor bridge to isolated LlmService (android:process=":llm").
 */
@CapacitorPlugin(name = "LlmWorker")
public class LlmPlugin extends Plugin {

    private Messenger service;
    private boolean bound = false;

    private final ServiceConnection conn = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = new Messenger(binder);
            bound = true;
        }
        @Override
        public void onServiceDisconnected(ComponentName name) {
            service = null;
            bound = false;
        }
    };

    @Override
    public void load() {
        try {
            Context ctx = getContext();
            ctx.bindService(new Intent(ctx, LlmService.class), conn, Context.BIND_AUTO_CREATE);
        } catch (Throwable ignored) {
            // Never crash app startup because of the LLM bridge.
        }
    }

    private static String errText(Throwable t) {
        String m = t.getMessage();
        return t.getClass().getSimpleName() + (m != null && !m.isEmpty() ? ": " + m : "");
    }

    @Override
    protected void handleOnDestroy() {
        if (bound) {
            try { getContext().unbindService(conn); } catch (Exception ignored) {}
            bound = false;
        }
    }

    private void sendToService(int what, Bundle data, PluginCall call) {
      try {
        if (!bound || service == null) {
            JSObject o = new JSObject();
            o.put("running", false);
            o.put("mode", "no-llm");
            o.put("message", "LLM service starting...");
            call.resolve(o);
            return;
        }
        Message msg = Message.obtain(null, what);
        if (data != null) msg.setData(data);
        msg.replyTo = new Messenger(new Handler(Looper.getMainLooper()) {
            @Override
            public void handleMessage(Message reply) {
                try {
                    Bundle b = reply.getData();
                    JSObject o = new JSObject();
                    for (String k : b.keySet()) o.put(k, b.get(k));
                    call.resolve(o);
                } catch (Throwable t) {
                    call.reject("LLM reply failed: " + errText(t));
                }
            }
        });
        try {
            service.send(msg);
        } catch (Exception e) {
            call.reject("LLM IPC failed: " + e.getMessage());
        }
      } catch (Throwable t) {
        call.reject("LLM call failed: " + errText(t));
      }
    }

    public void requestUnloadForOcr() {
        if (bound && service != null) {
            try { service.send(Message.obtain(null, LlmService.MSG_UNLOAD)); } catch (Exception ignored) {}
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        sendToService(LlmService.MSG_STATUS, null, call);
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        Bundle b = new Bundle();
        b.putString("tier", call.getString("tier", "1.5b"));
        sendToService(LlmService.MSG_LOAD, b, call);
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        sendToService(LlmService.MSG_UNLOAD, null, call);
    }

    @PluginMethod
    public void chat(PluginCall call) {
        Bundle b = new Bundle();
        b.putString("body", call.getString("body", ""));
        sendToService(LlmService.MSG_CHAT, b, call);
    }
}
