import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { Platform } from 'react-native';

/**
 * Google Sign-In wrapper.
 *
 * The button is only offered when EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is set, so a
 * build without Google credentials simply hides it instead of failing at tap
 * time. The ID token is verified server-side; this file only obtains it.
 */

const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '';

/** True when this build can offer Google sign-in at all. */
export const googleSignInConfigured = WEB_CLIENT_ID.length > 0 && Platform.OS !== 'web';

let configured = false;

function configure() {
  if (configured || !googleSignInConfigured) return;
  GoogleSignin.configure({
    // Audience of the returned ID token. Must match GOOGLE_CLIENT_IDS on the server.
    webClientId: WEB_CLIENT_ID,
    offlineAccess: false,
    // We only need identity, not Google API access.
    scopes: ['email', 'profile'],
  });
  configured = true;
}

/** The user closed the Google sheet; this is not an error worth alerting about. */
export class GoogleSignInCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'GoogleSignInCancelled';
  }
}

export class GoogleSignInUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSignInUnavailable';
  }
}

export async function getGoogleIdToken(): Promise<string> {
  if (!googleSignInConfigured) throw new GoogleSignInUnavailable('Google Sign-In belum dikonfigurasi pada build ini.');
  configure();

  if (Platform.OS === 'android') {
    // Without Play Services there is no native sign-in at all.
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }

  try {
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) throw new GoogleSignInCancelled();
    const idToken = response.data.idToken;
    if (!idToken) {
      throw new GoogleSignInUnavailable('Google tidak mengirim token identitas. Periksa konfigurasi client ID.');
    }
    return idToken;
  } catch (error) {
    if (error instanceof GoogleSignInCancelled || error instanceof GoogleSignInUnavailable) throw error;
    if (isErrorWithCode(error)) {
      if (error.code === statusCodes.SIGN_IN_CANCELLED) throw new GoogleSignInCancelled();
      if (error.code === statusCodes.IN_PROGRESS) throw new GoogleSignInUnavailable('Proses login Google masih berjalan.');
      if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        throw new GoogleSignInUnavailable('Google Play Services tidak tersedia atau perlu diperbarui.');
      }
    }
    throw new GoogleSignInUnavailable('Gagal masuk dengan Google. Coba lagi.');
  }
}

/** Clear the cached Google session so the next attempt shows the account picker. */
export async function signOutGoogle(): Promise<void> {
  if (!googleSignInConfigured) return;
  try {
    await GoogleSignin.signOut();
  } catch {
    // Nothing to clear; the local session is what matters.
  }
}
