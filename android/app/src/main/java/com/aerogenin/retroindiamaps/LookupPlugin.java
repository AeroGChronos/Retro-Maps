package com.aerogenin.retroindiamaps;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keyless web place lookup for Android (2.0.0-beta, MIT). Mirrors desktop/src/lookup.rs:
 * logical source key + query -> allowlisted HTTPS URL, redirect re-validation, size cap,
 * timeouts, Nominatim rate limit. No Google / ArcGIS API keys. Runs on a background pool.
 */
@CapacitorPlugin(name = "Lookup")
public class LookupPlugin extends Plugin {

    static final String USER_AGENT = "RetroIndiaMaps/2.0.0-beta (Android; https://github.com/AeroGChronos/Retro-Maps)";
    static final int TIMEOUT_MS = 10_000;
    static final int MAX_BYTES = 512 * 1024;
    static final int MAX_REDIRECTS = 3;
    static final long NOMINATIM_MIN_GAP_MS = 1100L;

    private static final Set<String> LOOKUP_HOSTS = new HashSet<>(Arrays.asList(
            "nominatim.openstreetmap.org",
            "en.wikipedia.org",
            "www.wikidata.org",
            "api.duckduckgo.com",
            "wiki.fibis.org"
    ));

    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private static long lastNominatimAt = 0L;

    /** Canonical underscore source key; accepts hyphen variants (wikipedia-search -> wikipedia_search). */
    static String canonicalSource(String s) {
        if (s == null) return "";
        return s.trim().toLowerCase(Locale.ROOT).replace('-', '_');
    }

    static boolean isAllowedUrl(String u) {
        try {
            URL url = new URL(u);
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            if (url.getUserInfo() != null) return false;
            if (url.getPort() != -1 && url.getPort() != 443) return false;
            String host = url.getHost();
            return host != null && LOOKUP_HOSTS.contains(host.toLowerCase(Locale.ROOT));
        } catch (Exception e) {
            return false;
        }
    }

    static String enc(String q) throws IOException {
        return URLEncoder.encode(q, "UTF-8");
    }

    /** Build the allowlisted lookup URL, or throw IllegalArgumentException. Package-visible for tests. */
    static String buildLookupUrl(String source, String query) throws IOException {
        String q = query == null ? "" : query.trim();
        if (q.isEmpty() || q.length() > 300) throw new IllegalArgumentException("lookup query must be 1..300 characters");
        String e = enc(q);
        String url;
        switch (canonicalSource(source)) {
            case "nominatim":
                url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=in%2Cbd%2Cpk%2Cnp%2Cbt%2Cmm%2Clk&q=" + e;
                break;
            case "nominatim_reverse": {
                String[] parts = q.split(",", -1);
                if (parts.length != 2) throw new IllegalArgumentException("nominatim_reverse requires 'lat,lon'");
                double lat, lon;
                try {
                    lat = Double.parseDouble(parts[0].trim());
                    lon = Double.parseDouble(parts[1].trim());
                } catch (NumberFormatException ex) {
                    throw new IllegalArgumentException("invalid lat,lon");
                }
                if (!Double.isFinite(lat) || !Double.isFinite(lon) || lat < -90.0 || lat > 90.0 || lon < -180.0 || lon > 180.0) {
                    throw new IllegalArgumentException("nominatim_reverse coordinates out of range");
                }
                url = String.format(Locale.ROOT, "https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=10&lat=%.5f&lon=%.5f", lat, lon);
                break;
            }
            case "wikipedia_search":
                url = "https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=5&format=json&utf8=1&srsearch=" + e;
                break;
            case "wikipedia_coords":
                url = "https://en.wikipedia.org/w/api.php?action=query&prop=coordinates%7Cextracts&exintro=1&explaintext=1&exsentences=2&redirects=1&format=json&titles=" + e;
                break;
            case "wikidata_search":
                url = "https://www.wikidata.org/w/api.php?action=wbsearchentities&language=en&limit=5&format=json&search=" + e;
                break;
            case "wikidata_entities":
                for (String id : q.split("\\|", -1)) {
                    if (id.length() < 2 || id.length() > 16 || id.charAt(0) != 'Q') throw new IllegalArgumentException("wikidata_entities requires pipe-separated Q-IDs");
                    for (int i = 1; i < id.length(); i++) if (!Character.isDigit(id.charAt(i)) || id.charAt(i) > '9') throw new IllegalArgumentException("wikidata_entities requires pipe-separated Q-IDs");
                }
                url = "https://www.wikidata.org/w/api.php?action=wbgetentities&props=labels%7Cdescriptions%7Cclaims&languages=en&format=json&ids=" + e;
                break;
            case "fibis_search":
                url = "https://wiki.fibis.org/w/Special:Search?search=" + e;
                break;
            case "fibis_page":
                if (q.contains("/") || q.contains("?") || q.contains("#") || q.contains("\\") || q.contains("..")) throw new IllegalArgumentException("fibis_page requires a plain article title");
                url = "https://wiki.fibis.org/w/" + enc(q.replace(' ', '_')).replace("+", "%20");
                break;
            case "duckduckgo":
                url = "https://api.duckduckgo.com/?q=" + e + "&format=json&no_html=1&skip_disambig=1";
                break;
            default:
                throw new IllegalArgumentException("unsupported lookup source: " + source);
        }
        if (!isAllowedUrl(url)) throw new IllegalArgumentException("lookup URL failed host allowlist check");
        return url;
    }

    private static synchronized void throttleNominatim() {
        long now = System.currentTimeMillis();
        long wait = lastNominatimAt + NOMINATIM_MIN_GAP_MS - now;
        if (wait > 0) {
            try { Thread.sleep(wait); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            now = System.currentTimeMillis();
        }
        lastNominatimAt = now;
    }

    static String fetchBody(String source, String query) throws IOException {
        String current = buildLookupUrl(source, query);
        String cs = canonicalSource(source);
        if ("nominatim".equals(cs) || "nominatim_reverse".equals(cs)) throttleNominatim();
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedUrl(current)) throw new IOException("refused redirect to non-allowlisted host");
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept", "application/json");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null) throw new IOException("redirect without Location");
                    current = new URL(new URL(current), loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) throw new IOException("lookup HTTP " + code);
                long len = conn.getContentLengthLong();
                if (len > MAX_BYTES) throw new IOException("response too large (" + len + " bytes)");
                try (InputStream in = conn.getInputStream()) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int n;
                    while ((n = in.read(chunk)) != -1) {
                        if (buf.size() + n > MAX_BYTES) throw new IOException("response exceeded size cap");
                        buf.write(chunk, 0, n);
                    }
                    return new String(buf.toByteArray(), StandardCharsets.UTF_8);
                }
            } finally {
                conn.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    @PluginMethod
    public void fetch(PluginCall call) {
        final String source = call.getString("source", "");
        final String query = call.getString("query", "");
        try {
            pool.execute(() -> {
                JSObject o = new JSObject();
                try {
                    String body = fetchBody(source, query);
                    o.put("ok", true);
                    o.put("source", canonicalSource(source));
                    o.put("body", body);
                } catch (Throwable t) {
                    String m = t.getMessage();
                    o.put("ok", false);
                    o.put("body", "");
                    o.put("error", t.getClass().getSimpleName() + (m != null ? ": " + m : ""));
                }
                try { call.resolve(o); } catch (Throwable ignored) {}
            });
        } catch (Throwable t) {
            JSObject o = new JSObject();
            o.put("ok", false);
            o.put("body", "");
            o.put("error", "lookup dispatch failed");
            call.resolve(o);
        }
    }

    @Override
    protected void handleOnDestroy() {
        try { pool.shutdownNow(); } catch (Throwable ignored) {}
    }
}
