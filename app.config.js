require('dotenv/config');

console.log(
  '[app.config.js] SUPABASE_URL is',
  process.env.SUPABASE_URL ? 'defined' : 'undefined',
  '| SUPABASE_ANON_KEY is',
  process.env.SUPABASE_ANON_KEY ? 'defined' : 'undefined'
);

module.exports = {
  expo: {
    name: 'SaveitGolf',
    slug: 'SaveitGolf',
    owner: 'saveitgolf',
    version: '1.3.4',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'dark',
    backgroundColor: '#0d1f3c',
    // com.saveitgolf.app is the password-reset deep link scheme
    // (com.saveitgolf.app://reset-password). iOS already registered it via
    // the bundle identifier; listing it here adds it on Android too.
    // 'saveitgolf' is kept so any existing links keep working.
    scheme: ['saveitgolf', 'com.saveitgolf.app'],
    updates: {
      url: 'https://u.expo.dev/48ad35b3-294a-4970-b8fe-612a50cd94fb',
      enabled: true,
      checkAutomatically: 'ON_LOAD',
      fallbackToCacheTimeout: 0,
    },
    runtimeVersion: { policy: 'appVersion' },
    ios: {
      bundleIdentifier: 'com.saveitgolf.app',
      buildNumber: '37',
      supportsTablet: true,
      config: {
        googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY,
      },
      infoPlist: {
        LSApplicationQueriesSchemes: ['instagram', 'instagram-stories', 'tiktok'],
        LSRequiresIPhoneOS: true,
      },
    },
    android: {
      package: 'com.saveitgolf.app',
      versionCode: 1,
      adaptiveIcon: {
        backgroundColor: '#0d1f3c',
        foregroundImage: './assets/android-icon-foreground.png',
        backgroundImage: './assets/android-icon-background.png',
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      config: {
        googleMaps: {
          apiKey: process.env.GOOGLE_MAPS_API_KEY,
        },
      },
    },
    web: {
      favicon: './assets/favicon.png',
    },
    plugins: [
      'expo-font',
      'expo-dev-client',
      [
        'expo-splash-screen',
        {
          backgroundColor: '#0d1f3c',
          image: './assets/icon.png',
          imageWidth: 200,
        },
      ],
      [
        'expo-location',
        {
          locationWhenInUsePermission:
            'SaveitGolf uses your location to show nearby golf courses on the map.',
        },
      ],
      [
        'expo-media-library',
        {
          photosPermission: 'SaveitGolf saves your scorecard images to your photo library.',
          savePhotosPermission: 'SaveitGolf saves your scorecard images to your photo library.',
        },
      ],
      'expo-sharing',
      'expo-status-bar',
      [
        'expo-image-picker',
        {
          photosPermission:
            'SaveitGolf uses your photo library so you can add a photo or video to your scorecard and posts.',
          cameraPermission:
            'SaveitGolf uses your camera so you can take a new photo or video to share on your scorecard and posts.',
          microphonePermission:
            'SaveitGolf uses your microphone to record sound when you take a new video.',
        },
      ],
      'expo-video',
      'react-native-compressor',
      [
        'expo-notifications',
        {
          // Android tints this white — it must be a monochrome silhouette.
          icon: './assets/android-icon-monochrome.png',
          color: '#0d1f3c',
          sounds: [],
        },
      ],
    ],
    extra: {
      golfCourseApiKey: 'YFLVNLXAT3GXCYCBS64LDXZXOY',
      googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY,
      supabaseUrl: process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
      supabaseAnonKey: process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY,
      eas: {
        projectId: '48ad35b3-294a-4970-b8fe-612a50cd94fb',
      },
    },
  },
};
