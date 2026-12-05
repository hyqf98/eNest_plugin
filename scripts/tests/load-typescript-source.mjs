import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Load a source-module graph with an isolated cache, preserving fixture mocks across split files. */
export function loadTypeScriptSource(entry, { mocks = {}, aliases = {}, resolveMock } = {}) {
  const cache = new Map()

  function sourceFile(path) {
    const candidates = extname(path)
      ? [path, ...(path.endsWith('.js') ? [path.slice(0, -3) + '.ts'] : [])]
      : [path + '.ts', path + '.js', resolve(path, 'index.ts'), resolve(path, 'index.js')]
    for (const candidate of candidates) {
      try { if (statSync(candidate).isFile()) return candidate } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
      }
    }
    throw new Error(`Source module not found: ${path}`)
  }

  function load(path) {
    const file = sourceFile(path)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }
    cache.set(file, module)
    const require = createRequire(file)
    const localRequire = specifier => {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier]
      const override = resolveMock?.(specifier, file)
      if (override !== undefined) return override
      for (const [prefix, base] of Object.entries(aliases)) {
        if (specifier.startsWith(prefix)) return load(resolve(fileURLToPath(base), specifier.slice(prefix.length)))
      }
      if (specifier.startsWith('.')) return load(resolve(dirname(file), specifier))
      const resolved = require.resolve(specifier)
      if (/\.(?:ts|tsx|mts|cts)$/.test(resolved)) return load(resolved)
      return require(specifier)
    }
    try {
      const source = readFileSync(file, 'utf8').replaceAll('import.meta.url', JSON.stringify(pathToFileURL(file).href))
      const compiled = ts.transpileModule(source, {
        fileName: file,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
      }).outputText
      new Function('require', 'module', 'exports', '__filename', '__dirname', compiled)(localRequire, module, module.exports, file, dirname(file))
      return module.exports
    } catch (error) {
      cache.delete(file)
      throw error
    }
  }

  return load(entry instanceof URL ? fileURLToPath(entry) : resolve(entry))
}
