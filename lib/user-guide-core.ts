type GuideActions = {
  platform: string;
  available: () => Promise<boolean>;
  load: () => Promise<string | null>;
  share: (uri: string, options: { mimeType: string; UTI: string; dialogTitle: string }) => Promise<void>;
  download: () => void;
};

export async function openUserGuide(actions: GuideActions): Promise<void> {
  if (actions.platform === 'web') {
    actions.download();
    return;
  }
  if (!(await actions.available())) throw new Error('Fitur berbagi tidak tersedia di perangkat ini.');
  const uri = await actions.load();
  if (!uri?.startsWith('file://')) throw new Error('Berkas panduan tidak tersedia di perangkat.');
  await actions.share(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Panduan Pengguna Sawit Care' });
}
