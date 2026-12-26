# 名将重温

https://www.liaoxingyi.com/ufc-legends/ ，记录看过哪些 UFC 经典比赛。

## 数据怎么来

服务器上的 `ufc-legends-sync` 常驻运行，从 UFC 官方接口拿赛程、赛果、战绩和技术统计，从 jp.ufc.com 拿排名和照片，写成静态 JSON。

| 内容 | 频率 |
| --- | --- |
| 正在进行的比赛 | 15 秒 |
| 即将开始的赛事 | 10 分钟到 6 小时，越近越勤 |
| 新公布的赛事 | 1 小时 |
| 排名 | 6 小时 |
| 历史赛事复查（改判、战绩更正） | 每 10 分钟一场，轮流 |

页面每 60 秒（比赛时 15 秒）看一次 `data/status.json`，有变化才重新下载。数据源断掉时，线上保留上一版。

新比赛打完自动上架的条件：名单选手参加，并且是冠军战、头条主赛、当晚最佳战斗，或两位名单选手互相交手。登录后也可以在页面上手动上架、下架，或增减选手。

## 目录

- `web/`：页面（Vite、Preact、TypeScript）
- `server/sync.py`、`build.py`：同步和生成数据
- `server/api.py`：登录、观看记录、片架管理
- `seed/`：人工内容。`hooks.json` 看前介绍（不剧透），`notes.json` 看后点评，`names.json` 中文名，`roster.json` 初始名单
- `scripts/font.py`：重新裁标题字体
- `scripts/art.py`：从插画原图生成小尺寸版本

## 字体

标题用站酷庆科黄油体，英文和数字用 Archivo，都裁成了子集。两者按 SIL Open Font License 1.1 授权，许可证在 `licenses/`。选手照片来自 UFC 官网，不在仓库里。

## 发布

```sh
./deploy/deploy.sh
```

会先跑测试和构建。`data/`、`p/`（照片）和观看记录只在服务器上，脚本不碰。

## 服务器

- 页面：`/var/www/html/ufc-legends`
- 程序：`/opt/ufc-legends`
- 观看记录：`/var/lib/ufc-legends-auth/state.db`；比赛库 `feed.db` 同目录，丢了可以用 `sync.py import 1400` 重建
- 账号配置：`/etc/ufc-legends-auth.env`
- 日志：`journalctl -u ufc-legends-sync -f`
