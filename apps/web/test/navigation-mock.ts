import { vi } from 'vitest';

export const navigation = {
  pathname: '/',
  searchParams: new URLSearchParams(),
  params: {} as Record<string, string>,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() },
  reset() {
    this.pathname = '/';
    this.searchParams = new URLSearchParams();
    this.params = {};
    Object.values(this.router).forEach((fn) => fn.mockReset());
  },
  setSearch(query: string) {
    this.searchParams = new URLSearchParams(query);
  },
};
