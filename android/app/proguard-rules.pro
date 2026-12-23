# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# 1.3.3: R8 shrinking. Capacitor loads plugin classes by name from assets/capacitor.plugins.json (Class.forName), so keep
# every plugin class name; their @PluginMethod methods are kept by Capacitor's own rules.
-keep class * extends com.getcapacitor.Plugin { *; }
-keep class com.aerogenin.retroindiamaps.** { *; }

-keep class ai.onnxruntime.** { *; }
-dontwarn ai.onnxruntime.**
