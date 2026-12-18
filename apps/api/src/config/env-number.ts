import { ConfigError } from './config-error';

/**
 * Whole number from an optional env var. Unset or blank → `fallback`; anything else that is not a
 * whole number inside [min, max] stops the boot. Without this, `Number('3OO')` is NaN and
 * `Number('')` is 0, and both silently switch off whatever the number controls (rate limit, jobs).
 */
export function envInt(
  name: string,
  fallback: number,
  range: { min: number; max: number },
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < range.min || value > range.max) {
    throw new ConfigError(
      `${name} must be a whole number from ${range.min} to ${range.max} (got "${raw.slice(0, 20)}")`,
    );
  }
  return value;
}
