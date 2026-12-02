import { useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Image, FlatList, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';
import { searchProfilesByUsernamePrefix } from '../../services/social';

const SEARCH_DEBOUNCE_MS = 350;

// `onActiveChange(isActive)` fires only when the input flips between empty
// and non-empty, so MapScreen can collapse/expand its header around it.
export default function FriendSearchBar({ currentUserId, onSelectFriend, onActiveChange }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef(null);

  const updateQuery = (text) => {
    if ((text.length > 0) !== (query.length > 0)) onActiveChange?.(text.length > 0);
    setQuery(text);
  };

  const handleChangeQuery = (text) => {
    updateQuery(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = text.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const rows = await searchProfilesByUsernamePrefix(trimmed, currentUserId);
        setResults(rows);
      } catch (err) {
        console.error('Friend search failed:', err);
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  const clearQuery = () => {
    updateQuery('');
    setResults([]);
    setSearching(false);
    if (debounceRef.current) clearTimeout(debounceRef.current);
  };

  const handleSelect = (profile) => {
    onSelectFriend(profile);
    clearQuery();
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <View style={styles.searchRow}>
        <Ionicons name="people" size={18} color={colors.muted} style={styles.searchIcon} />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={handleChangeQuery}
          placeholder="Search friends"
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={clearQuery} style={styles.clearButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        )}
      </View>

      {query.trim().length > 0 && (
        <View style={styles.dropdown}>
          {searching ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={colors.red} />
              <Text style={styles.statusText}>Searching…</Text>
            </View>
          ) : results.length === 0 ? (
            <View style={styles.statusRow}>
              <Text style={styles.statusText}>No golfers found</Text>
            </View>
          ) : (
            <FlatList
              data={results}
              keyExtractor={(item) => item.user_id}
              keyboardShouldPersistTaps="handled"
              style={styles.resultsList}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.resultRow} onPress={() => handleSelect(item)}>
                  {item.avatar_url ? (
                    <Image source={{ uri: item.avatar_url }} style={styles.resultAvatar} />
                  ) : (
                    <Ionicons name="person-circle-outline" size={20} color={colors.red} style={styles.resultIcon} />
                  )}
                  <View style={styles.resultTextWrap}>
                    <Text style={styles.resultName} numberOfLines={1}>
                      {item.full_name || 'Golfer'}
                    </Text>
                    <Text style={styles.resultUsername} numberOfLines={1}>
                      {item.username ? `@${item.username}` : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    zIndex: 500,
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
    marginTop: 6,
    maxHeight: 260,
    backgroundColor: 'rgba(21,38,69,0.96)',
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 12,
    overflow: 'hidden',
  },
  resultsList: {
    maxHeight: 260,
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
  resultAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  resultTextWrap: {
    flex: 1,
  },
  resultName: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
  },
  resultUsername: {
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
