function validDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidReportRange(start: string, end: string): boolean {
  return validDate(start) && validDate(end) && start !== '0001-01-01' && end !== '9999-12-31' && start <= end;
}

export function calendarDays(year: number, month: number): string[] {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, 1);
  const offset = date.getUTCDay();
  date.setUTCFullYear(year, month, 0);
  const count = date.getUTCDate();
  const prefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-`;
  return [...Array<string>(offset).fill(''), ...Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, '0'))];
}
