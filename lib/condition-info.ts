/**
 * Indonesian name and first-response advice for each modelled condition.
 *
 * The model outputs the raw class code (`Fusarium_Wilt`), which is not something
 * a farmer should have to read. The advice is deliberately framed as an initial
 * step plus "confirm with an extension officer": this app screens a leaf photo,
 * it does not diagnose a plantation, and the text must not pretend otherwise.
 */
export type ConditionInfo = { label: string; advice: string };

const INFO: Record<string, ConditionInfo> = {
  SEHAT: {
    label: 'Daun Sehat',
    advice: 'Tidak ada gejala penyakit yang terdeteksi. Lanjutkan perawatan rutin: pemupukan berimbang, gulma dikendalikan, dan pemeriksaan berkala.',
  },
  Fusarium_Wilt: {
    label: 'Penyakit Layu Fusarium',
    advice: 'Penyakit ini menyerang akar dan menyebar lewat tanah. Pisahkan pohon yang terinfeksi, jangan memindahkan tanahnya, dan konsultasikan penanganan ke penyuluh sebelum menanam ulang.',
  },
  Leaf_Spot: {
    label: 'Bercak Daun',
    advice: 'Umumnya terkait kelembapan tinggi dan drainase buruk. Pangkas daun yang paling parah, jaga sirkulasi udara antar pohon, dan hindari memindahkan sisa daun ke blok lain.',
  },
  Magnesium_Deficiency: {
    label: 'Kekurangan Magnesium',
    advice: 'Tunjukkan gejala pada daun tua: bagian tengah memudar dengan tepi tetap hijau. Periksa hasil analisis tanah, lalu tambahkan pupuk magnesium (misalnya kiserit) sesuai dosis dari penyuluh.',
  },
  Manganese_Deficiency: {
    label: 'Kekurangan Mangan',
    advice: 'Gejala biasanya muncul pada daun muda. Periksa pH tanah karena tanah terlalu basa menghambat penyerapan mangan, lalu lakukan pemupukan mikro sesuai rekomendasi.',
  },
  Potassium_Deficiency: {
    label: 'Kekurangan Kalium',
    advice: 'Tepi daun menguning lalu mengering. Tambahkan pupuk kalium sesuai dosis dan pastikan kebutuhan air terpenuhi; gejala mirip dengan kekurangan magnesium, jadi periksa tanah untuk memastikan.',
  },
  Rachis_Blight: {
    label: 'Busuk Pelepah (Rachis)',
    advice: 'Serangannya sering didahului luka atau hama. Pangkas bagian yang membusuk, jangan biarkan potongan menumpuk di piringan pohon, dan konsultasikan pengendalian jamur ke penyuluh.',
  },
};

const UNKNOWN: ConditionInfo = {
  label: 'Belum Dapat Ditentukan',
  advice: 'Model belum cukup yakin membaca foto ini. Ambil ulang foto dengan daun memenuhi bingkai, pencahayaan cukup, dan tanpa blur.',
};

/** Look up a class code, tolerating casing and spaces from the server. */
export function conditionInfo(code: string | null | undefined): ConditionInfo {
  if (!code) return UNKNOWN;
  const key = code.trim().replace(/[\s-]+/g, '_');
  const direct = INFO[key];
  if (direct) return direct;
  const insensitive = Object.keys(INFO).find(name => name.toLowerCase() === key.toLowerCase());
  return insensitive ? INFO[insensitive] : { label: code.replace(/_/g, ' '), advice: UNKNOWN.advice };
}

export const CONDITION_CODES = Object.keys(INFO);
