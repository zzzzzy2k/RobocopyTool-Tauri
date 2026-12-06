> **历史版本，不再维护**
>
> 这是最初的 Python/tkinter 实现。主推版本是仓库根目录的 **Tauri 版**（单 exe，不用装 Python）。
> 留在这里的理由：一是给没有构建环境的机器留条退路，二是注释里记着不少
> robocopy 输出的坑（GBK 误判、中文表头、统计表头被当成错误行），改新版时仍有参考价值。
>
> 运行要求：**Python 3.8+ 且解释器自带 tkinter**（Windows 官网安装包默认带）。双击 `run.bat` 即可。
> `run.bat` 里写死的 `D:\ProgramData\anaconda3\python.exe` 是原开发者本机路径，找不到会自动退回 PATH 里的 `python`。

# Robocopy 助手

给 Windows 自带的 `robocopy` 套一层图形界面。**零依赖**，只用 Python 标准库 tkinter。

## 启动

双击 `run.bat`（内部调 Anaconda 的 python，因为本机其它 python 没装 tkinter）。

或命令行：

```bash
D:\ProgramData\anaconda3\python.exe -X utf8 robocopy_gui.py
```

## 界面四区

| 区 | 作用 |
|---|---|
| 1. 源 / 目标 | 选目录，可直接手打路径 |
| 2. 预设方案 | 6 个一键方案 + 21 个 robocopy 开关 + 线程/重试/排除/日志 |
| 3. 命令预览 | 实时生成完整命令，可**复制**或**导出 .bat** |
| 4. 运行 | 试运行 / 正式执行 / 停止，实时输出 + 结束统计 |

## 6 个预设

| 预设 | 等价命令 | 用途 |
|---|---|---|
| 增量备份（推荐） | `/E /XO /MT:8` | 日常备份，只拷新增和更新的 |
| 追加同步 | `/E /XO /XC /MT:8` | 不删目标多余文件 |
| 完整镜像 ⚠ | `/MIR /MT:8` | 目标多余文件**会被删** |
| 移动 ⚠ | `/E /MOV /MT:8` | 拷完**删源** |
| 大文件 / 网络盘 | `/E /Z /ZB /FFT /MT:1 /R:10 /W:5` | 断点续传、单线程 |
| 试运行 | `/E /XO /L` | 只列出会动什么，不实际拷 |

## 安全机制

- `/MIR` `/PURGE` `/MOV` 勾选时复选框变红，**正式执行前弹二次确认**
- 路径自检：源目标同目录 / 目标在源内部（无限递归）/ 源在目标内部 —— 全部告警
- `/E` 与 `/S` 互斥、`/MIR` 与 `/PURGE` 重复 —— 直接拦下不让执行
- 「试运行（/L）」按钮永远先跑一遍看清单

## 退出码解读

robocopy 的退出码不是「0 = 成功」，本工具自动翻译：

- `0` 目标已是最新，无需复制
- `1` 复制成功
- `2/3` 目标有多余文件
- `4-7` 有不匹配文件
- `8-15` **有文件复制失败**
- `16` 严重错误，一个都没拷

## 命令行

```bash
# 只生成命令不执行
python -X utf8 robocopy_gui.py --build C:\src D:\dst --e --xo --mt 8 --xf "*.tmp"

# 跑自检（43 项）
python -X utf8 robocopy_gui.py --selftest
```

`--build` 支持的开关：`--e --mir --mov --l --xo --z --mt N --xd "路径" --xf "通配" --log 文件`

## 文件

| 文件 | 说明 |
|---|---|
| `robocopy_gui.py` | 主程序（单文件） |
| `run.bat` | 启动器（纯 ASCII + CRLF） |
| `config.json` | 首次点「保存当前配置」后生成 |
| `logs/` | 点「自动生成」日志路径后创建 |

## 实现要点

- 输出解码按 `utf-8 → gbk → cp437` 顺序回退（中文 Windows robocopy 走 GBK）
- 统计解析同时认中文表头（`目录:` `文件:` `字节:` `时间:` `已结束:`）和英文表头（`Dirs:` `Files:` …）
- 参数用 `subprocess` 列表传，不拼字符串，无注入风险
- 输出缓冲区上限 20000 行，Text 控件超 6000 行自动裁剪，长时间运行不卡
