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
# MyVault: the Tauri plugin is found by name and its commands and argument classes are read
# by reflection, so none of it may be renamed or removed.
-keep class com.myvault.plugin.** { *; }
-keepclassmembers class com.myvault.plugin.** { *; }
# Entry points the system starts by name.
-keep class com.myvault.desktop.MyVaultAutofillService { *; }
-keep class com.myvault.desktop.AutofillActivity { *; }
