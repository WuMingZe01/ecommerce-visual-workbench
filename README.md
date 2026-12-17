# 视觉工作台 · dsh-visual-workbench v1.1.1

愿景：打造一体化电商视觉工作台，统一管理商品素材、视觉内容制作与渠道导出，让相关资产与流程集中在一处，减少在多个工具之间切换带来的重复劳动与信息割裂。本插件提供其中的模型分析与定时任务能力。

当前先开源插件代码。独立采集使用各自的 AA API Key，保持每日 09:00 定时与本地历史，不发布 AA 数据。

## 功能

- 四个榜单：文生图、图片编辑、文生视频、图生视频。
- 模型分析：排名变化、价格与趋势查询，本地历史按天保存。
- 定时任务：支持启停、手动刷新与运行历史查看。
- 查看榜单、趋势与状态时只读取本地数据，不发起网络请求。定时采集由本机按设定时间访问公开数据源。
- 更新检查：社区市场收录且来源可匹配并有更高版本时，支持通过市场更新。也可在插件内“检查更新”，经 dshmarket Update API v1 查询后由用户手动确认升级。

## 安装与更新

首选社区插件市场 **dsh-market**。市场收录后，可在市场中搜索“视觉工作台”或 `ecommerce-visual-workbench` 安装。当前尚未确认已上架，若搜不到请使用下面的 GitHub Release 地址。

首次安装推荐使用 latest 地址，不需要本地包：

1. 打开 DSH 桌面版，在左侧“插件”→“添加插件”，粘贴以下地址：
   `https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/latest/download/dsh-visual-workbench.tgz`
2. 核对来源后按界面提示安装并立即启用。按提示重载或重启 DSH。

从 v1.1.0 升级时，优先粘贴固定版本地址，避免 latest 同址命中缓存而仍装到 1.1.0：

`https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v1.1.1/dsh-visual-workbench.tgz`

安装或更新后按提示重载 DSH，并在插件管理中核对版本号为 1.1.1。若添加时仍提示已安装，不代表原地址一定能覆盖，可先留存本地数据目录，再在插件管理器中仅卸载旧插件后重新安装。

从旧版 `.tgz` 切换需要迁移一次。请保留本地数据目录，不要清除，以免丢失历史。

更新方式：

- 市场收录且来源可匹配、有更高版本后，可在市场中进入“已安装”并执行“更新”。
- 插件内“检查更新”通过 dshmarket Update API v1 查询版本。升级需由用户手动确认。
- 无法检查更新时，请查看 [GitHub Releases](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases) 手动下载同名 `dsh-visual-workbench.tgz` 安装。
- 更新不会自动安装。

## 运行环境与权限

- DSH NEXT 2.0.28 桌面版（Windows / macOS）。
- macOS 使用系统钥匙串，无需 Python。Windows 需要 Python 3.11 和 Tkinter，并确保 `python` 在 `PATH` 中。两端都需要个人 Artificial Analysis（AA）API Key，申请与说明见 https://artificialanalysis.ai/data-api/docs 。
- 重启 DSH 后，在左侧“视觉工作台”→“配置密钥”录入密钥。已配置时按钮显示“更新密钥”。密钥使用系统安全输入框录入，不经过页面，取消或留空不会覆盖已有密钥。
- 定时采集会使用配置的 API Key 向 AA 官方接口认证。密钥仅保存在本机系统凭据库，服务名为 `DSHVisualWorkbench/ArtificialAnalysis`。macOS 使用系统默认钥匙串（通常为登录钥匙串），账户名为 `ArtificialAnalysis`。Windows 使用 Windows 凭据管理器，未配置新凭据时只读回退原 `DSHWorkbench/ArtificialAnalysis` 凭据，该回退仅适用于 Windows，不写入或修改旧凭据。密钥仅用于本机认证，不会共享给其他用户，也不会上传到仓库。
- macOS 若系统阻止读取或写入凭据，请检查钥匙串是否已解锁并允许 DSH 访问。macOS 端尚未在真机验收，如遇问题请反馈。
- 默认数据目录为 `~/AppData/Local/DSHVisualWorkbench`（Windows 下对应 `%LOCALAPPDATA%/DSHVisualWorkbench`），兼容 1.1.0，可用环境变量 `VWB_DATA_DIR` 覆盖，保存 `state.json`、按榜单与日期保存的快照及数据源缓存。本地数据仅保存在本机，不会上传到仓库或提供给他人，不随插件发布。
- 插件不需要 GitHub 授权。本机运行只需访问相关数据源与检查更新所需的网络访问。

## 定时任务

- 首次安装（首次启动）默认启用定时任务并立即刷新一次。此后每日北京时间 09:00 执行。
- 应用运行中到点执行。因关机、休眠或未运行错过时段时，在下次启动或唤醒后补跑最近一次未执行的时段。
- 支持启用/禁用。从禁用切换为启用时会立即刷新一次。
- 历史记录与每日快照从安装当天开始积累，不读取旧项目历史或旧快照。

## 数据来源与口径

- 榜单排名：Artificial Analysis 官方免费接口及榜单页：
  - https://artificialanalysis.ai/zh/image/leaderboard/text-to-image
  - https://artificialanalysis.ai/zh/image/leaderboard/editing
  - https://artificialanalysis.ai/zh/video/leaderboard/text-to-video
  - https://artificialanalysis.ai/zh/video/leaderboard/image-to-video
- 视频榜口径：界面统一显示为“文生视频”“图生视频”。数据仍按 AA 原语音条件，接口分别对应 `text-to-video-audio` 与 `image-to-video-audio`。价格仅纳入明确带声音（`audio=true`）的报价。
- 价格补充：Jutsu（https://github.com/jutsuhq/ai-media-api-prices）与 Genativity（https://github.com/genativity/genativity-opendata），均按 CC BY 4.0 许可使用并署名。仅筛选符合固定口径的有效报价。
- Microsoft 官方参考价后备：MAI-Image-2.7 约 35 美元/千张（折合 0.035 美元/张）。MAI-Image-2.7-Flash 约 10 美元/千张（折合 0.01 美元/张）。来自 Microsoft AI 公告 https://microsoft.ai/news/introducing-mai-image-2-7/ ，为公开预览约价，不含额外输入费，核验日期 2026-12-17。仅用于文生图、图片编辑榜中模型名精确对应且不带其他规格、且无匹配实时报价时作为后备，不与其他版本混淆。
- 发布日与官方链接：Intelligence 公开目录（https://intelligence.ai/models）及厂商官方公告、产品页。厂商官网仅作为官方链接兜底。图文同名目录按榜单模态区分，同类日期冲突时留空并告警。
- 价格优先级与口径：同口径厂商官方价 → AA 有效参考价（保留并按当期汇率换算人民币） → 渠道价。单位须与榜单一致且金额为有效数值。缺失、单位不符或无法确认时留空/为 `null`，不编造数值。
- 标准化：AA 价格按每千张折算每张、每分钟折算每秒。图片区分生成/编辑与画质档位。视频为明确有声报价并优先 1080p。备用价核验日期与来源见模型详情中的“价格条件”“渠道”“价格来源（查看来源）”“价格更新时间”。
- 人民币换算：采用 ECB 每日参考汇率（https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml）。同一交易日的 USD 与 CNY 折算 `1 USD = CNY / USD`。更新失败时使用最近有效缓存并标明日期与时效。无可用缓存时人民币价格为 `null`。
- 界面价格展示：“官方参考价格”仅采用官方来源报价，按人民币显示为每张（图片榜）或每秒（视频榜）。第三方报价可在模型详情中查看渠道与来源。缺少可用价格时显示“—”。

## 开源许可与第三方权利

- 本仓库自有代码以 MIT 许可发布，见 [LICENSE](LICENSE)（Copyright (c) 2026 WuMingZe01）。
- MIT 许可仅适用于本项目自有代码。第三方品牌、商标、模型名称、Artificial Analysis（AA）数据及其他第三方数据源内容，分别归各自权利人所有，并受其各自权利和使用条件约束。本项目的 MIT 许可不适用于这些第三方内容，也不授权对其再分发或再许可。
- 插件仅在本机访问公开数据源并展示。不发布、不再分发 AA 数据。使用各数据源前请自行确认并遵守其条款。

## 维护者发布说明

- 发布新版本时同步更新 `package.json` 与 `package-lock.json` 的版本号，并创建 `v<semver>` 标签（例如 `v1.1.1`）。
- `npm pack` 实际生成带版本号的文件 `dsh-visual-workbench-1.1.1.tgz`。上传到 GitHub Release 前，请将其复制为 `dsh-visual-workbench.tgz`，并使用该固定资产名。
- 打包方式保持不变。不得将用户数据、本地历史、API Key 或其他密钥、凭据打包进发行版或提交到仓库。
- 市场收录且来源可匹配并有更高版本后，市场更新与插件内“检查更新”才会生效。

## 开发与测试（Node 22）

```bash
npm ci
npm test
npm run build
npm pack
```

`npm run build` 生成 `lib/client.js`。`npm pack` 生成 `dsh-visual-workbench-1.1.1.tgz`，作为发行资产上传时需复制为 `dsh-visual-workbench.tgz`。
