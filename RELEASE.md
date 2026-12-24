# 视觉工作台 4.3.0 发行说明

「我的画布」集中查找、新建和恢复工作区画布。「商品制作」把自由试图、按款做整套和候选采用接在一起。可按本款原片制作，在核对渠道范围和审批后导出图文或成片。

## 发行文件

| 文件 | 用途 |
| --- | --- |
| [dsh-visual-workbench.tgz](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.3.0/dsh-visual-workbench.tgz) | macOS 与 Windows 共用的 DSH 桌面插件。包名 `dsh-visual-workbench`，标识 `visual-workbench`。 |
| [SHA256SUMS.txt](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.3.0/SHA256SUMS.txt) | 安装包和第三方源码附件的校验摘要。 |
| [third-party-mediabunny-1.66.8-src.zip](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.3.0/third-party-mediabunny-1.66.8-src.zip) | 内嵌 Mediabunny 组件的对应源码及许可证。 |

安装及首次开工见使用说明。第三方许可证随包保存在 `THIRD-PARTY-LICENSES.txt`，包括 WeftCanvas 复用组件的来源声明和 MIT 许可证。[使用说明](README.md) · [隐私说明](PRIVACY.md) · [更新日志](CHANGELOG.md) · [发行许可](EULA.md)

## 本版入口

- 「无限画布」打开「我的画布」。可按名称、款号和归属查找，支持空白命名、模板预览、复制、归档与恢复。具体图位和候选仍可把你带到对应位置。
- 「商品制作」有「自由试图」和「按款做整套」。采用候选先核对品牌、款号、款色、方案及图位。返回图位后需逐图审核。使用实拍时，可在服装流程中核对原片、上身基准和候选。
- 「套图预排」保存渠道、市场、语言、候选比例和逐图位例外。同一模型组最多 8 个图位、16 个候选，按次确认接收方、外发材料及费用。渠道详情按模块顺序从首项取所设数量，只有随包覆盖全部模块时才带详情长图。原制作单的完整性、授权及终审要求继续适用。导出保存在本机。
- 「参考素材与姿势」可选择有权限的图片或视频帧，手工标注姿势、轮廓和遮挡。文字参考由用户在试稿中确认。骨架保存在本机。

## 升级与回退

1. 等提交、取回、迁移和导出结束。先保存旧版完整工作档 ZIP，另存外置原件、已导出作品、对账 CSV 和核验过的旧版包。原任务回执、正式账本和凭据保存在原宿主配置，团队管理员另存团队快照并停服。
2. 在原配置点击左上角「视觉工作台 → 检查更新」，确认出现 4.3.0 后点「一键升级」。也可在「插件 → 添加插件」粘贴同名本机包的完整路径并安装。安装完成后退出重开，核对版本、款色、媒体、画布、待审项和原任务。若显示「安装结果待核验」，等安装结束后重启核对实际版本。
3. 回退前先保存 4.3.0 完整工作档和新增作品，再用旧版包与升级前备份在独立配置演练。新版内容与旧版期间新增工作分别保护。遇到旧版无法读取的新版画布或详情，回到 4.3.0 的独立配置继续。恢复旧档后重新核对外发许可。[4.2.0 原版](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v4.2.0) · [4.1.3 原版](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v4.1.3)

## 验证范围

- macOS DSH 桌面使用独立配置验证安装和旧档恢复。Windows 使用 Win32 路径与存储夹具。
- 本轮模型、预算、回执和团队相关流程使用本地模拟响应。真实账号、收费服务和外部上传需单独授权。
- 公版可离线建款、导表、选片、排版、保存、评审和导出。组织的只读商品查询另由企业候选提供。姿势参考使用手工标注。
