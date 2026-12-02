import { requireOptionalNativeModule } from 'expo';

// Cuts a local video down to [startMs, endMs] with the phone's own video
// tools (AVFoundation on iOS, Media3 Transformer on Android):
//   trim(videoUri, startMs, endMs) -> file:// URI of a new MP4
// The source file is never modified. Null on web, and on store builds made
// before this module existed (an OTA update can still reach those), so
// callers must hide the trim option when it's null.
export default requireOptionalNativeModule('VideoTrimmer');
