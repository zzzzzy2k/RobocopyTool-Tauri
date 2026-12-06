# -*- coding: utf-8 -*-
"""
Robocopy 助手 —— 给 Robocopy 套一层图形界面。

零依赖（只用 Python 标准库 tkinter）。
直接双击 run.bat 启动，或：
    python -X utf8 robocopy_gui.py
命令行：
    python -X utf8 robocopy_gui.py --build 源 目标 [--mir] [--l] ...
    python -X utf8 robocopy_gui.py --selftest
"""

import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time

import tkinter as tk
from tkinter import filedialog, messagebox, ttk

APP_TITLE = "Robocopy 助手"
CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
LOG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")

# ---------------------------------------------------------------- 选项定义

# (变量名, robocopy 开关, 中文说明)
FLAG_OPTS = [
    ("opt_e",      "/E",       "包含子目录（含空目录）"),
    ("opt_s",      "/S",       "包含子目录（不含空目录）"),
    ("opt_mir",    "/MIR",     "镜像：目标多余文件会被删除 ⚠"),
    ("opt_purge",  "/PURGE",   "清除目标中多余的目录和文件 ⚠"),
    ("opt_mov",    "/MOV",     "移动：复制成功后删除源文件 ⚠"),
    ("opt_xo",     "/XO",      "跳过比源更旧的文件"),
    ("opt_xn",     "/XN",      "跳过比源更新的文件"),
    ("opt_xc",     "/XC",      "跳过大小与时间相同的文件"),
    ("opt_z",      "/Z",       "断点续传（中断后可重跑）"),
    ("opt_zb",     "/ZB",      "备份模式（权限不足时退化为备份）"),
    ("opt_xj",     "/XJ",      "跳过目录联接点（junction）"),
    ("opt_fft",    "/FFT",     "FAT 时间容差（跨系统/网络盘用）"),
    ("opt_dcopyt", "/DCOPY:T", "保留目录时间戳"),
    ("opt_copyall", "/COPYALL", "复制全部属性（含权限/审计）"),
    ("opt_sec",    "/SEC",     "复制权限（等同 /COPY:DATS）"),
    ("opt_l",      "/L",       "试运行：只列出将做什么，不实际复制"),
    ("opt_np",     "/NP",      "不显示每个文件的百分比"),
    ("opt_nfl",    "/NFL",     "不列出文件名（只统计）"),
    ("opt_ndl",    "/NDL",     "不列出目录名（只统计）"),
    ("opt_tee",    "/TEE",     "同时输出到控制台（配合 /LOG）"),
    ("opt_v",      "/V",       "详细输出（含失败原因）"),
]

NUM_OPTS = [
    ("num_mt",  "/MT",  "多线程数", 1, 128, 8),
    ("num_r",   "/R",   "失败重试次数", 0, 1000, 2),
    ("num_w",   "/W",   "重试间隔(秒)", 0, 600, 2),
    ("num_ipg", "/IPG", "带宽节流(毫秒)", 0, 10000, 0),
]

PRESETS = {
    "增量备份（推荐）": dict(opt_e=1, opt_xo=1, num_mt=8, num_r=2, num_w=2,
                       opt_np=1, opt_ndl=1),
    "追加同步（不删目标多余）": dict(opt_e=1, opt_xo=1, opt_xc=1, num_mt=8,
                          num_r=2, num_w=2, opt_np=1, opt_ndl=1),
    "完整镜像（危险，会删目标多余）": dict(opt_mir=1, num_mt=8, num_r=2, num_w=2,
                             opt_np=1, opt_ndl=1),
    "移动（危险，会删源）": dict(opt_e=1, opt_mov=1, num_mt=8, num_r=2, num_w=2,
                       opt_np=1, opt_ndl=1),
    "大文件 / 网络盘": dict(opt_e=1, opt_z=1, opt_zb=1, opt_fft=1, num_mt=1,
                      num_r=10, num_w=5, opt_np=1),
    "试运行（先看会动什么）": dict(opt_e=1, opt_xo=1, opt_l=1, num_mt=8,
                       num_r=1, num_w=1, opt_ndl=1),
}

# ---------------------------------------------------------------- 退出码

EXIT_CODES = {
    0:  ("ok",    "没有需要复制的文件（目标已是最新）"),
    1:  ("ok",    "复制成功，所有文件都已复制"),
    2:  ("warn",  "发现目标中有多余文件/目录（未处理）"),
    3:  ("ok",    "复制成功，且目标有额外文件"),
    4:  ("warn",  "发现不匹配的文件（大小/时间不一致）"),
    5:  ("warn",  "复制成功，但有不匹配文件"),
    6:  ("warn",  "有额外文件 + 不匹配文件"),
    7:  ("warn",  "复制成功 + 额外文件 + 不匹配文件"),
    8:  ("fail",  "部分文件复制失败（有 FAILED 计数）"),
    9:  ("fail",  "复制了部分文件，另有失败"),
    10: ("fail",  "有额外文件 + 有失败"),
    11: ("fail",  "复制了部分文件 + 额外 + 失败"),
    12: ("fail",  "有不匹配 + 失败"),
    13: ("fail",  "部分复制 + 不匹配 + 失败"),
    14: ("fail",  "额外 + 不匹配 + 失败"),
    15: ("fail",  "部分复制 + 额外 + 不匹配 + 失败"),
    16: ("fatal", "严重错误：未复制任何文件（参数/权限/磁盘问题）"),
}


def explain_exit(code):
    """返回 (等级, 文案)。

    robocopy 的退出码是**位掩码**，不是连续编号：
      1 = 有文件被复制   2 = 目标有多余文件
      4 = 有不匹配文件   8 = 有文件复制失败   16 = 严重错误
    0—16 的组合已全部列在 EXIT_CODES。超出范围时按位掩码推断，
    不能用「>= 16 就 fatal」—— 那会把 42(32+8+2) 误判成致命错误。
    """
    if code in EXIT_CODES:
        return EXIT_CODES[code]
    if code < 0:
        return "fatal", "进程异常终止（退出码 %d）" % code
    if code & 16:
        return "fatal", "严重错误：未复制任何文件（退出码 %d）" % code

    parts = []
    if code & 1:
        parts.append("部分文件已复制")
    if code & 2:
        parts.append("目标有多余文件")
    if code & 4:
        parts.append("有不匹配文件")
    if code & 8:
        parts.append("有文件复制失败")
    level = "fail" if code & 8 else "warn"
    detail = " + ".join(parts) if parts else "未知位组合"
    return level, "退出码 %d：%s" % (code, detail)


# ---------------------------------------------------------------- 命令构造

def split_patterns(text):
    """把 /XD /XF 的输入切成列表：支持换行、分号分隔，忽略空项。"""
    if not text:
        return []
    out = []
    for chunk in re.split(r"[\r\n;]+", text):
        chunk = chunk.strip().strip('"')
        if chunk:
            out.append(chunk)
    return out


def build_args(src, dst, flags, nums, xd, xf, logfile=None):
    """生成 robocopy 参数列表（不含可执行文件名）。

    flags: dict 变量名 -> bool/int
    nums:  dict 变量名 -> int
    xd/xf: list[str]
    返回 list[str]
    """
    if not src or not dst:
        raise ValueError("源目录和目标目录都不能为空")

    args = [src, dst, "*.*"]

    # 互斥检查：/E 与 /S 同时出现 robocopy 会报错
    if flags.get("opt_e") and flags.get("opt_s"):
        raise ValueError("/E 与 /S 互斥，只能选一个")
    # /MIR 已隐含 /E 与 /PURGE
    if flags.get("opt_mir") and flags.get("opt_purge"):
        raise ValueError("/MIR 已包含 /PURGE，无需重复勾选")

    for var, sw, _desc in FLAG_OPTS:
        if flags.get(var):
            args.append(sw)

    for var, sw, _desc, _lo, _hi, _dflt in NUM_OPTS:
        val = nums.get(var)
        if val is None:
            continue
        if sw == "/MT":
            if val > 1:
                args.append("/MT:%d" % val)
        elif sw == "/IPG":
            if val > 0:
                args.append("/IPG:%d" % val)
        else:
            args.append("%s:%d" % (sw, val))

    for p in xd:
        args.append("/XD")
        args.append(p)
    for p in xf:
        args.append("/XF")
        args.append(p)

    if logfile:
        args.append("/LOG:%s" % logfile)

    return args


def quote(s):
    return '"%s"' % s if (" " in s or "\t" in s) else s


def format_cmd(args):
    return "robocopy " + " ".join(quote(a) for a in args)


def check_paths(src, dst):
    """返回警告列表（空 = 没问题）。不抛异常，纯检查。"""
    warns = []
    try:
        s = os.path.abspath(src)
        d = os.path.abspath(dst)
    except Exception:
        return ["路径无法解析"]
    if os.path.normcase(s) == os.path.normcase(d):
        warns.append("源和目标是同一个目录")
    else:
        s2 = os.path.normcase(s.rstrip("\\/")) + os.sep
        d2 = os.path.normcase(d.rstrip("\\/")) + os.sep
        if d2.startswith(s2):
            warns.append("目标目录位于源目录内部 —— robocopy 会无限递归复制自己")
        elif s2.startswith(d2):
            warns.append("源目录位于目标目录内部 —— 结构容易混乱")
    if not os.path.isdir(s):
        warns.append("源目录不存在：%s" % s)
    return warns


DANGER_FLAGS = {
    "opt_mir": "/MIR 会删除目标目录中源里没有的文件",
    "opt_purge": "/PURGE 会删除目标目录中源里没有的文件",
    "opt_mov": "/MOV 会在复制成功后删除源文件",
}


def danger_list(flags):
    return [msg for var, msg in DANGER_FLAGS.items() if flags.get(var)]


# ---------------------------------------------------------------- 日志解析

# robocopy 在中文 Windows 上输出中文表头，英文系统输出英文，两套都要认
STAT_KEYS = {
    "dirs":  ("dirs", "目录"),
    "files": ("files", "文件"),
    "bytes": ("bytes", "字节"),
    "times": ("times", "时间"),
}
RE_STAT = re.compile(r"^\s*(目录|文件|字节|时间|Dirs|Files|Bytes|Times)\s*:\s*(.+)$",
                     re.IGNORECASE)
RE_ENDED = re.compile(r"^\s*(已结束|Ended|结束时间)\s*:\s*(.+)$", re.IGNORECASE)
RE_SPEED = re.compile(r"^\s*速度\s*:\s*(.+)$")
RE_ERR = re.compile(
    r"(错误|error|失败|denied|拒绝|无法|invalid|不存在)", re.IGNORECASE)
# 统计表表头/统计行里本身含"失败"二字，不能当错误
RE_SKIP_ERR = re.compile(
    r"^\s*(总数|Total|目录|文件|字节|时间|Dirs|Files|Bytes|Times)\s*[:\s]", )


def _stat_key(raw):
    low = raw.lower()
    for k, aliases in STAT_KEYS.items():
        if low in aliases:
            return k
    return low


def parse_summary(text):
    """从 robocopy 输出里提取统计表与结束时间（兼容中英文系统）。"""
    out = {}
    for line in text.splitlines():
        m = RE_STAT.match(line)
        if m:
            key = _stat_key(m.group(1))
            out[key] = re.findall(r"[\d.,]+", m.group(2))
            continue
        m = RE_ENDED.match(line)
        if m:
            out["Ended"] = m.group(2).strip()
            continue
        m = RE_SPEED.match(line)
        if m:
            out.setdefault("Speed", []).append(m.group(1).strip())
    return out


def collect_errors(text, limit=30):
    errs = []
    for line in text.splitlines():
        if RE_SKIP_ERR.match(line):
            continue
        if RE_ERR.search(line) and "0         0" not in line:
            errs.append(line.rstrip())
            if len(errs) >= limit:
                break
    return errs


# ---------------------------------------------------------------- GUI

class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title(APP_TITLE)
        self.geometry("1100x860")
        self.minsize(960, 700)
        self.proc = None
        self.q = queue.Queue()
        self.running = False
        self.start_ts = 0.0
        self.buf = []          # 完整输出
        self.copied_seen = 0

        self._build_vars()
        self._build_ui()
        self._load_config()
        self.protocol("WM_DELETE_WINDOW", self._on_close)
        self.after(120, self._pump)

    # ---------------- 变量
    def _build_vars(self):
        self.v_src = tk.StringVar()
        self.v_dst = tk.StringVar()
        self.v_log = tk.StringVar()
        self.v_xd = tk.StringVar()
        self.v_xf = tk.StringVar()
        self.v_status = tk.StringVar(value="就绪")
        self.v_cmd = tk.StringVar()
        self.v_elapsed = tk.StringVar(value="00:00")
        self.flag_vars = {}
        for var, _sw, _d in FLAG_OPTS:
            self.flag_vars[var] = tk.IntVar(value=0)
        self.num_vars = {}
        for var, _sw, _d, _lo, _hi, dflt in NUM_OPTS:
            self.num_vars[var] = tk.IntVar(value=dflt)
        # 监听变化 → 刷新命令预览
        for v in list(self.flag_vars.values()) + list(self.num_vars.values()):
            v.trace_add("write", lambda *a: self._refresh_cmd())
        for v in (self.v_src, self.v_dst, self.v_xd, self.v_xf, self.v_log):
            v.trace_add("write", lambda *a: self._refresh_cmd())

    # ---------------- 界面
    def _build_ui(self):
        style = ttk.Style(self)
        try:
            style.theme_use("vista")
        except tk.TclError:
            pass

        root = ttk.Frame(self, padding=10)
        root.pack(fill="both", expand=True)

        # ---- 路径区
        p = ttk.LabelFrame(root, text="1. 源 / 目标", padding=8)
        p.pack(fill="x")
        ttk.Label(p, text="源目录：").grid(row=0, column=0, sticky="w")
        ttk.Entry(p, textvariable=self.v_src).grid(
            row=0, column=1, sticky="ew", padx=4)
        ttk.Button(p, text="浏览…", command=self._pick_src).grid(row=0, column=2)
        ttk.Label(p, text="目标目录：").grid(row=1, column=0, sticky="w", pady=(6, 0))
        ttk.Entry(p, textvariable=self.v_dst).grid(
            row=1, column=1, sticky="ew", padx=4, pady=(6, 0))
        ttk.Button(p, text="浏览…", command=self._pick_dst).grid(
            row=1, column=2, pady=(6, 0))
        p.columnconfigure(1, weight=1)

        # ---- 预设 + 选项（左右分栏）
        # 铁律：mid 用 grid 固定高度（不 expand），把剩余空间让给「运行」区，
        # 否则 canvas 的自然高度会把输出框挤出窗口。
        mid = ttk.Frame(root)
        mid.pack(fill="x", pady=(8, 0))
        mid.columnconfigure(0, weight=0)
        mid.columnconfigure(1, weight=1)
        mid.rowconfigure(0, weight=0)

        left = ttk.LabelFrame(mid, text="2. 预设方案", padding=8)
        left.grid(row=0, column=0, sticky="nsw", padx=(0, 8))
        for name in PRESETS:
            ttk.Button(left, text=name, width=24,
                       command=lambda n=name: self._apply_preset(n)
                       ).pack(fill="x", pady=1)
        ttk.Separator(left, orient="horizontal").pack(fill="x", pady=5)
        ttk.Button(left, text="清空所有选项", width=24,
                   command=self._clear_opts).pack(fill="x")
        ttk.Button(left, text="保存当前配置", width=24,
                   command=self._save_config).pack(fill="x", pady=1)
        ttk.Button(left, text="打开目标目录", width=24,
                   command=self._open_dst).pack(fill="x")

        right = ttk.Frame(mid)
        right.grid(row=0, column=1, sticky="nsew")

        nb = ttk.Notebook(right)
        nb.pack(fill="both", expand=True)

        # tab: 常用
        t1 = ttk.Frame(nb, padding=6)
        nb.add(t1, text="常用选项")
        OPT_LIST_H = 250          # 选项列表可视高度（超出滚动）
        canvas = tk.Canvas(t1, highlightthickness=0, borderwidth=0,
                           height=OPT_LIST_H)
        vsb = ttk.Scrollbar(t1, orient="vertical", command=canvas.yview)
        inner = ttk.Frame(canvas)
        inner.bind("<Configure>",
                   lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
        canvas.create_window((0, 0), window=inner, anchor="nw")
        canvas.configure(yscrollcommand=vsb.set)
        canvas.pack(side="left", fill="both", expand=True)
        vsb.pack(side="right", fill="y")
        canvas.bind_all("<MouseWheel>",
                        lambda e: canvas.yview_scroll(int(-e.delta / 60), "units")
                        if self._hover(canvas) else None)

        for i, (var, sw, desc) in enumerate(FLAG_OPTS):
            danger = var in DANGER_FLAGS
            cb = ttk.Checkbutton(inner, text="%s  %s" % (sw, desc),
                                 variable=self.flag_vars[var])
            if danger:
                cb.configure(style="Danger.TCheckbutton")
            cb.grid(row=i, column=0, sticky="w", pady=1)
        ttk.Style(self).configure("Danger.TCheckbutton", foreground="#b3261e")

        # tab: 数值 + 排除（总高度压在 OPT_LIST_H 以内，超出会撑破窗口）
        t2 = ttk.Frame(nb, padding=6)
        nb.add(t2, text="线程 / 重试 / 排除")
        g = ttk.LabelFrame(t2, text="数值参数", padding=6)
        g.pack(fill="x")
        for i, (var, sw, desc, lo, hi, _d) in enumerate(NUM_OPTS):
            ttk.Label(g, text="%s %s" % (sw, desc)).grid(
                row=i // 2, column=(i % 2) * 2, sticky="w", pady=1)
            ttk.Spinbox(g, from_=lo, to=hi, textvariable=self.num_vars[var],
                        width=8).grid(row=i // 2, column=(i % 2) * 2 + 1,
                                      sticky="w", padx=(6, 14))

        ex = ttk.LabelFrame(t2, text="排除（每行或分号分隔）", padding=6)
        ex.pack(fill="x", pady=(6, 0))
        ttk.Label(ex, text="/XD 排除目录：").grid(row=0, column=0, sticky="nw")
        self.t_xd = tk.Text(ex, height=2, width=40, wrap="none")
        self.t_xd.grid(row=0, column=1, sticky="ew", padx=4)
        ttk.Label(ex, text="/XF 排除文件：").grid(row=1, column=0, sticky="nw",
                                              pady=(4, 0))
        self.t_xf = tk.Text(ex, height=2, width=40, wrap="none")
        self.t_xf.grid(row=1, column=1, sticky="ew", padx=4, pady=(4, 0))
        ex.columnconfigure(1, weight=1)
        self.t_xd.bind("<KeyRelease>", lambda e: self._sync_text())
        self.t_xf.bind("<KeyRelease>", lambda e: self._sync_text())

        lg = ttk.LabelFrame(t2, text="日志文件（留空 = 不写）", padding=6)
        lg.pack(fill="x", pady=(6, 0))
        ttk.Entry(lg, textvariable=self.v_log).pack(side="left", fill="x",
                                                    expand=True, padx=(0, 4))
        ttk.Button(lg, text="自动生成", command=self._auto_log).pack(side="left")

        # ---- 命令预览
        c = ttk.LabelFrame(root, text="3. 命令预览（可复制到 cmd / PowerShell）", padding=8)
        c.pack(fill="x", pady=(8, 0))
        self.t_cmd = tk.Text(c, height=2, wrap="word", background="#f6f6f6")
        self.t_cmd.pack(fill="x", expand=True)
        self.t_cmd.configure(state="disabled")
        bar = ttk.Frame(c)
        bar.pack(fill="x", pady=(6, 0))
        ttk.Button(bar, text="复制命令", command=self._copy_cmd).pack(side="left")
        ttk.Button(bar, text="导出 .bat", command=self._export_bat).pack(side="left",
                                                                       padx=4)
        self.lbl_warn = ttk.Label(bar, text="", foreground="#b3261e")
        self.lbl_warn.pack(side="left", padx=8)

        # ---- 运行
        r = ttk.LabelFrame(root, text="4. 运行", padding=8)
        r.pack(fill="both", expand=True, pady=(8, 0))
        ctl = ttk.Frame(r)
        ctl.pack(fill="x")
        self.btn_run = ttk.Button(ctl, text="▶ 试运行（/L）", command=self._run_dry)
        self.btn_run.pack(side="left")
        self.btn_go = ttk.Button(ctl, text="▶▶ 正式执行", command=self._run_real)
        self.btn_go.pack(side="left", padx=6)
        self.btn_stop = ttk.Button(ctl, text="■ 停止", command=self._stop,
                                   state="disabled")
        self.btn_stop.pack(side="left")
        ttk.Button(ctl, text="清空输出", command=self._clear_out).pack(
            side="left", padx=6)
        ttk.Label(ctl, textvariable=self.v_elapsed).pack(side="right")
        self.pbar = ttk.Progressbar(ctl, mode="indeterminate", length=160)
        self.pbar.pack(side="right", padx=8)
        ttk.Label(ctl, textvariable=self.v_status).pack(side="right", padx=8)

        body = ttk.Frame(r)
        body.pack(fill="both", expand=True, pady=(6, 0))
        self.t_out = tk.Text(body, wrap="none", height=12, background="#101418",
                             foreground="#d8dee9", insertbackground="#d8dee9")
        ysb = ttk.Scrollbar(body, orient="vertical", command=self.t_out.yview)
        xsb = ttk.Scrollbar(body, orient="horizontal", command=self.t_out.xview)
        self.t_out.configure(yscrollcommand=ysb.set, xscrollcommand=xsb.set)
        self.t_out.grid(row=0, column=0, sticky="nsew")
        ysb.grid(row=0, column=1, sticky="ns")
        xsb.grid(row=1, column=0, sticky="ew")
        body.rowconfigure(0, weight=1)
        body.columnconfigure(0, weight=1)
        self.t_out.tag_configure("err", foreground="#ff8a80")
        self.t_out.tag_configure("ok", foreground="#9ccc65")
        self.t_out.tag_configure("sum", foreground="#80d8ff")

    @staticmethod
    def _hover(widget):
        try:
            x, y = widget.winfo_pointerxy()
            w = widget.winfo_containing(x, y)
            while w is not None:
                if w is widget:
                    return True
                w = getattr(w, "master", None)
        except Exception:
            pass
        return False

    # ---------------- 选项收集
    def _sync_text(self):
        self.v_xd.set(self.t_xd.get("1.0", "end").strip())
        self.v_xf.set(self.t_xf.get("1.0", "end").strip())

    def collect(self):
        flags = {k: bool(v.get()) for k, v in self.flag_vars.items()}
        nums = {}
        for k, v in self.num_vars.items():
            try:
                nums[k] = int(v.get())
            except (tk.TclError, ValueError):
                nums[k] = 0
        return dict(
            src=self.v_src.get().strip(),
            dst=self.v_dst.get().strip(),
            flags=flags,
            nums=nums,
            xd=split_patterns(self.v_xd.get()),
            xf=split_patterns(self.v_xf.get()),
            log=self.v_log.get().strip(),
        )

    def _refresh_cmd(self):
        if not hasattr(self, "t_cmd"):
            return
        try:
            c = self.collect()
            args = build_args(c["src"], c["dst"], c["flags"], c["nums"],
                              c["xd"], c["xf"], c["log"] or None)
            txt = format_cmd(args)
            err = ""
        except Exception as e:
            txt = "（参数有误：%s）" % e
            err = str(e)

        warns = []
        if not err:
            warns += check_paths(c["src"], c["dst"])
            warns += danger_list(c["flags"])
        self.t_cmd.configure(state="normal")
        self.t_cmd.delete("1.0", "end")
        self.t_cmd.insert("1.0", txt)
        self.t_cmd.configure(state="disabled")
        self.lbl_warn.configure(text="  |  ".join(warns))

    # ---------------- 动作
    def _pick_src(self):
        d = filedialog.askdirectory(title="选择源目录")
        if d:
            self.v_src.set(os.path.normpath(d))

    def _pick_dst(self):
        d = filedialog.askdirectory(title="选择目标目录")
        if d:
            self.v_dst.set(os.path.normpath(d))

    def _open_dst(self):
        d = self.v_dst.get().strip()
        if not d or not os.path.isdir(d):
            messagebox.showwarning(APP_TITLE, "目标目录还不存在")
            return
        os.startfile(d)

    def _auto_log(self):
        os.makedirs(LOG_DIR, exist_ok=True)
        self.v_log.set(os.path.join(LOG_DIR, time.strftime("robocopy_%Y%m%d_%H%M%S.log")))

    def _apply_preset(self, name):
        p = PRESETS[name]
        self._clear_opts(silent=True)
        for var, val in p.items():
            if var in self.flag_vars:
                self.flag_vars[var].set(1 if val else 0)
            elif var in self.num_vars:
                self.num_vars[var].set(val)
        self.v_status.set("已套用：%s" % name)
        self._refresh_cmd()

    def _clear_opts(self, silent=False):
        for v in self.flag_vars.values():
            v.set(0)
        for var, _sw, _d, _lo, _hi, dflt in NUM_OPTS:
            self.num_vars[var].set(dflt)
        if not silent:
            self.v_status.set("已清空选项")
            self._refresh_cmd()

    def _copy_cmd(self):
        self.clipboard_clear()
        self.clipboard_append(self.t_cmd.get("1.0", "end").strip())
        self.v_status.set("命令已复制")

    def _export_bat(self):
        cmd = self.t_cmd.get("1.0", "end").strip()
        if cmd.startswith("（"):
            messagebox.showerror(APP_TITLE, "参数有误，无法导出")
            return
        path = filedialog.asksaveasfilename(
            title="导出批处理", defaultextension=".bat",
            initialfile="robocopy_%s.bat" % time.strftime("%Y%m%d_%H%M%S"),
            filetypes=[("批处理", "*.bat")])
        if not path:
            return
        # 铁律：bat 纯 ASCII + CRLF，中文提示交给 echo 的 ASCII 文本
        lines = ["@echo off", "chcp 437", cmd, "set RC=%ERRORLEVEL%",
                 "echo.", "echo robocopy exit code = %RC%",
                 "pause", "exit /b %RC%"]
        with open(path, "wb") as f:
            f.write(("\r\n".join(lines) + "\r\n").encode("ascii", "replace"))
        self.v_status.set("已导出 %s" % os.path.basename(path))

    def _clear_out(self):
        self.t_out.delete("1.0", "end")
        self.buf = []

    # ---------------- 配置
    def _save_config(self):
        c = self.collect()
        data = dict(src=c["src"], dst=c["dst"], xd=c["xd"], xf=c["xf"],
                    flags={k: int(v) for k, v in c["flags"].items()},
                    nums=c["nums"])
        try:
            with open(CONFIG_PATH, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            self.v_status.set("配置已保存")
        except Exception as e:
            messagebox.showerror(APP_TITLE, "保存失败：%s" % e)

    def _load_config(self):
        if not os.path.isfile(CONFIG_PATH):
            self._refresh_cmd()
            return
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            self._refresh_cmd()
            return
        self.v_src.set(data.get("src", ""))
        self.v_dst.set(data.get("dst", ""))
        for k, v in (data.get("flags") or {}).items():
            if k in self.flag_vars:
                self.flag_vars[k].set(1 if v else 0)
        for k, v in (data.get("nums") or {}).items():
            if k in self.num_vars:
                try:
                    self.num_vars[k].set(int(v))
                except (TypeError, ValueError):
                    pass
        xd = "\n".join(data.get("xd") or [])
        xf = "\n".join(data.get("xf") or [])
        self.t_xd.delete("1.0", "end"); self.t_xd.insert("1.0", xd)
        self.t_xf.delete("1.0", "end"); self.t_xf.insert("1.0", xf)
        self.v_xd.set(xd); self.v_xf.set(xf)
        self._refresh_cmd()

    # ---------------- 运行
    def _run_dry(self):
        self.flag_vars["opt_l"].set(1)
        self._start()

    def _run_real(self):
        c = self.collect()
        warns = check_paths(c["src"], c["dst"])
        if warns:
            if not messagebox.askyesno(APP_TITLE,
                                       "发现路径问题：\n\n• " +
                                       "\n• ".join(warns) +
                                       "\n\n仍然继续？"):
                return
        dz = danger_list(c["flags"])
        if dz:
            if not messagebox.askyesno(
                    APP_TITLE,
                    "⚠ 危险操作确认\n\n• " + "\n• ".join(dz) +
                    "\n\n源：%s\n目标：%s\n\n确认执行？" % (c["src"], c["dst"]),
                    icon="warning"):
                return
        self.flag_vars["opt_l"].set(0)
        self._start()

    def _start(self):
        if self.running:
            return
        try:
            c = self.collect()
            args = build_args(c["src"], c["dst"], c["flags"], c["nums"],
                              c["xd"], c["xf"], c["log"] or None)
        except Exception as e:
            messagebox.showerror(APP_TITLE, "参数有误：%s" % e)
            return
        if not os.path.isdir(c["src"]):
            messagebox.showerror(APP_TITLE, "源目录不存在：\n%s" % c["src"])
            return
        if not os.path.isdir(c["dst"]):
            if messagebox.askyesno(APP_TITLE, "目标目录不存在，要创建吗？\n%s" % c["dst"]):
                try:
                    os.makedirs(c["dst"], exist_ok=True)
                except Exception as e:
                    messagebox.showerror(APP_TITLE, "创建失败：%s" % e)
                    return
            else:
                return

        self._clear_out()
        self._append("$ " + format_cmd(args) + "\n", "sum")
        self.running = True
        self.start_ts = time.time()
        self.copied_seen = 0
        self.btn_run.configure(state="disabled")
        self.btn_go.configure(state="disabled")
        self.btn_stop.configure(state="normal")
        self.pbar.start(12)
        self.v_status.set("运行中…")
        self._tick()

        exe = shutil.which("robocopy") or "robocopy"
        try:
            self.proc = subprocess.Popen(
                [exe] + args, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, bufsize=0)
        except Exception as e:
            self._finish(-1, "启动失败：%s" % e)
            return
        threading.Thread(target=self._reader, daemon=True).start()

    def _reader(self):
        raw = self.proc.stdout
        pending = b""
        while True:
            chunk = raw.read(4096)
            if not chunk:
                break
            pending += chunk
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                self.q.put(line)
        if pending:
            self.q.put(pending)
        self.q.put(None)

    def _pump(self):
        try:
            while True:
                item = self.q.get_nowait()
                if item is None:
                    self._done()
                    break
                for enc in ("utf-8", "gbk", "cp437"):
                    try:
                        text = item.decode(enc)
                        break
                    except UnicodeDecodeError:
                        continue
                else:
                    text = item.decode("utf-8", "replace")
                text = text.rstrip("\r")
                tag = ""
                if RE_STAT.match(text) or RE_ENDED.match(text):
                    tag = "sum"
                elif RE_ERR.search(text) and not RE_SKIP_ERR.match(text) \
                        and "0         0" not in text:
                    tag = "err"
                self._append(text + "\n", tag)
        except queue.Empty:
            pass
        self.after(120, self._pump)

    def _append(self, text, tag=""):
        self.buf.append(text)
        if len(self.buf) > 20000:
            self.buf = self.buf[-20000:]
        self.t_out.insert("end", text, tag)
        if float(self.t_out.index("end-1c").split(".")[0]) > 6000:
            self.t_out.delete("1.0", "1000.0")
        self.t_out.see("end")

    def _tick(self):
        if not self.running:
            return
        el = int(time.time() - self.start_ts)
        self.v_elapsed.set("%02d:%02d" % (el // 60, el % 60))
        self.after(500, self._tick)

    def _done(self):
        rc = self.proc.wait() if self.proc else -1
        self._finish(rc)

    def _finish(self, rc, msg=""):
        self.running = False
        self.pbar.stop()
        self.btn_run.configure(state="normal")
        self.btn_go.configure(state="normal")
        self.btn_stop.configure(state="disabled")
        level, text = explain_exit(rc)
        self.v_status.set("退出码 %d · %s" % (rc, text))
        self._append("\n=== 退出码 %d：%s %s ===\n" % (rc, text, msg),
                     {"ok": "ok", "warn": "sum", "fail": "err",
                      "fatal": "err"}.get(level, ""))

        full = "".join(self.buf)
        summary = parse_summary(full)
        errs = collect_errors(full)
        lines = ["退出码：%d" % rc, "结论：%s" % text]
        if summary:
            lines.append("")
            if "dirs" in summary:
                lines.append("目录  总/复制/跳过/不匹配/失败/其他 = %s"
                             % " / ".join(summary["dirs"]))
            if "files" in summary:
                lines.append("文件  总/复制/跳过/不匹配/失败/其他 = %s"
                             % " / ".join(summary["files"]))
            if "bytes" in summary:
                lines.append("字节  总/复制/跳过/不匹配/失败/其他 = %s"
                             % " / ".join(summary["bytes"]))
            if summary.get("Speed"):
                lines.append("速度  %s" % " ； ".join(summary["Speed"]))
            if "Ended" in summary:
                lines.append("结束于：%s" % summary["Ended"])
        if errs:
            lines.append("")
            lines.append("疑似错误行（前 %d 条）：" % len(errs))
            lines += ["  " + e for e in errs[:10]]
        if msg:
            lines.append(msg)
        self._append("\n" + "\n".join(lines) + "\n", "sum")
        if level in ("fatal", "fail"):
            messagebox.showerror(APP_TITLE, "\n".join(lines[:12]))
        elif level == "warn":
            messagebox.showwarning(APP_TITLE, "\n".join(lines[:12]))
        else:
            self.bell()

    def _stop(self):
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.terminate()
            except Exception:
                pass
            self._append("\n[用户手动停止]\n", "err")

    def _on_close(self):
        if self.running:
            if not messagebox.askyesno(APP_TITLE, "任务还在跑，确定退出？"):
                return
            self._stop()
        self.destroy()


# ---------------------------------------------------------------- 自检

def selftest():
    """护栏自检：每条规则都必须有反向用例（违规必须被拦）。"""
    ok = 0

    def check(name, cond):
        nonlocal ok
        print(("PASS  " if cond else "FAIL  ") + name)
        if cond:
            ok += 1

    base_f = {k: False for k, _s, _d in FLAG_OPTS}
    base_n = {k: d for k, _s, _d, _lo, _hi, d in NUM_OPTS}

    a = build_args("C:\\a", "D:\\b", base_f, base_n, [], [])
    check("基本参数含 src dst *.*", a[:3] == ["C:\\a", "D:\\b", "*.*"])

    # /MT:1 不应输出（单线程无意义）
    check("/MT:1 不输出", "/MT:1" not in a)
    n = dict(base_n, num_mt=16)
    check("/MT:16 输出", "/MT:16" in build_args("C:\\a", "D:\\b", base_f, n, [], []))
    # /IPG:0 不输出
    check("/IPG:0 不输出", not any(x.startswith("/IPG") for x in a))
    n = dict(base_n, num_ipg=20)
    check("/IPG:20 输出", "/IPG:20" in build_args("C:\\a", "D:\\b", base_f, n, [], []))

    # 反向：空路径必须报错
    try:
        build_args("", "D:\\b", base_f, base_n, [], [])
        check("空源必须抛错", False)
    except ValueError:
        check("空源必须抛错", True)
    try:
        build_args("C:\\a", "", base_f, base_n, [], [])
        check("空目标必须抛错", False)
    except ValueError:
        check("空目标必须抛错", True)

    # 反向：/E 与 /S 互斥
    try:
        build_args("C:\\a", "D:\\b", dict(base_f, opt_e=True, opt_s=True),
                   base_n, [], [])
        check("/E+/S 互斥被拦", False)
    except ValueError:
        check("/E+/S 互斥被拦", True)
    # 反向：/MIR + /PURGE 重复
    try:
        build_args("C:\\a", "D:\\b", dict(base_f, opt_mir=True, opt_purge=True),
                   base_n, [], [])
        check("/MIR+/PURGE 被拦", False)
    except ValueError:
        check("/MIR+/PURGE 被拦", True)

    # 排除列表
    a = build_args("C:\\a", "D:\\b", base_f, base_n,
                   ["C:\\a\\node_modules", "temp"], ["*.tmp"])
    check("/XD 成对出现", a.count("/XD") == 2 and "temp" in a)
    check("/XF 成对出现", a.count("/XF") == 1 and "*.tmp" in a)

    # split_patterns
    check("split 多种分隔符",
          split_patterns('a\n"b c" ; d;;') == ["a", "b c", "d"])
    check("split 空输入", split_patterns("") == [])

    # 引号
    check("带空格加引号", quote("C:\\a b") == '"C:\\a b"')
    check("无空格不加引号", quote("C:\\ab") == "C:\\ab")

    # 路径检查
    check("同目录被警告", any("同一个目录" in w
                          for w in check_paths("C:\\a", "C:\\a\\")))
    check("目标在源内被警告",
          any("内部" in w for w in check_paths("C:\\a", "C:\\a\\sub")))
    check("源在目标内被警告",
          any("内部" in w for w in check_paths("C:\\a\\sub", "C:\\a")))
    check("正常路径无警告（源不存在但关系正常）",
          not any("内部" in w or "同一个" in w
                  for w in check_paths("C:\\a", "D:\\b")))

    # 危险标记
    check("MIR 属危险", danger_list(dict(base_f, opt_mir=True)) != [])
    check("普通配置不危险", danger_list(base_f) == [])

    # 退出码（位掩码：1 复制 / 2 多余 / 4 不匹配 / 8 失败 / 16 严重）
    check("退出码 0 = ok", explain_exit(0)[0] == "ok")
    check("退出码 8 = fail", explain_exit(8)[0] == "fail")
    check("退出码 16 = fatal", explain_exit(16)[0] == "fatal")
    check("退出码 48(含16位) = fatal", explain_exit(48)[0] == "fatal")
    # 反向用例：不能把 42(32+8+2) 误判成 fatal
    check("退出码 42 = fail 而非 fatal", explain_exit(42)[0] == "fail")
    check("退出码 42 文案含失败", "失败" in explain_exit(42)[1])
    check("退出码 34(32+2) = warn", explain_exit(34)[0] == "warn")
    check("退出码 32(无低位) = warn", explain_exit(32)[0] == "warn")
    check("退出码 -1 = fatal", explain_exit(-1)[0] == "fatal")

    # 统计解析（中文表头 —— 本机真实输出格式）
    sample = """
                  总数        复制        跳过       不匹配        失败        其他
       目录:         3         3         0         0         0         0
       文件:         4         4         0         0         0         0
       字节:        15        15         0         0         0         0
       时间:   0:00:00   0:00:00                       0:00:00   0:00:00
       速度:               1,666 字节/秒。
   已结束: 2026年12月6日 16:08:25
"""
    s = parse_summary(sample)
    check("中文解析出 dirs", "dirs" in s and s["dirs"][0] == "3")
    check("中文解析出 files", "files" in s and s["files"][1] == "4")
    check("中文解析出 bytes", "bytes" in s and s["bytes"][0] == "15")
    check("中文解析出 Ended", s.get("Ended", "").startswith("2026"))
    check("解析出 Speed", "Speed" in s)

    sample_en = """
               Total    Copied   Skipped  Mismatch    FAILED    Extras
    Dirs :         5         2         3         0         0         0
   Files :        12         4         8         0         0         0
   Ended : 2026-12-06 16:00:00
"""
    s2 = parse_summary(sample_en)
    check("英文解析出 dirs", "dirs" in s2 and s2["dirs"][0] == "5")
    check("英文解析出 files", "files" in s2 and s2["files"][1] == "4")
    check("英文解析出 Ended", s2.get("Ended", "").startswith("2026"))
    check("解析不出时为空", parse_summary("nothing here") == {})

    # 错误行提取（表头不能被误判）
    errs = collect_errors("ok line\n2026/12/06 错误 5 (0x00000005) 拒绝访问\nfine")
    check("提取到错误行", any("拒绝访问" in e for e in errs))
    check("普通输出无错误", collect_errors("all good\n100%") == [])
    check("统计表头不被当错误",
          collect_errors("       文件:         4         4         0         0         0         0") == [])

    # 预设键合法性
    for name, p in PRESETS.items():
        bad = [k for k in p if k not in base_f and k not in base_n]
        check("预设键合法：%s" % name, not bad)

    print("\n%d 项通过" % ok)
    return 0 if ok else 1


# ---------------------------------------------------------------- CLI

def cli_build(argv):
    """极简命令行构造：--build 源 目标 [--mir] [--l] [--e] ..."""
    if len(argv) < 2:
        print("用法：--build 源 目标 [开关...]")
        return 2
    src, dst = argv[0], argv[1]
    flags = {k: False for k, _s, _d in FLAG_OPTS}
    nums = {k: d for k, _s, _d, _lo, _hi, d in NUM_OPTS}
    xd, xf, logf = [], [], None
    rest = argv[2:]
    i = 0
    while i < len(rest):
        t = rest[i]
        tl = t.lower()
        if tl == "--mir":
            flags["opt_mir"] = True
        elif tl == "--e":
            flags["opt_e"] = True
        elif tl == "--l":
            flags["opt_l"] = True
        elif tl == "--xo":
            flags["opt_xo"] = True
        elif tl == "--z":
            flags["opt_z"] = True
        elif tl == "--mov":
            flags["opt_mov"] = True
        elif tl == "--mt" and i + 1 < len(rest):
            nums["num_mt"] = int(rest[i + 1]); i += 1
        elif tl == "--xd" and i + 1 < len(rest):
            xd += split_patterns(rest[i + 1]); i += 1
        elif tl == "--xf" and i + 1 < len(rest):
            xf += split_patterns(rest[i + 1]); i += 1
        elif tl == "--log" and i + 1 < len(rest):
            logf = rest[i + 1]; i += 1
        else:
            print("未知开关：%s" % t)
            return 2
        i += 1
    try:
        args = build_args(src, dst, flags, nums, xd, xf, logf)
    except ValueError as e:
        print("参数有误：%s" % e)
        return 1
    print(format_cmd(args))
    for w in check_paths(src, dst) + danger_list(flags):
        print("⚠ " + w)
    return 0


def main():
    if len(sys.argv) > 1:
        if sys.argv[1] == "--selftest":
            sys.exit(selftest())
        if sys.argv[1] == "--build":
            sys.exit(cli_build(sys.argv[2:]))
    App().mainloop()


if __name__ == "__main__":
    main()
