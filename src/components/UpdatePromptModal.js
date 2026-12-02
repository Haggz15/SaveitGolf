import { Linking, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { APP_STORE_URL } from '../services/appVersion';
import colors from '../theme/colors';

// One-time "Update Available" message, shown while the installed version is
// below MINIMUM_SUPPORTED_VERSION (see useRequiredUpdate). "Not Now" or the
// Android back button closes it, and it won't come back for that minimum.
// It also closes itself if the user updates and returns to the app.
export default function UpdatePromptModal({ visible, onDismiss }) {
  const openStore = () => {
    onDismiss();
    Linking.openURL(APP_STORE_URL).catch((err) => console.log('Open App Store error:', err));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Update Available 🏌️</Text>
          <Text style={styles.message}>
            A new version of SaveitGolf is available. Update from the App Store to get the latest features and
            fixes.
          </Text>
          <TouchableOpacity style={styles.button} onPress={openStore} activeOpacity={0.8}>
            <Text style={styles.buttonText}>Update Now</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.dismissButton} onPress={onDismiss} activeOpacity={0.7}>
            <Text style={styles.dismissText}>Not Now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.navyCard,
    borderColor: colors.navyBorder,
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  title: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 10,
    textAlign: 'center',
  },
  message: {
    color: colors.white,
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
    marginBottom: 20,
    opacity: 0.9,
  },
  button: {
    alignSelf: 'stretch',
    backgroundColor: colors.red,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  dismissButton: {
    alignSelf: 'stretch',
    marginTop: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dismissText: {
    color: colors.white,
    opacity: 0.7,
    fontSize: 15,
    fontWeight: '600',
  },
});
