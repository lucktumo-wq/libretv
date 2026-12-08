const IA_ORIGIN = 'https://archive.org';
const PAGE_SIZE = 20;
const MAX_PAGE = 1000;
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'avi', 'mpg', 'mpeg', 'mkv']);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status >= 400 ? 'no-store' : 'public, max-age=60',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function errorJson(message, status = 502) {
  return json({ code: 0, msg: message, error: message, page: 1, pagecount: 1, limit: PAGE_SIZE, total: 0, list: [] }, status);
}

function escapeLucenePhrase(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function encodeArchivePath(value) {
  return value.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function getExtension(name) {
  const match = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function isPlayableVideo(file) {
  if (!file || typeof file.name !== 'string' || file.private === 'true' || file.private === true) return false;
  return VIDEO_EXTENSIONS.has(getExtension(file.name));
}

function selectVideoFile(files) {
  return files.filter(isPlayableVideo).sort((a, b) => {
    const rank = (file) => {
      const ext = getExtension(file.name);
      return ext === 'mp4' ? 0 : ext === 'm4v' ? 1 : ext === 'webm' ? 2 : 3;
    };
    const byFormat = rank(a) - rank(b);
    if (byFormat) return byFormat;
    return Number(b.size || 0) - Number(a.size || 0);
  })[0];
}

function normalizeDescription(value) {
  if (Array.isArray(value)) return value.join('\n').slice(0, 5000);
  return typeof value === 'string' ? value.slice(0, 5000) : '';
}

async function fetchJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Internet Archive 返回 HTTP ' + response.status);
  return response.json();
}

async function searchVideos(url, fetchImpl) {
  const keyword = (url.searchParams.get('wd') || '').trim();
  if (!keyword || keyword.length > 100) return errorJson('搜索关键词无效', 400);

  const requestedPage = Number.parseInt(url.searchParams.get('pg') || '1', 10);
  const page = Math.min(MAX_PAGE, Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1));
  const escaped = escapeLucenePhrase(keyword);
  const query = 'mediatype:movies AND (title:"' + escaped + '" OR description:"' + escaped + '")';
  const params = new URLSearchParams({ q: query, rows: String(PAGE_SIZE), page: String(page), output: 'json' });
  for (const field of ['identifier', 'title', 'year', 'description', 'creator']) params.append('fl[]', field);
  params.append('sort[]', 'downloads desc');

  const data = await fetchJson(IA_ORIGIN + '/advancedsearch.php?' + params.toString(), fetchImpl);
  const response = data && data.response;
  if (!response || !Array.isArray(response.docs)) throw new Error('Internet Archive 搜索响应格式异常');

  const total = Math.max(0, Number(response.numFound) || 0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const list = response.docs
    .filter((item) => item && typeof item.identifier === 'string' && item.identifier)
    .map((item) => ({
      vod_id: item.identifier,
      vod_name: String(item.title || item.identifier),
      vod_pic: IA_ORIGIN + '/services/img/' + encodeURIComponent(item.identifier),
      vod_year: item.year == null ? '' : String(item.year),
      vod_remarks: String(item.creator || 'Internet Archive'),
      vod_content: normalizeDescription(item.description),
    }));

  return json({
    code: 1,
    msg: 'ok',
    page,
    pagecount: Math.min(MAX_PAGE, totalPages),
    limit: PAGE_SIZE,
    total,
    list,
  });
}

async function getVideoDetail(url, fetchImpl) {
  const id = (url.searchParams.get('ids') || '').trim();
  if (!/^[a-zA-Z0-9._-]{1,200}$/.test(id)) return errorJson('无效的视频 ID', 400);

  const metadata = await fetchJson(IA_ORIGIN + '/metadata/' + encodeURIComponent(id), fetchImpl);
  const meta = metadata && metadata.metadata ? metadata.metadata : {};
  const file = selectVideoFile(Array.isArray(metadata && metadata.files) ? metadata.files : []);
  const title = String(meta.title || id);
  const playUrl = file
    ? '正片$' + IA_ORIGIN + '/download/' + encodeURIComponent(id) + '/' + encodeArchivePath(file.name)
    : '';

  return json({
    code: 1,
    msg: 'ok',
    page: 1,
    pagecount: 1,
    limit: 1,
    total: 1,
    list: [{
      vod_id: id,
      vod_name: title,
      vod_pic: IA_ORIGIN + '/services/img/' + encodeURIComponent(id),
      vod_year: meta.year == null ? '' : String(meta.year),
      vod_remarks: 'Internet Archive',
      vod_content: normalizeDescription(meta.description),
      vod_play_from: 'Internet Archive',
      vod_play_url: playUrl,
    }],
  });
}

export async function handleRequest(request, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
      },
    });
  }
  if (request.method !== 'GET') return errorJson('仅支持 GET 请求', 405);
  if (url.searchParams.get('ac') !== 'videolist') {
    return errorJson('不支持的接口类型；请使用 ?ac=videolist', 400);
  }

  try {
    if (url.searchParams.has('ids')) return await getVideoDetail(url, fetchImpl);
    return await searchVideos(url, fetchImpl);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internet Archive 请求失败';
    return errorJson(message, 502);
  }
}

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
