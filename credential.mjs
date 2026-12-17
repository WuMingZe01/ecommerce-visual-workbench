/**
 * 视觉工作台 · Artificial Analysis API Key 本机凭据封装。
 *
 * 分平台说明：
 * - macOS：直接使用原生钥匙串后端（mac-keychain.mjs），不启动 Python 辅助程序。
 * - Windows：使用 Python 辅助程序 credential.py；新目标为
 *   DSHVisualWorkbench/ArtificialAnalysis，仅 Windows 读取时回退复用旧目标
 *   DSHWorkbench/ArtificialAnalysis，配置只写入新目标。
 * - 其他平台：不启动子进程，检测/读取保守返回 false / 空串，配置抛出固定中文错误。
 *
 * 凭据检测与读取异常时保守返回 false / 空串；配置仅在用户取消或留空时返回
 * false，其余失败均抛出固定中文错误，不回显动态内容。Windows 辅助程序只通过
 * stdin/stdout 管道交换 JSON，密钥不进入命令行参数、不写文件、不打印日志。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createMacCredential } from './mac-keychain.mjs';

export const CREDENTIAL_TARGET = 'DSHVisualWorkbench/ArtificialAnalysis';
export const LEGACY_CREDENTIAL_TARGET = 'DSHWorkbench/ArtificialAnalysis';

const HELPER_FILENAME = 'credential.py';
const QUERY_TIMEOUT_MS = 15_000;
const CONFIGURE_TIMEOUT_MS = 300_000;
const MAX_STDOUT_BYTES = 64 * 1024;
const UNSUPPORTED_PLATFORM_ERROR = '当前系统不支持配置密钥，仅支持 Windows 与 macOS。';
const CONFIGURE_PROCESS_ERROR =
  '无法启动密钥录入程序，请检查 Python 3.11 与 Tk 是否可用后重试。';
const CONFIGURE_TIMEOUT_ERROR =
  '密钥录入程序响应超时，请检查 Python 3.11 与 Tk 是否可用后重试。';
const CONFIGURE_RESPONSE_ERROR =
  '密钥录入程序返回异常，请检查 Python 3.11 与 Tk 是否可用后重试。';
const CONFIGURE_DEFAULT_ERROR =
  '密钥录入失败，请检查 Python 3.11 与 Tk 是否可用后重试。';
// 仅白名单映射助手错误码，未知错误码统一降级为固定提示，避免回显动态内容。
const HELPER_ERROR_MESSAGES = new Map([
  ['INVALID_KEY', '密钥格式无效，请输入仅含可打印字符的密钥。'],
  [
    'SECURE_INPUT_UNAVAILABLE',
    '无法打开密钥输入窗口，请检查 Python 3.11 与 Tk 是否可用后重试。'
  ],
  [
    'SECURE_INPUT_FAILED',
    '无法打开密钥输入窗口，请检查 Python 3.11 与 Tk 是否可用后重试。'
  ],
  ['CRED_WRITE_FAILED', '无法保存密钥，请检查 Windows 凭据管理器是否可用后重试。'],
  ['CRED_READ_FAILED', '无法读取本机凭据，请检查 Windows 凭据管理器是否可用后重试。'],
  ['CREDENTIAL_TOO_LARGE', '本机凭据内容异常，请重新配置密钥。'],
  ['CREDENTIAL_INVALID', '本机凭据格式异常，请重新配置密钥。'],
  ['UNSUPPORTED_PLATFORM', UNSUPPORTED_PLATFORM_ERROR],
  ['INVALID_REQUEST', CONFIGURE_RESPONSE_ERROR],
  ['INVALID_ACTION', CONFIGURE_RESPONSE_ERROR],
  ['INTERNAL', CONFIGURE_DEFAULT_ERROR]
]);
const ALLOWED_ENV_KEYS = new Set([
  'PATH',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'PATHEXT',
  'COMSPEC'
]);

function duration(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function resolvePython(options) {
  if (options && typeof options.python === 'string' && options.python.trim()) {
    return options.python.trim();
  }
  if (process.platform === 'win32' && fs.existsSync('D:/Python/python.exe')) {
    return 'D:/Python/python.exe';
  }
  return 'python';
}

function minimalEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && ALLOWED_ENV_KEYS.has(key.toUpperCase())) {
      env[key] = value;
    }
  }
  return env;
}

export function createCredential(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const platform = opts.platform ?? process.platform;
  if (platform === 'darwin') {
    // macOS 直接使用原生钥匙串后端，不解析或启动 Python 辅助程序。
    return createMacCredential({
      spawn: typeof opts.spawn === 'function' ? opts.spawn : undefined,
      timeoutMs: opts.timeoutMs,
      configureTimeoutMs: opts.configureTimeoutMs
    });
  }
  if (platform !== 'win32') {
    // 其他平台不启动任何子进程，检测与读取安全降级，配置给出固定提示。
    return {
      hasKey: async () => false,
      readKey: async () => '',
      configureKey: async () => {
        throw new Error(UNSUPPORTED_PLATFORM_ERROR);
      }
    };
  }
  const python = resolvePython(opts);
  const helperPath =
    typeof opts.helperPath === 'string' && opts.helperPath.trim()
      ? path.resolve(opts.helperPath.trim())
      : path.join(import.meta.dirname, HELPER_FILENAME);
  const spawnImpl = typeof opts.spawn === 'function' ? opts.spawn : spawn;
  const queryTimeout = duration(opts.timeoutMs, QUERY_TIMEOUT_MS);
  const configureTimeout = duration(opts.configureTimeoutMs, CONFIGURE_TIMEOUT_MS);

  function runHelper(action, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      let child = null;
      let stdoutBytes = 0;
      const stdoutChunks = [];

      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        stdoutChunks.length = 0;
        resolve(value);
      };

      const stop = () => {
        try {
          if (child && typeof child.kill === 'function') child.kill();
        } catch {
          // 结束子进程失败时不再抛出，避免错误信息外泄
        }
      };

      try {
        child = spawnImpl(python, [helperPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
          windowsHide: true,
          env: minimalEnv()
        });
      } catch {
        finish({ status: 'process' });
        return;
      }

      if (
        !child ||
        typeof child.on !== 'function' ||
        !child.stdout ||
        typeof child.stdout.on !== 'function' ||
        !child.stdin
      ) {
        stop();
        finish({ status: 'process' });
        return;
      }

      child.on('error', () => {
        stop();
        finish({ status: 'process' });
      });

      child.stdout.on('data', (chunk) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
        stdoutBytes += buffer.length;
        if (stdoutBytes > MAX_STDOUT_BYTES) {
          stop();
          finish({ status: 'invalid' });
          return;
        }
        stdoutChunks.push(buffer);
      });

      if (child.stderr && typeof child.stderr.on === 'function') {
        // 丢弃 stderr，不读取、不转发，避免敏感信息进入日志
        child.stderr.on('data', () => {});
      }

      child.on('close', (code, signal) => {
        if (settled) return;
        if (code !== 0 || signal) {
          finish({ status: 'process' });
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
        } catch {
          finish({ status: 'invalid' });
          return;
        }
        if (!parsed || typeof parsed !== 'object') {
          finish({ status: 'invalid' });
          return;
        }
        if (parsed.ok === true) {
          if (!parsed.result || typeof parsed.result !== 'object') {
            finish({ status: 'invalid' });
            return;
          }
          finish({ status: 'ok', response: parsed });
          return;
        }
        if (parsed.ok === false) {
          const errorCode =
            parsed.error && typeof parsed.error === 'object' ? parsed.error.code : undefined;
          finish({ status: 'helper', code: typeof errorCode === 'string' ? errorCode : '' });
          return;
        }
        finish({ status: 'invalid' });
      });

      timer = setTimeout(() => {
        stop();
        finish({ status: 'timeout' });
      }, timeoutMs);

      try {
        if (typeof child.stdin.on === 'function') child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify({ action }) + '\n');
      } catch {
        stop();
        finish({ status: 'process' });
      }
    });
  }

  async function hasKey() {
    const outcome = await runHelper('has', queryTimeout);
    return Boolean(
      outcome.status === 'ok' && outcome.response.result.present === true
    );
  }

  async function readKey() {
    const outcome = await runHelper('read', queryTimeout);
    if (outcome.status !== 'ok' || typeof outcome.response.result.key !== 'string') return '';
    return outcome.response.result.key;
  }

  async function configureKey() {
    const outcome = await runHelper('configure', configureTimeout);
    if (outcome.status === 'ok') {
      const configured = outcome.response.result.configured;
      if (configured === true) return true;
      if (configured === false) return false;
      throw new Error(CONFIGURE_RESPONSE_ERROR);
    }
    if (outcome.status === 'helper') {
      throw new Error(HELPER_ERROR_MESSAGES.get(outcome.code) || CONFIGURE_DEFAULT_ERROR);
    }
    if (outcome.status === 'timeout') throw new Error(CONFIGURE_TIMEOUT_ERROR);
    if (outcome.status === 'process') throw new Error(CONFIGURE_PROCESS_ERROR);
    throw new Error(CONFIGURE_RESPONSE_ERROR);
  }

  return { hasKey, readKey, configureKey };
}

const defaultCredential = createCredential();

export async function hasKey() {
  return defaultCredential.hasKey();
}

export async function readKey() {
  return defaultCredential.readKey();
}

export async function configureKey() {
  return defaultCredential.configureKey();
}
