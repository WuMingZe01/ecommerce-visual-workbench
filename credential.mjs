/**
 * 视觉工作台 · Artificial Analysis API Key 本机凭据封装。
 *
 * 新插件凭据目标：DSHVisualWorkbench/ArtificialAnalysis（优先）。
 * 兼容只读复用旧目标：DSHWorkbench/ArtificialAnalysis。
 * 配置动作只写入新目标，取消或失败时不改动任何已有凭据。
 *
 * Python 辅助程序只通过 stdin/stdout 管道交换 JSON，密钥不进入命令行参数、
 * 不写文件、不打印日志；任何失败均安全降级为 false / 空字符串 / false。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CREDENTIAL_TARGET = 'DSHVisualWorkbench/ArtificialAnalysis';
export const LEGACY_CREDENTIAL_TARGET = 'DSHWorkbench/ArtificialAnalysis';

const HELPER_FILENAME = 'credential.py';
const QUERY_TIMEOUT_MS = 15_000;
const CONFIGURE_TIMEOUT_MS = 300_000;
const MAX_STDOUT_BYTES = 64 * 1024;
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
        finish(null);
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
        finish(null);
        return;
      }

      child.on('error', () => {
        stop();
        finish(null);
      });

      child.stdout.on('data', (chunk) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
        stdoutBytes += buffer.length;
        if (stdoutBytes > MAX_STDOUT_BYTES) {
          stop();
          finish(null);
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
          finish(null);
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
        } catch {
          finish(null);
          return;
        }
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          parsed.ok !== true ||
          !parsed.result ||
          typeof parsed.result !== 'object'
        ) {
          finish(null);
          return;
        }
        finish(parsed);
      });

      timer = setTimeout(() => {
        stop();
        finish(null);
      }, timeoutMs);

      try {
        if (typeof child.stdin.on === 'function') child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify({ action }) + '\n');
      } catch {
        stop();
        finish(null);
      }
    });
  }

  async function hasKey() {
    const response = await runHelper('has', queryTimeout);
    return Boolean(response && response.result.present === true);
  }

  async function readKey() {
    const response = await runHelper('read', queryTimeout);
    if (!response || typeof response.result.key !== 'string') return '';
    return response.result.key;
  }

  async function configureKey() {
    const response = await runHelper('configure', configureTimeout);
    return Boolean(response && response.result.configured === true);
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
