'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { THEME_OPTIONS } from '@/components/theme-options';

/** Same choice as the header menu (next-themes keeps both in sync), as plain radio buttons. */
export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  // The stored theme is only known on the client; nothing is checked until mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">ธีม</legend>
      <div className="grid gap-2 sm:grid-cols-3 md:gap-4">
        {THEME_OPTIONS.map(({ value, label, Icon }) => (
          <label
            key={value}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-input px-3 hover:bg-secondary has-checked:border-accent-text has-checked:bg-secondary has-checked:font-medium has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
          >
            {/* Drawn with theme tokens: a native radio is filled grey by the browser in Dark. */}
            <input
              type="radio"
              name="theme"
              value={value}
              checked={mounted && (theme ?? 'system') === value}
              onChange={() => setTheme(value)}
              className="size-5 shrink-0 appearance-none rounded-full border-2 border-input checked:border-[6px] checked:border-accent-text focus-visible:outline-none"
            />
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
