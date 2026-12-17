/**
 * 视觉工作台（dsh-visual-workbench 1.0.0）插件入口。
 *
 * 职责：
 * 1. 解析数据目录（VWB_DATA_DIR 优先，否则 %LOCALAPPDATA%/DSHVisualWorkbench）；
 * 2. 创建业务服务并通过 ctx.effect 启动/释放（释放时清理调度计时器）；
 * 3. 通过 ctx.connection.fetch.register 注册 POST /api/visual-workbench.call 桥，
 *    校验 X-VWB: 1 头与 JSON 请求体，返回 { ok: true, value } 或 { ok: false, error }。
 */
import { createService, resolveDataDir, sanitizeText } from './service.mjs';

export const name = 'visual-workbench';
export const inject = ['connection'];

const MAX_BODY_BYTES = 64 * 1024;
const MAX_ERROR_CHARS = 300;
const BRIDGE_ACTIONS = new Set(['state', 'board', 'trend', 'refresh', 'configure', 'toggle']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasForbiddenKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKey(item, depth + 1));
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKey(value[key], depth + 1)) return true;
  }
  return false;
}

function warn(ctx, message, error) {
  try {
    ctx?.logger?.warn?.(`visual-workbench: ${message}${error ? `：${error.message || error}` : ''}`);
  } catch {
    // 日志失败不影响主流程
  }
}

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function safeError(error) {
  const raw = error && error.message ? error.message : (error ? String(error) : '服务调用失败');
  return sanitizeText(raw, MAX_ERROR_CHARS) || '服务调用失败';
}

async function handleBridge(ctx, service, request) {
  if (String(request.method || '').toUpperCase() !== 'POST') {
    return json({ ok: false, error: '仅支持 POST' }, 405);
  }
  if (request.headers.get('x-vwb') !== '1') {
    return json({ ok: false, error: '缺少 X-VWB 头' }, 403);
  }
  const contentType = request.headers.get('content-type') || '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return json({ ok: false, error: '仅接受 application/json' }, 415);
  }
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ ok: false, error: '请求体过大' }, 413);
  }

  let text = '';
  try {
    text = await request.text();
  } catch {
    return json({ ok: false, error: '无法读取请求体' }, 400);
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    return json({ ok: false, error: '请求体过大' }, 413);
  }

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'JSON 无效' }, 400);
  }
  if (!isPlainObject(body) || hasForbiddenKey(body)) {
    return json({ ok: false, error: '请求体格式非法' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!action || !BRIDGE_ACTIONS.has(action)) {
    return json({ ok: false, error: '未知动作' }, 400);
  }
  const payload = body.payload === undefined ? {} : body.payload;
  if (!isPlainObject(payload) || hasForbiddenKey(payload)) {
    return json({ ok: false, error: 'payload 必须是普通对象' }, 400);
  }
  if (!service || typeof service.handle !== 'function') {
    return json({ ok: false, error: '服务未初始化' }, 503);
  }

  let value;
  try {
    value = await service.handle(action, payload);
  } catch (error) {
    warn(ctx, `${action} 失败`, error);
    return json({ ok: false, error: safeError(error) }, 400);
  }

  const normalized = value === undefined ? null : value;
  try {
    JSON.stringify(normalized);
  } catch {
    return json({ ok: false, error: '返回值无法序列化' }, 500);
  }
  return json({ ok: true, value: normalized });
}

export function apply(ctx) {
  const dir = resolveDataDir(process.env);
  const offline = process.env.VWB_OFFLINE === '1';
  let service = null;
  try {
    service = createService({ dir, offline, ctx });
  } catch (error) {
    warn(ctx, '创建服务失败', error);
  }

  if (service) {
    const runEffect = () => {
      try {
        const started = service.start();
        if (started && typeof started.catch === 'function') {
          started.catch((error) => warn(ctx, '启动失败', error));
        }
      } catch (error) {
        warn(ctx, '启动失败', error);
      }
      return () => {
        try {
          service.dispose();
        } catch (error) {
          warn(ctx, '释放失败', error);
        }
      };
    };
    if (ctx && typeof ctx.effect === 'function') {
      ctx.effect(runEffect);
    } else {
      const cleanup = runEffect();
      if (typeof cleanup === 'function' && ctx) {
        ctx.__vwbCleanup = cleanup;
      }
    }
  }

  if (!ctx?.connection?.fetch || typeof ctx.connection.fetch.register !== 'function') {
    warn(ctx, '缺少 connection.fetch.register，桥未注册');
    return;
  }
  ctx.connection.fetch.register({
    path: '/api/visual-workbench.call',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: (request) => handleBridge(ctx, service, request),
  });
}

export default { name, inject, apply };
