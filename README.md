<div align="center">

<img src="assets/k-icon.png" alt="老金桌宠 Logo" width="84" />

# 老金桌宠 · KimPet

**一只住在你电脑桌面上的全双工语音视觉 AI 毛球桌宠**

[简体中文](README.md) · [English](README.en.md)

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-48c78e?style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-1f2937?style=flat-square" />
  <img alt="Tech Stack" src="https://img.shields.io/badge/Stack-Electron%2037%20%7C%20React%2019%20%7C%20TypeScript-3178c6?style=flat-square" />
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

- **多接口自定义（不绑定单一厂商）**：内置 `MOSS-Live`、`OpenAI Realtime` 与 `自定义 WebSocket` 协议，可在设置中自由添加、切换、删除多个接口配置，自定义 `Base URL`（支持 `wss://` 或 `https://` 自动转换）、`API Key`（支持一键直达对应控制台获取）与 `模型 ID`；所有密钥仅保存在本机，不上传任何第三方服务器。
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

### 方式二：从源码运行 / 本地打包（开发者）

**环境要求**：Node.js 20+（推荐 Node.js 22 / 24），Windows 10/11 或 macOS 12+。

```bash
git clone https://github.com/KimYx0207/KimPet.git
cd KimPet
npm install
npm start
```

> 提示：如果某些环境下 `npm install` 禁用了 postinstall 脚本，请补执行 `node node_modules/electron/install.js`。

其他常用脚本：

```bash
npm run dev       # Vite + Electron 热更新开发模式
npm run dist:win  # 本地打包 Windows 安装包与便携版（输出到 release/）
npm run dist:mac  # 本地打包 macOS dmg 安装包（输出到 release/）
```

也可直接双击根目录脚本启动：Windows 双击 `启动毛球.bat`；macOS 执行一次 `chmod +x start-mac.command` 后双击运行。

### 配置你的第一个接口

1. 点击毛球下方胶囊栏最右侧的 **设置图标**（或在系统托盘图标右键点击「打开设置」）。
2. 在「接口与连接」页选择默认接口，或点击右上角 **+ 添加接口** 新建自定义配置：
   - **MOSS-Live 1.1**：协议选 `MOSS-Live 全双工`，Base URL 填 `wss://api.mosi.cn/v1/realtime`，模型填 `moss-live-1.1`；
   - **OpenAI Realtime / 兼容中转站**：协议选 `OpenAI Realtime`，Base URL 填 `wss://api.openai.com/v1/realtime` 或你的中转地址，模型填对应实时模型 ID；
   - **自定义 WebSocket**：协议选 `自定义 WebSocket`，填写自定义地址与 Key。
3. 点击 `API Key` 旁的 **获取 Key** 可直达控制台；填入后点击 **保存并立即连接** 即可开口对话。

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

```text
├── assets/                   # 托盘图标与老金 K 品牌图标
├── docs/images/              # 文档预览图与赞赏码
├── electron/
│   ├── main.ts               # Electron 主进程（托盘、单实例、拖拽、缩放、命中检测、侧边设置窗）
│   ├── preload.ts            # ContextBridge 安全 IPC 桥接
│   ├── config.ts             # 本机多接口配置持久化与自动迁移
│   └── mossProxy.ts          # 通用实时 WebSocket 鉴权代理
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
├── 启动毛球.bat              # Windows 一键启动脚本
└── start-mac.command         # macOS 一键启动脚本
```

---

## 常用开发命令

```bash
npm run typecheck   # 检查前端与 Electron 主进程 TypeScript 类型
npm run build       # 构建生产版渲染进程与主进程代码
npm run dev         # 启动 Vite + Electron 热更新开发模式
npm start           # 构建并直接启动桌面端
```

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
