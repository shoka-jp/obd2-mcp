import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { palettes, schemeOf } from '../components/theme';

export default function Layout() {
  // The status bar text and the area behind the screen follow the light or dark setting of the device.
  const backgroundColor = palettes[schemeOf(useColorScheme())].bg;
  return <SafeAreaProvider><StatusBar style="auto" />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor } }} /></SafeAreaProvider>;
}
