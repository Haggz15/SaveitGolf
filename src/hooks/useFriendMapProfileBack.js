import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

// The Bottom-tab route currently showing under the root stack's `Tabs`
// screen ('Following', 'Map', …), or undefined if it can't be read. Used by
// OtherUserProfileScreen to record where the profile was opened from before
// "View [name]'s Courses on Map" jumps to the Map tab (which pops the
// profile off the stack).
export function getCurrentTabName(navigation) {
  const tabsRoute = navigation.getState()?.routes?.find((r) => r.name === 'Tabs');
  const tabState = tabsRoute?.state;
  return tabState?.routes?.[tabState.index ?? 0]?.name;
}

// Back-to-profile for a friend's map opened from their profile's
// "View [name]'s Courses on Map" button. That button passes
// `originProfileUsername` / `originTab` alongside the usual viewFriend*
// params. Going back clears the friend filter, restores the tab the profile
// was opened from, and pushes that user's profile again, so the profile's own
// back button still lands where it did before.
//
// A friend map opened any other way (the map's own Friend Search) leaves
// `origin` null and keeps the default back behavior.
export function useFriendMapProfileBack({ navigation, route, friendFilter, clearFriendFilter }) {
  const [origin, setOrigin] = useState(null);
  const params = route?.params ?? {};

  // Keyed on viewFriendAt like the hook that loads the friend's courses, so
  // each tap of the profile button re-arms it.
  useEffect(() => {
    if (!params.viewFriendUserId) return;
    setOrigin(
      params.originProfileUsername
        ? { userId: params.viewFriendUserId, username: params.originProfileUsername, tab: params.originTab }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.viewFriendUserId, params.viewFriendAt]);

  // Only while the map is still showing that same friend: picking someone
  // else in Friend Search or hitting Clear drops the button.
  const active = Boolean(origin) && friendFilter?.userId === origin.userId;

  const clearOrigin = useCallback(() => setOrigin(null), []);

  const goBackToProfile = useCallback(() => {
    if (!origin) return;
    const { username, tab } = origin;
    setOrigin(null);
    clearFriendFilter();
    if (tab && tab !== 'Map') navigation.navigate(tab);
    navigation.navigate('UserProfile', { username });
  }, [origin, clearFriendFilter, navigation]);

  // Android hardware back follows the same path while the button shows;
  // otherwise it falls through to the tab navigator's default.
  useFocusEffect(
    useCallback(() => {
      if (!active || Platform.OS !== 'android') return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goBackToProfile();
        return true;
      });
      return () => sub.remove();
    }, [active, goBackToProfile])
  );

  return {
    showProfileBack: active,
    profileBackName: origin?.username,
    goBackToProfile,
    clearProfileOrigin: clearOrigin,
  };
}
