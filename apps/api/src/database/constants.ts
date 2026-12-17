/** API-only limits. Code/alias rules and shared limits live in @shortlink/shared. */
export const CLICK_RAW_RETENTION_SECONDS = 90 * 24 * 60 * 60; // 7_776_000
export const PASSWORD_RESET_TTL_SECONDS = 60 * 60; // 1 h
export const EMAIL_VERIFICATION_TTL_SECONDS = 24 * 60 * 60; // 24 h
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
/**
 * A rotated refresh token presented again within this window (two tabs refreshing at once) gets
 * a new token in the same family instead of tripping reuse detection.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;
/** Extra tokens one rotated token may still yield inside the grace window (caps a burst). */
export const REFRESH_REUSE_GRACE_MAX = 2;
export const STATS_TIMEZONE = 'Asia/Bangkok';
/**
 * Stats read raw clicks for today and the STATS_RAW_DAYS - 1 days before it, older days from
 * linkDailyStats. 89 < 90 keeps a full day of margin before the raw TTL starts deleting.
 */
export const STATS_RAW_DAYS = 89;
