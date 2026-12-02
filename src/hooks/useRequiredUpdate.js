import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MINIMUM_SUPPORTED_VERSION, isUpdateRequired } from '../services/appVersion';

// Which MINIMUM_SUPPORTED_VERSION the update prompt was last shown for.
const SHOWN_FOR_MINIMUM_KEY = 'updatePromptShownForMinimum';

// Shows the update prompt at most ONCE per MINIMUM_SUPPORTED_VERSION, and
// only while this install is below it (see services/appVersion.js). The
// "shown" flag is saved *before* the prompt opens, so closing it, ignoring
// it, force-quitting or reopening the app never brings it back. Raising the
// constant again later shows it once more for the new minimum.
//
// Rechecked whenever the app returns to the foreground: if the user went to
// the App Store and updated, the prompt closes itself. If the saved flag
// can't be read or written, the prompt is skipped rather than risk showing
// it on every launch.
export function useRequiredUpdate() {
  const [visible, setVisible] = useState(false);

  const check = useCallback(async () => {
    try {
      const required = await isUpdateRequired();
      if (!required) {
        setVisible(false);
        return;
      }
      const shownFor = await AsyncStorage.getItem(SHOWN_FOR_MINIMUM_KEY);
      if (shownFor === MINIMUM_SUPPORTED_VERSION) return;
      await AsyncStorage.setItem(SHOWN_FOR_MINIMUM_KEY, MINIMUM_SUPPORTED_VERSION);
      setVisible(true);
    } catch (err) {
      console.log('Update check skipped:', err);
    }
  }, []);

  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => sub.remove();
  }, [check]);

  const dismiss = useCallback(() => setVisible(false), []);

  return { visible, dismiss };
}
