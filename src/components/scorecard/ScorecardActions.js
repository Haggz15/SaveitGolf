import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

function ActionButton({ icon, label, onPress, busy }) {
  return (
    <TouchableOpacity
      style={styles.button}
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.8}
      accessibilityRole="button"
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

// The owner's buttons under the scorecard: the photo, and Edit when `onEdit` is
// passed. They live outside the card so a tap anywhere on it can flip it.
// `photoStatus` ("Uploading…") replaces the photo label while a photo is being
// saved.
export default function ScorecardActions({ hasPhoto, photoStatus, onPhoto, onEdit }) {
  return (
    <View style={styles.row}>
      <ActionButton
        icon={hasPhoto ? 'image-outline' : 'camera-outline'}
        label={photoStatus || (hasPhoto ? 'Change photo' : 'Add photo')}
        onPress={onPhoto}
        busy={Boolean(photoStatus)}
      />
      {onEdit && <ActionButton icon="pencil" label="Edit" onPress={onEdit} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.red,
    paddingHorizontal: 8,
  },
  label: {
    flexShrink: 1,
    color: colors.white,
    fontSize: 13,
    fontWeight: '700',
  },
});
