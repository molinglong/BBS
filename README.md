# 论坛（luntan）

本机 / 局域网小圈子论坛，自行开发。v1 设计：无需注册登录，填用户名即可发帖回复。

## 怎么启动

1. 双击 `start-forum.bat`（会先跑数据库迁移，再以生产模式启动并进程守护，崩溃 2 秒后自动拉起）。
2. 浏览器打开 `http://<本机局域网IP>:3457`（端口在 `.env.local` 的 `PORT` 里）。
3. 停止服务：关闭启动窗口或 Ctrl+C。

首次使用或换环境先确认：本机 PostgreSQL 已启动，且存在 `luntan` 数据库（`scripts/migrate.mjs` 只建表不建库）。

## 管理后台

- 地址：`/admin`
- 口令：本机 `.env.local` 里的 `ADMIN_PASSWORD`
- 能力：置顶/取消置顶、锁定/解锁、删除/恢复帖子；在帖子详情页可删除单条回复。

## 功能规则（v1）

- 发帖/回帖只需填用户名（浏览器会记住上次填写的名字），无需注册登录，也无需任何口令。
- 发帖后 **15 分钟内**，在同一个浏览器里可编辑自己的帖子和回复（凭浏览器 localStorage 里的编辑令牌，换浏览器/清缓存即失效）；**删除仅管理员可操作**（管理后台或帖子页的管理员删除按钮）。
- 无登录 = 任何人可填写任意用户名，只适合局域网 / 可信小圈子。

## 稳定性配套

- **健康检查**：`GET /api/health` 返回 `{ ok: true, db: 'up' }`。
- **日志**：`logs/forum.log`（追加写入，包含服务输出与重启记录）。
- **进程守护**：`scripts/supervisor.mjs` 启动 Next 子进程，退出后 2 秒自动重启；60 秒内超过 10 次重启会等待 30 秒。
- **限流**（内存计数，重启清零）：发帖 30 次 / 10 分钟，回复 120 次 / 10 分钟，管理口令尝试 10 次 / 10 分钟，编辑 120 次 / 10 分钟。
- **备份**：双击 `backup-forum.bat`，或用 `npm run backup`。导出到 `backups/luntan-YYYYMMDD-HHMMSS.sql`，自动只保留最近 7 份。需要时用系统任务计划定时跑：
  ```
  schtasks /Create /SC DAILY /ST 03:00 /TN "luntan-backup" /TR "cmd /c \"C:\Users\shaoyunb\Downloads\luntan\backup-forum.bat\""
  ```
  （backup-forum.bat 末尾有 pause，挂计划任务前建议改用 `node scripts\backup.mjs` 直接执行。）
- **防火墙**：只对局域网开放 3457 入站（首次运行时 Windows 可能弹出防火墙提示，勾选专用网络即可）。

## 怎么改 / 错了怎么办

- **改表结构**：在 `migrations/` 下新增 `002_xxx.sql`（只追加，不改旧文件）。下次启动时 supervisor 会自动执行未应用的迁移；改前先跑一次备份。
- **回滚代码**：本目录是 git 仓库，`git checkout <上一版本>` 即可；数据库独立于其它服务，回滚代码不影响数据。
- **数据恢复到备份**：
  ```
  "D:\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -U admin -d luntan -f backups\luntan-YYYYMMDD-HHMMSS.sql
  ```
  恢复前先把服务停掉，并建议先 `DROP TABLE` 或建新库导入，避免重复插入冲突。
- **出错排查**：先看 `logs/forum.log`，再访问 `/api/health` 判断数据库是否连通。

## 目录

```
migrations/          数据库迁移 SQL
scripts/             migrate / backup / supervisor
src/app/             页面与 API 路由
src/components/      交互组件
src/lib/             校验、鉴权、限流、格式化
.env.local           本机密钥与数据库连接（不入库）
backups/ logs/       运行时产物（不入库）
```

## 公网部署（VPS）

- 地址：`https://lt.五羊.top`（punycode `lt.xn--dlqp70j.top`，A 记录直连 VPS（`<vps-ip>`），阿里云 DNS 直连，未套 CDN）
- 服务器目录 `/opt/luntan`：`docker-compose.yml`（`luntan-app` + `luntan-db` 两个容器）、`.env`（secrets，600）、`pgdata/`（数据库卷）
- app 只绑 `127.0.0.1:3458`，由宿主 nginx `/etc/nginx/conf.d/lt.xn--dlqp70j.top.conf` 反代；证书 `/etc/letsencrypt/live/lt.xn--dlqp70j.top/`（certbot webroot + 系统 timer 自动续期）
- 数据库不对外暴露端口；`restart: unless-stopped` 开机自启
- 备份：宿主 cron 每天 4:30 跑 `/opt/luntan/backup.sh` → `/opt/luntan-backups/luntan-YYYYMMDD-HHMMSS.sql.gz`，保留 7 份，日志 `/var/log/luntan-backup.log`
- 恢复命令：
  ```
  zcat /opt/luntan-backups/luntan-<时间>.sql.gz | docker exec -i luntan-db psql -U luntan -d luntan
  ```
- 更新上线：本地改完推送源码（tar 排除 node_modules/.next/.env.local/logs/backups/.git）到 `/opt/luntan` → `cd /opt/luntan && docker compose up -d --build`；启动时自动跑未应用的迁移。注意 tar 只覆盖/新增不删除：本地删过的文件要在 VPS 上手工 `rm`（否则旧文件会留在镜像里导致构建报错）
- 人机验证（Cap）env：`/opt/luntan/.env` 需新增 `CAP_SECRET`（`openssl rand -hex 32`，≥32 位，所有实例一致）与 `CAP_SMOKE_TOKEN`（`openssl rand -hex 24`，给 `prod-smoke.mjs` 的 `x-luntan-smoke` 免验证头用，留空则该脚本拒绝运行）；`docker-compose.yml` 已透传这两个变量；求解器 WASM 等静态资源在 `public/cap/`，随镜像 `COPY public` 进容器，不依赖 jsDelivr
- 回滚：`git checkout <旧版本>` 后重新上传并 `docker compose up -d --build`；数据库迁移只追加，数据卷独立，回滚代码不影响数据
- 生产冒烟（在 VPS 上跑，读 `/opt/luntan/.env`）：`scp scripts/prod-smoke.mjs root@<vps-ip>:/tmp/` → `SMOKE_BASE=https://lt.xn--dlqp70j.top node /tmp/prod-smoke.mjs`。测试数据带唯一 marker（脚本开头打印 `SMOKE_MARKER=`），结束只按 marker 定向删除：`docker exec luntan-db psql -U luntan -d luntan -c "DELETE FROM replies WHERE body LIKE '%<marker>%'; DELETE FROM topics WHERE title = '生产冒烟测试帖-<marker>';"`，并可按需清理 `admin_audit WHERE ip IN ('<vps-ip>','local')`
- **运维红线**：严禁对生产库执行 `TRUNCATE` / 清空全表（2026-12-15 事故：部署后清库把用户刚发的帖子清掉了）；每次部署/重建容器前先在 VPS 跑 `/opt/luntan/backup.sh` 留一份快照；备份 cron 现为每天 4:30/10:30/16:30/22:30，保留 28 份
- nginx 关键点：`X-Forwarded-For` 用 `$remote_addr` 覆写（不 append），防止客户端伪造 IP 绕过限流
- 安全边界：真实 IP 限流 + Origin 校验；无账号体系、无发帖口令（任何能访问站点的人都能发帖），昵称可冒用

## 安全加固（P0+P2）

- **限流（PostgreSQL 持久化，表 `rate_limits`，重启不清零）**：
  - 发帖：5 次/分钟 + 20 次/小时/每 IP；同 IP 两次发帖冷却：首次 30 秒、后续 15 秒
  - 回复：15 次/分钟 + 100 次/小时/每 IP
  - 编辑：120 次/10 分钟；管理登录：连续失败 5 次锁 10 分钟（`adminfail:<ip>`）
- **nginx 层**（`deploy/nginx-lt.conf`）：每 IP `10r/s`（burst 30 nodelay）+ 并发连接 30，超限返回 429；`X-Forwarded-For` 用 `$remote_addr` 覆写防伪造
- **表单防脚本**：隐藏蜜罐字段 `hp`（机器人会填）+ 提交最短停留 800ms（`elapsedMs`），服务端校验不通过返回 400
- **保留昵称**：禁止 `admin*`、`root`、`moderator`、`管理员/版主/超管/站长/官方` 等，另剔除零宽字符防伪冒
- **响应头**：`Content-Security-Policy`（`script-src 'self' 'unsafe-inline'` 为 Next 内联脚本所需，仍挡外部脚本/图片/表单/嵌入）、`Strict-Transport-Security`、`Permissions-Policy`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`
- **管理员会话**：cookie `HttpOnly` + `SameSite=Lax` + 生产 HTTPS 下 `Secure`；有效期 12 小时（原 7 天）
- **管理审计**：`admin_audit` 表记录登录与所有删除/锁定/置顶/恢复操作（操作、对象、IP、时间），`/admin` 页底部“最近管理操作”展示最近 50 条
- **Docker 加固**：app 容器 `no-new-privileges`、`cap_drop: ALL`、`init: true`、非 root 用户 `app`；`node:24-alpine` 与 `postgres:18-alpine` 用 digest 钉死
- **异地备份**：本机计划任务 `luntan-offsite-backup`（每日 12:30）运行 `pull-offsite-backup.bat` → `scripts/pull-offsite-backup.mjs` 从 VPS 拉最新 `.sql.gz` 到本机 `backups-offsite/`，保留 7 份，日志 `logs/pull-offsite.log`。删除任务：`schtasks /Delete /TN "luntan-offsite-backup" /F`
- **迁移**：`migrations/002_security.sql`（`rate_limits`、`admin_audit`）

## 敏感词审核（Sensitive-lexicon）

- **词库来源**：https://github.com/konsheng/Sensitive-lexicon （MIT，许可见 `lexicon/LICENSE`）。18 个 txt 放在 `lexicon/files/`（ASCII 文件名），`lexicon/manifest.json` 声明每个来源的标签与默认启用状态
- **导入**：`scripts/import-lexicon.mjs` 读 manifest+文件，按内容 hash 判断是否重导（`lexicon_meta`），写入 `sensitive_sources` / `sensitive_words` / `sensitive_custom_words`；容器/本地 supervisor 启动时自动执行
- **默认启用（核心 7 个，约 1.7 万词，其中 1.46 万是非法网址）**：色情类型、色情词库、暴恐词库、涉枪涉爆、反动词库、政治类型、非法网址
- **已导入但默认关闭**（误杀高，可在 `/admin` 一键启用）：广告类型、COVID-19、GFW补充、民生词库、网易前端过滤、补充词库、贪腐词库、其他词库、零时-Tencent、微信输入法、新思想启蒙
- **命中处理**：用户名命中 → 直接拒绝（"该用户名不可用，请换一个"）；帖子/回复/编辑命中 → 标 `is_pending`，公开列表/详情/待审回复不显示、不计入回复数，提交者看到"审核中/已提交审核"；管理员在 `/admin`「待审核」区通过或删除（通过回复时才计入 `reply_count` 与 `last_reply_at`）
- **匹配**：NFKC + 小写 + 去零宽字符 + 去空白/标点后做 Aho-Corasick 匹配（防 `0000 qq cn` 类拆字绕过）；内存自动机缓存 60 秒，管理端改动即时失效重建；导入时过滤单字符与短于 3 的纯 ASCII 词（防英文误杀）
- **管理端**：`/admin`「敏感词库」可看各来源词数、启用/停用来源、增删自定义词（同样触发待审）；所有操作写入 `admin_audit`
- **词库更新**：替换 `lexicon/files` 与 `manifest.json` 后跑 `node scripts/import-lexicon.mjs`（或重建容器自动检测 hash）；来源 `enabled` 状态只在首次插入时取 manifest，之后以管理端开关为准
- **迁移**：`migrations/003_lexicon.sql`（`is_pending` 列、词库相关表）

## 安全 A 组加固（应急 / 封禁 / 会话 / 提醒）

- **应急只读开关**：`/admin` 顶部「开启只读维护」/「恢复正常发帖」（也可 `.env` 设 `FORUM_READONLY=1` 强制）；开启后发帖/回复/编辑全部 403，`/new` 与帖子页显示维护提示；设置存 `site_settings.readonly`
- **发帖 IP 记录 + 封禁 + 清理**：`topics.author_ip` / `replies.author_ip`（仅管理员可见，30 天后自动置空）；`ip_bans` 表（永久或按小时）；被禁 IP 发帖/回复/编辑返回 403；`/admin`「封禁 IP」区可手动封禁/解封，每条帖子/待审项旁有「封禁 IP」「清内容」（软删除该 IP 全部帖子与回复并重算回复数）；接口 `/api/admin/ipban`（POST/DELETE）、`/api/admin/ip-clean`、`/api/admin/settings`
- **管理员会话可吊销**：cookie 改为随机 token，服务端 `admin_sessions` 表存哈希 + 12h 过期；`/admin` 顶部「退出所有设备」清空全部会话（`POST /api/admin/logout {all:true}`）；升级后旧 cookie 全部失效需重新登录
- **提醒 webhook**：`.env` 设 `NOTIFY_WEBHOOK_URL`（钉钉/飞书群机器人地址，留空不发送）→ 待审新帖/回复/编辑、管理后台连续 5 次口令错误锁定、`backup.sh` 备份失败或磁盘 ≥85% 时会推送文本消息
- **迁移**：`migrations/005_security_a.sql`

## 人机验证（Cap）

- **方案**：自托管开源 [Cap](https://github.com/tiagozip/cap)（Apache-2.0）：服务端无状态库 `capjs-core`（`generateChallenge` / `validateChallenge`，HMAC 签名 JWT 挑战，内置 HashWX PoW + instrumentation 真实浏览器检测），前端 `cap-widget` Web Component；不需要额外容器
- **强制范围**：发帖、回复、楼中楼、注册 —— **无论是否登录一律必须通过**（2026-12-16 起登录用户不再豁免；旧自研 SHA-256 PoW 已整体移除：`/api/challenge`、`pow_challenges` 表、`src/lib/{pow,powClient,sha256}.ts`）
- **流程**：表单不常驻显示验证框；点击「发布/发送/注册」且原生校验通过后，`CapModal`（`src/components/CapModal.tsx`）自动弹出对话框并自动开始验证（内嵌 `<CapWidget>`：`src/components/CapWidget.tsx`，`data-cap-api-endpoint="/api/cap/"`、`data-cap-lang="zh-cn"`），**验证通过才发送请求**；取消 / Esc / 点遮罩则不发请求；验证失败弹窗内可「重试」或「取消」。widget `POST /api/cap/challenge` 领取挑战（`format: 2`：`hashwx` + `instrumentation`；`scope=ip:<客户端IP>` 绑定 IP；`blockAutomatedBrowsers: true` 拦截无头/自动化浏览器；`?wasm=0` 降级 `sha256-pow`），本地 WASM 求解后 `POST /api/cap/redeem` 换一次性 token（`${id}:${secret}`，20 分钟有效）；`src/lib/cap.ts` 用 `cap_nonces`（防重放）与 `cap_tokens`（键为 `sha256(secret)`）落库，写接口 `verifyCapRequest` 单次消费校验，缺失/无效/重放均 400「人机验证失败，请刷新页面后重试」
- **静态资源自托管**（国内不依赖 jsDelivr）：`public/cap/{cap_wasm_bg.wasm,hashwx.wasm,pako_inflate.min.js}`（来源 `@cap.js/wasm@0.0.8`、`pako@2.1.0`，留在 devDependencies 仅作版本记录）；`CapWidget.tsx` 在动态 `import('cap-widget')` 前设置 `CAP_CUSTOM_WASM_URL` / `CAP_CUSTOM_HASHWX_URL` / `CAP_PAKO_URL`
- **CSP**（`next.config.ts`）：`script-src` 增加 `'wasm-unsafe-eval'`，新增 `worker-src 'self' blob:`（widget 用 blob Worker 求解；instrumentation 用 srcdoc iframe，现有 `'unsafe-inline'` 已放行）；`connect-src 'self'` 不变
- **env**：`CAP_SECRET`（必需，≥32 字节随机串）、`CAP_SMOKE_TOKEN`（可选，≥16 字节；冒烟脚本带 `x-luntan-smoke` 头免验证，留空禁用）；本机 `.env.local` 已生成，VPS `/opt/luntan/.env` 部署前需补上
- **构建**：`next.config.ts` 设 `serverExternalPackages: ['esbuild']`（`capjs-core` 用 esbuild 压缩 instrumentation 脚本，原生二进制包无法被 Turbopack 打包；运行期缺失时库内自动降级，不影响求解）
- **冒烟**：`smoke.mjs` 直接向 `cap_tokens` 插入测试 token 走真实消费路径（覆盖缺失/无效/重放、登录用户无 token 被拒、`/api/cap/challenge` 与 `/api/cap/redeem` 检查）；`prod-smoke.mjs` 通过 `x-luntan-smoke` 头（读 `/opt/luntan/.env` 的 `CAP_SMOKE_TOKEN`，缺失则退出）
- **迁移**：`migrations/007_cap.sql`（`cap_nonces`、`cap_tokens`，并删除旧 `pow_challenges` 表）

## 图标

- **站点图标**：黑白像素风「B」字标（64 网格手绘，非字体）：`public/favicon.svg`、`public/favicon.ico`（16/32/48）、`public/apple-touch-icon.png`(180)、`public/icon-192.png`、`public/icon-512.png`；`public/manifest.webmanifest` 供安卓添加到桌面；`layout.tsx` 配置 icons/manifest/appleWebApp/themeColor
- **站内图标**：零依赖内联 SVG 图标集 `src/components/icons.tsx`（24 网格、1.6 stroke、方角、currentColor、`1em` 跟随字号）：加号/编辑/删除/图钉/锁/解锁/勾/回复/齿轮/退出/禁止/暂停/播放/时钟/左右箭头/盾牌/恢复/收件箱/搜索/首页/登录/注册
- 已接入：导航（首页、登录、注册、发新帖+、管理齿轮）、列表与详情状态徽章（置顶/锁定/待审核）、编辑/删除/置顶/锁定/通过审核/回复/楼中楼操作、分页上下页箭头、管理后台按钮与分区标题、空状态；帖子楼层与主楼尾部操作按钮为纯图标（带 title/aria-label 悬浮与无障碍提示）
- 新增图标只用内联 SVG，不引外部图片/字体，CSP 无需改动

## 搜索

- **入口**：首页 / 板块页排序栏右侧搜索框（`src/components/SearchBox.tsx`），回车或点「搜索」提交到 `/search?q=...`；结果页顶部也有大搜索框
- **范围**：帖子标题、正文、作者名、回复/楼中楼内容；按帖子聚合，一条回复命中只展示对应帖子一条
- **排序与展示**：标题命中排最前，其余按最后回复时间倒序；每页 20 条分页（保留 `q` 参数）；关键词 `<mark>` 反色高亮；正文命中显示上下文片段；仅回复命中显示「回复中命中 + 回复者 + 片段」；作者命中标注（作者）；空关键词/无结果有提示；`page` 超界 404
- **防滥用**：关键词去首尾空白并截断 50 字；`% _ !` 通配符转义（`ILIKE ... ESCAPE '!'`）；按 IP 限流 30 次/分钟（`search:<ip>`，DB 持久化）；只用参数化查询
- **实现**：`src/app/search/page.tsx`

## 分页与排序

- **帖子列表**（首页 `/`、板块 `/c/<slug>`）：20 条/页，上一页/下一页 + 数字页码（`…` 省略）
  - 排序参数 `sort`：`active`（**默认**，按最后回复时间倒序，置顶优先）、`new`（按发帖时间倒序，时间列显示“发布”）、`replies`（回复最多）、`views`（浏览最多）
- **帖子回复**：20 条/页（`REPLIES_PER_PAGE`，与 `ReplyForm.tsx` 内常量保持一致），楼层号始终是真实楼层，不随排序变化
  - 排序参数 `order`：`asc`（**默认**，时间正序/楼层从低到高）、`desc`（最新在前）
- 翻页链接自动保留当前 `sort` / `order`；`?page=` 超界返回 404
- 实现：`src/lib/sort.ts`、`src/components/Pagination.tsx`、`src/components/SortTabs.tsx`

## 账号系统（登录 / 注册）

- **双轨身份**：游客照旧（填用户名 + PoW + 15 分钟编辑令牌）；注册用户（用户名 + 密码，scrypt 哈希）登录后发帖/回复免填用户名、免 PoW，可**随时编辑**并**软删除**自己的帖子/回复（管理员可恢复）
- **接口**：`POST /api/auth/register|login|logout`、`POST /api/auth/claim`；会话 cookie `luntan_user`（HttpOnly / SameSite=Lax / HTTPS 下 Secure / 30 天滑动过期，存 `user_sessions` 可吊销）
- **注册**：开放注册，需过 PoW + 蜜罐与最短停留；用户名走 `validateUsername`（保留名/敏感词拦截）且不分大小写唯一；密码 8-128 位；限流 3/min + 10/h/IP；**无邮箱找回**，忘记密码由管理员在 `/admin`「用户」重置
- **登录**：失败统一返回「用户名或密码错误」（用户不存在也做一次哈希防计时枚举）；连续失败 10 次锁 10 分钟（IP + 用户名双计数）；被禁用账号返回 403
- **认领游客内容**：登录后在 `/account` 点「认领游客内容」，扫描本机 localStorage 的 `luntan:edit:topic:*` / `luntan:edit:reply:*` 令牌逐条认领（`user_id` 绑定并改写 `author_name` 为账号名），成功后移除本地令牌
- **头像**：`AuthorAvatar` 纯 CSS/SVG —— 游客=幽灵轮廓剪影（`avatar-guest`），登录用户=用户名首字方块（`avatar-user`，黑底白字）；`user_id IS NULL` 的历史内容自动算游客；用于列表、帖子/楼中楼、管理后台
- **管理**：`/admin`「用户」区可禁用/启用（禁用即吊销全部会话）、重置密码（同时吊销会话）；`POST /api/admin/users`（`action: ban|unban|reset`），写 `admin_audit`
- **限流**：登录用户发帖/回复仍按 IP 限流（`topic:*` / `reply:*`）；注册 `reg:min|hr:<ip>`
- **迁移**：`migrations/006_users.sql`（`users`、`user_sessions`、`topics/replies.user_id`）
- **设置页（2026-12-16）**：`/account/settings`（入口：`/account` 头部「设置」）——修改密码（校验当前密码，改后吊销其他设备会话、当前会话保留；限流 `pwchange:<uid>` 10 次/10 分钟）、登录设备列表（`user_sessions` 新增 `id`/`ip`/`user_agent`，迁移 `007_user_sessions_meta.sql`；UA 用 `src/lib/ua.ts` 简化为「浏览器 · 系统」）、退出其他设备/退出单个设备（`POST /api/auth/sessions`，`action: revoke|revoke-others`）、退出当前设备；接口 `POST /api/auth/password`
- **通知中心（2026-12-16，迁移 `008_notifications.sql`）**：有人回复你的帖子/楼层/楼中楼时生成通知（排除自己；待审回复在管理员通过时才发）；顶栏登录态显示「通知」+ 未读数量徽标；`/notifications` 列表（未读黑点、回复摘要、时间、点击「查看」标已读并跳到原帖楼层——顶层回复自动算分页，被删除/待审的目标显示不可用）；「全部标为已读」；接口 `POST /api/notifications/read`（`{id}` 或 `{all:true}`）；实现 `src/lib/notifications.ts`、`NotificationList.tsx`、`/api/notifications/read`
- **关注（2026-12-17，迁移 `009_follows.sql`）**：`follows(follower_id, followee_id)` 联合主键 + `CHECK (follower_id <> followee_id)`；`POST|DELETE /api/users/[username]/follow`（需登录、同源、幂等、不能关注自己/被禁用账号；风控：同一用户 10 分钟内前 10 次免费，超过后每次需带 `capToken`（返回 403 `{needCap:true}`，前端弹 CapModal 人机验证后重试），10 分钟硬上限 120 次返回 429）；主页 `/u/[username]` 头部显示「关注 N · 粉丝 M」链接到 `/u/[username]/following` 与 `/followers`（20/页，每行头像+互关徽章+关注按钮）；别人主页按钮四态：关注 / 回关（TA 关注了你）/ 已关注 / 互相关注（点击已关注/互关确认后取关），游客看到「关注」跳登录；**关注通知**接入通知中心：`notifications.type='follow'`、`topic_id` 可空，仅新产生关注时写入并对同一 actor 未读关注通知去重；**隐私**：`users.follow_list_visibility`（`public`|`users`|`private`，默认 `public`），在 `/account/settings`「隐私」区通过 `POST /api/auth/privacy` 保存，控制主页计数/链接与两个列表页的可见性（`users` 时游客见「仅登录后可见」/列表页提示登录，`private` 时仅本人可见）；实现 `src/lib/follows.ts`、`FollowButton.tsx`、`FollowUserList.tsx`、`PrivacyForm.tsx`
- **关注动态（2026-12-17）**：登录后首页「全部/综合/技术/反馈」板块栏末尾多一个「关注」标签（带关注帖子数，`/?feed=following`），只列我关注的人发的**帖子**（不含回复、不含待审/已删），20/页，翻页与排序（`sort=active|new|replies|views`，默认最新发布）都保留 `feed=following`；游客看不到该标签，直接访问该参数显示登录提示；空态「你关注的人还没有发帖」；实现 `src/app/page.tsx`、`TopicList.tsx`（`emptyText` 可选）、`SortTabs.tsx`（新增 `params` 透传）
- **点赞（2026-12-17，迁移 `010_likes.sql`）**：`likes(user_id, target_type 'topic'|'reply', target_id, created_at)` 联合主键（一人一票）+ `(target_type, target_id)` 索引；仅登录用户可赞（游客点图标跳 `/login`），主贴（1楼）与主回复楼层可赞，楼中楼暂不支持；`POST /api/likes` `{targetType, targetId}` 切换赞/取消赞（`INSERT ... ON CONFLICT DO NOTHING RETURNING` 判定已存在则删除），限流 `like:<uid>` 30 次/分钟，只能赞存在且非删除/待审的内容（404），允许赞自己但不给自赞发通知；被赞时写入 `notifications.type='like'`（帖子赞 `reply_id NULL`、回复赞带 `reply_id`，同一 actor 对同一目标只生成一条，取消赞不撤回）；帖子页服务端聚合本页主贴+回复的赞数与当前用户已赞状态，`LikeButton.tsx` 乐观更新失败回滚；图标 `IconLike`，样式 `.like-btn`（未赞灰线框、已赞黑底反色）

## 收藏 / @提及 / 草稿（2026-12-17，迁移 `016_topic_bookmarks.sql`）

- **收藏帖子**：帖子页操作区「收藏/已收藏」按钮（`BookmarkButton`，未登录跳登录）；`POST|DELETE /api/topics/[id]/bookmark`（需登录、同源、发布态帖子、幂等、限流 `bookmark:<uid>` 120/min）；`/account/bookmarks` 私有列表（20/页，自动过滤已删/待审，行内「取消收藏」）；入口 /account 头部「我的收藏」
- **@提及**：`src/lib/mentions.ts` 提取 `@候选词`（前一个字符是字母/数字/`._-` 时视作邮箱不生效；精确匹配已注册用户名才通知；单条最多 5 人；排除自己；编辑不重复提醒）；`RichText.tsx` 把正文里的合法 `@词` 渲染为链接 `/u/<name>`（未注册词也会链接，点开 404；帖子主楼/主回复/楼中楼生效）；通知 `type='mention'`（发帖、回复/楼中楼、编辑新增、管理员通过待审时触发；游客正文只渲染链接不发通知；已收到回复通知的人不重复发 mention）；通知中心显示「在《帖名》中提到了你」
- **草稿自动保存**：`src/lib/useDraft.ts`（localStorage，400ms 防抖，7 天过期，版本校验/损坏自动清除，空草稿不保存）；发帖 `luntan:draft:topic`（板块+标题+正文）、回复 `reply:<topicId>`、楼中楼 `sub:<replyId>`；恢复时顶部显示「已恢复上次未发布的草稿 · 清除草稿」，提交成功（含进待审）清空；不存图片附件
- **管理端加固/防刷（并行会话同期，迁移 `015_admin_hardening.sql`）**：可选管理 TOTP 二次验证（`ADMIN_TOTP_SECRET` Base32，`scripts/admin-totp.mjs` 生成/取码，留空仍单因素；一次性码表 `admin_totp_used`）；管理员会话绑定 UA 哈希 + `last_seen_at`；注册/改密弱口令校验；内容防刷（`dupCheck.ts`，同身份 10 分钟内重复正文拒绝 409）
- **验证**：本地 43 项 API E2E（收藏+提及）、13 项无头 Edge CDP（草稿）、smoke 302/302；VPS 部署迁移 015/016 应用、prod-smoke 38/38

## 图片附件（2026-12-17，迁移 `012_attachments.sql`；首期仅图片，视频后续）

- **权限**：仅注册用户可上传（游客可看图和视频，`/new` 与回复表单对游客不显示上传控件）；发帖/回复接口若带了非空 `attachmentIds` 但未登录返回 403；楼中楼回复暂不支持图片（400）。
- **上传**：`POST /api/uploads`（同源 + 登录 + 封禁/只读检查；按用户限流 10/min、60/h、200/天；原始二进制 body，限 10MB，流式读取超过即 413）；服务端**按文件魔数**识别 JPG / PNG / GIF / WebP（不信任扩展名与 Content-Type，SVG 等一律拒绝，不支持 HEIC 并提示）；落盘 `uploads/YYYYMM/<32位随机hex>.<ext>`（`UPLOAD_DIR` 可覆盖，默认 `<cwd>/uploads`），返回 `{id, url}`（`/f/<storage_key>`，随机不可枚举）。
- **客户端预压缩（2026-12-17 升级为 QQ 式按体积目标自适应）**（`ImageUploader.tsx`）：选图/粘贴/拖拽后浏览器内用 canvas 缩到长边 ≤ 1600 转 WebP（不支持 WebP 回退 JPEG；GIF 原样保留），**目标每张 ≤300KB**：先在质量 0.42~0.90 间二分找能压进目标的最高质量，仍超标再逐级降分辨率（×0.8 / ×0.64 / ×0.5），最小不低于 16px、不放大原图；手机照片体积大幅下降且**抹掉 EXIF（含定位）**；每项显示处理中/上传中/失败重试/移除，可 Ctrl+V 粘贴截图或把图片拖进发帖/回复/编辑表单，单帖最多 9 张。实测：7MB 2400×1800 PNG → 1600×1200 WebP 126KB；9MB 纯噪声图（最难压）自动降到 800×600 294KB；纯文字截图 1800×1100 → 1600×978 218KB 文字边缘清晰。未做：缩略图分级、服务端重压、HEIC 自动转码（留待后续）。
- **绑定**：发帖/回复提交时只传 `attachmentIds`（本人 24 小时内的未绑定附件才可绑，别人/过期的返回 400；与内容创建同一事务）；编辑时传完整保留列表做对账（新增须为本人未绑定附件，移除即删记录并在提交后删文件；未带 `attachmentIds` 的旧客户端请求不改动附件）；未绑定附件在下一次上传时顺带清理超 24 小时的记录与文件。
- **文件输出**：`GET /f/[...key]` 校验 key 格式防路径穿越，按扩展名映射 Content-Type，`Cache-Control: public, max-age=31536000, immutable`，`nosniff`；CSP `img-src` 增加 `blob:` 供本地预览。
- **展示**：正文下方附件区（`AttachmentGallery.tsx`）：响应式方形缩略图网格，点击开灯箱；待审/删除/锁定等沿用帖子与回复本身可见性，附件跟随隐藏。
- **图片查看器（2026-12-17 完善）**：灯箱底栏 = 缩放组（− / 百分比 / + / 适应）、计数 `N / M`、查看原图、下载（`<a download>`）、举报/登录后举报；多图时底栏上方显示缩略图条（点击切图，当前项高亮）。缩放 100%~500%：按钮 ±50%、滚轮以光标为锚点（指数缩放）、双击/双触以点击点为锚点切 2.2x 或复位、移动端双指捏合（Pointer Events 同时算平移+缩放）、放大后拖动平移（边界钳制）；切换图片/关闭自动复位。手势：未放大时触摸左右轻扫切图；`touch-action: none` + `user-select: none` + `draggable=false` 防浏览器抢手势。键盘：← → 切图、`+`/`-` 缩放、`0` 复位、Esc 逐级（先关举报面板 → 复位缩放 → 关闭灯箱）、输入框聚焦时不抢键。加载体验：加载中提示、失败显示「图片加载失败 + 重试」、相邻图片预加载、`prefers-reduced-motion` 禁用过渡。验证：tsc+build 过、smoke 302 项全过、无头 Chrome 独立 E2E 27 项全过（缩放按钮/双击/滚轮/拖动平移/Esc 逐级/缩略图切图/键盘/遮罩关闭/删文件触发错误态与恢复重试/手机 390 无溢出+轻扫+双触+双指捏合 200%/无控制台报错）+ 截图目检。
- **备份/部署**：`docker-compose.yml` 给 app 加命名卷 `uploads:/app/uploads`，Dockerfile 创建 `/app/uploads` 并属主 `app`；`deploy/backup.sh` 追加媒体附件 tar.gz 备份（保留 7 份）；本地 `uploads/` 已入 `.gitignore`/`.dockerignore`。
- **实现**：`src/lib/attachments*.ts`（`attachmentTypes.ts` 共享类型 + `uploads.ts` 服务端魔数/落盘/绑定对账/孤儿清理）、`src/app/api/uploads/route.ts`、`src/app/f/[...key]/route.ts`、`src/components/ImageUploader.tsx`、`src/components/AttachmentGallery.tsx`；`/api/topics`、`/api/topics/[id]`、`/api/topics/[id]/replies`、`/api/replies/[id]` 增加附件绑定/对账。
- **验证**：本地 `tsc --noEmit` + `next build` 通过；smoke 246 项全过（含附件 8 项）；独立 API E2E 35 项全过（401/413/魔数/越权绑定/楼中楼拒绝/编辑对账/限流/路径穿越）；无头 Chrome CDP 实测 20 项全过（2400×1800 PNG → 2048×1536 压缩上传、粘贴截图、带图发帖、灯箱开关、编辑删图、手机 390px 无横向溢出、游客只读无上传器、无控制台报错）。
- **图片举报（2026-12-17，迁移 `014_attachment_reports.sql`）**：灯箱底栏的「举报」按钮（登录用户可见；游客显示「登录后举报」链接去 `/login`）→ 举报面板选原因（色情低俗 / 暴力血腥 / 违法广告 / 侵权盗图 / 其他+必填说明）+ 选填补充说明 ≤200 字；`POST /api/attachments/report`（需登录、同源、封禁拦截；按用户限流 30 次/小时 `report:hr:<uid>`；不能举报自己上传的图；同一图片每人只记一条 `UNIQUE(attachment_id, reporter_user_id)`，重复提交返回 `{duplicate:true}` 前端提示「你已举报过」；同一图片首次被举报才推 webhook 提醒）；`/admin` 在待审核下方新增「图片举报」队列（缩略图可点开原图、上传者、举报人数/原因/举报人、时间、跳转所在帖子/楼层），管理员可「删除图片」（删 `attachments` 记录 + 从磁盘删文件 + 级联清举报，写 `admin_audit: attachment_delete`）或「忽略」（清该图全部举报，保留图片，写 `report_dismiss`）；接口 `POST /api/admin/reports`（需管理员会话）；组件 `AdminReportActions.tsx`、`AttachmentGallery.tsx` 内置举报面板。
- **注**：按用户选择，容量侧暂未加每人配额/磁盘保险丝（现状=客户端每次上传必压缩 + 单张服务端硬限 10MB + 每用户 10/min、60/h、200/天；`/api/uploads` 直传仍受这些上限约束）；违规图暂不做自动识别/先审，只走「举报 → 管理员删图/封禁」人工链路。
