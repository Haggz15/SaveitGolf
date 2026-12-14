import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

// Top-left "‹ name" pill on the map, shown only while viewing a friend's
// courses that were opened from their profile (see useFriendMapProfileBack).
export default function ProfileBackButton({ name, onPress }) {
  return (
    <TouchableOpacity
      style={styles.button}
      onPress={onPress}
      activeOpacity={0.8}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={name ? `Back to ${name}'s profile` : 'Back to profile'}
    >
      <Ionicons name="chevron-back" size={18} color={colors.white} />
      <Text style={styles.text} numberOfLines={1}>
        {name || 'Profile'}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '70%',
    marginLeft: 16,
    marginBottom: 8,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(13,31,60,0.85)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  text: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 2,
  },
});
