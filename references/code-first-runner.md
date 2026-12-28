# 代码优先的长期发现

## 结论

长期扫描不应让模型逐页操作 Computer Use。推荐三层架构：

1. **后台代码召回**：Playwright 驱动一个专用、持久化、可见的 Chrome 会话，定时执行搜索并提取页面上可见的结果卡。
2. **批量语义筛选**：模型每次只读取新增候选 JSON，判断账号准入、D/B/A 和展示适配度。
3. **少量深度取证**：只对高信号候选让 Playwright 打开详情、评论和主页；默认关闭，使用 `--resolve-limit` 控制每轮上限。

这会显著减少模型交互，但不承诺完全无浏览器。抖音静态 HTTP 页面可能只返回反自动化脚本，无头浏览器也可能进入验证页。

## 首选数据路径

1. 如果已经取得抖音开放平台的 `video.search` 特殊权限及所需评论权限，优先使用官方 API；这是最适合无人值守长跑的路径。
2. 没有开放平台权限时，使用本 Skill 的 `scripts/douyin_discover.cjs`，由用户在专用浏览器配置中完成一次登录。
3. 登录过期、出现验证码或平台页面结构变化时，后台任务必须停止并标记 `needs_login`、`needs_verification` 或 `selector_changed`，不得尝试绕过。
4. Computer Use 只作为人工恢复或高价值候选取证手段，不参与每一轮搜索。

## 运行器职责

运行器只做确定性、低成本工作：

- 按查询词打开抖音搜索；
- 读取渲染后的可见结果卡；
- 保存标题/描述、作者标签、日期标签、互动标签和搜索来源；
- 用关键词做高召回信号排序，并排除无作者页面模块和明显教程/推广语境；
- 跨轮次去重；
- 可选地对少量候选解析视频 ID、详情页章节摘要、可见评论和作者主页指标；
- 写入进度和明确停止原因。

运行器不负责判断真实需求，不把关键词分数当作 D 等级。只有显式设置 `--resolve-limit N` 后，才会进入每轮最多 N 个候选的详情页和主页；不会遍历所有搜索结果的主页。

## 使用方式

准备 UTF-8 查询词文件，每行一个搜索词。例如：

```text
AI 有偿 求助
有没有AI 自动回复 评论
博主 手动整理 太费时间
知识博主 团队 不会用AI
智能体 愿意付费
```

先运行一次并完成专用 Chrome 配置的登录：

```bash
node scripts/douyin_discover.cjs \
  --queries-file /absolute/path/queries.txt \
  --output-dir /absolute/path/output \
  --runs 1 \
  --login-wait-seconds 300
```

确认能产生候选后，再交给可持久运行的后台任务；`--runs 0` 表示持续循环，必须由外部任务设置有限超时：

```bash
node scripts/douyin_discover.cjs \
  --queries-file /absolute/path/queries.txt \
  --output-dir /absolute/path/output \
  --runs 0 \
  --interval-seconds 1800
```

如果需要让代码自动补齐少量候选的来源证据：

```bash
node scripts/douyin_discover.cjs \
  --queries-file /absolute/path/queries.txt \
  --output-dir /absolute/path/output \
  --runs 1 \
  --resolve-limit 3 \
  --detail-wait-seconds 8
```

未处理完的候选会留在队列中，下一轮继续补齐，不会因为本轮达到上限而永久漏掉。

不要在命令行参数中放账号密码、Cookie 或 API 密钥。

## 输出

- `raw-results.jsonl`：本轮看到的全部可见结果卡，去重保存。
- `candidates.jsonl`：命中强需求信号的候选，只用于后续语义判断。
- `resolved-candidates.jsonl`：已尝试深挖的候选，包含视频 ID、详情页、章节摘要、可见评论和主页指标；`resolution_state` 说明成功或停止原因。
- `progress.json`：当前阶段、轮次、数量和停止原因。
- `runs/*.json`：每轮查询覆盖情况与错误。

只有 `candidates.jsonl` 中新增的候选需要交给模型，避免重复消耗 token。

搜索卡只负责召回，不能据此确认账号粉丝数、完整口播或评论呼应。搜索卡候选最多先记为 D1/D2；只有补齐原视频、主页和评论证据后，才能提升到 D3/D4 或通过“大博主”账号准入门。

2026-09-09 实测确认：代码点击搜索卡后可从 URL 的 `modal_id` 取得视频 ID，再访问公开详情页读取页面标题、抖音生成的章节摘要、可见评论、作者粉丝/获赞数据和主页作品列表。因此这些常规取证也应优先由 Playwright 完成；仅在登录失效、验证页或 DOM 变化时升级为人工/Computer Use 恢复。

## 长跑边界

- 使用专用浏览器配置，不读取或复制用户日常 Chrome 配置和 Cookie。
- 查询间保持合理间隔；不要并发轰炸页面。
- 不绕过验证码、登录墙或访问控制。
- 不使用非公开接口、逆向签名或伪造设备指纹。
- 一旦页面要求人工操作，写明原因并退出，让用户自行登录，或在用户授权时由 Computer Use 恢复。
