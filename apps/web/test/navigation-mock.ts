import { vi } from 'vitest';

export const navigation = {
  pathname: '/',
  searchParams: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() },
  reset() {
    this.pathname = '/';
    this.searchParams = new URLSearchParams();
    Object.values(this.router).forEach((fn) => fn.mockReset());
  },
  setSearch(query: string) {
    this.searchParams = new URLSearchParams(query);
  },
};
