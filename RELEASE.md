# 视觉工作台 4.0.2 发行说明

## 本次改进

- 文生图、图片编辑、文生视频和图生视频榜单统一显示「参考价格」。优先采用 APIKO 中文模型目录的人民币报价，缺少匹配报价时沿用原来源。点开详情可查看计价单位、档位和来源。
- 「定时任务 → 调度状态」新增每天北京时间 08:55 的价格更新，可单独暂停或立即更新。错过后下次启动会补跑。原有 09:00 榜单更新独立运行。价格更新默认开启，即使原榜单任务已暂停，也可在「定时任务 → 调度状态」单独暂停价格更新。查询公开目录无需密钥，不消耗生成积分。
- 缩放窗口时工具栏保持在主导航右侧，空间不足的导航项收进「更多」。调整窄窗的发布日期和官网按钮，方便核对模型。

参考价格用于选型，实际费用以生成时所选账号、规格和平台结算为准。公开报价读取失败时，保留最近 36 小时内有效的记录，过期后回到原来源。

## 用户安装

使用 4.0.1 的用户请先保存工作并等待任务结束，打开「版本更新」，点击「检查更新」，看到 4.0.2 后选择「一键升级」，按提示确认并重启宿主。无需卸载原插件。

在 DSH 桌面版中按 [README](README.md) 的固定版本地址安装或覆盖更新。使用自己的第三方服务账号时，请先阅读[隐私说明](PRIVACY.md)。版本变化见[更新记录](CHANGELOG.md)，使用范围见[发行许可](EULA.md)。

## 发布文件

| 文件 | 用途 |
| --- | --- |
| [dsh-visual-workbench.tgz](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.0.2/dsh-visual-workbench.tgz) | Windows 与 macOS 同一插件包 |
| [SHA256SUMS.txt](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v4.0.2/SHA256SUMS.txt) | 插件包和第三方源码包的 SHA-256 |
| [third-party-mediabunny-1.66.8-src.zip](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v4.0.2/third-party-mediabunny-1.66.8-src.zip) | 随附组件对应源码，无需安装 |

插件包根目录为 `package/`。包名 `dsh-visual-workbench`、插件标识 `visual-workbench`，版本 `4.0.2`。内含桌面宿主、客户端、语言包、图标、许可、说明和第三方声明。仓库根目录保留历史版本，当前发行包以固定版本目录为准。

## 校验

macOS 用户在三个文件所在目录执行以下命令。

```sh
shasum -a 256 -c SHA256SUMS.txt
```

Windows 用户在 PowerShell 进入同一目录，执行以下命令并逐行与校验文件比对。

```powershell
Get-Content -LiteralPath .\SHA256SUMS.txt
Get-FileHash -Algorithm SHA256 -LiteralPath .\dsh-visual-workbench.tgz,.\third-party-mediabunny-1.66.8-src.zip | Format-List Path,Hash
```

只下载插件包时，单独校验对应一行即可。摘要不符时暂停安装并从正式发布地址重新获取。

## 升级兼容性

- 沿用 3.2.3、4.0.0 与 4.0.1 的插件标识、工作档存储键 `visual-workbench-studio`、媒体库 `visualWorkbenchMedia`、公版渠道凭据引用、榜单数据目录和定时设置。
- 大型项目启用 `visual-workbench-studio.index401` 后，原存储键保留旧版可读的回退内容。后续修改保存在新索引里。备份应包含整个宿主配置和浏览器数据，不能只复制旧键。若旧版重新写入，先分别保留两边记录，再决定打开哪一份。
- 旧版定时备份不会自动转存到其他盘。升级后请编辑备份计划，确认目标目录再启用。旧版 ZIP 继续保留在原浏览器中，可按需下载。
- 4.0 系列首次写入已有宿主账本前保留 `model-center.json.bak-pre40`。该文件只覆盖当时的模型中心记录，不能代替工作空间、外置原件和系统凭据的独立备份。
- 升级器会核对发行版本、发布文件大小、摘要和包结构。任务、下载、迁移或导出进行中，请完成后再更新。请先关闭同一配置下运行的其他宿主和预览版。旧版进程可能无法识别新版的跨进程保护。重启后先核对当前版本，若升级未生效，根据面板提示核实上次安装后再继续。
- 如需回退，先备份更新后新增的工作。保留新旧两份数据，使用原安装包及升级前的备份副本复核。保留[4.0.1 发行页](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v4.0.1)、[4.0.0](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v4.0.0) 和 [3.2.3](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v3.2.3) 发行页供查找旧版本。不得删除已付费任务的原记录或为找回结果再次生成。

## 验证范围

本版在 macOS 上核对了桌面宿主、外接盘、ExFAT 卷、实际商品排版、Photoshop 2024 读写和短片导出。Windows 分支以隔离的路径和进程夹具核对，未完成 Windows 真机兼容性验收。模型目录可以随账号及服务方变化。部分型号仅经接口和定价核验，可报价不代表已逐款付费验证。超过桌面取回限制或平台链接已失效时，需从原平台查单。

优云 Flash VSR 的原片预检、结果对照、导出和中断恢复已用本地文件与模拟服务核对，尚未实测云端付费增强与结算。接口使用视频工作台积分。第三方模型可能出现失真、错字或不实卖点，商品交付前请对照实物逐件复核。

使用固定桌面入口。临时网页的端口变化会影响工作档可见性。请保留原浏览器数据，先在原入口导出工作空间 ZIP。已核对 3.2.3 与 4.0.0 的样本工作档在不同地址下用 ZIP 手动恢复，未提供跨端口自动合并。

## 维护者核验

1. 以发布构建生成插件包与两份配套文件。核对版本、目录清单、第三方许可、更新地址、隐私说明和敏感信息检查结果。
2. 在独立配置下核对新装、从两个历史版本升级、凭据复用、忙时拒绝、存储恢复和回退。分别记录真机操作、实际第三方账单及隔离测试。未经验证的能力需明确说明。
3. 核对目标仓库最新版本与标签。只发布本次发行文件和必要说明，历史版本保持可用。发布后从正式地址重新下载核验并执行实际更新检查。
