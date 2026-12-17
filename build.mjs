/**
 * 视觉工作台客户端构建脚本。
 *
 * 将 client.jsx 及其本地依赖经 SWC 编译为 CommonJS 模块表，
 * 汇总样式后输出为 lib/client.js，供 DSH 客户端模块加载器在浏览器中加载。
 * 客户端只允许 React 作为外部依赖，其余模块必须由插件自身提供。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'

const here = import.meta.dirname
const ENTRY = 'client.jsx'
const MODULE_ID = 'dsh-visual-workbench'
const LOCAL_EXTS = ['', '.jsx', '.js', '.mjs', '.cjs']
const INDEX_EXTS = ['.jsx', '.js', '.mjs']
const EXTERNAL_PACKAGES = new Set(['react'])

const requireFromHere = createRequire(import.meta.url)
let swc
try {
  swc = requireFromHere('@swc/core')
} catch (error) {
  throw new Error('缺少 @swc/core：请在仓库根目录安装依赖后再执行 node build.mjs')
}

function isFile(file) {
  return existsSync(file) && statSync(file).isFile()
}

function toId(file) {
  return relative(here, file).split(sep).join('/')
}

/** 将相对说明符解析为插件内的模块 id，找不到时返回 null。 */
function resolveLocal(fromId, spec) {
  const fromDir = dirname(join(here, fromId))
  const target = resolve(fromDir, spec)
  for (const ext of LOCAL_EXTS) {
    if (isFile(target + ext)) return toId(target + ext)
  }
  for (const ext of INDEX_EXTS) {
    const index = join(target, 'index' + ext)
    if (isFile(index)) return toId(index)
  }
  return null
}

/** 用 SWC 将单个模块编译为 CommonJS；CSS 不产生代码，单独收集样式文本。 */
function compile(id) {
  if (id.endsWith('.css')) {
    const css = readFileSync(join(here, id), 'utf8')
    return { code: 'module.exports = {};', css }
  }
  const file = join(here, id)
  const source = readFileSync(file, 'utf8')
  const output = swc.transformSync(source, {
    filename: file,
    sourceMaps: false,
    jsc: {
      target: 'es2020',
      parser: { syntax: 'ecmascript', jsx: true, dynamicImport: true },
      transform: {
        react: {
          runtime: 'classic',
          pragma: 'React.createElement',
          pragmaFrag: 'React.Fragment',
          throwIfNamespace: false,
          development: false,
        },
      },
      externalHelpers: false,
      keepClassNames: true,
    },
    module: {
      type: 'commonjs',
      strict: false,
      ignoreDynamic: true,
      importInterop: 'swc',
    },
  })
  return { code: output.code, css: '' }
}

const modules = new Map()
const deps = {}
const styles = []
const queue = [ENTRY]

while (queue.length > 0) {
  const id = queue.shift()
  if (modules.has(id)) continue

  const { code, css } = compile(id)
  modules.set(id, code)
  if (css) styles.push(css)

  if (id.endsWith('.css')) {
    deps[id] = {}
    continue
  }

  const map = {}
  deps[id] = map
  const requirePattern = /require\(\s*(['"])([^'"]+)\1\s*\)/g
  let match = requirePattern.exec(code)
  while (match) {
    const spec = match[2]
    if (spec.startsWith('.')) {
      const target = resolveLocal(id, spec)
      if (!target) {
        throw new Error('无法解析依赖 ' + spec + '（来自 ' + id + '）')
      }
      map[spec] = { local: true, id: target }
      if (!modules.has(target)) queue.push(target)
    } else if (EXTERNAL_PACKAGES.has(spec)) {
      map[spec] = { local: false }
    } else {
      throw new Error(
        '客户端仅允许外部依赖 react，发现不支持的外部模块 ' + spec + '（来自 ' + id + '）'
      )
    }
    match = requirePattern.exec(code)
  }
}

if (!modules.has(ENTRY)) {
  throw new Error('缺少入口 ' + ENTRY)
}

const body = []
for (const [id, code] of modules) {
  body.push(
    '    ' +
      JSON.stringify(id) +
      ': function (module, exports, require) {\n' +
      code +
      '\n    }'
  )
}

const cssText = styles.join('\n')

const output = [
  'window.__ModuleLoader__.load({',
  '  id: ' + JSON.stringify(MODULE_ID) + ',',
  '  factory: function (require) {',
  '    var modules = {',
  body.join(',\n'),
  '    };',
  '    var deps = ' + JSON.stringify(deps) + ';',
  '    var cache = {};',
  '    function makeRequire(from) {',
  '      return function (spec) {',
  '        var map = deps[from] || {};',
  '        var target = map[spec];',
  '        if (target && target.local) return load(target.id);',
  '        return require(spec);',
  '      };',
  '    }',
  '    function load(id) {',
  '      if (cache[id]) return cache[id].exports;',
  '      var module = { exports: {} };',
  '      cache[id] = module;',
  '      modules[id](module, module.exports, makeRequire(id));',
  '      return module.exports;',
  '    }',
  '    var styleText = ' + JSON.stringify(cssText) + ';',
  '    var client = load(' + JSON.stringify(ENTRY) + ');',
  '    if (styleText && client && typeof client.apply === "function") {',
  '      var apply = client.apply;',
  '      var wrapped = function (ctx) {',
  '        if (ctx && typeof ctx.effect === "function") {',
  '          ctx.effect(function () {',
  '            var style = document.createElement("style");',
  '            style.setAttribute("data-dsh-module", ' + JSON.stringify(MODULE_ID) + ');',
  '            style.textContent = styleText;',
  '            document.head.appendChild(style);',
  '            return function () {',
  '              if (style.parentNode) style.parentNode.removeChild(style);',
  '            };',
  '          });',
  '        }',
  '        return apply(ctx);',
  '      };',
  '      return Object.assign({}, client, { apply: wrapped });',
  '    }',
  '    return client;',
  '  }',
  '});',
  '',
].join('\n')

mkdirSync(join(here, 'lib'), { recursive: true })
writeFileSync(join(here, 'lib', 'client.js'), output, 'utf8')
