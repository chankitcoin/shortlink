import { Monitor, Moon, Sun } from 'lucide-react';

/** Shared by the header menu and the settings page. */
export const THEME_OPTIONS = [
  { value: 'system', label: 'ตามระบบ', Icon: Monitor },
  { value: 'light', label: 'สว่าง', Icon: Sun },
  { value: 'dark', label: 'มืด', Icon: Moon },
] as const;
