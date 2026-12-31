import '../global.css';
import '@/lib/interop';
import '@/theme/color-scheme';
// Defines the background check task at start-up, as the OS may launch the app just to run it.
import '@/lib/background-check';

import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { vars } from 'nativewind';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppBanner } from '@/components/app-banner';
import { AppFrame } from '@/components/app-frame';
import { isSidebarPage } from '@/components/web-sidebar';
import { useSidebar } from '@/lib/web-layout';
import { CallLayer } from '@/components/call-layer';
import { NowPlayingBar, useNowPlayingBar } from '@/components/now-playing-bar';
import { DialogHost } from '@/components/ui/dialog-host';
import { BackButton, HeaderBar } from '@/components/ui/header';
import { Spinner } from '@/components/ui/spinner';
import { ToastHost } from '@/components/ui/toast-host';
import { SessionProvider, useSession } from '@/lib/session';
import { ROLODEX } from '@/lib/people';
import { loadTheme, useDarkTheme, useThemeLoaded } from '@/lib/theme';
import { neutralVars } from '@/theme/tokens';
import { usePalette } from '@/theme/use-palette';

// Keep the splash screen up until the bundled fonts are ready, so text never flashes in the system font.
SplashScreen.preventAutoHideAsync().catch(() => undefined);
const DARK_THEME_VARS = { dark: vars(neutralVars('dark')), dim: vars(neutralVars('dim')) };
// The chosen theme (Settings → Display) is applied before the splash screen goes, so nothing flashes the wrong colours.
void loadTheme();

/**
 * Signed-out users only reach the onboarding stack. Signed-in users get the drawer + tabs ((drawer)), with every other
 * screen pushed on this stack above them: back (the header arrow, Android's back, iOS's left-edge swipe) returns to the
 * previous screen, and the drawer only opens on the tabs.
 */
function Navigator() {
  const session = useSession();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const nowPlaying = useNowPlayingBar();
  // Beside the web app's sidebar, its own pages are top-level: no back arrow (lib/web-layout).
  const sidebar = useSidebar() !== 'none';
  if (session.status === 'loading') {
    return (
      <View className="flex-1 items-center justify-center bg-surface dark:bg-surface-dark">
        <Spinner size="large" />
      </View>
    );
  }
  const signedIn = session.status === 'signedIn';
  // Screens with their own Cancel or close button: no swipe, so a half-finished post or reply isn't dismissed by accident.
  const own = { headerShown: false, gestureEnabled: false };
  // Screens with the standard header keep clear of Android's navigation bar: the app draws under it, and with the
  // three-button bar the end of a screen was hidden behind it. Its height is 0 where there is none. Screens that keep
  // clear themselves (tabs, the thread, chat, full-screen ones) don't use this.
  // With a podcast's bar under the screen (NowPlayingBar), the bar keeps clear of the edge instead.
  const page = (title: string) => ({ title, contentStyle: { backgroundColor: palette.surface, paddingBottom: nowPlaying ? 0 : insets.bottom } });
  // Keyed on the auth state: signing in or out drops all navigation history, so finished onboarding screens are
  // unmounted and can never be navigated back to.
  return (
    <Stack
      key={signedIn ? 'signed-in' : 'signed-out'}
      screenOptions={{
        contentStyle: { backgroundColor: palette.surface },
        // Same header everywhere (components/ui/header.tsx) instead of the platform's native one.
        header: ({ options, route }) => (
          <HeaderBar
            title={options.title}
            // A screen's own title, such as a chat's photo and name (it was being dropped, so chats showed only a name).
            titleNode={typeof options.headerTitle === 'function' ? options.headerTitle({ children: options.title ?? '', tintColor: palette.ink }) : undefined}
            left={sidebar && isSidebarPage(route.name) ? undefined : <BackButton />}
            right={options.headerRight?.({ tintColor: palette.ink, canGoBack: true })}
          />
        ),
      }}>
      <Stack.Protected guard={!signedIn} redirectTo="/">
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn} redirectTo="/welcome">
        <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
        <Stack.Screen name="search" options={{ ...page('Search'), headerShown: false }} />
        <Stack.Screen name="profile" options={page('Profile')} />
        <Stack.Screen name="circles" options={page('My Circles')} />
        <Stack.Screen name="invite" options={page('Invite someone')} />
        <Stack.Screen name="join" options={page('Got an invite?')} />
        <Stack.Screen name="devices" options={page('Devices')} />
        <Stack.Screen name="settings/index" options={page('Settings and privacy')} />
        <Stack.Screen name="settings/account" options={page('Your account')} />
        <Stack.Screen name="settings/storage" options={page('Storage')} />
        <Stack.Screen name="import/index" options={page('Import')} />
        <Stack.Screen name="import/instagram" options={page('Import from Instagram')} />
        <Stack.Screen name="import/facebook" options={page('Import from Facebook')} />
        <Stack.Screen name="import/snapchat" options={page('Import from Snapchat')} />
        <Stack.Screen name="settings/growth" options={page('Growth')} />
        <Stack.Screen name="settings/display" options={page('Display')} />
        <Stack.Screen name="settings/notifications" options={page('Notifications')} />
        <Stack.Screen name="settings/privacy" options={page('Privacy and safety')} />
        <Stack.Screen name="settings/about" options={page('About Circlo')} />
        <Stack.Screen name="edit-profile" options={page('Edit profile')} />
        <Stack.Screen name="friend/[id]" options={page('Profile')} />
        <Stack.Screen name="scan" options={page('Scan code')} />
        <Stack.Screen name="circle/[n]" options={page('Circle')} />
        <Stack.Screen name="compose" options={own} />
        <Stack.Screen name="post/[id]" options={{ title: 'Post' }} />
        <Stack.Screen name="viewer" options={own} />
        <Stack.Screen name="video" options={{ ...own, animation: 'fade' }} />
        <Stack.Screen name="preview/[id]" options={page('What they can see')} />
        <Stack.Screen name="mates/[id]" options={page('People you may know')} />
        <Stack.Screen name="chat/[id]" options={{ title: 'Chat' }} />
        <Stack.Screen name="new-message" options={page('New message')} />
        <Stack.Screen name="report/[id]" options={page('Report')} />
        <Stack.Screen name="enable-notifications" options={own} />
        <Stack.Screen name="enable-microphone" options={own} />
        <Stack.Screen name="enable-camera" options={own} />
        <Stack.Screen name="call" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="security-alert" options={own} />
        <Stack.Screen name="intro" options={own} />
        <Stack.Screen name="change-password" options={page('Change password')} />
        <Stack.Screen name="feeds/index" options={page('Feeds')} />
        <Stack.Screen name="feeds/add" options={page('Add a source')} />
        <Stack.Screen name="feeds/sources" options={page('Sources')} />
        <Stack.Screen name="feeds/[id]" options={page('Feeds')} />
        <Stack.Screen name="shelf/index" options={page('Shelf')} />
        <Stack.Screen name="todos/index" options={page('Todos')} />
        <Stack.Screen name="todos/[id]" options={page('To-do')} />
        <Stack.Screen name="rolodex/index" options={page(ROLODEX)} />
        <Stack.Screen name="rolodex/[id]" options={page(ROLODEX)} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const palette = usePalette();
  const [fontsLoaded, fontError] = useFonts({
    // Bundled: the files ship in the app, so Google never sees a request. Scripts Inter doesn't cover (Arabic, Urdu,
    // Hindi, Japanese…) use the phone's own fonts (lib/script).
    Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold,
  });
  const themeLoaded = useThemeLoaded();
  const darkTheme = useDarkTheme();
  const ready = (fontsLoaded || !!fontError) && themeLoaded;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  const base = palette.dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: palette.primary, background: palette.surface, card: palette.surface, text: palette.ink, border: palette.border },
  };

  if (!ready) return null;

  return (
    // The dark theme's neutrals (Dark or Dim) as CSS variables for everything below, sheets included. NativeWind's
    // vars() is how variables reach phones; on the web the `dim` class on <html> does the same (theme/color-scheme).
    <GestureHandlerRootView className="flex-1" style={DARK_THEME_VARS[darkTheme]}>
      {/* Keyboard handling that works with Android's edge-to-edge layout (where window resizing no longer happens). */}
      <KeyboardProvider>
      <ThemeProvider value={theme}>
        <SessionProvider>
          {/* On the web: a centred column instead of the full browser width. Phones: full screen, unchanged. */}
          <AppFrame>
            {/* Web app on an iPhone, iPad or Android device only: a way to the store (lib/app-banner). */}
            <AppBanner />
            <Navigator />
            {/* A podcast that's playing: its bar under screens without a bottom of their own (the tabs show it above theirs). */}
            <NowPlayingBar />
            {/* Calls: ringing over any screen, and the bar back to a call. */}
            <CallLayer />
            <ToastHost />
          </AppFrame>
          <DialogHost />
        </SessionProvider>
        {/* Follows the chosen theme, not only the device's setting. */}
        <StatusBar style={palette.dark ? 'light' : 'dark'} />
      </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
