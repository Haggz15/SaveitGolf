import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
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

// Share Scorecard: Front or Back opens the system share sheet with that side
// as a 4:5 image, Both saves the two sides to the camera roll as separate 4:5
// images, and Story shares one side on a 9:16 background. On web every option
// downloads instead, and `onMessage` gets a Toast message saying so.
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

  function shareSide(key, side, { story = false } = {}) {
    run(key, async () => {
      const uri = await exportRef.current.capture(side, { story });
      if (IS_WEB) {
        downloadWeb(uri, `SaveitGolf-Scorecard-${story ? 'Story-' : ''}${side}.jpg`);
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
              icon="list-outline"
              title="Front"
              subtitle="Scores, sized for a feed post"
              onPress={() => shareSide('front', 'front')}
              busy={busy === 'front'}
              disabled={disabled}
            />
            <ShareOption
              icon="stats-chart-outline"
              title="Back"
              subtitle="Round stats, sized for a feed post"
              onPress={() => shareSide('back', 'back')}
              busy={busy === 'back'}
              disabled={disabled}
            />
            <ShareOption
              icon="copy-outline"
              title="Both"
              subtitle={`Saves two images${IS_WEB ? '' : ' to your camera roll'} for a swipe carousel`}
              onPress={saveBoth}
              busy={busy === 'both'}
              disabled={disabled}
            />
            <View style={styles.option}>
              <Ionicons name="phone-portrait-outline" size={20} color={colors.white} style={styles.optionIcon} />
              <View style={styles.optionText}>
                <Text style={styles.optionTitle}>Story</Text>
                <Text style={styles.optionSubtitle}>Full screen</Text>
              </View>
              {['front', 'back'].map((side) => {
                const key = `story-${side}`;
                const label = side === 'front' ? 'Front' : 'Back';
                return (
                  <TouchableOpacity
                    key={key}
                    style={styles.storyButton}
                    onPress={() => shareSide(key, side, { story: true })}
                    disabled={disabled}
                    activeOpacity={0.85}
                    accessibilityLabel={`Story ${label}`}
                  >
                    {busy === key ? (
                      <ActivityIndicator size="small" color={colors.white} />
                    ) : (
                      <Text style={styles.storyButtonText}>{label}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>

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
  storyButton: {
    minWidth: 64,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.red,
  },
  storyButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '700',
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
