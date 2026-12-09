import java.util.Properties

plugins {
    id("com.android.application")
}

// The CramCalm website this app opens (also used for the Digital Asset Links check)
val siteHost = "cramcalm-web-production.up.railway.app"

// Signing key details live in keystore.properties, which is never committed
val keystoreProps = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.cramcalm.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.cramcalm.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        manifestPlaceholders["hostName"] = siteHost
        manifestPlaceholders["launchUrl"] = "https://$siteHost/?page=dashboard&source=twa"
    }

    signingConfigs {
        create("release") {
            storeFile = keystoreProps.getProperty("storeFile")?.let { rootProject.file(it) }
            storePassword = keystoreProps.getProperty("storePassword")
            keyAlias = keystoreProps.getProperty("keyAlias")
            keyPassword = keystoreProps.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.5.0")
}
