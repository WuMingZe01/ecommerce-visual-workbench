# 视觉工作台 · 4.0.0

在 DSH 桌面版里管理商品素材，用无限画布组织参考图与分镜，再调用自己的图片或视频服务。支持 Windows 和 macOS。个人和组织都可以免费使用，第三方 API 按各自的规则计费。

**[下载 4.0.0 通用插件包](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.0.0/dsh-visual-workbench.tgz)**　·　[校验文件](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v4.0.0/SHA256SUMS.txt)　·　[更新记录](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/CHANGELOG.md)

## 4.0.0 新功能

- 整单制作：按款色生成确认样图后自动跑完整套构图（支持模特准备、姿势/场景/光影参考），逐节点核价授权，费用与上限在宿主侧校验。
- 主图排版：19 张定幅主图（1500×2000、2000×2000、1440×2160）逐幅调裁切、换底图版本与文案，演练文件带模拟标识。
- 详情页：790px 长图、连续切片与分组 PSB（文本层 + 嵌入智能对象），字段由你按本款填写，外置工作副本可下载后在 Photoshop 精修，改图须回工作台重新校验。
- 终审交付：逐文件通过/退回、局部返工、版本恢复与整套导出，导出前按真实字节复核；真实正式交付另需渠道授权与商品资料来源确认。
- 精修换模：已确认订单内可更换精修模型（同单修订、重新核价确认，不新建订单不清账）。视频页新增交付核算（人工记录演示，非实测账单结论）。

## 从 3.2.3 升级到 4.0.0

- 升级前先等任务结束，在插件内导出工作档备份，并保留原有数据目录与系统凭据；**不要卸载**，不要删除数据目录，同名覆盖更新即可保留渠道、密钥引用、榜单历史与定时设置。
- 在「版本更新」面板检查到 4.0.0 后点击升级（或按上方地址手动覆盖一次），重载后确认版本为 4.0.0。同一台电脑、同一系统账户下凭据继续可用；换电脑或凭据失效时需在新环境重新配置渠道与密钥。
- 模型调用按你自备渠道的规则计费；未配置或未授权的渠道不会联网、不会扣费。模拟演练仅供验收流程，不可商用、不可当作真实交付。

## 安装和升级

请先安装 DSH 桌面版（Windows 或 macOS），再添加本插件。插件内「版本更新」入口会在有新版时以徽标提醒；自动检查只提示，须由你点击才安装，当前有任务时请等任务结束后再点。

1. 在 DSH 桌面版打开「插件」→「添加插件」，粘贴下面的完整地址，也可选择已下载的 .tgz 文件。
2. 核对包名 `dsh-visual-workbench` 和版本号 `4.0.0`，按提示安装并启用，重载 DSH。
3. 从侧栏打开「视觉工作台」。导入一张商品图，选择颜色和用途，再点「确认导入所选」，即可在创意画布中使用。

```text
https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v4.0.0/dsh-visual-workbench.tgz
```

备用地址（Release 页面无法访问时使用）：`https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v4.0.0/dsh-visual-workbench.tgz`

请使用上方插件包。仓库根目录的源文件、package.json 和 [v1.1.1 发行版](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v1.1.1) 对应旧版榜单插件。下载仓库 ZIP 或旧版安装包不会得到 3.2.3。

### 已经装过

- 从 v1.1.1 升级时保留原有数据目录与系统凭据，使用上方新地址更新。升级后在插件管理页核对版本。同一台电脑、同一系统账户且凭据可用时，榜单会继续使用已保存的密钥、历史记录和定时设置。
- 3.2.0、3.2.1 及更早版本请先等任务结束并保存项目，在「插件」→「添加插件」粘贴上方 4.0.0 固定地址，同名覆盖一次。按提示重载后确认版本为 4.0.0。无需卸载，请保留原有数据目录和系统凭据。
- 3.2.2 可直接在顶部「版本更新」中检查并一键升级。若遇 GitHub 接口限流，可按上述步骤手动覆盖。官方发布页备用检查机制沿用 3.2.3（接口限流时改读发布页、校验文件与包大小后继续严格校验）。
- 同机同账户可继续使用已保存的有效密钥。系统可能要求确认访问钥匙串。Windows 上 3.1.0 曾因缺少语言文件启动报错，本版已修复。换电脑或凭据失效时需重新配置。
- 内部预览版使用单独的标识。请先等任务结束，导出项目包并另外保留外置媒体，停用预览版后再启用正式版。项目可通过项目包导入，预览版的模型渠道、密钥和任务记录不会自动迁移。

## 更新

工作台头部有「版本更新」按钮，有新版时会显示红色徽标。打开面板可查看当前版本、可用版本与上次检测时间，并可关闭自动检查（启动后约 30 秒检查一次，之后约每 6 小时检查一次；手动检查不受该开关影响）。发现新版后点「一键升级」会在空闲时完成下载校验与安装；任务繁忙时会提示稍后重试，不会自动重试，也不会中断正在执行的任务。安装完成后若提示待重启，重启 DSH 后新版本生效；网络不可用时请稍后重试。宿主不支持升级时，可用面板提供的地址或本页最新版本的固定链接手动安装。

## 模型与数据

本地画布和素材管理无需模型密钥。使用图片、视频生成时，在「模型中心」配置自己的渠道和密钥。通过 DSH 凭据服务保存成功后，重启时可复用。使用榜单需要个人 [Artificial Analysis API Key](https://artificialanalysis.ai/data-api/docs)。macOS 使用系统钥匙串，Windows 榜单密钥功能需要 Python 3.11 和 Tkinter，且 python 命令可用。

榜单首次启用和定时刷新时会联网，可在定时任务中关闭。调用生成服务时，请先确认素材授权、服务商和报价。此版本不开放企业内部连接或托管云算力。

## 许可与反馈

当前版本新增的自有代码采用[免费闭源使用许可](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/EULA.md)。早期开源代码继续适用[原 MIT 许可](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/LICENSE)。第三方组件按其各自许可分发，详见包内 THIRD-PARTY-LICENSES.txt。[Mediabunny 1.66.8 对应源码](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v4.0.0/third-party-mediabunny-1.66.8-src.zip)供查阅，无需安装。

请阅读[隐私说明](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/PRIVACY.md)。在 [Issues](https://github.com/WuMingZe01/ecommerce-visual-workbench/issues) 反馈时请附系统和插件版本，隐去密钥、账户信息和业务素材。
