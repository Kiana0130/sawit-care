import { Alert, Linking, Platform } from 'react-native';
import { showPermissionDenied as showPermissionDeniedCore, type PermissionKind } from './permission-feedback-core';

export function showMessage(title: string, message: string): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(`${title}\n\n${message}`);
    return;
  }

  Alert.alert(title, message);
}

export function showPermissionDenied(kind: PermissionKind): void {
  showPermissionDeniedCore(kind, {
    platform: Platform.OS,
    message: showMessage,
    action: (title, message, label, onPress) => Alert.alert(title, message, [
      { text: 'Batal', style: 'cancel' },
      { text: label, onPress },
    ]),
    openSettings: () => Linking.openSettings(),
  });
}

export function showConfirm(title: string, message: string, confirmLabel: string, onConfirm: () => void): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }

  Alert.alert(title, message, [
    { text: 'Batal', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
