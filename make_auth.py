#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在本機產生／更換 gate.json 的密碼雜湊（本工具不要提交到倉庫）。

用法（在本檔案所在目錄執行）：
    python make_auth.py                 # 互動輸入兩次，不顯示字元
    python make_auth.py "新密碼"         # 直接指定
    set MOWEATHER_PASSWORD=xxx && python make_auth.py    # 由環境變數帶入（Windows）
    MOWEATHER_PASSWORD=xxx python make_auth.py           # macOS / Linux

產出欄位與 mdaily2026 的 auth.json 一致：
    algorithm / iterations / salt_b64 / hash_b64 / updated_at
瀏覽器端（gate.js）用 crypto.subtle 以同樣參數推導並比對，明文密碼不會進倉庫。
"""
import base64
import getpass
import hashlib
import json
import os
import secrets
import sys
from datetime import datetime
from pathlib import Path

ITERATIONS = 310000
TARGET = Path(__file__).with_name("gate.json")


def read_password() -> str:
    password = os.environ.get("MOWEATHER_PASSWORD")
    if password:
        return password
    if len(sys.argv) > 1 and sys.argv[1].strip():
        return sys.argv[1]
    first = getpass.getpass("設定新密碼：")
    second = getpass.getpass("再輸入一次確認：")
    if first != second:
        raise SystemExit("兩次輸入不一致，已取消。")
    if len(first) < 6:
        raise SystemExit("密碼至少 6 個字元。")
    return first


def main() -> None:
    password = read_password()
    if not password:
        raise SystemExit("密碼不可為空。")

    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, ITERATIONS, dklen=32)
    payload = {
        "algorithm": "PBKDF2-HMAC-SHA256",
        "iterations": ITERATIONS,
        "salt_b64": base64.b64encode(salt).decode("ascii"),
        "hash_b64": base64.b64encode(derived).decode("ascii"),
        "updated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
    }
    TARGET.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已寫入 {TARGET.name}（{ITERATIONS} 次迭代）。把它提交到倉庫即可生效；舊的瀏覽器驗證會在 7 天內失效。")


if __name__ == "__main__":
    main()
