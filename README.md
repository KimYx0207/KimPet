<div align="center">

<img src="assets/k-icon.png" alt="老金桌宠 Logo" width="84" />

# 老金桌宠 · KimPet

**一只住在你电脑桌面上的全双工语音视觉 AI 毛球桌宠**

[简体中文](README.md) · [English](README.en.md)

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-48c78e?style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-1f2937?style=flat-square" />
  <img alt="Tech Stack" src="https://img.shields.io/badge/Stack-Electron%2043%20%7C%20React%2019%20%7C%20TypeScript-3178c6?style=flat-square" />
  <img alt="Realtime APIs" src="https://img.shields.io/badge/Realtime-MOSS--Live%20%7C%20OpenAI%20Realtime%20%7C%20Custom%20WS-8b5cf6?style=flat-square" />
</p>

</div>

---

## 简介

**老金桌宠（KimPet）** 是一款轻量、开源、支持 **Windows 与 macOS** 的桌面 AI 语音桌宠。

它以极简卡通小毛球常驻桌面与系统托盘，支持**自定义多家实时语音 / 多模态 API（含自定义 Base URL 与中转站）**，具备低延迟全双工语音对话、随时打断、摄像头与共享屏幕视觉理解、30 套发光卡通表情自动联动、丝滑拖拽与自由缩放。

> **作者与原始来源**：老金 · 公众号「老金带你玩AI」 · GitHub [KimYx0207](https://github.com/KimYx0207) · 主页 [aiking.dev](https://aiking.dev/)

---

## 视觉预览

<div align="center">
  <table>
    <tr>
      <td align="center">
        <img src="docs/images/preview-devil.png" alt="小恶魔毛球预览" width="260" />
        <br />
        <strong>小恶魔毛球（黑绒毛 · 红角红翅 · 摇尾巴）</strong>
      </td>
      <td align="center">
        <img src="docs/images/preview-angel.png" alt="小天使毛球预览" width="260" />
        <br />
        <strong>小天使毛球（白绒毛 · 悬浮金环 · 蓝翅腮红）</strong>
      </td>
    </tr>
  </table>
</div>

---

## 核心特性

- **多接口自定义（不绑定单一厂商）**：内置 `MOSS-Live`、`OpenAI Realtime` 与 `自定义 WebSocket` 协议，可在设置中自由添加、切换、删除多个接口配置，自定义 `Base URL`（支持 `wss://` 或 `https://` 自动转换）、`API Key`（支持一键直达对应控制台获取）与 `模型 ID`。配置保存在本机应用数据目录；连接接口或查询音色时，API Key 会随鉴权请求发送给你所选的服务商或中转地址。
- **全双工实时语音与视觉**：支持边听边说、随时开口打断、静默自动待机与语音/视觉唤醒；在支持视频流的接口（如 MOSS-Live 1.1）下，一键开启**摄像头**或**共享屏幕**让毛球实时看见你的画面。
- **30 套原创发光表情系统**：覆盖核心语音、喜悦亲密、情绪反应、日常视觉与状态工具五大类；对话、思考、打断、休眠与连戳交互会自动切换表情，也可右键毛球或点底部星星按钮手动试玩。
- **多形态外观、自定义形象与自由缩放**：支持「小恶魔」「小天使」「纯毛球（5 套配色）」与**自定义本地图片 / 动图（PNG / WebP / GIF / JPG，支持原图透明轮廓与圆形徽章裁切）**；默认 78% 精致尺寸，支持**鼠标停在桌宠上滚轮直接缩放（50%–140%）**或在设置窗调整，且对话文字区始终保持 `1:1` 清晰尺寸不随缩小变糊。
- **真正轻量无打扰的桌面体验**：
  - 托盘 / 菜单栏常驻，不占任务栏与 Dock 栏，默认支持开机自动启动（可在设置或托盘菜单随时开关）；
  - 单实例防多开（重复启动自动唤醒已有毛球）；
  - 启动动画就绪后自动出现，设置侧边窗后台预热即点即开；
  - 头顶字幕气泡在对话静默 5 秒后自动收起（悬停可暂停隐藏）。

---

## 快速开始

### 方式一：直接下载安装包（推荐，无需安装 Node.js）

前往 [**GitHub Releases**](https://github.com/KimYx0207/KimPet/releases/latest) 下载对应系统的成品程序：

- **Windows**：
  - `KimPet-x.x.x-Win-Setup.exe` — 标准中文安装向导（推荐，自动创建桌面快捷方式，默认支持开机自启）
  - `KimPet-x.x.x-Win-Portable.exe` — 免安装绿色单文件版，下载即用
- **macOS**：
  - `KimPet-x.x.x-Mac-arm64.dmg` — Apple Silicon（M1 / M2 / M3 / M4）
  - `KimPet-x.x.x-Mac-x64.dmg` — Intel 芯片
  - *首次打开未签名的开源版本时，如系统提示“无法验证开发者”，右键应用选择「打开」或在「系统设置 → 隐私与安全性」中点击「仍要打开」即可。*

### 检查更新与安装新版

安装包版本启动后约 10 秒检查新版本，此后每 6 小时检查一次。发现更新会显示提示；后台检测不会自行下载或中断通话。也可在宠物右键菜单、托盘菜单或设置中选择「检查更新」。宠物和托盘的菜单均提供「退出」。

| 当前版本形式 | 更新方式 |
| --- | --- |
| Windows `Win-Setup.exe` 安装版 | 点击「更新并重启」，下载并校验成功后结束当前通话、安装新版并重新启动；下载失败可重试 |
| Windows `Win-Portable.exe` 便携版 | 打开对应新版便携包的官方下载地址，下载后退出旧版并手动替换 |
| macOS `.dmg` 版 | 打开与当前运行架构匹配的 DMG 下载地址，下载后手动安装；目前未签名的 DMG 不使用系统自动替换机制 |
| 源码开发运行 | 不执行应用内安装，更新源码与依赖后重新构建 |

Windows 安装版使用 `electron-updater` 校验安装包的 SHA-512，发布时同时提供 `latest.yml` 和差分更新文件。当前未签名的开源发行包仍可能显示系统授权或安全提示；更新流程不会绕过这些提示。没有更新入口的旧版需要先手动安装一次带更新功能的新版本。

### 方式二：从源码运行 / 本地打包（开发者）

**环境要求**：Node.js 22.12 或更新版本（CI 使用 Node.js 22），Windows 10/11 或 macOS 12+。

```bash
git clone https://github.com/KimYx0207/KimPet.git
cd KimPet
npm ci
npm start
```

> 提示：Electron 43 在首次启动时下载当前平台的运行时。也可在 `npm ci` 后执行 `npm exec --no -- install-electron` 提前准备；需要能够访问 Electron 的下载地址。

其他常用脚本：

```bash
npm run dev       # Vite 渲染层热更新；Electron 主进程改动需重启
npm run dist:win  # 本地打包 Windows 安装包与便携版（输出到 release/）
npm run dist:mac  # 本地打包 macOS dmg 安装包（输出到 release/）
```

完成 `npm ci` 后，也可双击根目录脚本启动：Windows 双击 `启动毛球.bat`；macOS 执行一次 `chmod +x start-mac.command` 后双击运行。脚本每次执行 `npm start`，先构建当前源码，再启动 `package.json` 声明的入口；已有编译文件不会跳过构建。依赖、Electron 安装或构建失败时会显示原因并停止，不会继续运行旧产物。

### 配置你的第一个接口

1. 点击毛球下方胶囊栏最右侧的 **设置图标**（或在系统托盘图标右键点击「打开设置」）。
2. 在「接口与连接」页选择默认接口，或点击右上角 **+ 添加接口** 新建自定义配置：
   - **MOSS-Live 1.1**：协议选 `MOSS-Live 全双工`，Base URL 填 `wss://api.mosi.cn/v1/realtime`，模型填 `moss-live-1.1`；
   - **OpenAI Realtime / 兼容中转站**：协议选 `OpenAI Realtime`，Base URL 填 `wss://api.openai.com/v1/realtime` 或你的中转地址，模型填对应实时模型 ID；
   - **自定义 WebSocket**：协议选 `自定义 WebSocket`，填写兼容 MOSS-Live 消息格式的地址与 Key；此选项不会自动适配任意 WebSocket 服务。
3. 点击 `API Key` 旁的 **获取 Key** 可直达控制台；填入后点击 **保存并立即连接** 即可开口对话。

### 让 MOSS 记住上次聊过的事

在 **设置 → 接口与连接** 选择 MOSS-Live，勾选 **MOSS 长期记忆**，保存并重新连接。看到「长期记忆已启用」表示服务端已确认。可以告诉毛球一个偏好，退出再打开后问它还记不记得。若显示「接口未确认长期记忆」，语音仍可用，请检查接口或中转站是否支持 [MOSS 用户级记忆](https://platform.moss.cn/docs/reference/moss-live)。

- 默认关闭。开启后，每个接口配置在本机保存独立的随机 ID，连接时通过加密地址发送给所选服务或中转站。请使用可信的 `wss://` 或 `https://` 地址，并移除地址中自带的 `user` 参数。
- 同一 MOSS 租户下的同一 ID 可跨会话共享记忆。召回内容由服务端决定，无法补回开启前的聊天，桌宠也不会在本机保存聊天全文。
- 关闭并重连后停止发送此 ID，再次开启会沿用原 ID。**重置记忆身份** 会在保存并重连后改用新 ID。关闭或重置都不会删除服务端数据。更换地址或协议前，建议用「添加接口」保留原配置和记忆身份。

---

## 桌面交互操作

| 操作 | 效果 |
| --- | --- |
| **左键按住毛球拖拽** | 自由移动毛球位置（自动记住位置，跨高分屏不变形） |
| **鼠标停在毛球上滚轮** | 整体等比缩放毛球与底部胶囊 UI（50%–140%） |
| **单击毛球** | 摸头互动，触发开心眯眼表情 |
| **快速连戳 4 下** | 触发晕眩转圈彩蛋表情 |
| **右键毛球** | 打开 / 收起常用表情速切栏 |
| **系统托盘右键** | 显示/隐藏毛球、连接/断开通话、切换小恶魔/小天使/自定义形象、开关开机自启、重置位置、退出 |

---

## 项目结构

运行职责按以下边界组织。桌宠主窗口持有实时会话和媒体资源；设置窗口通过 IPC 发送操作、接收配置与状态，不独立打开第二套会话。

| 层 | 职责 |
| --- | --- |
| 界面 `src/App.tsx`、`src/components/` | 显示桌宠、设置和会话状态，转发用户操作 |
| 会话与媒体 `src/services/` | 处理协议事件、协商、采集、编码、播放、打断与释放 |
| 桌面宿主 `electron/` | 管理窗口、托盘、权限、本地配置，以及带鉴权的 WebSocket 连接 |
| 共享契约 `shared/` | 供主进程和渲染进程复用配置类型、默认值与接口能力定义 |
| 回归与发布 `tests/`、`.github/` | 验证行为、构建产物，并在版本检查通过后发布 |

```text
├── assets/                   # 托盘图标与老金 K 品牌图标
├── docs/images/              # 文档预览图与赞赏码
├── electron/
│   ├── main.ts               # Electron 主进程（托盘、单实例、拖拽、缩放、命中检测、侧边设置窗）
│   ├── preload.ts            # ContextBridge 安全 IPC 桥接
│   ├── config.ts             # 本机多接口配置持久化与自动迁移
│   └── mossProxy.ts          # 通用实时 WebSocket 鉴权代理
├── shared/                  # 主进程 / 渲染进程共享契约
├── src/
│   ├── App.tsx               # 桌宠主窗口（气泡、状态联动、底部胶囊栏）
│   ├── components/
│   │   ├── FluffPetCanvas.tsx    # 原创卡通毛球 + 30 套发光表情 Canvas 引擎
│   │   └── SettingsDrawer.tsx    # 独立侧边设置窗（多接口、人设待机、外观缩放）
│   ├── config/
│   │   ├── expressions.ts    # 30 套表情参数配方
│   │   └── presets.ts        # 配色与内置音色预设
│   └── services/
│       ├── mossLiveClient.ts # 多协议全双工语音/视觉客户端
│       ├── audioPlayer.ts    # 低延迟流式 PCM 播放与打断排空
│       └── videoStreamer.ts  # 摄像头 / 屏幕共享 WebCodecs 推流
├── tests/                   # 媒体、发布规则与启动流程回归
├── 启动毛球.bat              # Windows 一键启动脚本
└── start-mac.command         # macOS 一键启动脚本
```

---

## 常用开发命令

```bash
npm run typecheck   # 检查前端与 Electron 主进程 TypeScript 类型
npm test            # Node 测试运行器：媒体、发布规则、启动流程回归
npm run build       # 构建生产版渲染进程与主进程代码
node scripts/check-build.cjs # 构建后核对编译入口、依赖与资源引用
npm run dev         # 渲染层热更新；主进程改动需重启
npm start           # 构建并直接启动桌面端
```

### 验证与发布

`Validate Source` 工作流会在每个发往 `main` 的推送和每个 Pull Request 中，使用 Node.js 22 依次执行 `npm ci`、类型检查、回归测试、生产构建与编译产物引用检查。最后一步直接读取编译后的入口、preload 和共享模块，核对其依赖、应用资源及渲染页面引用是否存在并纳入打包清单。它独立于版本发布检查，因此即使当前版本已经发布，源码与测试变更仍会得到验证。

`Build & Release Installers` 工作流保留 Windows 和 macOS 的类型检查、回归测试及安装包构建。`main` 上的版本或发布配置更新、匹配版本的 `v*` 标签，以及手动触发均会先检查发布条件。只有 `main` 或匹配 `package.json` 版本的标签可发布；其他分支的手动运行只构建。已发布版本会跳过发布流程，已有标签指向其他提交时会拒绝覆盖。

自动化回归使用真实业务模块和受控的媒体、时钟、传输或启动命令替身，覆盖协商限制、双路视频、重试、打断、资源释放、发布规则和启动失败处理。这些结果不等同于真实麦克风、摄像头、屏幕采集、网络服务或安装后的人工验收。发布前仍需在目标系统检查设备权限、共享画面、语音交互及退出后资源释放。

---

## 联系作者与开源社区

<div align="center">
  <p><strong>获取更多 AI 实战项目、桌面工具与开源更新</strong></p>
  <p>
    👤 <strong>作者：老金</strong> | 🔗 <a href="https://github.com/KimYx0207">GitHub</a> | 🌐 <a href="https://aiking.dev/">aiking.dev</a> | 𝕏 <a href="https://x.com/KimYx0207">老金带你玩AI</a> | 📱 微信公众号：<strong>老金带你玩AI</strong>
  </p>
  <p>老金的开源知识库（实时更新交流群二维码）：<a href="https://my.feishu.cn/wiki/OhQ8wqntFihcI1kWVDlcNdpznFf">飞书知识库入口</a></p>
</div>

### ☕ 请老金喝杯咖啡

<div align="center">
  <p><strong>如果这个小桌宠让你开心或帮到了你，欢迎打赏支持持续迭代！</strong></p>
  <table align="center">
    <tr>
      <td align="center">
        <img src="docs/images/wechat-pay.jpg" alt="微信收款码" width="260" />
        <br />
        <strong>微信支付</strong>
      </td>
      <td align="center">
        <img src="docs/images/alipay.jpg" alt="支付宝收款码" width="260" />
        <br />
        <strong>支付宝</strong>
      </td>
    </tr>
  </table>
</div>

---

## 致谢与灵感来源

- **[GrinZero/super-looi](https://github.com/GrinZero/super-looi)**（GPL-3.0）：极简自发光几何表情的视觉设计理念受其启发。本项目（KimPet）的全部 Electron / React / Canvas 2D 渲染代码、卡通毛球形象与 30 套表情配方均为从零独立编写实现，未复制或复用其源代码及图片资源。
- **[MOSS-Live 1.1](https://platform.moss.cn/docs/models/moss-live-1.1)**：感谢官方公开的全双工实时音视频协议文档支持。
- 感谢 **Electron**、**React**、**TypeScript**、**Vite**、**Lucide** 等优秀开源项目与社区贡献者。

---

## 贡献与开源协议

- 欢迎提交 Issue 反馈问题，或通过 Pull Request 贡献新形象、新表情与更多实时语音协议适配。
- 本项目所有源码与图形绘制代码均采用 [MIT License](LICENSE) 开源，可自由学习、修改与二次开发，请保留原始版权与许可声明。

<div align="center">
  <p>⭐ 喜欢这只桌面小毛球的话，欢迎点个 Star 支持一下！</p>
</div>

发布新版本时同步修改 `package.json` / lockfile 版本，并补充 `docs/releases/v版本号.md` 的用户变更说明；版本门禁会阻止缺少说明或重复覆盖已发布版本。
