import { describe, expect, it, vi } from 'vitest';
import type { LogHistoryItem, UsageDetailsResponse } from '../types';
import { collectAllDetails, REQUESTS_CSV_COLUMNS, requestCsvRow, requestsToCsv } from './requestsCsv';

function item(overrides: Partial<LogHistoryItem> = {}): LogHistoryItem {
  return {
    id: 1,
    tool: 'codex',
    model: 'gpt-5-codex',
    inputTokens: 300,
    outputTokens: 50,
    cachedTokens: 120,
    cacheReadTokens: 100,
    cacheWriteTokens: 20,
    cost: 0.25,
    timestamp: '2026-07-15T14:05:00+08:00',
    sessionId: 'sess-1',
    machineId: 'Studio-PC',
    usageProvenance: 'reported',
    ...overrides,
  };
}

function page(items: LogHistoryItem[], nextCursor: string | null): UsageDetailsResponse {
  return {
    items,
    nextCursor,
    hasMore: nextCursor !== null,
    totalCount: 0,
    filteredSummary: {} as UsageDetailsResponse['filteredSummary'],
    availableFilters: { tools: [], models: [], machines: [] },
    granularity: 'request',
  };
}

describe('requestsToCsv', () => {
  it('writes the fixed header and one line per row', () => {
    const csv = requestsToCsv([item(), item({ id: 2 })]);
    const lines = csv.trimEnd().split('\n');
    expect(lines[0]).toBe(REQUESTS_CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(3);
  });

  it('splits cache read/write and computes the hit rate only when the split is proven', () => {
    const cells = requestCsvRow(item()).split(',');
    const at = (column: (typeof REQUESTS_CSV_COLUMNS)[number]) => cells[REQUESTS_CSV_COLUMNS.indexOf(column)];
    expect(at('cache_read_tokens')).toBe('100');
    expect(at('cache_write_tokens')).toBe('20');
    expect(at('cache_hit_rate')).toBe('0.25');

    const combined = requestCsvRow(item({ cacheReadTokens: undefined, cacheWriteTokens: undefined })).split(',');
    expect(combined[REQUESTS_CSV_COLUMNS.indexOf('cache_read_tokens')]).toBe('');
    expect(combined[REQUESTS_CSV_COLUMNS.indexOf('cache_hit_rate')]).toBe('');
    expect(combined[REQUESTS_CSV_COLUMNS.indexOf('cached_tokens')]).toBe('120');
  });

  it('leaves cloud provenance blank instead of claiming the row was scanned', () => {
    const at = (row: string, column: (typeof REQUESTS_CSV_COLUMNS)[number]) => row.split(',')[REQUESTS_CSV_COLUMNS.indexOf(column)];
    expect(at(requestCsvRow(item(), 'local'), 'source')).toBe('scan');
    expect(at(requestCsvRow(item(), 'cloud'), 'source')).toBe('');
    expect(at(requestCsvRow(item({ source: 'gateway' }), 'cloud'), 'source')).toBe('gateway');
  });

  it('quotes separators and neutralises spreadsheet formulas', () => {
    const row = requestCsvRow(item({ model: 'a,"b"', sessionId: '=HYPERLINK("x")' }));
    expect(row).toContain('"a,""b"""');
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('writes duration and output speed only for rows that carry a latency', () => {
    const at = (row: string, column: (typeof REQUESTS_CSV_COLUMNS)[number]) => row.split(',')[REQUESTS_CSV_COLUMNS.indexOf(column)];
    const timed = requestCsvRow(item({ outputTokens: 300, latencyMs: 1500 }));
    expect(at(timed, 'latency_ms')).toBe('1500');
    expect(at(timed, 'output_tokens_per_sec')).toBe('200');
    const untimed = requestCsvRow(item());
    expect(at(untimed, 'latency_ms')).toBe('');
    expect(at(untimed, 'output_tokens_per_sec')).toBe('');
  });

  it('writes context byte sizes only for rows that carry a composition', () => {
    const at = (row: string, column: (typeof REQUESTS_CSV_COLUMNS)[number]) => row.split(',')[REQUESTS_CSV_COLUMNS.indexOf(column)];
    const context = { systemBytes: 10, toolsBytes: 900, historyBytes: 300, toolResultsBytes: 0, attachmentsBytes: 0, messages: 3, toolResults: 0, attachments: 0 };
    const row = requestCsvRow(item({ context }));
    expect(at(row, 'context_tools_bytes')).toBe('900');
    expect(at(row, 'context_tool_results_bytes')).toBe('0');
    expect(at(requestCsvRow(item()), 'context_tools_bytes')).toBe('');
  });

  it('flattens embedded line breaks so every record stays on one line', () => {
    const csv = requestsToCsv([item({ model: 'a\r\nb', sessionId: 'x\ny' }), item({ id: 2 })]);
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(',a b,');
    expect(lines[1]).toContain(',x y,');
  });
});

describe('collectAllDetails', () => {
  it('follows the cursor until the last page', async () => {
    const fetchPage = vi.fn(async (cursor: string | null) => (
      cursor === null ? page([item({ id: 1 })], 'c1') : page([item({ id: 2 })], null)
    ));
    const result = await collectAllDetails(fetchPage);
    expect(result.items.map((row) => row.id)).toEqual([1, 2]);
    expect(result.truncated).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('stops at the row cap and reports truncation', async () => {
    let n = 0;
    const result = await collectAllDetails(async () => page([item({ id: ++n }), item({ id: ++n })], `c${n}`), 3);
    expect(result.items).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });

  it('distinguishes a complete final page at the cap from a page with more rows', async () => {
    const rows = [item(), item({ id: 2 })];
    await expect(collectAllDetails(async () => page(rows, null), 2)).resolves.toEqual({ items: rows, truncated: false });
    const fetchPage = vi.fn(async () => page(rows, 'more'));
    await expect(collectAllDetails(fetchPage, 2)).resolves.toEqual({ items: rows, truncated: true });
    expect(fetchPage).toHaveBeenCalledOnce();
  });

  it('keeps only the first 50,000 rows when a terminal page exceeds the default cap', async () => {
    const rows = Array<LogHistoryItem>(50_000).fill(item());
    const overflow = item({ id: 2 });
    rows.push(overflow);
    const result = await collectAllDetails(async () => page(rows, null));
    expect(result.items).toHaveLength(50_000);
    expect(result.items).not.toContain(overflow);
    expect(result.truncated).toBe(true);
  });

  it.each(['null', 'omitted'] as const)('allows an empty final page with %s cursor', async (shape) => {
    const last = page([], null);
    if (shape === 'omitted') delete last.nextCursor;
    await expect(collectAllDetails(async () => last)).resolves.toEqual({ items: [], truncated: false });
  });

  it.each([
    ['missing cursor', { ...page([item()], null), hasMore: true }],
    ['blank cursor', page([item()], ' ')],
    ['cursor after the final page', { ...page([item()], 'extra'), hasMore: false }],
    ['empty continuation page', page([], 'more')],
    ['missing continuation flag', { ...page([item()], null), hasMore: undefined }],
  ] as const)('rejects invalid pagination (%s) instead of returning a partial export', async (_, invalid) => {
    const fetchPage = vi.fn(async (cursor: string | null) => (
      cursor === null ? invalid as UsageDetailsResponse : page([], null)
    ));
    await expect(collectAllDetails(fetchPage)).rejects.toThrow('已取消导出');
    expect(fetchPage).toHaveBeenCalledOnce();
  });

  it('rejects a cursor cycle even when the bad page reaches the row cap', async () => {
    const fetchPage = vi.fn(async (cursor: string | null) => page([item()], cursor === 'c1' ? 'c2' : 'c1'));
    await expect(collectAllDetails(fetchPage, 3)).rejects.toThrow('已取消导出');
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('checks the default cap using real 100-row page sizes without requesting an extra page', async () => {
    const fetchPage = vi.fn(async (cursor: string | null) => {
      const offset = cursor === null ? 0 : Number(cursor);
      const rows = Array.from({ length: 100 }, (_, index) => item({ id: offset + index + 1 }));
      return page(rows, String(offset + 100));
    });
    const result = await collectAllDetails(fetchPage);
    expect(result.items).toHaveLength(50_000);
    expect([result.items[0]?.id, result.items[result.items.length - 1]?.id]).toEqual([1, 50_000]);
    expect(result.truncated).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(500);
    expect(fetchPage).toHaveBeenLastCalledWith('49900');
  });

  it('rejects a transport-equivalent repeated cursor without modifying the opaque token sent back', async () => {
    const padded = '\t c1 \r\n';
    const fetchPage = vi.fn(async (cursor: string | null) => {
      if (cursor === null) return page([item({ id: 1 })], padded);
      if (cursor === padded) return page([item({ id: 2 })], 'c1');
      return page([item({ id: 99 })], null);
    });
    await expect(collectAllDetails(fetchPage)).rejects.toThrow('已取消导出');
    expect(fetchPage.mock.calls).toEqual([[null], [padded]]);
  });

  it.each(['\u00a0', '\u2003', '\uFEFF', '\u000b', '\u000c'])(
    'preserves non-transport whitespace %j at the cursor boundary for backend validation',
    async (character) => {
      const token = character + 'c1';
      const fetchPage = vi.fn(async (cursor: string | null) => {
        if (cursor === null) return page([item()], 'c1');
        if (cursor === 'c1') return page([item({ id: 2 })], token);
        throw new Error('backend rejected opaque token');
      });
      await expect(collectAllDetails(fetchPage)).rejects.toThrow('backend rejected opaque token');
      expect(fetchPage.mock.calls).toEqual([[null], ['c1'], [token]]);
    },
  );

  it('does not treat a NBSP-only opaque token as the backend ASCII empty cursor', async () => {
    const token = '\u00a0';
    const fetchPage = vi.fn(async (cursor: string | null) => {
      if (cursor === null) return page([item()], token);
      throw new Error('backend rejected opaque token');
    });
    await expect(collectAllDetails(fetchPage)).rejects.toThrow('backend rejected opaque token');
    expect(fetchPage.mock.calls).toEqual([[null], [token]]);
  });
});
