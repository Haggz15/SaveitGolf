import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

// Two 38pt buttons, the 1pt divider and the 1pt border top and bottom —
// MapScreen keeps its course list clear of the controls by this much.
export const ZOOM_CONTROLS_HEIGHT = 38 * 2 + 1 + 2;

export default function ZoomControls({ onZoomIn, onZoomOut, style }) {
  return (
    <View style={[styles.container, style]}>
      <TouchableOpacity style={styles.button} onPress={onZoomIn}>
        <Ionicons name="add" size={20} color={colors.white} />
      </TouchableOpacity>
      <View style={styles.divider} />
      <TouchableOpacity style={styles.button} onPress={onZoomOut}>
        <Ionicons name="remove" size={20} color={colors.white} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 12,
    right: 16,
    zIndex: 1000,
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 10,
    overflow: 'hidden',
  },
  button: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: 1,
    backgroundColor: colors.navyBorder,
  },
});
