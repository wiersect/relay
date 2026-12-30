import { extname } from 'node:path'
import ts from 'typescript'
import { parse } from 'acorn'
import { htmlTags } from './html.ts'
import { validateFiles, type Files } from './workspace.ts'
// Transpilation alone can accept code that fails to parse in the browser,
// including duplicate lexical bindings. Check the emitted module as well.
function javascript(source: string, mode: 'module' | 'script' | 'either' | 'commonjs') {
  if (mode === 'either') {
    try {
      parse(source, { ecmaVersion: 'latest', sourceType: 'module' })
      return
    } catch {
      mode = 'script'
    }
  }
  parse(source, {
    ecmaVersion: 'latest',
    sourceType: mode === 'module' ? 'module' : 'script',
    allowReturnOutsideFunction: mode === 'commonjs',
  })
}
function compile(name: string, source: string) {
  const ext = extname(name).toLowerCase()
  if (['.js', '.mjs', '.cjs'].includes(ext)) {
    javascript(source, ext === '.js' ? 'either' : ext === '.cjs' ? 'commonjs' : 'module')
    return
  }
  // Use only the in-memory transpiler. Do not load agent-written config, plugins or modules.
  const result = ts.transpileModule(source, {
    fileName: name.replace(/\.d\.(m?ts|cts)$/i, '.$1'),
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      allowJs: true,
    },
  })
  const failure = result.diagnostics?.find((d) => d.category === ts.DiagnosticCategory.Error)
  if (failure) {
    const line = failure.file?.getLineAndCharacterOfPosition(failure.start ?? 0).line ?? 0
    throw new Error(`Line ${line + 1}: ${ts.flattenDiagnosticMessageText(failure.messageText, ' ')}`)
  }
  javascript(result.outputText, ext === '.cts' ? 'commonjs' : 'either')
}

function checkCss(source: string) {
  const stack: string[] = []
  let quote = ''
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      i++
      continue
    }
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      if (end < 0) throw new Error('Unclosed CSS comment')
      i = end + 1
    } else if ('{[('.includes(c)) {
      stack.push('}])'['{[('.indexOf(c)])
    } else if ('}])'.includes(c) && c !== stack.pop()) {
      throw new Error('Unmatched CSS delimiter')
    }
  }
  if (quote || stack.length) throw new Error('Incomplete CSS')
  if (source.trim() && !/[{;]/.test(source)) throw new Error('Expected a CSS rule')
}

function checkHtml(source: string) {
  let found = false
  for (const { name, content, attributes, closed } of htmlTags(source)) {
    found = true
    if (name !== 'script' && name !== 'style') continue
    if (!closed) throw Error('Unclosed ' + name + ' element')
    if (!content?.trim()) continue
    if (name === 'style') {
      checkCss(content)
      continue
    }
    const type =
      attributes
        .find((a) => a.name === 'type')
        ?.value.split(';')[0]
        .trim()
        .toLowerCase() ?? ''
    if (['application/json', 'application/ld+json', 'importmap', 'speculationrules'].includes(type))
      JSON.parse(content)
    else if (type === 'module') javascript(content, 'module')
    else if (!type || /(?:javascript|ecmascript)$/.test(type)) javascript(content, 'script')
  }
  if (!found) throw Error('Expected an HTML element')
}

function checkDocument(source: string, markdown: boolean) {
  if (!/[\p{L}\p{N}]/u.test(source)) throw new Error('Expected readable text')
  if (!markdown) return
  let fence = ''
  for (const line of source.split('\n')) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (!delimiter) continue
    if (!fence) fence = delimiter
    else if (delimiter.startsWith(fence) && line.trim() === delimiter) fence = ''
  }
  if (fence) throw new Error('Unclosed Markdown code block')
}

/** Static checks on an exact candidate snapshot. External test evidence belongs to the engine. */
export function verify(files: Files, changed: string[], tested = false): string[] {
  validateFiles(files)
  if (!changed.length) throw new Error('No project changes to verify')
  const checks: string[] = []
  for (const name of new Set(changed)) {
    if (!Object.hasOwn(files, name)) throw new Error('Missing changed file')
    const source = files[name]
    if (!source.trim()) throw new Error(`${name} is empty`)
    if (/^(?:<<<<<<< |>>>>>>> )/m.test(source)) throw new Error(`${name} has unresolved merge conflicts`)
    const ext = extname(name).toLowerCase()
    try {
      if (/^\.(?:[cm]?[jt]s|[jt]sx)$/.test(ext)) {
        compile(name, source)
        checks.push(/\.[cm]?js$/i.test(name) ? `Parsed ${name}` : `Transpiled ${name}`)
      } else if (ext === '.json') {
        JSON.parse(source)
        checks.push(`Parsed ${name}`)
      } else if (['.htm', '.html'].includes(ext)) {
        checkHtml(source)
        checks.push(`Checked HTML and inline scripts/styles in ${name}`)
      } else if (ext === '.css') {
        checkCss(source)
        checks.push(`Checked CSS structure in ${name}`)
      } else if (ext === '.svg') {
        if (!/<svg\b[^>]*(?:\/>|>[\s\S]*<\/svg\s*>)/i.test(source)) throw new Error('Invalid SVG root')
        checks.push(`Checked SVG root in ${name}`)
      } else if (['.md', '.txt'].includes(ext)) {
        checkDocument(source, ext === '.md')
        checks.push(`Checked document structure in ${name}`)
      } else if (!tested) {
        throw new Error('Requires an approved build or test')
      }
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : 'Verification failed'}`)
    }
  }
  if (tested) checks.push('Approved command passed')
  if (!checks.length) throw new Error('No built-in check for these files. Run an approved build or test.')
  return checks
}
