import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Release signing. The key lives outside the repository: gen/android/keystore.properties
// (git-ignored) names it. See docs/ANDROID_RELEASE.md. Without that file the release build is
// unsigned and cannot be installed.
val keystoreProperties = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}

// Set by .github/workflows/beta.yml. The beta is a separate app beside the real one, with its own
// data. Only the id phones see changes: the Tauri identifier must stay, because the Kotlin
// namespace and this project's layout follow it.
val isBeta = providers.environmentVariable("MYVAULT_CHANNEL").orNull == "beta"

android {
    compileSdk = 36
    namespace = "com.myvault.desktop"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        // The id phones know the app by. The code namespace above stays as it is, and so does
        // the Tauri identifier, which also names the desktop data folder.
        applicationId = "com.myvault.app"
        if (isBeta) applicationIdSuffix = ".beta"
        manifestPlaceholders["appLabel"] = if (isBeta) "MyVault Beta" else "@string/app_name"
        manifestPlaceholders["autofillLabel"] =
            if (isBeta) "MyVault Beta Autofill" else "@string/autofill_service_label"
        minSdk = 24
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    // Icons that replace the real one in src/main/res: red in the beta, and red with a DEV badge in
    // every debug build (src/debug/res, which Gradle finds by itself).
    if (isBeta) sourceSets.getByName("release").res.srcDir("src/beta/res")
    signingConfigs {
        if (keystoreProperties.containsKey("storeFile")) {
            create("release") {
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfigs.findByName("release")?.let { signingConfig = it }
            isMinifyEnabled = true
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    buildFeatures {
        buildConfig = true
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("androidx.autofill:autofill:1.1.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

val tauriBuild = file("tauri.build.gradle.kts")
if (tauriBuild.exists()) {
    apply(from = tauriBuild)
}