# 视觉工作台 · 3.2.2

在 DSH 桌面版里管理商品素材，用无限画布组织参考图与分镜，再调用自己的图片或视频服务。支持 Windows 和 macOS。个人和组织都可以免费使用，第三方 API 按各自的规则计费。

**[下载 3.2.2 通用插件包](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v3.2.2/dsh-visual-workbench.tgz)**　·　[校验文件](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v3.2.2/SHA256SUMS.txt)　·　[更新记录](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/CHANGELOG.md)

## 安装和升级

请先安装 DSH 桌面版（Windows 或 macOS），再添加本插件。插件内「版本更新」入口会在有新版时以徽标提醒；自动检查只提示，须由你点击才安装，当前有任务时请等任务结束后再点。

1. 在 DSH 桌面版打开「插件」→「添加插件」，粘贴下面的完整地址，也可选择已下载的 .tgz 文件。
2. 核对包名 `dsh-visual-workbench` 和版本号 `3.2.2`，按提示安装并启用，重载 DSH。
3. 从侧栏打开「视觉工作台」。导入一张商品图，选择颜色和用途，再点「确认导入所选」，即可在创意画布中使用。

```text
https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/download/v3.2.2/dsh-visual-workbench.tgz
```

备用地址（Release 页面无法访问时使用）：`https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v3.2.2/dsh-visual-workbench.tgz`

请使用上方插件包。仓库根目录的源文件、package.json 和 [v1.1.1 发行版](https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/tag/v1.1.1) 对应旧版榜单插件。下载仓库 ZIP 或旧版安装包不会得到 3.2.2。

### 已经装过

- 从 v1.1.1 升级时保留原有数据目录与系统凭据，使用上方新地址更新。升级后在插件管理页核对版本。同一台电脑、同一系统账户且凭据可用时，榜单会继续使用已保存的密钥、历史记录和定时设置。
- 如果 DSH 提示已安装，先备份本地数据，避免清除插件数据和系统凭据。Windows 上 3.1.0 曾因缺少语言文件启动报错，本版已修复；旧 v1.1.1 与 3.1.0 需在任务全部结束后用上方固定地址同名覆盖安装一次，再重载并核对版本为 3.2.2。3.2.0 与 3.2.1 在 DSH 嵌入环境下无法使用内置更新，请等任务全部结束并保存后用上方 3.2.2 固定地址手动同名覆盖一次，无需卸载、不要删除凭据与数据，重载后核对版本为 3.2.2；3.2.2 起可直接在顶部「版本更新」中检查并一键升级。系统可能要求确认访问钥匙串。换电脑、凭据失效或被删除时需要重新配置。
- 内部预览版使用单独的标识。请先等任务结束，导出项目包并另外保留外置媒体，停用预览版后再启用正式版。项目可通过项目包导入，预览版的模型渠道、密钥和任务记录不会自动迁移。

## 更新

工作台头部有「版本更新」按钮，有新版时会显示红色徽标。打开面板可查看当前版本、可用版本与上次检测时间，并可关闭自动检查（启动后约 30 秒检查一次，之后约每 6 小时检查一次；手动检查不受该开关影响）。发现新版后点「一键升级」会在空闲时完成下载校验与安装；任务繁忙时会提示稍后重试，不会自动重试，也不会中断正在执行的任务。安装完成后若提示待重启，重启 DSH 后新版本生效；网络不可用时请稍后重试。宿主不支持升级时，可用面板提供的地址或本页最新版本的固定链接手动安装。

## 模型与数据

本地画布和素材管理无需模型密钥。使用图片、视频生成时，在「模型中心」配置自己的渠道和密钥。通过 DSH 凭据服务保存成功后，重启时可复用。使用榜单需要个人 [Artificial Analysis API Key](https://artificialanalysis.ai/data-api/docs)。macOS 使用系统钥匙串，Windows 榜单密钥功能需要 Python 3.11 和 Tkinter，且 python 命令可用。

榜单首次启用和定时刷新时会联网，可在定时任务中关闭。调用生成服务时，请先确认素材授权、服务商和报价。此版本不开放企业内部连接或托管云算力。

## 许可与反馈

当前版本新增的自有代码采用[免费闭源使用许可](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/EULA.md)。早期开源代码继续适用[原 MIT 许可](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/LICENSE)。第三方组件按其各自许可分发，详见包内 THIRD-PARTY-LICENSES.txt。[Mediabunny 1.66.8 对应源码](https://raw.githubusercontent.com/WuMingZe01/ecommerce-visual-workbench/main/distributions/v3.2.2/third-party-mediabunny-1.66.8-src.zip)供查阅，无需安装。

请阅读[隐私说明](https://github.com/WuMingZe01/ecommerce-visual-workbench/blob/main/PRIVACY.md)。在 [Issues](https://github.com/WuMingZe01/ecommerce-visual-workbench/issues) 反馈时请附系统和插件版本，隐去密钥、账户信息和业务素材。
