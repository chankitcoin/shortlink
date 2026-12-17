/** Constants shared by web and api (see docs/ARCHITECTURE.md). */
export const CODE_LENGTH = 7;
export const MAX_URL_LENGTH = 2048;
export const RESERVED_ALIASES = [
  'app',
  'api',
  'login',
  'register',
  'dashboard',
  'settings',
  'admin',
  '_next',
  'static',
  'r',
  'health',
] as const;
