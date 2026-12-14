import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { calendarDays } from '@/lib/report-dates';
import { MONTH_NAMES, WEEKDAY_HEADERS } from '@/lib/date-format';
import { BORDER, CALENDAR_WIDTH, CELL, GRID_WIDTH, PADDING } from '@/lib/calendar-layout';

const months = MONTH_NAMES;
const weekdays = WEEKDAY_HEADERS;

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  /**
   * Optional controlled open state. Two pickers on one screen could be open at
   * the same time; the parent now owns a single "which calendar is open" value
   * and both follow it.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function DatePicker({ label, value, onChange, disabled, open, onOpenChange }: Props) {
  const today = new Date();
  const [internalOpen, setInternalOpen] = useState(false);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const expanded = open ?? internalOpen;
  const setExpanded = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const shiftMonth = (amount: number) => {
    let nextMonth = month + amount;
    let nextYear = year;
    if (nextMonth === 0) { nextMonth = 12; nextYear--; }
    if (nextMonth === 13) { nextMonth = 1; nextYear++; }
    if (nextYear >= 1 && nextYear <= 9999) { setMonth(nextMonth); setYear(nextYear); }
  };
  return <View>
    <Text style={styles.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value || 'belum dipilih'}`} accessibilityState={{ expanded, disabled }} disabled={disabled} onPress={() => setExpanded(!expanded)} style={styles.field}>
      <Text>{value || 'Pilih tanggal'} ▾</Text>
    </Pressable>
    {expanded && !disabled && <ScrollView horizontal showsHorizontalScrollIndicator={false}><View style={styles.calendar}>
      <View style={styles.navigation}>
        <Pressable accessibilityRole="button" accessibilityLabel="Tahun sebelumnya" disabled={year <= 1} onPress={() => setYear(year - 1)} style={styles.control}><Text>«</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Bulan sebelumnya" onPress={() => shiftMonth(-1)} style={styles.control}><Text>‹</Text></Pressable>
        <Text accessibilityLiveRegion="polite" style={styles.heading}>{months[month - 1]} {year}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Bulan berikutnya" onPress={() => shiftMonth(1)} style={styles.control}><Text>›</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Tahun berikutnya" disabled={year >= 9999} onPress={() => setYear(year + 1)} style={styles.control}><Text>»</Text></Pressable>
      </View>
      <View style={styles.headerRow}>{weekdays.map(day => <Text key={day} style={styles.weekday}>{day}</Text>)}</View>
      <View style={styles.dayGrid}>{calendarDays(year, month).map((date, i) => date ? <Pressable key={date} accessibilityRole="button" accessibilityLabel={`${Number(date.slice(-2))} ${months[month - 1]} ${year}`} accessibilityState={{ selected: date === value }} onPress={() => { onChange(date); setExpanded(false); }} style={[styles.day, date === value && styles.selected]}><Text style={date === value ? styles.selectedText : undefined}>{Number(date.slice(-2))}</Text></Pressable> : <View key={`blank-${i}`} style={styles.day} />)}</View>
      <Pressable accessibilityRole="button" onPress={() => setExpanded(false)} style={styles.close}><Text>Tutup kalender</Text></Pressable>
    </View></ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  label: { marginTop: 18, color: '#212121', fontWeight: '600' },
  field: { marginTop: 8, borderWidth: 1, borderColor: '#aaa', backgroundColor: '#fff', borderRadius: 8, padding: 12, minHeight: 48 },
  calendar: { width: CALENDAR_WIDTH, marginTop: 8, padding: PADDING, backgroundColor: '#fff', borderWidth: BORDER, borderColor: '#aaa', borderRadius: 8 },
  navigation: { flexDirection: 'row', alignItems: 'center' },
  control: { width: CELL, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  heading: { flex: 1, textAlign: 'center', fontWeight: '700' },
  // The weekday header must never wrap: one row, seven columns, fixed width.
  headerRow: { flexDirection: 'row', flexWrap: 'nowrap', width: GRID_WIDTH },
  dayGrid: { flexDirection: 'row', flexWrap: 'wrap', width: GRID_WIDTH },
  weekday: { width: CELL, textAlign: 'center', fontWeight: '600' },
  day: { width: CELL, height: CELL, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: '#1b5e20', borderRadius: 8 },
  selectedText: { color: 'white', fontWeight: '700' },
  close: { minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
