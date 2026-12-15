import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { registerPushToken } from "./api";

// Show Lex's check-ins as banners even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Asks for permission and sends this device's Expo push token to the server.
 * Returns a short reason when push isn't available, or null on success.
 */
export async function registerForPush(): Promise<string | null> {
  if (!Device.isDevice) return "Push notifications need a physical device.";

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Lex check-ins",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }

  const current = await Notifications.getPermissionsAsync();
  const status = current.granted ? current.status : (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return "Notifications are turned off for Lex in Settings.";

  const projectId: string | undefined =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return "Run `npx eas init` to give the app an EAS project ID for push.";

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await registerPushToken(token, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return null;
}

/** Calls `onCheckIn` when a check-in arrives in the foreground or the person taps one. */
export function onCheckIn(onCheckIn: () => void): () => void {
  const received = Notifications.addNotificationReceivedListener(onCheckIn);
  const tapped = Notifications.addNotificationResponseReceivedListener(onCheckIn);
  return () => {
    received.remove();
    tapped.remove();
  };
}
