# KimPet 分层、回归与发布流程审计

审计基线：v1.0.2 / `f57a9989f349922ff1d6a6372bbcfc8c35171d4f`。核对日期：2026-12-11 至 2026-12-12（北京时间）。

本次目标是修复能复现的错误，保留已发布的毛球外观、MOSS 全双工、高清共享、双路视频、降级重试和原有表情工具。没有引入其他项目的完整框架或复制其源代码。功能和架构一起验证，目录移动本身不算修复。

## 1. 已确认问题与处理

| 范围 | 旧行为 | 修复与回归依据 |
| --- | --- | --- |
| 配置与凭据 | 空的 OpenAI profile key 会回退到旧 MOSS key；坏配置可使读取崩溃 | shared 配置校验与当前 provider 取值；显式空 key 保持为空；异常形状可恢复 |
| 配置落盘 | 直接覆盖 JSON，写到一半失败会截断原配置 | 写入独立临时文件后原子替换；真实临时文件的半写入失败测试保留原文件 |
| 设置草稿 | 输入未保存的 Key 可被另一个自动保存的全量广播覆盖 | SettingsDraft 分离持久化状态与带修订的编辑草稿，串行保存、失败保留、重试、防双击 |
| 初始读取 | 晚到的首次配置、连接状态或头像读取覆盖较新的广播 | 读取与广播按修订/事件顺序处理；立即连接使用最新确认的配置 |
| 连接取消 | 等待播放器或设备初始化时取消，迟到的成功仍建立连接/打开媒体 | 会话代际与设备代际校验；取消、替换和卸载撤销旧操作 |
| WebSocket | 连接中 terminate 触发未处理 error，进程崩溃；旧 HTTP 失败污染新连接 | 实际 ws 子进程回归；旧 socket 失效，关闭保留 error 处理，事件携带连接身份 |
| 跨窗口消息 | 已排队的旧连接事件被新监听器消费 | 主进程与 preload 的 connectionId 信封过滤；只允许所属窗口主 frame 的 IPC |
| OpenAI | 输入固定 16 kHz、配置混用 MOSS action、尚未确认会话就开麦 | provider 定义 24 kHz 格式；GA/legacy 协议构包；session.updated 后进入可用状态 |
| 回复与打断 | 旧 run 事件覆盖新字幕；服务端完成时本地仍在播放；打断未截断服务端上下文 | 回复身份校验；以实际播放完成回调结束状态；按已播时长发送 conversation.item.truncate |
| 再次开口仍续播 | 停止后迟到的 context/PCM 重新进入播放器；重复 stop 把真实进度覆盖为 0；终态只改 UI 未停止；迟到 started 重新点亮说话状态 | 已停止 run 的门禁、幂等停止、终态同步停播；MOSS/custom 默认启用“检测到我说话就打断”，可关闭恢复服务端语义判定 |
| 无关配置更新 | 改主题/缩放也重发 session.update 和 change_voice；握手中编辑配置又可能丢失 | 按协议有效载荷去重，音色独立去重；确认握手后补发等待中的差异，重连完整发送 |
| 隐藏与拖动开销 | 隐藏窗口仍运行 Canvas 动画/鼠标位置轮询；100 次移动同步写 100 次配置 | 原生窗口可见性驱动动画/轮询暂停，保持语音在线；250ms 合并位置写入，拖动结束/退出刷新，重复坐标不写，写失败可重试 |
| 桌面操作 | 右键宠物只有表情操作，退出和更新入口不完整；托盘 K 难识别 | 宠物右键和托盘复用同一原生菜单，提供设置/更新/退出并保留形象/启动/重置操作；表情保留独立入口；托盘改为有许可的宠物图标，Mac 用模板图适配明暗 |
| 应用更新 | 无自动检查/提示，也没有可安装更新元数据 | 启动后及定期检查；有更新才提示，一次用户操作下载校验后重启安装；Windows NSIS 应用内安装，Portable/未签名 Mac 明确手动下载；发布校验 latest.yml/Setup 实文件 SHA512/size/blockmap |
| 视频时钟 | 编码输出时才取麦克风计数，编码延迟改变采集时刻 | 在采集时记录计数，与编码时间戳关联 |
| 视频状态 | 重复点击无法取消 pending 采集；设备错误把通话显示成断线 | off/starting/on 状态、取消入口；媒体错误与真实会话状态分开 |
| 网络拥堵 | 512 KiB 缓冲门槛同时丢弃视频与音频，音频计数仍增加；OpenAI JSON 无上限 | 视频软上限、总连接硬上限；保留软限制内的音频，持续拥塞明确关闭；不声称能越过 TCP 已排队字节 |
| 共享目标 | 已选窗口关闭后静默换成整屏 | 显式来源失效就拒绝；只有尚未指定来源时才使用默认屏幕 |
| 头像 | 无效图片被接受；重新导入当前文件时先删源；保存失败已丢旧图 | 解码验证、限定大小、唯一新文件；配置提交后才删旧，失败撤回新文件；保留 GIF 原字节 |
| 模型选择 | URL 里旧 model 参数覆盖独立模型输入框 | 模型输入框为权威来源，保留其他自定义路由参数 |
| 原生边界 | IPC 不核发起 frame，媒体权限宽泛授予 | 仅允许本地应用入口、所属窗口主 frame；设备采集只授予主宠物窗口；阻止任意导航/弹窗/webview |
| 启动与产物 | 启动脚本发现旧 dist 就复用，构建失败仍可能启动 | 两平台统一 npm start 重建；保持失败退出码；清理编译器输出后重建；校验编译入口、preload、shared 与资源路径 |
| 流程 | 只改源码不改版本号时缺少独立 CI | main 的每次 push 与每个 PR 都运行独立验证；发布前再次执行回归、产物检查与 Electron UI smoke |

以上以故障类型分组，并非声称发现了相同数量的独立漏洞。单个测试可能覆盖同一个故障的不同边界。

## 2. 当前分层

| 层 | 目录 | 职责与边界 |
| --- | --- | --- |
| 共享契约与规则 | `shared/` | provider 格式/能力/默认值、配置类型、规范化与缩放边界；无 Electron/React/浏览器副作用 |
| 应用层 | `src/application/` | 实时会话的连接代际、状态与媒体协调；设置草稿和保存事务、更新/窗口可见性状态订阅 |
| 基础设施与协议 | `src/infrastructure/realtime/` | MOSS/OpenAI 构包、音频重采样、浏览器麦克风与 Worklet 生命周期 |
| 原生与数据层 | `electron/` | 原子配置文件、受控头像文件、WebSocket、窗口和权限、更新服务、共享原生菜单和合并位置保存；preload 只暴露带类型的有限操作 |
| 展示层 | `src/components/`、`src/App.tsx`、`src/styles.css` | 绘制、控件、键盘焦点、草稿/连接/设备状态反馈，不自行读取磁盘或发送带 Key 的网络请求 |
| 既有媒体组件 | `src/services/audioPlayer.ts`、`videoStreamer.ts` | 保留已验证的播放与编码实现；旧 client 导出作为兼容入口，真正编排只有 application 中一份 |
| 验证与交付 | `tests/`、`scripts/`、`.github/` | 行为回归、真实编译输出检查、实际 Electron DOM smoke、两平台安装包与版本门禁 |

“单一源”首先用于会影响行为的规则和业务配置，并不等于把所有布局像素或协议固定值暴露成用户设置。端点、Key、模型、人设、语言、待机、打断策略、头像、主题和缩放仍通过原有配置入口调整。协议采样率等固定约束集中定义，不能被随意改成不兼容服务端的值。

删除了确认无消费者的 `SCENARIO_PRESETS`、`EXPRESSION_META`、旧重复类型和已废弃的 preload 缩放/置顶双写入口。保留用户数据、历史发布、可复现测试、实际主题与原有 21 项模型表情工具词汇。

## 3. 开源与官方资料对照

| 参考 | 值得吸收的机制 | 本项目采用边界 |
| --- | --- | --- |
| [AIRI Stage UI](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/README.md) | 一个音频 host 管理麦克风和 VoiceController，其他窗口发命令/读快照，生命周期有取消语义 | 本轮保持一个会话拥有设备与播放，设置窗口只发命令；没有引入 AIRI 的 Vue/3D monorepo |
| [Pipecat Interruptions](https://docs.pipecat.ai/pipecat/fundamentals/interruptions) | 打断是取消在途工作、清掉未播内容和队列的完整生命周期 | 借鉴取消、清理和状态区分；没有添加 Python STT/LLM/TTS 服务端流水线 |
| [LiveKit Turns](https://docs.livekit.io/agents/logic/turns/) | 区分实际播放与生成完成，打断后只保留用户已听到的上下文 | 对齐本地播放完成/停止回调；误打断恢复可作为后续体验项，不宣称已经接入 LiveKit |
| [Open-LLM-VTuber ServiceContext](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber/blob/main/src/open_llm_vtuber/service_context.py) | 会话资源与服务上下文集中组织 | 借鉴边界，不整包接入；其前端另有[额外商业许可条件](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber-Web/blob/main/LICENSE)，不能把各仓库、角色资源视为统一许可 |
| [MOSS 官方协议](https://platform.moss.cn/docs/reference/moss-live/) | 16 kHz 输入、48 kHz 输出、服务端协商的视频参数、双路状态与播放回执 | 原有功能作为回归基线；本轮不改成自定义不兼容协议 |
| [OpenAI Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations) | 24 kHz PCM、GA 配置、WebSocket 客户端负责打断截断 | 实现协议分离与按实际播放进度截断；新建 profile 使用当前默认模型，已有模型字符串保留 |
| [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security) | 核验 IPC 发起者、限定权限与导航、保持运行时更新 | 本轮落实窗口/IPC/媒体边界，并审计运行时与打包依赖 |

本次实际阅读了文档和源码，没有运行这些参考项目，也没有做它们之间的延迟、效果或资源占用对比。

## 4. 回归与证据口径

本地集成检查：当前 Node 22 全量回归 **267 通过、0 失败、0 跳过**；后续 CI 如新增用例，以对应提交的日志为准。`npm run typecheck`、`npm run build` 与 `node scripts/check-build.cjs` 已通过。检查脚本读取真实编译产物，确认 `dist-electron/electron/main.js`、preload、共享模块、托盘资源及 Vite HTML 资源引用，而不是只检查源码字符串。

TDD 证据包括：配置 6 个旧行为失败；服务首批 62 项里 12 项失败；设置/宠物事件处理的多组旧行为失败；真实 ws 子进程在取消连接时崩溃；代理模型选择、同步构造错误和背压用例在修复前失败。结构拆分中的表情工具漂移也被测试发现并恢复原有词汇。此次追加的打断四个故障、无关设置重发、握手中修改丢失、100 次位置移动写 100 次以及磁盘写失败崩溃，也均先复现再修复。更新并发操作与重复点击在回归中曾失败，现以持有完整操作 Promise 修复。

`npm test` 使用真实 TS/TSX 实现与可控浏览器/IPC 替身；真实文件系统、真实 ws 连接中取消、生成并压缩后的 AudioWorklet 源码分别有专项执行。它不等于硬件实测。

`npm run test:ui` 在构建后启动真实 Electron，加载实际生产 React bundle，通过内存 mock IPC 与 Chromium 输入检查草稿、失败重试、防双击、键盘、来源失效、更新状态/按钮/进度、右键事件、476×620 布局及实际 PNG/JPEG/GIF/WebP 解码。测试不连接任何实际 Key、云服务、麦克风、摄像头或屏幕采集。初始本地 Chromium 缺失且官方下载返回 403，未将本地启动失败记为通过；界面执行结果须以 CI 日志为准。

## 5. 性能、依赖与实测边界

- 可确定减少的工作：拖动位置写盘合并、隐藏动画与鼠标轮询暂停、无关设置不重发语音配置、下载进度不反复重建托盘菜单。100 个 move 事件由 100 次同步写入变成结束时 1 次写入，是回归输入下的调用计数，不是用户设备帧率测试。
- 打断现在在收到服务端 speech-start 的同一 JavaScript 处理轮停止已调度播放、取消当前回复并拒绝迟到旧音频。麦克风与摄像头/屏幕持续上传，不因为打断回复而关闭。用户开始说话到服务端 VAD 通知返回的上行/网络/检测时间仍然存在；未引入未经验证的 RMS 阈值，也未声称实现本地 0ms VAD。
- 官方 `delivery_lead_ms` 可在 300–10000ms 范围权衡抖动和预发音频，但没有真实网络基线时，本轮不凭空选择“最优值”。同样没有虚构 CPU 降幅、首次回答速度或扬声器回声测试结果。
- Electron 从 37 升级到 43.9.2，保留项目声明的 macOS 12 支持；44+ 要求 macOS 13。43 支持期至 2027-01-05，需要随后继续跟进，不能长期停在此分支。Node 构建要求相应提高到 >=22.12.0。
- 依赖审计仍有 **12 个受影响依赖项分组（1 high、11 moderate）**，集中在构建工具的 tar/glob/minimatch 链，不是 12 个独立漏洞。未通过强制降级 electron-builder 来粉饰审计结果。tar 8 的 extract 无 file 调用改为 Promise，与当前 node-gyp 的 Node stream pipeline 不兼容，不能无条件覆盖。现有运行时升级已消除已发现的 Electron 告警，仍不能把 `npm audit --omit=dev` 无告警等同于整个发布供应链无风险。
- 当前安装包未配置数字签名。NSIS 更新保留 electron-updater 原生 SHA512 与现有签名逻辑，但没有发布者证书就不能声称获得发布者签名认证。未签名 Mac 明确手动安装，不添加绕过系统安全验证的逻辑。

依赖依据：[Electron 版本计划](https://releases.electronjs.org/schedule)、[Breaking Changes](https://www.electronjs.org/docs/latest/breaking-changes)、[node-tar 8.0.0](https://github.com/isaacs/node-tar/releases/tag/v8.0.0)。

## 6. 下一阶段值得做的产品改进

1. **连接诊断页**：分开显示鉴权、握手、协议确认、麦克风权限、上行拥堵和播放状态；展示“为什么不能用”和一个对应恢复操作。只记录必要的错误与耗时，不记录 API Key 或原始音视频。
2. **签名与更新渠道**：本轮已实现稳定版检测和 Windows 安装版更新。后续补签名、Mac 原位更新、预览渠道和失败回退；配置迁移必须有版本与恢复策略。密钥可研究系统 safeStorage，但需先解决未签名 macOS 更新造成 Keychain 访问提示的迁移体验。
3. **设备与会话体验**：持久选择麦克风、设备变化处理、显示本次实际使用的接口；误打断恢复和更清楚的共享状态。共享来源的主进程选择目前不是跨启动持久配置，设置页重新挂载也不能读取之前的 preferred 文案。
4. **可选记忆**：先确定用户可见、可删除、可关闭的记忆范围，再实现本地数据结构或 MOSS user scope；不默认把所有语音、画面与历史永久保存。
5. **性能指标与弱网自适应**：在获得可重复的真实设备场景后测量编码耗时、队列长度、帧丢弃与语音往返；以数据选择高清档位，不恢复违反服务端协商的码率下限。

这些是明确的后续候选，不在本次结果中冒充已实现。真实 Windows/macOS 麦克风、摄像头、共享权限弹窗、扬声器回声与在线 MOSS/OpenAI 仍需设备与服务端联调；发布包构建成功不代表这些场景已经实测。
