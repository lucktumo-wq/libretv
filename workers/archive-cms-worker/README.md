# Internet Archive → Apple CMS Worker

这个 Worker 把 Internet Archive 的公开电影/视频元数据转换成 LibreTV 点播源需要的 Apple CMS JSON 结构。

## 接口

将 Worker 根地址作为 LibreTV「设置 → 源管理 → 点播源 → 添加 API」中的接口地址：

~~~text
https://<你的-worker>.workers.dev/
~~~

搜索：
~~~text
GET /?ac=videolist&wd=关键词&pg=1
~~~

详情：
~~~text
GET /?ac=videolist&ids=<Internet-Archive-identifier>
~~~

搜索响应包含 list 数组、pagecount、total；详情响应将可播放的视频文件转换为 vod_play_url。Worker 不会把 HTML 或 Hello World 当成有效数据源。

## 部署到你现有的 Worker

### Cloudflare Dashboard（手机浏览器也可）

1. 打开 Cloudflare Dashboard → Workers & Pages。
2. 找到现有 Worker：aged-meadow-41cclibretv-open-api。
3. 进入 Edit code。
4. 用本目录的 index.mjs 全文替换编辑器里的旧代码。
5. 保存并部署（Deploy）。
6. 用下面的地址测试搜索接口：

~~~text
https://aged-meadow-41cclibretv-open-api.lucktumo.workers.dev/?ac=videolist&wd=star%20wars
~~~

正常响应应为 JSON，且顶层包含 code、pagecount、total、list。list 是数组；每项至少包含 vod_id、vod_name、vod_pic。

### Wrangler

在本目录执行：

~~~sh
npx wrangler deploy
~~~

部署前确认已登录 Cloudflare，且当前账户有权更新上述 Worker。不要改成新 Worker 名称，否则原有 LibreTV 数据源 URL 不会自动更新。

## 限制说明

- 搜索只查询 Internet Archive 的 mediatype:movies，并匹配标题或描述。
- 详情优先选一个可识别的视频文件（MP4 优先），并使用 Archive 原始下载地址播放。
- Internet Archive 的条目质量、文件是否可播放、版权状态和可用性由 Archive 条目本身决定；此 Worker 不代表所有条目均为公有领域作品。
- 此 Worker 不做代理转码、不绕过访问限制，也不保证每个 Archive 条目都有视频文件。
