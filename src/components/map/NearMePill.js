import { Text, TouchableOpacity, View, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';
import { NEAR_ME_RADIUS_MILES } from '../../hooks/useCourseMapData';

// "Courses Near Me" — a dark capsule floating in the map's top-left corner,
// styled to match the "Played X courses" badge. Tapping it switches the map
// to courses near the user; tapping it again goes back to the default view
// of the user's played courses. While active it shows how many courses are
// within NEAR_ME_RADIUS_MILES, kept short ("12 Near Me") so the pill never
// grows into the "Played X courses" badge across from it.
export default function NearMePill({ active, onPress, count = 0, loading = false, style }) {
  return (
    <TouchableOpacity style={[styles.pill, active && styles.pillActive, style]} onPress={onPress} activeOpacity={0.8}>
      <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
        <Ionicons name="navigate" size={13} color={colors.white} />
      </View>
      {!active ? (
        <Text style={styles.text}>Courses Near Me</Text>
      ) : loading ? (
        <>
          <Text style={styles.text}>Near Me</Text>
          <ActivityIndicator size="small" color={colors.white} style={styles.count} />
        </>
      ) : (
        <Text style={styles.text}>
          {count} Near Me <Text style={styles.countText}>· {NEAR_ME_RADIUS_MILES} mi</Text>
        </Text>
      )}
      {active && <Ionicons name="close" size={14} color={colors.white} style={styles.close} />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    top: 12,
    left: 16,
    zIndex: 1000,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(13,31,60,0.85)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingLeft: 6,
    paddingVertical: 4,
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  pillActive: {
    borderColor: colors.red,
  },
  iconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    marginRight: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  iconWrapActive: {
    backgroundColor: colors.red,
  },
  text: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  count: {
    marginLeft: 4,
  },
  countText: {
    fontWeight: '600',
    opacity: 0.8,
  },
  close: {
    marginLeft: 6,
    opacity: 0.8,
  },
});
