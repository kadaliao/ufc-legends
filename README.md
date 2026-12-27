# 名将重温

https://kadaliao.github.io/ufc-legends/

记录看过哪些 UFC 经典比赛。没看过的比赛默认不剧透，赛程和赛果自动更新。打开就能用，不用注册。

## 记录存在哪

只存在你自己的浏览器里（localStorage），没有服务器，别人看不到。

- 清除浏览数据、换浏览器、换设备，记录都不会跟过去。
- 在“记录”页可以导出成文件或文字，到新设备上导入。导入是合并，不会删掉现有的记录。
- Safari 会清掉一段时间没打开的网站数据，用 Safari 的话记得偶尔导出一份，或者把网站添加到主屏幕。

## 数据怎么来

GitHub Actions 定时跑 `.github/workflows/site.yml`：从 UFC 官方接口拿赛程、赛果、战绩和技术统计，从 jp.ufc.com 拿排名和照片，生成静态文件，发布到 GitHub Pages。比赛进行时，页面每 15 秒直接读一次官方接口，不用等定时任务。

定时设的是每小时四次，但 GitHub 忙的时候会推迟或跳过，实际可能隔几个小时才更新一次。急着更新可以在 Actions 页手动运行。

比赛库和照片不进仓库，靠 Actions 缓存保留，缓存没了会自动从头重建。某次更新失败时，网站保留上一版。

新比赛打完自动上架的条件：名单选手参加，并且是冠军战、头条主赛、当晚最佳战斗，或两位名单选手互相交手。

## 调整片架和选手名单

改 `seed/overrides.json`，推送后自动更新。编号在网址里：比赛是 `#/t/编号`，选手是 `#/f/编号`。

```json
{
  "shelf": { "12774": false, "8490": true },
  "roster": { "3433": "阿斯皮纳尔", "4270": false }
}
```

`shelf` 里 `true` 是上架，`false` 是下架；`roster` 里写中文名是加人，`false` 是移出。

## 目录

- `web/`：页面（Vite、Preact、TypeScript）
- `sync/`：抓取和生成数据
- `seed/`：人工内容。`hooks.json` 看前介绍（不剧透），`notes.json` 看后点评，`names.json` 中文名，`roster.json` 初始名单
- `scripts/font.py`：重新裁标题字体
- `scripts/art.py`：从插画原图生成小尺寸版本

## 本地开发

```sh
python3 -m unittest sync/test_run.py
cd web && npm install && npm run dev
```

开发时的数据和照片直接用线上的。推送到 `master` 会自动测试、构建和发布。

## 字体

标题用站酷庆科黄油体，英文和数字用 Archivo，都裁成了子集。两者按 SIL Open Font License 1.1 授权，许可证在 `licenses/`。选手照片来自 UFC 官网，不在仓库里。
