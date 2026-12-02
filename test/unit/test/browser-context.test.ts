import type { BrowserServerContribution } from 'vitest/node'
import { slash } from '@vitest/utils/helpers'
import { resolve } from 'pathe'
import { parseAst } from 'vite'
import { describe, expect, test } from 'vitest'
import BrowserPlugin from '../../../packages/browser/src/node/plugin'
import BrowserContext from '../../../packages/browser/src/node/plugins/pluginContext'

function createContribution(options: {
  providerName: string
  previewDistRoot?: string
  commands?: Record<string, unknown>
}): BrowserServerContribution {
  const provider =
    options.providerName === 'preview'
      ? {
          name: 'preview',
          distRoot: options.previewDistRoot ?? '/tmp/preview/dist',
        }
      : {
          name: options.providerName,
        }

  return {
    parent: {
      commands: options.commands ?? { readFile: () => {} },
      children: new Set([
        {
          provider,
          config: {
            browser: {
              provider: { name: options.providerName },
            },
          },
          project: { name: 'browser' },
        },
      ]),
    },
  } as unknown as BrowserServerContribution
}

async function loadBrowserContextModule(options: {
  distDir: string
  providerName?: string
  resolvedUserEventPath?: string
  commands?: Record<string, unknown>
}): Promise<string> {
  const plugin = BrowserContext(
    createContribution({
      providerName: options.providerName ?? 'playwright',
      commands: options.commands,
    }),
    options.distDir,
  )

  const resolveIdHook =
    typeof plugin.resolveId === 'function' ? plugin.resolveId : plugin.resolveId!.handler
  const resolvedId = await (resolveIdHook as any).call({}, 'vitest/browser')
  expect(resolvedId).toBe('\0vitest/browser')

  const loadHook = typeof plugin.load === 'function' ? plugin.load : plugin.load!.handler
  const code = await (loadHook as any).call(
    {
      resolve: async () =>
        options.resolvedUserEventPath ? { id: options.resolvedUserEventPath } : null,
    },
    resolvedId,
  )
  expect(typeof code).toBe('string')
  return code
}

function getImportSources(code: string): string[] {
  const ast = parseAst(code)
  return ast.body
    .filter((node) => node.type === 'ImportDeclaration')
    .map((node) => String(node.source.value))
}

describe('vitest:browser:virtual-module:context', () => {
  test('generates valid JS when install path contains an apostrophe', async () => {
    const distDir = "/tmp/vitest's-browser-path-repro/node_modules/@vitest/browser/dist"
    const code = await loadBrowserContextModule({ distDir })

    expect(getImportSources(code)).toEqual([slash(`/@fs/${resolve(distDir, 'context.js')}`)])
  })

  test('generates valid JS for preview provider when resolved user-event path contains an apostrophe', async () => {
    const distDir = '/tmp/vitest-browser-path-repro/node_modules/@vitest/browser/dist'
    const userEventPath =
      "/tmp/vitest's-browser-path-repro/node_modules/@testing-library/user-event/dist/esm/index.js"
    const code = await loadBrowserContextModule({
      distDir,
      providerName: 'preview',
      resolvedUserEventPath: userEventPath,
    })

    expect(getImportSources(code)).toEqual([
      slash(`/@fs/${resolve(distDir, 'context.js')}`),
      slash(`/@fs/${userEventPath}`),
    ])
  })

  test('generates valid JS when install paths contain double quotes', async () => {
    const distDir = '/tmp/vitest"quoted"/node_modules/@vitest/browser/dist'
    const userEventPath =
      '/tmp/vitest"quoted"/node_modules/@testing-library/user-event/dist/esm/index.js'
    const code = await loadBrowserContextModule({
      distDir,
      providerName: 'preview',
      resolvedUserEventPath: userEventPath,
    })

    expect(getImportSources(code)).toEqual([
      slash(`/@fs/${resolve(distDir, 'context.js')}`),
      slash(`/@fs/${userEventPath}`),
    ])
  })
})

describe('vitest:browser:in-source-tests', () => {
  test('generates valid JS when filepath contains special characters', () => {
    const plugins = BrowserPlugin(createContribution({ providerName: 'playwright' }))
    const inSourcePlugin = plugins.find((p) => p.name === 'vitest:browser:in-source-tests')!
    const transformHook =
      typeof inSourcePlugin.transform === 'function'
        ? inSourcePlugin.transform
        : inSourcePlugin.transform!.handler

    const filepath = `/tmp/vitest's-"quoted"\\dir/example.ts`
    const result = (transformHook as any).call(
      {},
      'if (import.meta.vitest) { console.log(1) }',
      `${filepath}?v=123`,
    )

    expect(result).toBeDefined()
    expect(() => parseAst(result.code)).not.toThrow()
    expect(result.code).toContain(`__vitest_worker__.filepath === ${JSON.stringify(filepath)}`)
  })
})
