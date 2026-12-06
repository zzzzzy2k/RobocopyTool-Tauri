# Robocopy 助手（Tauri 版）

给 Windows 自带的 `robocopy` 套一层图形界面。**Rust + Tauri 2 + React 19 + TypeScript**。

![界面](docs/screenshot.png)

![运行结果](docs/screenshot-run.png)

> 这是 `../RobocopyTool`（Python/tkinter 版）的重写版本，从头实现，旧目录保持原样不动。
> 功能对齐，但架构、界面和几处实现细节都做了重做（见文末「与 Python 版的差异」）。

## 直接用

从 [Releases](https://github.com/zzzzzy2k/RobocopyTool-Tauri/releases) 下载 **`RobocopyTool.exe`**
（3.6 MB，单文件，不用装 Python / Node / Rust）。窗口标题是「Robocopy 助手」，
文件名用 ASCII 是为了在脚本和命令行里也能直接调。

> exe 不进仓库，只在 Release 里作为附件发布。

## 从源码跑

```bash
npm install

# 开发（热更新）
npm run dev

# 只跑前端（浏览器里看界面，不能真正执行 robocopy）
npm run dev:web

# 测试
npm test                     # 前端纯函数 61 项
cd src-tauri && cargo test   # Rust 解码 / bat 导出 / 进度行过滤，24 项

# 产物
npm run build                # 前端 + exe（target/release/）
```

构建产物：`src-tauri/target/release/robocopy-tool-tauri.exe`。

## 界面

左栏配置，右栏实时输出 —— 输出区固定可见，不会像纵向堆叠那样被选项挤到屏幕外。

| 区 | 内容 |
|---|---|
| 1. 源 / 目标 | 手打或选目录，带实时状态徽章（存在 / 不存在 / 不是目录），一键交换 |
| 2. 预设方案 | 6 个一键预设，套用时显示激活态；危险预设标红 |
| 3. 参数 | 21 个开关按 5 组分类 + 4 个数值参数（可 ↑↓ 微调） |
| 4. 排除 / 日志 | `/XD` `/XF` 多行输入，`/LOG` 可选保存位置 |
| 右栏 · 命令条 | 实时生成的完整命令，常驻可见，可复制 / 导出 `.bat`，下方列出路径与危险提示 |
| 右栏 · 运行区 | 试运行 / 正式执行 / 停止 / 清空，带计时与状态灯 |
| 右栏 · 终端 | robocopy 原始输出（中文表头高亮），只渲染末尾 1200 行 |
| 右栏 · 结论卡 | 退出码解读 + 结构化统计（文件数 / 复制 / 失败 / 字节 / 耗时 / 速度）+ 错误行摘录 |

快捷键：`Ctrl+Enter` 试运行，`Ctrl+Shift+Enter` 正式执行，`Esc` 关闭弹窗。

## 6 个预设

| 预设 | 等效命令 | 用途 |
|---|---|---|
| 增量备份 | `/E /XO /MT:8` | 日常备份，只拷新增和更新的 |
| 追加同步 | `/E /XO /XC /MT:8` | 不删目标多余文件 |
| 完整镜像 ⚠ | `/MIR /MT:8` | 目标多余文件**会被删** |
| 移动 ⚠ | `/E /MOV /MT:8` | 拷完**删源** |
| 大文件 / 网络盘 | `/E /Z /ZB /FFT /MT:1 /R:10 /W:5` | 断点续传、单线程 |
| 只看清单 | `/E /XO /L` | 只列出会动什么，不实际拷 |

## 安全机制

- `/MIR` `/PURGE` `/MOV` 勾选时整行标红，**正式执行前弹二次确认**，列出具体会删什么
- `/L` 试运行有一等公民按钮（而不是让你自己找开关）
- 路径自检：同目录 / 目标在源内部（无限递归）/ 源在目标内部 —— 执行前告警
- `/E` 与 `/S` 互斥、`/MIR` 与 `/PURGE` 重复 —— 直接拦下，不给执行
- 源目录不存在直接拒绝执行；目标不存在先问一次再创建
- 关窗口时自动终止还在跑的 robocopy，不留孤儿进程继续改文件

## 退出码解读

robocopy 的退出码是**位掩码**（`1` 有复制 / `2` 有多余 / `4` 不匹配 / `8` 有失败 / `16` 严重错误），
不是连续编号。本工具 0—16 全部列明，超出范围按位推断 —— 不会把 `42`（32+8+2）误判成致命错误。

## 架构

职责边界是刻意划的：

```
src/core/            纯函数，无副作用，vitest 覆盖 61 项
  options.ts         选项与预设的「数据」（唯一真源）
  build.ts           参数构造、命令格式化、路径自检
  parse.ts           退出码解读、统计表解析、错误行提取
src/api.ts           所有 invoke / listen 收口
src/settings.ts      配置结构 + 脏数据清洗
src/components/      UI（Panel / Modal / 选项网格 / 终端 / 结论卡）
src-tauri/src/
  proc.rs            起进程、双管道读、流式推事件、可中断
  decode.rs          GBK / UTF-8 解码
  fsops.rs           路径探测、建目录
  settings.rs        配置读写（app config 目录）
  bat.rs             导出 .bat（GBK 编码）
```

**前端负责「算出要跑什么」，后端负责「真的去跑」。** 后端不重新拼参数，
避免同一份逻辑在两端各算一遍然后不一致（旧实现就是两处各有一份 `build_args`）。

## 实现要点（都是踩过的坑）

- **不经过 `cmd /c`**：cmd 会把路径里的 `&` 当命令分隔符，`cmd /c "整串"` 还会吃掉一层引号
  导致参数错位（robocopy 返回 16）。直接 spawn exe，参数走 argv。
- **必须 `CREATE_NO_WINDOW`**：否则每次执行闪一个黑框。
- **stdout 与 stderr 都要读**：只读一个，另一个管道写满后子进程会卡死。
- **GBK 解码不能天真**：`目录` 的 GBK 编码 `C4 BF C2 BC` 里，`C4 BF` 是合法 UTF-8（`Ŀ`），
  「先试 UTF-8，失败再退 GBK」永远走不到 fallback，结果满屏假名。判据必须双重：
  ① 非 ASCII 全落在 U+0080–U+07FF；② GBK 解出来能出 ≥2 个 CJK 汉字。
  这样 `café` 这类真 UTF-8 也不会被误判。
- **`\r` 也要当行分隔符**：robocopy 用 `\r` 原地刷新百分比，只按 `\n` 切会憋着不显示。
- **导出 bat 用 GBK 编码**：UTF-8 的 bat 在中文 Windows 上按 936 解析会乱码，
  而 cmd 读 bat 的动作发生在 `chcp` 生效之前，所以「UTF-8 bat + chcp 65001」也救不回来。
  另外 `%` 要转义成 `%%`，否则路径里的 `%` 会被当变量。
- **命令显示剥尾部反斜杠**：`"D:\My Dir\"` 里那个引号会被反斜杠转义，粘进 cmd 直接错位。
- **输出分帧刷新**：事件逐行进、界面每 40ms 批量刷新一次；渲染只保留最后 1200 行
  （完整内容仍参与结果统计），2 万行也不会卡。
- **纯百分比行要丢掉**：robocopy 用 `\r` 原地刷新 `45.3%`，按 `\r` 切行之后
  每个文件都会多出一行 `100%`，必须过滤，否则输出被进度数字刷满。

## 关于 `--no-sandbox`（本机踩到的白屏）

`tauri.conf.json` 里给 WebView2 加了 `--no-sandbox`。原因：

在这台机器上，WebView2 的**渲染进程起不来** —— 表现是窗口正常弹出、标题栏正常，
内容区一片白；`msedgewebview2.exe` 只有 `browser` / `gpu-process` / `utility`，
没有 `renderer`；用 CDP 连上去（`--remote-debugging-port`）能看到 page target
但没有 `pid`，`Runtime.evaluate` / `Page.enable` 全部超时。加上 `--no-sandbox` 后
`renderer` 正常出现，页面立刻渲染。

如果换一台没有这个环境的机器，建议把 `--no-sandbox` 去掉（沙箱能挡被篡改的渲染进程）。
注意 Tauri 的 `additionalBrowserArgs` 会**覆盖**默认参数，所以那三个
`--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection` 要一起写上。

诊断脚本留在项目里（`_dev*.py` / `_dev*.mjs`，已 gitignore）：

```bash
# 带调试端口启动后
node _devprobe.mjs          # 看 target 有没有 pid、Runtime 是否响应
node _devcdp.mjs shot x.png # 绕开窗口遮挡，直接抓渲染结果
python _devprint.py         # PrintWindow 抓窗口（WebView2 可能白，仅作参考）
```

## 与 Python 版的差异

| 项 | Python 版 | 本版 |
|---|---|---|
| 形态 | 单文件 tkinter，依赖 Anaconda 的 python | 单 exe，双击即用，无需装环境 |
| 布局 | 纵向四区，输出框容易被挤小 | 左右分栏，输出区固定 |
| 配置 | 保存在程序目录 `config.json` | 系统 app config 目录，改动自动保存 |
| 导出 bat | ascii + `replace`，**中文路径会变 `?`** | GBK 编码，中文路径正确 |
| 命令预览 | 只在输入变化时刷新 | 实时 + 错误原因直接显示在框里 |
| 结束统计 | 纯文本 | 文本 + 结构化统计卡（文件/字节/耗时/速度） |
| 危险确认 | 系统对话框 | 应用内弹窗，列出具体会删什么 |

> Python 版源码保留在 [`legacy/python/`](legacy/python/)，**仅作历史参考、不再维护** ——
> 它有零环境依赖的优点（有 Python + tkinter 就能跑），但需要装 Python，不如直接下 exe 省事。

## 已知限制

- 仅支持 Windows（robocopy 是 Windows 组件）
- 停止是 `TerminateProcess` 级别的强杀，robocopy 不会走收尾流程（已在传输中的文件可能不完整）
- 输出渲染上限 1200 行，更早的行不参与滚动（统计与错误摘要仍在完整内容上计算）
- 默认带 `--no-sandbox`（见上一节）

## License

[MIT](LICENSE) © 2026 zzzzzy2k
