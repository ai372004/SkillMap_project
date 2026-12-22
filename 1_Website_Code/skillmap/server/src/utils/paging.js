// ?page=1&pageSize=20 on list routes; pageSize is capped so one request stays small.
export function paging(query) {
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize, 10) || 20));
  const page = Math.min(100_000, Math.max(1, Number.parseInt(query.page, 10) || 1));
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

export const pageInfo = ({ page, pageSize }, total) => ({ page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)) });
