import { describe, expect, it, vi } from 'vitest';
import { handleRequest } from './index.mjs';

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Archive Apple CMS Worker', () => {
  it('将 Internet Archive 搜索结果转换为 Apple CMS list', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({
      response: {
        numFound: 21,
        docs: [{ identifier: 'sample-film', title: 'Sample Film', year: 2024, creator: 'Archive User' }],
      },
    }));
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&wd=sample%20film&pg=1'),
      fetchImpl,
    );
    const body = await result.json();

    expect(result.status).toBe(200);
    expect(body).toMatchObject({
      code: 1,
      page: 1,
      pagecount: 2,
      total: 21,
      list: [{ vod_id: 'sample-film', vod_name: 'Sample Film', vod_year: '2024' }],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain('/advancedsearch.php?');
    expect(fetchImpl.mock.calls[0][0]).toContain('mediatype%3Amovies');
  });

  it('允许访问第 51 页，并使返回页数与可访问上限一致', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({
      response: {
        numFound: 11895,
        docs: [{ identifier: 'page-51-film', title: 'Page 51 Film' }],
      },
    }));
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&wd=star%20wars&pg=51'),
      fetchImpl,
    );
    const body = await result.json();
    const requestedUrl = new URL(fetchImpl.mock.calls[0][0]);

    expect(result.status).toBe(200);
    expect(requestedUrl.searchParams.get('page')).toBe('51');
    expect(body).toMatchObject({ code: 1, page: 51, pagecount: 595, total: 11895 });
  });

  it('将 Archive 元数据中的 MP4 转成可播放详情地址', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({
      metadata: { title: 'Sample Film', year: 2024, description: 'A public video' },
      files: [
        { name: 'sample-film_meta.xml', format: 'Metadata' },
        { name: 'sample film.mp4', format: 'MPEG4', size: '12345' },
      ],
    }));
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&ids=sample-film'),
      fetchImpl,
    );
    const body = await result.json();

    expect(result.status).toBe(200);
    expect(body.list[0].vod_play_from).toBe('Internet Archive');
    expect(body.list[0].vod_play_url).toContain('正片$https://archive.org/download/sample-film/sample%20film.mp4');
    expect(body.list[0].vod_content).toBe('A public video');
  });

  it('无视频文件时返回有效 CMS 详情但不伪造播放地址', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({
      metadata: { title: 'No Video' },
      files: [{ name: 'metadata.xml', format: 'Metadata' }],
    }));
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&ids=no-video'),
      fetchImpl,
    );
    const body = await result.json();

    expect(result.status).toBe(200);
    expect(body.list[0].vod_play_url).toBe('');
  });

  it('允许包含点号的 Internet Archive identifier 并正常查询详情', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({
      metadata: { title: 'Dotted Identifier Film' },
      files: [{ name: 'film.mp4', format: 'MPEG4', size: '1000' }],
    }));
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&ids=archive.film.2024'),
      fetchImpl,
    );
    const body = await result.json();

    expect(result.status).toBe(200);
    expect(body.list[0].vod_id).toBe('archive.film.2024');
    expect(body.list[0].vod_play_url).toContain('/download/archive.film.2024/film.mp4');
  });

  it('错误响应不设置可缓存的公共缓存头', async () => {
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&wd=sample'),
      vi.fn().mockResolvedValue(new Response('upstream unavailable', { status: 503 })),
    );

    expect(result.status).toBe(502);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
  });

  it('拒绝缺失关键词和非法 ID', async () => {
    const missingKeyword = await handleRequest(
      new Request('https://worker.example/?ac=videolist'),
      vi.fn(),
    );
    const invalidId = await handleRequest(
      new Request('https://worker.example/?ac=videolist&ids=../secret'),
      vi.fn(),
    );

    expect(missingKeyword.status).toBe(400);
    expect(invalidId.status).toBe(400);
  });

  it('上游失败时返回 HTTP 502，不伪装成空搜索结果', async () => {
    const result = await handleRequest(
      new Request('https://worker.example/?ac=videolist&wd=sample'),
      vi.fn().mockResolvedValue(new Response('upstream unavailable', { status: 503 })),
    );
    const body = await result.json();

    expect(result.status).toBe(502);
    expect(body.list).toEqual([]);
    expect(body.error).toContain('HTTP 503');
  });
});
