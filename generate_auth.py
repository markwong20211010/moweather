# -*- coding: utf-8 -*-
import getpass
import hashlib
import json
import secrets
from pathlib import Path

ITERATIONS = 600_000
AUTH_FILE = Path(__file__).with_name("auth.json")


def build_auth_config(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    password_hash = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, ITERATIONS
    )
    return {
        "algorithm": "PBKDF2",
        "hashAlgorithm": "SHA-256",
        "iterations": ITERATIONS,
        "salt": salt.hex(),
        "hash": password_hash.hex(),
    }


def main():
    password = getpass.getpass("新密碼（至少 8 個字元）: ")
    if len(password) < 8:
        raise SystemExit("密碼至少需要 8 個字元；原有驗證設定未更動。")
    confirmation = getpass.getpass("再次輸入新密碼: ")
    if password != confirmation:
        raise SystemExit("兩次輸入不一致；原有驗證設定未更動。")

    config = build_auth_config(password)
    temporary = AUTH_FILE.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(config, ensure_ascii=True, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(AUTH_FILE)
    print("已更新 auth.json（只儲存 PBKDF2 salt/hash，不儲存明文密碼）。")


if __name__ == "__main__":
    main()