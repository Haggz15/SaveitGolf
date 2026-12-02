import { Platform } from 'react-native';
import * as Application from 'expo-application';

// Users on an older app version than this see the update prompt — once per
// value of this constant, and they can close it (see useRequiredUpdate).
// This constant is the ONLY thing that triggers the prompt: bump it on
// purpose, and only after a version at or above it is live in the App
// Store. "1.0.0" means nobody sees it.
export const MINIMUM_SUPPORTED_VERSION = '1.0.0';

const APP_STORE_ID = '6803929740';
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
const APP_STORE_LOOKUP_URL = 'https://itunes.apple.com/lookup?bundleId=com.saveitgolf.app';

// Compares dotted version strings numerically ("1.0.10" > "1.0.9").
// Returns <0, 0 or >0, like a sort comparator.
export function compareVersions(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// Whether this install is below the minimum and should be prompted. iOS only, never
// in development.
//
// 1. Installed version >= MINIMUM_SUPPORTED_VERSION → never prompted, whatever
//    the App Store says. This is checked first, with no network request.
// 2. Otherwise the App Store's live version is fetched, and the user is only
//    prompted if that version itself meets the minimum — so raising the
//    constant before the release is live can't prompt for an update that
//    doesn't exist yet.
//
// The installed version comes from the native binary
// (Application.nativeApplicationVersion), not app.config.js, because an OTA
// update carries the newer config's version string. If the lookup fails the
// user isn't prompted; it's rechecked the next time the app is foregrounded.
export async function isUpdateRequired() {
  if (__DEV__ || Platform.OS !== 'ios') return false;

  const installed = Application.nativeApplicationVersion;
  if (!installed || compareVersions(installed, MINIMUM_SUPPORTED_VERSION) >= 0) return false;

  const res = await fetch(APP_STORE_LOOKUP_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`App Store lookup failed: ${res.status}`);
  const json = await res.json();
  const storeVersion = json.results?.[0]?.version;
  if (!storeVersion) return false;
  return compareVersions(storeVersion, MINIMUM_SUPPORTED_VERSION) >= 0;
}
