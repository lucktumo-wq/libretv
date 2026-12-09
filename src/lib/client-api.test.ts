import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './client-api';
import type { SearchResponse, SearchStreamEvent, SourceConfig, SourceSearchOutcome } from './types';

const source: SourceConfig = {
  key: 'test',
  name: '测试源',
  url: 'https://example.com/api.php/provide/vod',
};

const item = {
  sourceKey: 'test',
  sourceName: '测试源',
  vodId: '1',
  name: '测试影片',
};

const success: SearchResponse = { list: [item], failures: [] };

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function ndjsonResponse(events: SearchStreamEvent[]): Response {
  return new Response(events.map((event) => JSON.stringify(event)).join('\n') + '\n', {
    headers: { 'Content-Type': 'application/x-ndjson' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api.search 流式回退', () => {
  it('正常收到 done 事件时不发起普通 JSON 请求', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ndjsonResponse([
      { type: 'done', list: success.list, failures: [] },
    ]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.search('测试影片', [source], true, { onSource: vi.fn() })).resolves.toEqual(success);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('stream=1');
  });

  it('流式请求建立连接失败时回退到普通 JSON', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('network error'))
      .mockResolvedValueOnce(jsonResponse(success));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.search('测试影片', [source], true, { onSource: vi.fn() })).resolves.toEqual(success);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe('/api/search');
  });

  it('流正常结束但缺少 done 事件时回退到普通 JSON', async () => {
    const sourceEvent: SearchStreamEvent = {
      type: 'source',
      sourceKey: 'test',
      ok: true,
      list: [item],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ndjsonResponse([sourceEvent]))
      .mockResolvedValueOnce(jsonResponse(success));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.search('测试影片', [source], true, { onSource: vi.fn() })).resolves.toEqual(success);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('流中断且普通 JSON 成功时返回完整结果', async () => {
    const partial: SourceSearchOutcome = { sourceKey: 'test', ok: true, list: [item] };
    // 注意：ReadableStream 一旦 error()，尚未被读走的已入队数据会被丢弃。
    // 因此必须先让 reader 读走这一行，再在 pull() 里触发中断，
    // 否则这行 source 事件永远到不了消费方，onSource 一次也不会被调用。
    const brokenStream = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'source', ...partial }) + '\n'));
      },
      pull(controller) {
        controller.error(new Error('connection reset'));
      },
    }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(brokenStream)
      .mockResolvedValueOnce(jsonResponse(success));
    vi.stubGlobal('fetch', fetchMock);
    const onSource = vi.fn();

    await expect(api.search('测试影片', [source], true, { onSource })).resolves.toEqual(success);
    expect(onSource).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('流中断且回退失败时保留已收到的部分结果', async () => {
    const partial: SourceSearchOutcome = { sourceKey: 'test', ok: true, list: [item] };
    // 注意：ReadableStream 一旦 error()，尚未被读走的已入队数据会被丢弃。
    // 因此必须先让 reader 读走这一行，再在 pull() 里触发中断，
    // 否则这行 source 事件永远到不了消费方，onSource 一次也不会被调用。
    const brokenStream = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'source', ...partial }) + '\n'));
      },
      pull(controller) {
        controller.error(new Error('connection reset'));
      },
    }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(brokenStream)
      .mockRejectedValueOnce(new TypeError('fallback failed'));
    vi.stubGlobal('fetch', fetchMock);
    const onSource = vi.fn();

    await expect(api.search('测试影片', [source], true, { onSource })).resolves.toEqual(success);
    expect(onSource).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('用户主动取消时不触发普通 JSON 回退', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('Aborted', 'AbortError');
    const fetchMock = vi.fn().mockRejectedValue(abortError);
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.search('测试影片', [source], true, {
      signal: controller.signal,
      onSource: vi.fn(),
    })).rejects.toBe(abortError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('503 服务器未配置不会被回退逻辑吞掉', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });

    await expect(api.search('测试影片', [source], true, { onSource: vi.fn() }))
      .rejects.toMatchObject({ name: 'ApiError', status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('401 登录失效不会被回退逻辑吞掉', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });

    await expect(api.search('测试影片', [source], true, { onSource: vi.fn() }))
      .rejects.toMatchObject({ name: 'ApiError', status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
