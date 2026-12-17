// macOS 本机钥匙串密钥管理：仅使用 Node 内置模块，直接启动系统工具，不经过 shell。
import { spawn as defaultSpawn } from 'node:child_process'

const OSASCRIPT_PATH = '/usr/bin/osascript'
const SECURITY_PATH = '/usr/bin/security'
const SERVICE_NAME = 'DSHVisualWorkbench/ArtificialAnalysis'
const ACCOUNT_NAME = 'ArtificialAnalysis'

const DEFAULT_QUERY_TIMEOUT_MS = 15_000
const DEFAULT_CONFIGURE_TIMEOUT_MS = 120_000
const MAX_KEY_LENGTH = 1024
const MAX_OUTPUT_BYTES = 4096

const OK_PREFIX = 'OK:'
const CANCEL_MARKER = 'CANCEL'

// 仅传入白名单环境变量，避免宿主环境中的其它变量或密钥进入子进程。
const ENV_WHITELIST = [
  'HOME',
  'TMPDIR',
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'USER',
  'LOGNAME'
]

const ERROR_DIALOG = '无法打开密钥输入窗口。请在已登录的 Mac 桌面上打开应用后重试。'
const ERROR_INVALID_KEY = '密钥格式无效。请输入仅含 ASCII 字符、无空白且不超过 1024 个字符的密钥。'
const ERROR_SAVE = '无法保存密钥。请检查登录钥匙串是否已解锁，并允许访问。'
const ERROR_VERIFY = '无法保存密钥，回读验证未通过。请检查登录钥匙串是否已解锁，并允许访问。'

const PROCESS_FAILED = 'MAC_KEYCHAIN_PROCESS_FAILED'

const PROMPT_SCRIPT = [
  'try',
  '  set dialogResult to display dialog "请输入 Artificial Analysis API Key，保存后可在本机钥匙串中管理。" with title "视觉工作台" default answer "" with hidden answer buttons {"取消", "保存"} default button "保存" cancel button "取消"',
  '  return "OK:" & (text returned of dialogResult)',
  'on error number -128',
  '  return "CANCEL"',
  'end try'
].join('\n')

function normalizeTimeout(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function buildSafeEnv() {
  const env = {}
  for (const name of ENV_WHITELIST) {
    const value = process.env[name]
    if (typeof value === 'string') env[name] = value
  }
  return env
}

function isValidKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return false
  for (let i = 0; i < key.length; i += 1) {
    const code = key.charCodeAt(i)
    // 仅允许非空白可打印 ASCII，禁止控制符、内部空白及非 ASCII 字符。
    if (code < 0x21 || code > 0x7e) return false
  }
  return true
}

function stripTrailingLineEnding(text) {
  return text.replace(/\r?\n$/, '')
}

function parsePromptOutput(text) {
  const normalized = text.trim()
  if (normalized === CANCEL_MARKER) return { status: 'cancel' }
  if (!normalized.startsWith(OK_PREFIX)) return { status: 'failed' }
  const candidate = normalized.slice(OK_PREFIX.length).trim()
  if (candidate.length === 0) return { status: 'cancel' }
  if (!isValidKey(candidate)) return { status: 'invalid' }
  return { status: 'key', key: candidate }
}

function runProcess(spawnImpl, command, args, options) {
  const { timeoutMs, stdinText = null, captureStdout = false } = options

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnImpl(command, args, {
        env: buildSafeEnv(),
        stdio: captureStdout
          ? stdinText === null
            ? ['ignore', 'pipe', 'ignore']
            : ['pipe', 'pipe', 'ignore']
          : stdinText === null
            ? ['ignore', 'ignore', 'ignore']
            : ['pipe', 'ignore', 'ignore'],
        shell: false
      })
    } catch {
      reject(new Error(PROCESS_FAILED))
      return
    }

    if (!child || typeof child.on !== 'function') {
      reject(new Error(PROCESS_FAILED))
      return
    }

    let settled = false
    let timer = null
    let stdoutBytes = 0
    const chunks = []

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const fail = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(PROCESS_FAILED))
    }

    const killChild = () => {
      try {
        if (typeof child.kill === 'function') child.kill('SIGKILL')
      } catch {
        // 忽略终止失败，调用方只接收固定错误。
      }
    }

    const failAndKill = () => {
      killChild()
      fail()
    }

    if (captureStdout) {
      const stdout = child.stdout
      if (!stdout || typeof stdout.on !== 'function') {
        failAndKill()
        return
      }
      stdout.on('data', (chunk) => {
        if (settled) return
        let bytes
        try {
          if (Buffer.isBuffer(chunk)) bytes = chunk
          else if (chunk instanceof Uint8Array) bytes = Buffer.from(chunk)
          else bytes = Buffer.from(String(chunk), 'utf8')
        } catch {
          failAndKill()
          return
        }
        stdoutBytes += bytes.length
        if (stdoutBytes > MAX_OUTPUT_BYTES) {
          failAndKill()
          return
        }
        chunks.push(bytes)
      })
      stdout.on('error', failAndKill)
    }

    if (stdinText !== null) {
      const stdin = child.stdin
      if (!stdin || typeof stdin.on !== 'function' || typeof stdin.end !== 'function') {
        failAndKill()
        return
      }
      stdin.on('error', failAndKill)
    }

    child.on('error', fail)
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      cleanup()
      const stdout = captureStdout ? Buffer.concat(chunks).toString('utf8') : ''
      resolve({ code, signal, stdout })
    })

    timer = setTimeout(() => {
      failAndKill()
    }, timeoutMs)

    if (stdinText !== null) {
      try {
        child.stdin.end(stdinText)
      } catch {
        failAndKill()
      }
    }
  })
}

export function createMacCredential({ spawn, timeoutMs, configureTimeoutMs } = {}) {
  const spawnImpl = spawn ?? defaultSpawn
  const queryTimeoutMs = normalizeTimeout(timeoutMs, DEFAULT_QUERY_TIMEOUT_MS)
  const configureDefaultMs = normalizeTimeout(timeoutMs, DEFAULT_CONFIGURE_TIMEOUT_MS)
  const configureTimeout = normalizeTimeout(configureTimeoutMs, configureDefaultMs)

  async function hasKey() {
    try {
      const result = await runProcess(
        spawnImpl,
        SECURITY_PATH,
        ['find-generic-password', '-s', SERVICE_NAME, '-a', ACCOUNT_NAME],
        { timeoutMs: queryTimeoutMs, captureStdout: false }
      )
      return result.code === 0
    } catch {
      return false
    }
  }

  async function readKey() {
    try {
      const result = await runProcess(
        spawnImpl,
        SECURITY_PATH,
        ['find-generic-password', '-s', SERVICE_NAME, '-a', ACCOUNT_NAME, '-w'],
        { timeoutMs: queryTimeoutMs, captureStdout: true }
      )
      if (result.code !== 0) return ''
      return stripTrailingLineEnding(result.stdout)
    } catch {
      return ''
    }
  }

  async function configureKey() {
    let promptResult
    try {
      promptResult = await runProcess(spawnImpl, OSASCRIPT_PATH, ['-e', PROMPT_SCRIPT], {
        timeoutMs: configureTimeout,
        captureStdout: true
      })
    } catch {
      throw new Error(ERROR_DIALOG)
    }
    if (promptResult.code !== 0) throw new Error(ERROR_DIALOG)

    const parsed = parsePromptOutput(promptResult.stdout)
    if (parsed.status === 'failed') throw new Error(ERROR_DIALOG)
    if (parsed.status === 'invalid') throw new Error(ERROR_INVALID_KEY)
    if (parsed.status === 'cancel') return false

    const key = parsed.key
    // 仅将密钥的 UTF-8 十六进制编码通过 stdin 交给 security -i，不进入 argv 或环境。
    const hexKey = Buffer.from(key, 'utf8').toString('hex')
    const writeCommand = `add-generic-password -U -s ${SERVICE_NAME} -a ${ACCOUNT_NAME} -X ${hexKey}\n`

    let writeResult
    try {
      writeResult = await runProcess(spawnImpl, SECURITY_PATH, ['-i'], {
        timeoutMs: configureTimeout,
        stdinText: writeCommand,
        captureStdout: false
      })
    } catch {
      throw new Error(ERROR_SAVE)
    }
    if (writeResult.code !== 0) throw new Error(ERROR_SAVE)

    let verifyResult
    try {
      verifyResult = await runProcess(
        spawnImpl,
        SECURITY_PATH,
        ['find-generic-password', '-s', SERVICE_NAME, '-a', ACCOUNT_NAME, '-w'],
        { timeoutMs: configureTimeout, captureStdout: true }
      )
    } catch {
      throw new Error(ERROR_VERIFY)
    }
    if (verifyResult.code !== 0) throw new Error(ERROR_VERIFY)
    if (stripTrailingLineEnding(verifyResult.stdout) !== key) throw new Error(ERROR_VERIFY)

    return true
  }

  return { hasKey, readKey, configureKey }
}
