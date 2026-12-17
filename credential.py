#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
视觉工作台 Artificial Analysis API Key 的 Windows 凭据管理器辅助程序。

固定目标：
- 新插件目标 DSHVisualWorkbench/ArtificialAnalysis（配置只写此目标）
- 旧插件目标 DSHWorkbench/ArtificialAnalysis（仅在新目标缺失时只读回退）

只通过 stdin/stdout 的 JSON 管道接收动作与返回结果；不通过命令行参数传递密钥，
不写文件、不打印日志。configure 使用掩码输入框，取消或留空时不写入、不修改已有凭据。
"""
import ctypes
import json
import sys

NEW_TARGET = "DSHVisualWorkbench/ArtificialAnalysis"
LEGACY_TARGET = "DSHWorkbench/ArtificialAnalysis"
CRED_TYPE_GENERIC = 1
CRED_PERSIST_LOCAL_MACHINE = 2
ERROR_NOT_FOUND = 1168
MAX_REQUEST_BYTES = 1024
MAX_KEY_CHARS = 1024
MAX_BLOB_BYTES = 2560


class HelperError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def emit(payload):
    data = json.dumps(payload, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
    try:
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
    except OSError:
        pass


def is_windows():
    return sys.platform == "win32"


def load_api():
    from ctypes import wintypes

    class FILETIME(ctypes.Structure):
        _fields_ = [
            ("dwLowDateTime", wintypes.DWORD),
            ("dwHighDateTime", wintypes.DWORD),
        ]

    class CREDENTIAL_ATTRIBUTEW(ctypes.Structure):
        _fields_ = [
            ("Keyword", wintypes.LPWSTR),
            ("Flags", wintypes.DWORD),
            ("ValueSize", wintypes.DWORD),
            ("Value", ctypes.POINTER(ctypes.c_ubyte)),
        ]

    class CREDENTIALW(ctypes.Structure):
        _fields_ = [
            ("Flags", wintypes.DWORD),
            ("Type", wintypes.DWORD),
            ("TargetName", wintypes.LPWSTR),
            ("Comment", wintypes.LPWSTR),
            ("LastWritten", FILETIME),
            ("CredentialBlobSize", wintypes.DWORD),
            ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
            ("Persist", wintypes.DWORD),
            ("AttributeCount", wintypes.DWORD),
            ("Attributes", ctypes.POINTER(CREDENTIAL_ATTRIBUTEW)),
            ("TargetAlias", wintypes.LPWSTR),
            ("UserName", wintypes.LPWSTR),
        ]

    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    advapi32.CredReadW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.POINTER(CREDENTIALW)),
    ]
    advapi32.CredReadW.restype = wintypes.BOOL
    advapi32.CredWriteW.argtypes = [
        ctypes.POINTER(CREDENTIALW),
        wintypes.DWORD,
    ]
    advapi32.CredWriteW.restype = wintypes.BOOL
    advapi32.CredFree.argtypes = [ctypes.c_void_p]
    advapi32.CredFree.restype = None
    return advapi32, CREDENTIALW


def cred_read_target(advapi32, credential_type, target):
    """读取指定目标；目标不存在返回 None，其他异常抛出固定错误码。"""
    pointer = ctypes.POINTER(credential_type)()
    ok = advapi32.CredReadW(target, CRED_TYPE_GENERIC, 0, ctypes.byref(pointer))
    if not ok:
        error = ctypes.get_last_error()
        if error == ERROR_NOT_FOUND:
            return None
        raise HelperError("CRED_READ_FAILED")
    try:
        credential = pointer.contents
        size = int(credential.CredentialBlobSize)
        if size <= 0 or not credential.CredentialBlob:
            return ""
        if size > MAX_BLOB_BYTES:
            raise HelperError("CREDENTIAL_TOO_LARGE")
        data = bytearray(ctypes.string_at(credential.CredentialBlob, size))
        try:
            try:
                return data.decode("utf-16-le")
            except UnicodeDecodeError:
                raise HelperError("CREDENTIAL_INVALID")
        finally:
            data[:] = b"\x00" * len(data)
    finally:
        advapi32.CredFree(ctypes.cast(pointer, ctypes.c_void_p))


def cred_read():
    """优先读取新目标；新目标缺失或为空时只读回退旧目标。"""
    if not is_windows():
        raise HelperError("UNSUPPORTED_PLATFORM")
    advapi32, credential_type = load_api()
    primary = cred_read_target(advapi32, credential_type, NEW_TARGET)
    if primary:
        return primary
    legacy = cred_read_target(advapi32, credential_type, LEGACY_TARGET)
    if legacy:
        return legacy
    return primary or ""


def cred_write(value):
    """只写入新目标；写入前已由调用方确认非取消且非空。"""
    if not is_windows():
        raise HelperError("UNSUPPORTED_PLATFORM")
    advapi32, credential_type = load_api()
    blob = value.encode("utf-16-le")
    size = len(blob)
    if size <= 0 or size > MAX_BLOB_BYTES:
        raise HelperError("INVALID_KEY")
    buffer = (ctypes.c_ubyte * size).from_buffer_copy(blob)
    credential = credential_type()
    ctypes.memset(ctypes.byref(credential), 0, ctypes.sizeof(credential))
    credential.Flags = 0
    credential.Type = CRED_TYPE_GENERIC
    credential.TargetName = NEW_TARGET
    credential.CredentialBlobSize = size
    credential.CredentialBlob = ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte))
    credential.Persist = CRED_PERSIST_LOCAL_MACHINE
    try:
        ok = advapi32.CredWriteW(ctypes.byref(credential), 0)
        if not ok:
            raise HelperError("CRED_WRITE_FAILED")
    finally:
        ctypes.memset(buffer, 0, size)


def prompt_secret():
    """弹出原生掩码输入框；取消或空白返回 None，不写入任何凭据。"""
    try:
        import tkinter as tk
        from tkinter import simpledialog
    except Exception:
        raise HelperError("SECURE_INPUT_UNAVAILABLE")
    root = None
    try:
        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        value = simpledialog.askstring(
            "Artificial Analysis API Key",
            "请输入 Artificial Analysis API Key（将保存到本机 Windows 凭据管理器）：",
            show="*",
            parent=root,
        )
    except Exception:
        raise HelperError("SECURE_INPUT_FAILED")
    finally:
        if root is not None:
            try:
                root.destroy()
            except Exception:
                pass
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if len(value) > MAX_KEY_CHARS or any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise HelperError("INVALID_KEY")
    return value


def read_request():
    raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
    if len(raw) > MAX_REQUEST_BYTES:
        raise HelperError("INVALID_REQUEST")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except Exception:
        raise HelperError("INVALID_REQUEST")
    if not isinstance(payload, dict) or set(payload.keys()) != {"action"}:
        raise HelperError("INVALID_REQUEST")
    action = payload.get("action")
    if action not in ("has", "read", "configure"):
        raise HelperError("INVALID_ACTION")
    return action


def main():
    try:
        action = read_request()
        if action == "has":
            value = cred_read()
            result = {"present": bool(value)}
        elif action == "read":
            value = cred_read()
            result = {"key": value or ""}
        else:
            value = prompt_secret()
            if value is None:
                result = {"configured": False}
            else:
                cred_write(value)
                result = {"configured": True}
        emit({"ok": True, "result": result})
    except HelperError as error:
        emit({"ok": False, "error": {"code": error.code}})
    except Exception:
        emit({"ok": False, "error": {"code": "INTERNAL"}})


if __name__ == "__main__":
    main()
