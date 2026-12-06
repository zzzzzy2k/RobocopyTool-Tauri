# legacy

历史实现，**不再维护**。主推版本是仓库根目录的 **Tauri 桌面版**（单文件 exe，不用装 Python / Node / Rust）。

## python/

最初的 Python/tkinter 单文件实现：`robocopy_gui.py`（约 1000 行，零第三方依赖）。

```bash
# 启动（需要 Python 3.8+ 且自带 tkinter，Windows 官网安装包默认带）
python -X utf8 robocopy_gui.py

# 或双击 run.bat（找不到硬编码路径会自动退回 PATH 里的 python）

# 自检 43 项
python -X utf8 robocopy_gui.py --selftest
```

功能与新版基本对齐（6 个预设 / 21 个开关 / 命令预览 / 实时输出 / 退出码位掩码解读），
差别在于：tkinter 纵向四区布局、需要本机有 Python、配置存在程序目录。

**为什么还留着**：一是给完全没有构建环境的机器留个退路，二是注释里记着不少 robocopy 输出的坑
（GBK 被误判成 UTF-8、中文表头、统计表头含「失败」二字被当成错误行），改新版时仍有参考价值。
