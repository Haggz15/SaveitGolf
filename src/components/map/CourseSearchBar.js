import { View, Text, TextInput, TouchableOpacity, FlatList, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';

function locationLabel(course) {
  return [course.city, course.state].filter(Boolean).join(', ') || 'Location unknown';
}

export default function CourseSearchBar({
  query,
  onChangeQuery,
  onClear,
  results,
  searching,
  onSelectResult,
  placeholder = 'Search courses, cities, states',
  onFocus,
  onBlur,
  // Shown as a "Can't find your course?" row when a search comes back empty.
  onRequestCourse,
  // Over the map (MapScreen): the results push the overlay down instead of
  // hanging outside it, where Android wouldn't deliver taps.
  floating = false,
}) {
  const showDropdown = query.trim().length > 0;

  // Sits at the bottom of the dropdown (empty or not) so a course the API is
  // missing can always be requested. Only exists while the dropdown is open.
  const requestRow = onRequestCourse ? (
    <TouchableOpacity style={styles.requestRow} onPress={onRequestCourse} activeOpacity={0.7}>
      <Ionicons name="mail-outline" size={16} color={colors.brightGreen} />
      <Text style={styles.requestText}>
        Don't see your course? <Text style={styles.requestLink}>Email us to add it</Text>
      </Text>
    </TouchableOpacity>
  ) : null;

  return (
    <View style={[styles.wrapper, floating && styles.wrapperFloating]} pointerEvents="box-none">
      <View style={styles.searchRow}>
        <Ionicons name="search" size={18} color={colors.muted} style={styles.searchIcon} />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={onChangeQuery}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          onFocus={onFocus}
          onBlur={onBlur}
        />
        {query.length > 0 && (
          <TouchableOpacity
            onPress={onClear}
            style={styles.clearButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        )}
      </View>

      {showDropdown && (
        <View style={[styles.dropdown, floating && styles.dropdownFloating]}>
          {searching ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={colors.red} />
              <Text style={styles.statusText}>Searching…</Text>
            </View>
          ) : results.length === 0 ? (
            <>
              <View style={styles.statusRow}>
                <Text style={styles.statusText}>No courses found</Text>
              </View>
              {requestRow}
            </>
          ) : (
            <>
              <FlatList
                data={results}
                keyExtractor={(item, index) => item.id ?? `${item.name}-${index}`}
                keyboardShouldPersistTaps="handled"
                style={styles.resultsList}
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.resultRow} onPress={() => onSelectResult(item)}>
                    <Ionicons name="flag-outline" size={16} color={colors.red} style={styles.resultIcon} />
                    <View style={styles.resultTextWrap}>
                      <View style={styles.resultNameRow}>
                        <Text style={styles.resultName} numberOfLines={1}>
                          {item.name}
                        </Text>
                        {item.played && (
                          <View style={styles.playedTag}>
                            <Text style={styles.playedTagText}>Played</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.resultLocation} numberOfLines={1}>
                        {locationLabel(item)}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
              />
              {requestRow}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    zIndex: 1000,
  },
  wrapperFloating: {
    paddingTop: 0,
    paddingBottom: 8,
  },
  // Semi-transparent so the map shows through behind the bar.
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(13,31,60,0.78)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  searchIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    color: colors.white,
    fontSize: 15,
    height: '100%',
  },
  clearButton: {
    marginLeft: 8,
  },
  dropdown: {
    position: 'absolute',
    top: 56,
    left: 16,
    right: 16,
    maxHeight: 280,
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 12,
    overflow: 'hidden',
    zIndex: 1001,
    elevation: 10,
  },
  dropdownFloating: {
    position: 'relative',
    top: 0,
    left: 0,
    right: 0,
    marginTop: 6,
    backgroundColor: 'rgba(21,38,69,0.96)',
  },
  // Leaves room inside the dropdown's 280 for the request row pinned below.
  resultsList: {
    maxHeight: 232,
  },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.navyBorder,
  },
  requestText: {
    flex: 1,
    color: colors.offWhite,
    fontSize: 13,
  },
  requestLink: {
    color: colors.brightGreen,
    fontWeight: '600',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
    gap: 10,
  },
  resultIcon: {
    marginTop: 1,
  },
  resultTextWrap: {
    flex: 1,
  },
  resultNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  playedTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.red,
  },
  playedTagText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '700',
  },
  resultName: {
    flexShrink: 1,
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
  },
  resultLocation: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    gap: 8,
  },
  statusText: {
    color: colors.muted,
    fontSize: 13,
  },
});
