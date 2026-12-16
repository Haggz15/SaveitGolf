import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

function ActionButton({ icon, label, onPress, primary, busy }) {
  return (
    <TouchableOpacity
      style={[styles.button, primary && styles.buttonPrimary]}
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.8}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.white} />
      ) : (
        <Ionicons name={icon} size={16} color={colors.white} />
      )}
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

// The row of buttons under the scorecard. They live outside the card so a tap
// anywhere on it can flip it. `onPhoto` and `onEdit` are owner-only — leave
// them out to hide the button. `photoStatus` ("Uploading…") replaces the
// photo label while a photo is being saved.
export default function ScorecardActions({ hasPhoto, photoStatus, onPhoto, onEdit, onShare }) {
  return (
    <View>
      <Text style={styles.hint}>Tap the card to flip it</Text>
      <View style={styles.row}>
        {onPhoto && (
          <ActionButton
            icon={hasPhoto ? 'image-outline' : 'camera-outline'}
            label={photoStatus || (hasPhoto ? 'Photo' : 'Add Photo')}
            onPress={onPhoto}
            busy={Boolean(photoStatus)}
          />
        )}
        {onEdit && <ActionButton icon="pencil" label="Edit" onPress={onEdit} />}
        <ActionButton icon="share-outline" label="Share" onPress={onShare} primary />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    backgroundColor: colors.navyCard,
    paddingHorizontal: 8,
  },
  buttonPrimary: {
    backgroundColor: colors.red,
    borderColor: colors.red,
  },
  label: {
    flexShrink: 1,
    color: colors.white,
    fontSize: 13,
    fontWeight: '700',
  },
});
