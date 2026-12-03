import { useState } from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity, Pressable, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

// Top-right "Played X courses" pill on the map. Courses come from the same
// my_courses list useCourseMapData already loads (and refetches on focus),
// so it never drifts from the Courses Played pins. Tapping the pill toggles
// a dropdown listing those courses by name; tapping one closes the dropdown
// and focuses that course on the map. Tapping anywhere else closes it.
// `onAddCourse`, passed only on the user's own map (not a friend's), adds an
// "Add Course" button under the list. `onDismiss` adds a small × that hides
// the pill — the only thing that hides it (Courses Near Me doesn't).
export default function CoursesPlayedBadge({ courses, onSelectCourse, onAddCourse, onDismiss, rightOffset = 0 }) {
  const [open, setOpen] = useState(false);
  const count = courses?.length ?? 0;
  if (!count) return null;

  return (
    <>
      {open && <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={() => setOpen(false)} />}
      <TouchableOpacity style={[styles.badge, rightOffset ? { right: 16 + rightOffset } : null]} onPress={() => setOpen((v) => !v)} activeOpacity={0.8}>
        <Image source={require('../../../assets/icon.png')} style={styles.logo} />
        <Text style={styles.text}>
          Played {count} {count === 1 ? 'course' : 'courses'}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={colors.white} style={styles.chevron} />
        {onDismiss && (
          <TouchableOpacity
            onPress={() => {
              setOpen(false);
              onDismiss();
            }}
            hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
            style={styles.dismiss}
            accessibilityLabel="Hide played courses"
          >
            <Ionicons name="close" size={14} color={colors.white} />
          </TouchableOpacity>
        )}
      </TouchableOpacity>
      {open && (
        <View style={[styles.dropdown, rightOffset ? { right: 16 + rightOffset } : null]}>
          <ScrollView>
            {courses.map((course, index) => (
              <TouchableOpacity
                key={`${course.id}-${index}`}
                style={[styles.row, index > 0 && styles.rowDivider]}
                onPress={() => {
                  setOpen(false);
                  onSelectCourse?.(course);
                }}
                activeOpacity={0.6}
              >
                <Text style={styles.rowName} numberOfLines={1}>
                  {course.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          {onAddCourse && (
            <TouchableOpacity
              style={styles.addButton}
              onPress={() => {
                setOpen(false);
                onAddCourse();
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="add" size={14} color={colors.white} />
              <Text style={styles.addButtonText}>Add Course</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </>
  );
}

// Height of the pill plus a gap — ZoomControls shifts down by this much
// while the badge is showing so the two don't overlap.
export const COURSES_PLAYED_BADGE_OFFSET = 44;

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: 12,
    right: 16,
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
  logo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    marginRight: 6,
  },
  text: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  backdrop: {
    zIndex: 999,
  },
  chevron: {
    marginLeft: 4,
  },
  dismiss: {
    marginLeft: 6,
    paddingLeft: 6,
    borderLeftWidth: 0.5,
    borderLeftColor: 'rgba(255,255,255,0.3)',
    opacity: 0.8,
  },
  dropdown: {
    position: 'absolute',
    top: 12 + COURSES_PLAYED_BADGE_OFFSET - 4,
    right: 16,
    zIndex: 1001,
    width: 260,
    maxHeight: 320,
    backgroundColor: colors.navyCard,
    borderRadius: 12,
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingVertical: 4,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  rowDivider: {
    borderTopWidth: 0.5,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  rowName: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.red,
    borderRadius: 8,
    marginHorizontal: 8,
    marginTop: 4,
    marginBottom: 4,
    paddingVertical: 8,
  },
  addButtonText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
});
