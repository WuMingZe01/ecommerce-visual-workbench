# 电商视觉工作台 · dsh-visual-workbench v1.0.2

愿景：打造一体化电商视觉工作台，统一管理商品素材、视觉内容制作与渠道导出，让相关资产与流程集中在一处，减少在多个工具之间切换带来的重复劳动与信息割裂。本插件提供其中的模型分析与定时任务能力。

## 功能

- 四个榜单：文生图、图片编辑、文生视频、图生视频。
- 模型分析：排名变化、价格与趋势查询，本地历史按天保存。
- 定时任务：支持启停、手动刷新与运行历史查看。
- 读取榜单、趋势与状态只访问本地数据，不发起网络请求。

## 安装与启用（Windows / DSH NEXT 2.0.28）

1. 将分享的 ZIP 解压到长期保留的本地目录，内部 `dsh-visual-workbench-1.0.2.tgz` 无须再解压，也可单独收取 `.tgz` 文件。
2. 复制 `.tgz` 的绝对路径（示例 `C:\DSHPlugins\dsh-visual-workbench-1.0.2.tgz`，去掉首尾双引号）。
3. 打开 DSH NEXT 桌面版，在左侧“插件”页直接点击“添加插件”，在弹出的输入框中粘贴 `.tgz` 的完整绝对路径，点击“安装”。如需从菜单选择，可点击“添加插件”右侧的下拉箭头，再选择“安装第三方插件”。核对来源并按提示确认启用、重载。
4. 本版本需要 Python 3.11 且 `python` 在 `PATH` 中。重启 DSH 后，在左侧“视觉工作台”→“配置密钥”录入各自的 AA API Key。
5. 无需 GitHub 仓库权限，也不用向他人提供自己的密钥或本地数据。
6. CLI 备选（仅已安装 `dsh` CLI 时）：`dsh plugin --profile desktop add "绝对路径"`。
7. 榜单入口：在侧栏打开“视觉工作台”，进入“模型分析”页签（“视觉工作台 → 模型分析”）。

## AA Free 配置

- 重启 DSH 后，在左侧“视觉工作台”→“配置密钥”录入各自的 Artificial Analysis（AA）API Key，申请说明见 https://artificialanalysis.ai/data-api/docs 。首次配置成功后，页面会立即刷新。已配置时按钮显示“更新密钥”。
- 点击“配置密钥”或“更新密钥”后，在 Windows 原生掩码输入框中录入，密钥不经过页面。
- 密钥保存在 Windows 凭据管理器，凭据目标为 `DSHVisualWorkbench/ArtificialAnalysis`。
- 未配置新凭据时，会只读回退使用原 `DSHWorkbench/ArtificialAnalysis` 凭据，不会写入或修改旧凭据。
- 凭据读写依赖本机安装的 Python 3.11，且 `python` 须在 `PATH` 中。

## 定时任务与数据

- 首次安装（首次启动）默认启用定时任务并立即刷新一次；此后每日北京时间 09:00 执行。
- 应用运行中到点执行；因关机、休眠或未运行错过时段时，在下次启动或唤醒后补跑最近一次未执行的时段。
- 支持启用/禁用；从禁用切换为启用时会立即刷新一次。
- 历史记录与每日快照从安装当天开始积累，不读取旧项目历史或旧快照。
- 数据目录为 `%LOCALAPPDATA%/DSHVisualWorkbench`（可用环境变量 `VWB_DATA_DIR` 覆盖），包含 `state.json`、按榜单和日期保存的快照及数据源缓存。

## 数据来源与口径

- 榜单排名：Artificial Analysis 官方免费接口及榜单页：
  - https://artificialanalysis.ai/zh/image/leaderboard/text-to-image
  - https://artificialanalysis.ai/zh/image/leaderboard/editing
  - https://artificialanalysis.ai/zh/video/leaderboard/text-to-video
  - https://artificialanalysis.ai/zh/video/leaderboard/image-to-video
- 视频榜口径：界面统一显示为“文生视频”“图生视频”，数据仍按 AA 原语音条件，接口分别对应 `text-to-video-audio` 与 `image-to-video-audio`，价格仅纳入明确带声音（`audio=true`）的报价。
- 价格补充：Jutsu（https://github.com/jutsuhq/ai-media-api-prices）与 Genativity（https://github.com/genativity/genativity-opendata），均按 CC BY 4.0 许可使用并署名；仅筛选符合固定口径的有效报价。
- Microsoft 官方参考价后备：MAI-Image-2.7 约 35 美元/千张（折合 0.035 美元/张）、MAI-Image-2.7-Flash 约 10 美元/千张（折合 0.01 美元/张），来自 Microsoft AI 公告 https://microsoft.ai/news/introducing-mai-image-2-7/ ，为公开预览约价、不含额外输入费，核验日期 2026-12-17；仅用于文生图、图片编辑榜中模型名精确对应且不带其他规格、且无匹配实时报价时作为后备，不与其他版本混淆。
- 发布日与官方链接：Intelligence 公开目录（https://intelligence.ai/models）及厂商官方公告、产品页；厂商官网仅作为官方链接兜底；图文同名目录按榜单模态区分，同类日期冲突时留空并告警。
- 价格优先级与口径：同口径厂商官方价 → AA 有效参考价（保留并按当期汇率换算人民币） → 渠道价；单位须与榜单一致且金额为有效数值，缺失、单位不符或无法确认时留空/为 `null`，不编造数值。
- 标准化：AA 价格按每千张折算每张、每分钟折算每秒；图片区分生成/编辑与画质档位，视频为明确有声报价并优先 1080p；备用价核验日期与来源见模型详情中的“价格条件”“渠道”“价格来源（查看来源）”“价格更新时间”。
- 人民币换算：采用 ECB 每日参考汇率（https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml），同一交易日的 USD 与 CNY 折算 `1 USD = CNY / USD`；更新失败时使用最近有效缓存并标明日期与时效，无可用缓存时人民币价格为 `null`。
- 界面价格展示：“官方参考价格”仅采用官方来源报价，按人民币显示为每张（图片榜）或每秒（视频榜）；第三方报价可在模型详情中查看渠道与来源；缺少可用价格时显示“—”。

## 构建与测试（Node 22.22）

```bash
npm ci
npm test
npm run build
npm pack
```

`npm run build` 生成 `lib/client.js`；`npm pack` 生成用于本地安装的 `.tgz` 包。
