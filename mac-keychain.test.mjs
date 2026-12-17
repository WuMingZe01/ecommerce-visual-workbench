import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createMacCredential } from './mac-keychain.mjs'

const SERVICE = 'DSHVisualWorkbench/ArtificialAnalysis'
const ACCOUNT = 'ArtificialAnalysis'
const FAKE_KEY = 'FAKE_Key_1234567890_abcdef'
const FAKE_MARKER = 'FAKE_PRIVATE_MARKER_DO_NOT_LEAK'
const ENV_WHITELIST = new Set([
  'HOME',
  'TMPDIR',
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'USER',
  'LOGNAME'
])

class FakeChild extends EventEmitter {
  constructor() {
    super()
    this.killed = []
    this.stdout = new EventEmitter()
    this.stderr = new EventEmitter()
    this.stdin = new EventEmitter()
    this.stdin.end = (data) => {
      this.stdinData = data
      if (this.onStdinEnd) this.onStdinEnd(data)
    }
  }

  kill(signal) {
    this.killed.push(signal)
    return true
  }
}

function createScriptedSpawn(steps) {
  const calls = []
  let index = 0

  const spawn = (command, args, options) => {
    const callIndex = index
    index += 1
    const step = steps[callIndex]
    assert.ok(step, `出现未预期的子进程调用 ${callIndex}: ${command}`)

    const child = new FakeChild()
    const call = {
      command,
      args: [...args],
      options,
      env: options?.env ?? {},
      stdio: options?.stdio ?? [],
      child,
      stdinData: '',
      stdinEnded: false
    }
    calls.push(call)

    const respond = () => {
      if (step.hang) return
      if (step.spawnError) {
        process.nextTick(() => child.emit('error', step.spawnError))
        return
      }
      process.nextTick(() => {
        if (step.stdout !== undefined) {
          const chunks = Array.isArray(step.stdout) ? step.stdout : [step.stdout]
          for (const chunk of chunks) {
            child.stdout.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'))
          }
        }
        if (step.close !== false) {
          child.emit('close', step.code ?? 0, step.signal ?? null)
        }
      })
    }

    if (step.respondOnStdin) {
      child.onStdinEnd = (data) => {
        call.stdinData = data
        call.stdinEnded = true
        if (step.stdinError) {
          const error = step.stdinError === true ? new Error('EPIPE fake') : step.stdinError
          process.nextTick(() => child.stdin.emit('error', error))
          return
        }
        respond()
      }
    } else {
      respond()
    }

    return child
  }

  spawn.calls = calls
  return spawn
}

function makeOkSteps(key = FAKE_KEY) {
  return [
    { stdout: `OK:${key}\n` },
    { respondOnStdin: true, code: 0 },
    { stdout: `${key}\n` }
  ]
}

test('hasKey 使用元数据查询且不携带 -w', async () => {
  const spawn = createScriptedSpawn([{ code: 0 }])
  const cred = createMacCredential({ spawn, timeoutMs: 200 })
  assert.equal(await cred.hasKey(), true)
  assert.equal(spawn.calls.length, 1)
  const [call] = spawn.calls
  assert.equal(call.command, '/usr/bin/security')
  assert.deepEqual(call.args, ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT])
  assert.ok(!call.args.includes('-w'))
  assert.ok(!call.args.includes('-A'))
  assert.deepEqual(call.stdio, ['ignore', 'ignore', 'ignore'])
  assert.equal(call.options.shell, false)
})

test('hasKey 在不存在、失败或超时时保守返回 false', async () => {
  const cases = [{ code: 44 }, { spawnError: new Error(FAKE_MARKER) }, { hang: true }]
  for (const step of cases) {
    const spawn = createScriptedSpawn([step])
    const cred = createMacCredential({ spawn, timeoutMs: 15 })
    assert.equal(await cred.hasKey(), false)
    if (step.hang) assert.ok(spawn.calls[0].child.killed.includes('SIGKILL'))
  }
})

test('readKey 读取密钥并仅通过 stdout 获取；失败返回空串', async () => {
  const okSpawn = createScriptedSpawn([{ stdout: `${FAKE_KEY}\n` }])
  const okCred = createMacCredential({ spawn: okSpawn, timeoutMs: 200 })
  assert.equal(await okCred.readKey(), FAKE_KEY)
  assert.equal(okSpawn.calls.length, 1)
  assert.deepEqual(okSpawn.calls[0].args, [
    'find-generic-password',
    '-s',
    SERVICE,
    '-a',
    ACCOUNT,
    '-w'
  ])
  assert.deepEqual(okSpawn.calls[0].stdio, ['ignore', 'pipe', 'ignore'])

  const cases = [
    { code: 44 },
    { spawnError: new Error(FAKE_MARKER) },
    { hang: true },
    { stdout: `${'A'.repeat(5000)}\n` }
  ]
  for (const step of cases) {
    const spawn = createScriptedSpawn([step])
    const cred = createMacCredential({ spawn, timeoutMs: 15 })
    assert.equal(await cred.readKey(), '')
    if (step.hang || step.stdout) assert.ok(spawn.calls[0].child.killed.includes('SIGKILL'))
  }
})

test('configureKey 成功写入、回读验证并保持脚本与管道约束', async () => {
  const hexKey = Buffer.from(FAKE_KEY, 'utf8').toString('hex')
  const spawn = createScriptedSpawn(makeOkSteps())
  const cred = createMacCredential({ spawn, timeoutMs: 200, configureTimeoutMs: 500 })
  assert.equal(await cred.configureKey(), true)
  assert.equal(spawn.calls.length, 3)

  const [promptCall, writeCall, verifyCall] = spawn.calls

  assert.equal(promptCall.command, '/usr/bin/osascript')
  assert.equal(promptCall.args.length, 2)
  assert.equal(promptCall.args[0], '-e')
  const script = promptCall.args[1]
  assert.match(script, /display dialog/)
  assert.match(script, /视觉工作台/)
  assert.match(script, /Artificial Analysis API Key/)
  assert.match(script, /本机钥匙串/)
  assert.match(script, /with hidden answer/)
  assert.match(script, /default answer ""/)
  assert.match(script, /default button "保存"/)
  assert.match(script, /cancel button "取消"/)
  assert.match(script, /on error number -128/)
  assert.match(script, /return "CANCEL"/)
  assert.ok(!script.includes('\u0001'))
  assert.ok(!/character id\s+1/i.test(script))
  assert.ok(!/System Events/i.test(script))
  assert.deepEqual(promptCall.stdio, ['ignore', 'pipe', 'ignore'])

  assert.equal(writeCall.command, '/usr/bin/security')
  assert.deepEqual(writeCall.args, ['-i'])
  assert.deepEqual(writeCall.stdio, ['pipe', 'ignore', 'ignore'])
  assert.equal(
    writeCall.stdinData,
    `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -X ${hexKey}\n`
  )
  assert.ok(writeCall.stdinEnded)
  assert.ok(!writeCall.stdinData.includes(FAKE_KEY))

  assert.equal(verifyCall.command, '/usr/bin/security')
  assert.deepEqual(verifyCall.args, [
    'find-generic-password',
    '-s',
    SERVICE,
    '-a',
    ACCOUNT,
    '-w'
  ])
  assert.deepEqual(verifyCall.stdio, ['ignore', 'pipe', 'ignore'])

  for (const call of spawn.calls) {
    assert.equal(call.options.shell, false)
    assert.equal(call.stdio[2], 'ignore')
    assert.ok(call.args.every((arg) => !arg.includes(FAKE_KEY) && !arg.includes(hexKey)))
    assert.ok(!JSON.stringify(call.env).includes(FAKE_KEY))
    assert.ok(!JSON.stringify(call.env).includes(hexKey))
    assert.ok(Object.keys(call.env).every((name) => ENV_WHITELIST.has(name)))
    assert.ok(!call.args.includes('-A'))
  }
})

test('configureKey 对显式取消与 trim 后留空返回 false 且不写入', async () => {
  for (const stdout of ['CANCEL\n', 'OK:\n', 'OK:   \n']) {
    const spawn = createScriptedSpawn([{ stdout }])
    const cred = createMacCredential({ spawn, timeoutMs: 200 })
    assert.equal(await cred.configureKey(), false)
    assert.equal(spawn.calls.length, 1)
  }
})

test('configureKey 仅将 exit 0 且返回独立 CANCEL 标记视为取消', async () => {
  const stdoutCases = [
    { stdout: 'CANCEL\n', code: 1 },
    { stdout: 'UNEXPECTED\n', code: 0 },
    { stdout: 'CANCEL\u0001\n', code: 0 }
  ]
  for (const step of stdoutCases) {
    const spawn = createScriptedSpawn([step])
    const cred = createMacCredential({ spawn, timeoutMs: 200 })
    await assert.rejects(cred.configureKey(), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /桌面|输入窗口/)
      assert.ok(!error.message.includes('钥匙串'))
      return true
    })
    assert.equal(spawn.calls.length, 1)
  }

  const keySpawn = createScriptedSpawn(makeOkSteps('CANCEL'))
  const keyCred = createMacCredential({ spawn: keySpawn, timeoutMs: 200 })
  assert.equal(await keyCred.configureKey(), true)
  assert.ok(keySpawn.calls[1].stdinData.includes(Buffer.from('CANCEL').toString('hex')))
})

test('configureKey 拒绝内部空白、控制符、非 ASCII 与超长输入且不写入', async () => {
  const invalidOutputs = [
    `OK:bad key\n`,
    `OK:bad\tkey\n`,
    `OK:中文密钥\n`,
    `OK:bad\u0001key\n`,
    `OK:bad\nkey\n`,
    `OK:${'A'.repeat(1025)}\n`
  ]
  for (const stdout of invalidOutputs) {
    const spawn = createScriptedSpawn([{ stdout }])
    const cred = createMacCredential({ spawn, timeoutMs: 200 })
    await assert.rejects(cred.configureKey(), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /密钥/)
      assert.match(error.message, /ASCII|1024|格式/)
      assert.ok(!error.message.includes('bad key'))
      assert.ok(!error.message.includes('bad\tkey'))
      assert.ok(!error.message.includes('中文密钥'))
      assert.ok(!error.message.includes(FAKE_MARKER))
      return true
    })
    assert.equal(spawn.calls.length, 1)
  }
})

test('configureKey 接受 1024 字符边界输入', async () => {
  const key = 'A'.repeat(1024)
  const spawn = createScriptedSpawn(makeOkSteps(key))
  const cred = createMacCredential({ spawn, timeoutMs: 200 })
  assert.equal(await cred.configureKey(), true)
  assert.equal(spawn.calls.length, 3)
})

test('configureKey 输入窗口异常或超时时提示桌面且不误报钥匙串权限', async () => {
  const cases = [
    { step: { spawnError: new Error(FAKE_MARKER) }, timeoutMs: 200, expectKill: false },
    { step: { hang: true }, timeoutMs: 15, expectKill: true }
  ]
  for (const { step, timeoutMs, expectKill } of cases) {
    const spawn = createScriptedSpawn([step])
    const cred = createMacCredential({ spawn, timeoutMs })
    await assert.rejects(cred.configureKey(), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /桌面/)
      assert.match(error.message, /输入窗口/)
      assert.ok(!error.message.includes('钥匙串'))
      assert.ok(!error.message.includes(FAKE_MARKER))
      return true
    })
    assert.equal(spawn.calls.length, 1)
    if (expectKill) assert.ok(spawn.calls[0].child.killed.includes('SIGKILL'))
  }
})

test('configureKey 写入授权失败、进程错误与断管时抛出固定保存错误', async () => {
  const cases = [
    [{ stdout: `OK:${FAKE_KEY}\n` }, { respondOnStdin: true, code: 1 }],
    [{ stdout: `OK:${FAKE_KEY}\n` }, { spawnError: new Error(FAKE_MARKER) }],
    [
      { stdout: `OK:${FAKE_KEY}\n` },
      { respondOnStdin: true, stdinError: new Error(FAKE_MARKER) }
    ]
  ]
  for (const [promptStep, writeStep] of cases) {
    const spawn = createScriptedSpawn([promptStep, writeStep])
    const cred = createMacCredential({ spawn, timeoutMs: 200 })
    await assert.rejects(cred.configureKey(), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /无法保存密钥/)
      assert.match(error.message, /钥匙串/)
      assert.match(error.message, /解锁/)
      assert.match(error.message, /允许访问/)
      assert.ok(!error.message.includes(FAKE_KEY))
      assert.ok(!error.message.includes(FAKE_MARKER))
      assert.ok(!error.message.includes(Buffer.from(FAKE_KEY).toString('hex')))
      return true
    })
    assert.equal(spawn.calls.length, 2)
  }

  const stdinSpawn = createScriptedSpawn([
    { stdout: `OK:${FAKE_KEY}\n` },
    { respondOnStdin: true, stdinError: new Error(FAKE_MARKER) }
  ])
  const stdinCred = createMacCredential({ spawn: stdinSpawn, timeoutMs: 200 })
  await assert.rejects(stdinCred.configureKey())
  assert.ok(stdinSpawn.calls[1].child.killed.includes('SIGKILL'))
})

test('configureKey 写入超时抛出固定保存错误并终止进程', async () => {
  const spawn = createScriptedSpawn([
    { stdout: `OK:${FAKE_KEY}\n` },
    { respondOnStdin: true, hang: true }
  ])
  const cred = createMacCredential({ spawn, timeoutMs: 20 })
  await assert.rejects(cred.configureKey(), (error) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /无法保存密钥/)
    assert.match(error.message, /钥匙串/)
    assert.ok(!error.message.includes(FAKE_KEY))
    assert.ok(!error.message.includes(FAKE_MARKER))
    return true
  })
  assert.equal(spawn.calls.length, 2)
  assert.ok(spawn.calls[1].child.killed.includes('SIGKILL'))
})

test('configureKey 回读不符、失败与超时时抛出固定验证错误', async () => {
  const mismatchSteps = makeOkSteps()
  mismatchSteps[2] = { stdout: 'OTHER_KEY\n' }
  const mismatchSpawn = createScriptedSpawn(mismatchSteps)
  const mismatchCred = createMacCredential({ spawn: mismatchSpawn, timeoutMs: 200 })
  await assert.rejects(mismatchCred.configureKey(), (error) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /验证/)
    assert.match(error.message, /钥匙串/)
    assert.match(error.message, /解锁/)
    assert.ok(!error.message.includes(FAKE_KEY))
    assert.ok(!error.message.includes('OTHER_KEY'))
    return true
  })
  assert.equal(mismatchSpawn.calls.length, 3)

  const failureCases = [
    { stdout: `${FAKE_KEY}\n`, code: 1 },
    { spawnError: new Error(FAKE_MARKER) },
    { hang: true }
  ]
  for (const verifyStep of failureCases) {
    const steps = makeOkSteps()
    steps[2] = verifyStep
    const spawn = createScriptedSpawn(steps)
    const cred = createMacCredential({ spawn, timeoutMs: 15 })
    await assert.rejects(cred.configureKey(), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /验证/)
      assert.match(error.message, /钥匙串/)
      assert.ok(!error.message.includes(FAKE_KEY))
      assert.ok(!error.message.includes(FAKE_MARKER))
      return true
    })
    assert.equal(spawn.calls.length, 3)
    if (verifyStep.hang) assert.ok(spawn.calls[2].child.killed.includes('SIGKILL'))
  }
})

test('默认超时：普通查询 15 秒，写入与回读至少 60 秒', { timeout: 3000 }, async () => {
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  let delays = []
  globalThis.setTimeout = (callback, delay) => {
    delays.push(delay)
    return { fakeTimer: true }
  }
  globalThis.clearTimeout = () => {}

  try {
    const querySpawn = createScriptedSpawn([{ code: 0 }])
    const queryCred = createMacCredential({ spawn: querySpawn })
    assert.equal(await queryCred.hasKey(), true)
    const queryDelays = [...delays]

    delays = []
    const configSpawn = createScriptedSpawn(makeOkSteps())
    const configCred = createMacCredential({ spawn: configSpawn })
    assert.equal(await configCred.configureKey(), true)
    const configDelays = [...delays]

    assert.ok(queryDelays.includes(15_000))
    assert.ok(!queryDelays.includes(5_000))
    assert.ok(configDelays.filter((delay) => delay >= 60_000).length >= 3)

    delays = []
    const explicitSpawn = createScriptedSpawn(makeOkSteps())
    const explicitCred = createMacCredential({ spawn: explicitSpawn, timeoutMs: 25 })
    assert.equal(await explicitCred.configureKey(), true)
    assert.ok(delays.length >= 3)
    assert.ok(delays.every((delay) => delay === 25))
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})

test('超长输出会被限制并终止进程，且错误中不回显内容', async () => {
  const promptSpawn = createScriptedSpawn([
    { stdout: ['OK:', 'A'.repeat(5000)], code: 0 }
  ])
  const promptCred = createMacCredential({ spawn: promptSpawn, timeoutMs: 200 })
  await assert.rejects(promptCred.configureKey(), (error) => {
    assert.ok(error instanceof Error)
    assert.ok(!error.message.includes('AAAA'))
    assert.match(error.message, /输入窗口|桌面/)
    return true
  })
  assert.ok(promptSpawn.calls[0].child.killed.includes('SIGKILL'))
  assert.equal(promptSpawn.calls.length, 1)
})

test('环境变量白名单、stderr 忽略与运行时不泄漏密钥', { timeout: 3000 }, async () => {
  const previous = process.env.MAC_KEYCHAIN_TEST_SHOULD_NOT_PASS
  process.env.MAC_KEYCHAIN_TEST_SHOULD_NOT_PASS = FAKE_MARKER
  const consoleCalls = []
  const originalConsole = {}
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    originalConsole[name] = console[name]
    console[name] = (...args) => {
      consoleCalls.push(args)
    }
  }

  try {
    const hexKey = Buffer.from(FAKE_KEY, 'utf8').toString('hex')
    const spawn = createScriptedSpawn(makeOkSteps())
    const cred = createMacCredential({ spawn, timeoutMs: 200 })
    assert.equal(await cred.configureKey(), true)
    assert.equal(spawn.calls.length, 3)
    assert.equal(consoleCalls.length, 0)

    for (const call of spawn.calls) {
      const envNames = Object.keys(call.env)
      assert.ok(envNames.every((name) => ENV_WHITELIST.has(name)))
      assert.ok(!envNames.includes('MAC_KEYCHAIN_TEST_SHOULD_NOT_PASS'))
      const serializedEnv = JSON.stringify(call.env)
      assert.ok(!serializedEnv.includes(FAKE_MARKER))
      assert.ok(!serializedEnv.includes(FAKE_KEY))
      assert.ok(!serializedEnv.includes(hexKey))
      assert.equal(call.stdio[2], 'ignore')
      assert.equal(call.options.shell, false)
      const serializedArgs = JSON.stringify(call.args)
      assert.ok(!serializedArgs.includes(FAKE_KEY))
      assert.ok(!serializedArgs.includes(hexKey))
    }

    assert.ok(spawn.calls[1].stdinData.includes(hexKey))
  } finally {
    for (const name of Object.keys(originalConsole)) console[name] = originalConsole[name]
    if (previous === undefined) delete process.env.MAC_KEYCHAIN_TEST_SHOULD_NOT_PASS
    else process.env.MAC_KEYCHAIN_TEST_SHOULD_NOT_PASS = previous
  }
})
