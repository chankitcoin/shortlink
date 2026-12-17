import { apiBlob, apiRequest } from './client';

export type LinkStatus = 'ok' | 'flagged' | 'blocked';
export type LinkSort = '-createdAt' | 'createdAt' | '-clickCount' | 'clickCount';

/** docs/openapi.yaml → components.schemas.Link */
export interface Link {
  id: string;
  code: string;
  shortUrl: string;
  originalUrl: string;
  title: string;
  isActive: boolean;
  status: LinkStatus;
  clickCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LinkList {
  items: Link[];
  total: number;
  page: number;
}

export interface ListLinksParams {
  q?: string;
  status?: LinkStatus;
  /** true = active only, false = disabled only, omitted = both */
  isActive?: boolean;
  page?: number;
  limit?: number;
  sort?: LinkSort;
}

export interface CreateLinkInput {
  originalUrl: string;
  alias?: string;
  title?: string;
}

export type UpdateLinkInput = Partial<Pick<Link, 'originalUrl' | 'title' | 'isActive'>>;

export const LINKS_PAGE_SIZE = 20;

function query(params: object): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const linkPath = (id: string) => `/links/${encodeURIComponent(id)}`;

export const linksApi = {
  list: (params: ListLinksParams, signal?: AbortSignal) =>
    apiRequest<LinkList>(`/links${query(params)}`, { signal }),
  get: (id: string, signal?: AbortSignal) =>
    apiRequest<{ link: Link }>(linkPath(id), { signal }).then((r) => r.link),
  create: (input: CreateLinkInput) =>
    apiRequest<{ link: Link }>('/links', { method: 'POST', body: input }).then((r) => r.link),
  update: (id: string, input: UpdateLinkInput) =>
    apiRequest<{ link: Link }>(linkPath(id), { method: 'PATCH', body: input }).then((r) => r.link),
  remove: (id: string) => apiRequest<void>(linkPath(id), { method: 'DELETE' }),
  qr: (id: string, format: 'png' | 'svg' = 'png') => apiBlob(`${linkPath(id)}/qr?format=${format}`),
};

export { query as toQueryString };
