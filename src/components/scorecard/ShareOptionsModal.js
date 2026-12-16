import { useRef, useState } from 'react';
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
// only opens the app; the user picks the story from their camera roll.
async function openApp(name, url) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(`Couldn't open ${name}`, 'Your story is saved in your photos.');
  }
}

function showStorySaved(message) {
  Alert.alert('Saved to Camera Roll', message, [
    { text: 'Open Instagram', onPress: () => openApp('Instagram', 'instagram://story-camera') },
    { text: 'Open TikTok', onPress: () => openApp('TikTok', 'tiktok://') },
    { text: 'Not Now', style: 'cancel' },
  ]);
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

// Share Scorecard: Story saves the front on a 9:16 background to the camera
// roll and offers to open Instagram or TikTok, Story: Front & Back does the same
// with both sides as separate 9:16 images, Front or Back opens the system
// share sheet with that side as a 4:5 image, and Both saves the two sides to
// the camera roll as separate 4:5 images. On web every option downloads
// instead, and `onMessage` gets a Toast message saying so.
export default function ShareOptionsModal({ visible, onClose, onMessage, ...card }) {
  const exportRef = useRef(null);
  const [busy, setBusy] = useState(null); // key of the option being exported
  // iOS silently refuses to present the share sheet or an alert while this
  // modal is still animating away, so what comes next waits here until it's
  // fully dismissed (onDismiss), with a timer fallback in case onDismiss
  // never arrives.
  const afterClose = useRef(null);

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

  async function run(key, action) {
    if (busy) return;
    setBusy(key);
    try {
      await action();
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

  function saveStory() {
    run('story', async () => {
      const uri = await exportRef.current.capture('front', { story: true });
      if (IS_WEB) {
        downloadWeb(uri, 'SaveitGolf-Scorecard-Story.jpg');
        onClose();
        onMessage({ text: 'Story image saved to Downloads', type: 'success' });
        return;
      }
      await saveLocalUriToLibrary(uri);
      closeThen(() => showStorySaved('Your story image is ready to post.'));
    });
  }

  function saveStoryBoth() {
    run('storyBoth', async () => {
      const front = await exportRef.current.capture('front', { story: true });
      const back = await exportRef.current.capture('back', { story: true });
      if (IS_WEB) {
        downloadWeb(front, 'SaveitGolf-Scorecard-Story-front.jpg');
        downloadWeb(back, 'SaveitGolf-Scorecard-Story-back.jpg');
        onClose();
        onMessage({ text: 'Both story images saved to Downloads', type: 'success' });
        return;
      }
      await saveLocalUriToLibrary(front);
      await saveLocalUriToLibrary(back);
      closeThen(() => showStorySaved('The front and back are saved as two story images, ready to post.'));
    });
  }

  function shareSide(side) {
    run(side, async () => {
      const uri = await exportRef.current.capture(side);
      if (IS_WEB) {
        downloadWeb(uri, `SaveitGolf-Scorecard-${side}.jpg`);
        onClose();
        onMessage({ text: 'Scorecard saved to Downloads', type: 'success' });
      } else {
        closeThen(() => openShareSheet(uri));
      }
    });
  }

  function saveBoth() {
    run('both', async () => {
      const front = await exportRef.current.capture('front');
      const back = await exportRef.current.capture('back');
      if (IS_WEB) {
        downloadWeb(front, 'SaveitGolf-Scorecard-front.jpg');
        downloadWeb(back, 'SaveitGolf-Scorecard-back.jpg');
        onClose();
        onMessage({ text: 'Both sides saved. Post them together as a swipe carousel.', type: 'success' });
        return;
      }
      await saveLocalUriToLibrary(front);
      await saveLocalUriToLibrary(back);
      closeThen(() =>
        Alert.alert(
          'Saved to Camera Roll',
          'The front and back are saved as two images. Post them together as a swipe carousel.'
        )
      );
    });
  }

  function handleClose() {
    if (!busy) onClose();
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
        onRequestClose={handleClose}
        onDismiss={runAfterClose}
      >
        <View style={styles.backdrop}>
          <TouchableOpacity style={styles.backdropTouch} activeOpacity={1} onPress={handleClose} />
          <View style={styles.sheet}>
            <Text style={styles.title}>Share Scorecard</Text>

            <ShareOption
              icon="phone-portrait-outline"
              title="Story"
              subtitle={`Saves the front full screen${IS_WEB ? '' : ' to your camera roll'}`}
              onPress={saveStory}
              busy={busy === 'story'}
              disabled={disabled}
            />
            <ShareOption
              icon="albums-outline"
              title="Story: Front & Back"
              subtitle={`Saves two full-screen images${IS_WEB ? '' : ' to your camera roll'}`}
              onPress={saveStoryBoth}
              busy={busy === 'storyBoth'}
              disabled={disabled}
            />
            <ShareOption
              icon="list-outline"
              title="Front"
              subtitle="Scores, sized for a feed post"
              onPress={() => shareSide('front')}
              busy={busy === 'front'}
              disabled={disabled}
            />
            <ShareOption
              icon="stats-chart-outline"
              title="Back"
              subtitle="Round stats, sized for a feed post"
              onPress={() => shareSide('back')}
              busy={busy === 'back'}
              disabled={disabled}
            />
            <ShareOption
              icon="copy-outline"
              title="Both"
              subtitle={`Saves two feed images${IS_WEB ? '' : ' to your camera roll'} for a swipe carousel`}
              onPress={saveBoth}
              busy={busy === 'both'}
              disabled={disabled}
            />

            <TouchableOpacity onPress={handleClose} style={styles.cancelButton}>
              <Text style={styles.cancelText}>Cancel</Text>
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
