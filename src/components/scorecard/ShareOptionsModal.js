import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Platform, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';
import ScorecardExport from './ScorecardExport';
import { saveLocalUriToLibrary, showPhotoPermissionAlert } from '../../utils/saveMedia';

const IS_WEB = Platform.OS === 'web';

function showError(message) {
  if (IS_WEB) window.alert(message);
  else Alert.alert('Something went wrong', message);
}

function downloadWeb(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Not straight away: the browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function openShareSheet(uri) {
  try {
    const Sharing = require('expo-sharing');
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Sharing unavailable', 'Sharing is not available on this device.');
      return;
    }
    await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share Scorecard' });
  } catch (err) {
    console.error('Share error:', err);
    showError(`Could not share your scorecard. ${err.message ?? ''}`.trim());
  }
}

// Instagram and TikTok can't be handed the image without their SDKs, so this
// only opens the app; the user picks the image from their camera roll.
async function openApp(name, url) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(`Couldn't open ${name}`, 'Your scorecard is saved in your photos.');
  }
}

// The system share sheet only takes one file at a time, so with two images
// this asks which one first.
function shareMore(images) {
  if (images.length === 1) {
    openShareSheet(images[0].uri);
    return;
  }
  Alert.alert(
    'Share Which Side?',
    undefined,
    [
      ...images.map(({ label, uri }) => ({ text: label, onPress: () => openShareSheet(uri) })),
      { text: 'Cancel', style: 'cancel' },
    ],
    { cancelable: true }
  );
}

// Android alerts show only the first three buttons, so "Not Now" is last and
// `cancelable` lets a tap outside close it there.
function showSaved(message, images) {
  Alert.alert(
    'Saved to Camera Roll',
    message,
    [
      { text: 'Open Instagram', onPress: () => openApp('Instagram', 'instagram://story-camera') },
      { text: 'Open TikTok', onPress: () => openApp('TikTok', 'tiktok://') },
      { text: 'More...', onPress: () => shareMore(images) },
      { text: 'Not Now', style: 'cancel' },
    ],
    { cancelable: true }
  );
}

function ShareOption({ icon, title, subtitle, onPress, busy, disabled }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={styles.option} activeOpacity={0.85}>
      {busy ? (
        <ActivityIndicator size="small" color={colors.white} style={styles.optionIcon} />
      ) : (
        <Ionicons name={icon} size={20} color={colors.white} style={styles.optionIcon} />
      )}
      <View style={styles.optionText}>
        <Text style={styles.optionTitle}>{title}</Text>
        <Text style={styles.optionSubtitle}>{subtitle}</Text>
      </View>
    </TouchableOpacity>
  );
}

// Share Scorecard: every option saves to the camera roll, then offers to open
// Instagram, TikTok or the system share sheet. Story asks for the front, the
// back or both stacked, as one 9:16 image; Front and Back are 4:5 images, and
// Both is the two of them as separate images. On web every option downloads
// instead, and `onMessage` gets a Toast message saying so.
export default function ShareOptionsModal({ visible, onClose, onMessage, ...card }) {
  const exportRef = useRef(null);
  const [busy, setBusy] = useState(null); // key of the option being exported
  const [choosingStory, setChoosingStory] = useState(false); // showing Story's Front / Back / Both
  // iOS silently refuses to present the share sheet or an alert while this
  // modal is still animating away, so what comes next waits here until it's
  // fully dismissed (onDismiss), with a timer fallback in case onDismiss
  // never arrives.
  const afterClose = useRef(null);

  useEffect(() => {
    if (visible) setChoosingStory(false);
  }, [visible]);

  function runAfterClose() {
    const next = afterClose.current;
    afterClose.current = null;
    next?.();
  }

  function closeThen(next) {
    afterClose.current = next;
    onClose();
    setTimeout(runAfterClose, 800);
  }

  // Exports `shots` ({ side, story, label }) one at a time, saves them all, and
  // only then closes and confirms with `message`.
  async function saveAndConfirm(key, shots, message) {
    if (busy) return;
    setBusy(key);
    try {
      const images = [];
      for (const { side, story, label } of shots) {
        images.push({ label, uri: await exportRef.current.capture(side, { story }) });
      }
      if (IS_WEB) {
        images.forEach(({ label, uri }) => downloadWeb(uri, `SaveitGolf-Scorecard-${label.replace(/\W+/g, '-')}.jpg`));
        onClose();
        onMessage({ text: message, type: 'success' });
        return;
      }
      for (const { uri } of images) await saveLocalUriToLibrary(uri);
      closeThen(() => showSaved(message, images));
    } catch (err) {
      if (err.message === 'PERMISSION_DENIED') {
        showPhotoPermissionAlert();
      } else {
        console.error('Failed to export scorecard image:', err);
        showError(`Could not export your scorecard. ${err.message ?? ''}`.trim());
      }
    } finally {
      setBusy(null);
    }
  }

  function saveStory(side, label) {
    saveAndConfirm(`story-${side}`, [{ side, story: true, label: `Story ${label}` }], 'Your story image is saved and ready to post.');
  }

  function saveSide(side, label) {
    saveAndConfirm(side, [{ side, label }], 'Your scorecard image is saved and ready to post.');
  }

  function saveBoth() {
    saveAndConfirm(
      'both',
      [
        { side: 'front', label: 'Front' },
        { side: 'back', label: 'Back' },
      ],
      'The front and back are saved as two images. Post them together as a swipe carousel.'
    );
  }

  function handleClose() {
    if (!busy) onClose();
  }

  function handleBack() {
    if (!busy) setChoosingStory(false);
  }

  const disabled = Boolean(busy);

  return (
    <>
      {visible && card.scorecard && <ScorecardExport ref={exportRef} {...card} />}

      <Modal
        visible={visible}
        transparent
        animationType="slide"
        supportedOrientations={['portrait']}
        onRequestClose={choosingStory ? handleBack : handleClose}
        onDismiss={runAfterClose}
      >
        <View style={styles.backdrop}>
          <TouchableOpacity style={styles.backdropTouch} activeOpacity={1} onPress={handleClose} />
          <View style={styles.sheet}>
            <Text style={styles.title}>{choosingStory ? 'Share to Story' : 'Share Scorecard'}</Text>

            {choosingStory ? (
              <>
                <ShareOption
                  icon="list-outline"
                  title="Front"
                  subtitle="Scores, full screen"
                  onPress={() => saveStory('front', 'Front')}
                  busy={busy === 'story-front'}
                  disabled={disabled}
                />
                <ShareOption
                  icon="stats-chart-outline"
                  title="Back"
                  subtitle="Round stats, full screen"
                  onPress={() => saveStory('back', 'Back')}
                  busy={busy === 'story-back'}
                  disabled={disabled}
                />
                <ShareOption
                  icon="copy-outline"
                  title="Both"
                  subtitle="Front above back in one image"
                  onPress={() => saveStory('both', 'Both')}
                  busy={busy === 'story-both'}
                  disabled={disabled}
                />
              </>
            ) : (
              <>
                <ShareOption
                  icon="phone-portrait-outline"
                  title="Story"
                  subtitle="Front, back or both, full screen"
                  onPress={() => setChoosingStory(true)}
                  disabled={disabled}
                />
                <ShareOption
                  icon="list-outline"
                  title="Front"
                  subtitle="Scores, sized for a feed post"
                  onPress={() => saveSide('front', 'Front')}
                  busy={busy === 'front'}
                  disabled={disabled}
                />
                <ShareOption
                  icon="stats-chart-outline"
                  title="Back"
                  subtitle="Round stats, sized for a feed post"
                  onPress={() => saveSide('back', 'Back')}
                  busy={busy === 'back'}
                  disabled={disabled}
                />
                <ShareOption
                  icon="copy-outline"
                  title="Both"
                  subtitle="Two feed images for a swipe carousel"
                  onPress={saveBoth}
                  busy={busy === 'both'}
                  disabled={disabled}
                />
              </>
            )}

            <TouchableOpacity onPress={choosingStory ? handleBack : handleClose} style={styles.cancelButton}>
              <Text style={styles.cancelText}>{choosingStory ? 'All share options' : 'Cancel'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  backdropTouch: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.navy,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    borderTopWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  title: {
    color: colors.white,
    fontFamily: 'Cinzel_700Bold',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 16,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 60,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#1a2e4a',
    borderRadius: 12,
    marginBottom: 10,
  },
  optionIcon: {
    width: 20,
    marginRight: 6,
  },
  optionText: {
    flex: 1,
  },
  optionTitle: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  optionSubtitle: {
    color: colors.lightBlue,
    fontSize: 12,
    marginTop: 2,
  },
  cancelButton: {
    marginTop: 4,
    padding: 14,
    alignItems: 'center',
  },
  cancelText: {
    color: '#6a8ab0',
    fontSize: 15,
  },
});
