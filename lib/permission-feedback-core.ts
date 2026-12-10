export type PermissionKind = 'kamera' | 'galeri foto' | 'lokasi';

type FeedbackDependencies = {
  platform: string;
  message: (title: string, text: string) => void;
  action: (title: string, text: string, label: string, callback: () => void) => void;
  openSettings: () => Promise<void>;
};

export function showPermissionDenied(kind: PermissionKind, deps: FeedbackDependencies): void {
  const title = 'Izin ditolak';
  if (deps.platform === 'web') {
    deps.message(title, `Akses ${kind} diperlukan. Izinkan akses melalui pengaturan situs di browser, lalu coba lagi.`);
    return;
  }
  deps.action(title, `Akses ${kind} diperlukan. Anda dapat mengaktifkannya di pengaturan aplikasi, lalu kembali dan coba lagi.`, 'Buka pengaturan', async () => {
    try {
      await deps.openSettings();
    } catch {
      deps.message('Pengaturan tidak tersedia', `Buka pengaturan perangkat secara manual dan izinkan akses ${kind} untuk aplikasi ini.`);
    }
  });
}
