#!/usr/bin/env node
// Arca branding gate. Fails if user-visible Orca branding, legacy whale artwork,
// retired app-icon previews/titles, raw NUL bytes in tracked text files, translation
// key drift, or the Windows CLI launcher regression return.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const whitelistCounts = new Map()

function record(name, count = 1) {
  whitelistCounts.set(name, (whitelistCounts.get(name) ?? 0) + count)
}

function git(args, { buffer = false } = {}) {
  const result = spawnSync('git', ['-C', repoRoot, '--no-optional-locks', ...args], {
    encoding: buffer ? 'buffer' : 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  if (result.error || result.status !== 0) return null
  return result.stdout
}

const gitHead = git(['rev-parse', '--verify', 'HEAD'])
const isGitCheckout = typeof gitHead === 'string' && gitHead.trim().length > 0
const parentRev = isGitCheckout ? git(['rev-parse', '--verify', 'HEAD^'])?.trim() ?? null : null
const secondParentRev = isGitCheckout ? git(['rev-parse', '--verify', 'HEAD^2'])?.trim() ?? null : null

function packageVersionAtRev(rev) {
  const raw = git(['show', `${rev}:package.json`])
  if (raw === null) return null
  try {
    const version = JSON.parse(raw).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

function workingPackageVersion() {
  try {
    const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

const headPackageVersion = workingPackageVersion()
const parentPackageVersion = parentRev ? packageVersionAtRev(parentRev) : null
const packageVersionChanged =
  headPackageVersion !== null &&
  parentPackageVersion !== null &&
  headPackageVersion !== parentPackageVersion

const WHITELIST_CATEGORIES = [
  ['orca-cli', /\borca-cli\b/g],
  ['orca:// scheme', /orca:\/\/[A-Za-z0-9_./?=&%#-]*/g],
  ['.orca paths', /(?<![A-Za-z0-9_])\.orca(?:[/\\.][A-Za-z0-9_@{}-]+)*/g],
  ['ORCA_ environment variables', /\bORCA_[A-Z0-9_]+\b/g],
  ['orca-plugin.json', /\borca-plugin\.json\b/g],
  ['engines.orca', /\bengines\.orca\b/g],
  ['orca-marketplace.json', /\borca-marketplace\.json\b/g],
  ['stablyai/orca', /\bstablyai\/orca\b/g]
]

// Lowercase `orca` is also the CLI command, config filename, daemon binary, and
// service domain. These narrow technical forms are stripped before the
// case-insensitive visible-brand check, so bare lowercase branding still fails.
const VALUE_TECHNICAL_CATEGORIES = [
  ['https URLs', /\bhttps?:\/\/[^\s<>"'`]+/g],
  ['orca.yaml', /\borca\.ya?ml\b/g],
  ['orcad daemon binary', /\borcad\b/g],
  ['orca CLI subcommand', /\borca(?=\s+(?:serve|pair|auth|status|terminal|env|environment|worktree|browser|ide|doctor|update|config|login|logout|plugin|plugins|skill|skills|mcp|hooks?|checkpoint|telemetry|cloud|account|profile|profiles|task|tasks|run|stop|restart|version|help|setup|install|uninstall|admin|daemon|orchestration|remote|host|ssh|wsl|mobile|share|linear)\b)/g],
  ['orca-* technical identifier', /\borca-[a-z0-9_-]+\b/g],
  ['orca_* technical identifier', /\borca_[a-z0-9_]+\b/g],
  ['orca.dev domain', /\b(?:[a-z0-9-]+\.)*orca\.(?:dev|app|sh|ai|io|com)\b/g],
  ['reverse-domain orca identifier', /\b(?:com|dev|org|io|ai)\.[a-z0-9_.-]*\b(?:orca|stably)[a-z0-9_.-]*\b/g],
  ['backticked orca CLI/config', /`[^`\n]*(?:\borca\b|\borcad\b|\borca-[a-z0-9-]+\b|\borca_[a-z0-9_]+\b)[^`\n]*`/g]
]

const SOURCE_TECHNICAL_CATEGORIES = [
  ['X-Orca-* hook headers', /\bX-Orca-[A-Za-z0-9-]+\b/g],
  ['Orca helper app bundle names', /\bOrca(?: Computer Use| Menu Bar)\.app\b/g],
  ['Orca Nerd Font Symbols font family', /\bOrca Nerd Font Symbols\b/g]
]

for (const [name] of [...WHITELIST_CATEGORIES, ...VALUE_TECHNICAL_CATEGORIES, ...SOURCE_TECHNICAL_CATEGORIES]) {
  whitelistCounts.set(name, 0)
}

function stripPatterns(text, patterns) {
  let out = text
  for (const [name, pattern] of patterns) {
    out = out.replace(pattern, () => {
      record(name, 1)
      return ' '
    })
  }
  return out
}

function stripWhitelistedValue(text) {
  return stripPatterns(stripPatterns(text, WHITELIST_CATEGORIES), VALUE_TECHNICAL_CATEGORIES)
}

function stripSourceTechnical(text) {
  return stripPatterns(text, [...WHITELIST_CATEGORIES, ...SOURCE_TECHNICAL_CATEGORIES])
}

function visibleBrandMatch(text) {
  return /orca/i.test(text)
}

function capitalBrandMatch(text) {
  return /Orca|ORCA/.test(text)
}

function sourceBrandMatch(text) {
  return /\b(?:Orca|ORCA)\b/.test(text)
}

function walkFiles(dir, { exts, skipDirs = [], skipFile = () => false } = {}) {
  const results = []
  const abs = path.join(repoRoot, dir)
  if (!fs.existsSync(abs)) return results
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, ent.name).replace(/\\/g, '/')
    if (ent.isDirectory()) {
      if (skipDirs.includes(ent.name)) continue
      results.push(...walkFiles(rel, { exts, skipDirs, skipFile }))
    } else if (!exts || exts.has(path.extname(ent.name))) {
      if (!skipFile(rel, ent.name)) results.push(rel)
    }
  }
  return results
}

function addError(category, file, detail) {
  errors.push(`[${category}] ${file}: ${detail}`)
}

function readUtf8(rel) {
  return fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n')
}

function expectIncludes(rel, needle, detail) {
  if (!readUtf8(rel).includes(needle)) addError('compat', rel, detail)
}

function expectMatch(rel, pattern, detail) {
  if (!pattern.test(readUtf8(rel))) addError('compat', rel, detail)
}

// 0. No tracked text file may contain a raw NUL byte.
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.bmp', '.tif', '.tiff', '.avif', '.heic',
  '.ttf', '.otf', '.ttc', '.woff', '.woff2', '.eot',
  '.mp3', '.mp4', '.m4a', '.wav', '.ogg', '.flac', '.aac', '.mov', '.webm',
  '.gz', '.tgz', '.zip', '.tar', '.bz2', '.xz', '.7z', '.pdf', '.wasm', '.node',
  '.dll', '.exe', '.so', '.dylib', '.a', '.o', '.class', '.jar', '.db', '.sqlite', '.sqlite3',
  '.bin', '.dat', '.cur', '.psd', '.ai', '.sketch', '.fig', '.blend', '.epub'
])

function trackedFiles() {
  if (isGitCheckout) {
    const output = git(['ls-files', '-z'], { buffer: true })
    if (output) {
      return output.toString('utf8').split('\0').filter(Boolean)
    }
  }
  const results = []
  const walk = (dir) => {
    const abs = path.join(repoRoot, dir)
    if (!fs.existsSync(abs)) return
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = path.join(dir, ent.name).replace(/\\/g, '/')
      if (ent.isDirectory()) {
        if (['.git', 'node_modules', 'dist', 'out', 'coverage', '.turbo'].includes(ent.name)) continue
        walk(rel)
      } else {
        results.push(rel)
      }
    }
  }
  walk('.')
  return results.map((rel) => rel.replace(/^\.\//, ''))
}

let nulScanned = 0
for (const rel of trackedFiles()) {
  if (BINARY_EXTENSIONS.has(path.extname(rel).toLowerCase())) continue
  const abs = path.join(repoRoot, rel)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    continue
  }
  if (!stat.isFile()) continue
  const bytes = fs.readFileSync(abs)
  const nul = bytes.indexOf(0)
  if (nul !== -1) {
    const line = bytes.subarray(0, nul).toString('utf8').split('\n').length
    addError('nul', rel, `raw NUL byte at byte offset ${nul} (line ${line})`)
  }
  nulScanned++
}

// 1. Language packs: inspect JSON string values and keep key structure frozen.
const localeRoots = [
  { dir: 'src/renderer/src/i18n/locales', en: 'src/renderer/src/i18n/locales/en.json' },
  { dir: 'mobile/locales', en: 'mobile/locales/en.json' },
  { dir: 'mobile/src/i18n/locales', en: 'mobile/src/i18n/locales/en.json' }
]
const localeFiles = [
  'src/renderer/src/i18n/en-runtime-required.json',
  ...walkFiles('src/renderer/src/i18n/locales', { exts: new Set(['.json']) }),
  ...walkFiles('mobile/locales', { exts: new Set(['.json']) }),
  ...walkFiles('mobile/src/i18n/locales', { exts: new Set(['.json']) })
]
// Load every en baseline first so a new pack that sorts before en.json still compares against it.
const baselineLocaleFiles = localeRoots.map(({ en }) => en)
const orderedLocaleFiles = [
  ...baselineLocaleFiles,
  ...localeFiles.filter((rel) => !baselineLocaleFiles.includes(rel))
]

// Lowercase `orca` here is the CLI/command/settings identifier, never display branding.
const LOWERCASE_TECHNICAL_LOCALE_KEYS = new Set([
  'settings.uninstall.searchDescription',
  'auto.components.settings.appearance.search.1f2880a9d5',
  'auto.components.settings.pluginError.installReservedIdentity',
  'auto.components.settings.SshTargetForm.allowRemoteCliControlHelp',
  'auto.components.settings.mobile.emulator.search.d4b7833894',
  'auto.components.settings.mobile.emulator.search.9353854ff3',
  'auto.components.settings.shortcuts.search.afda131738',
  'auto.components.feature.tips.FeatureTipsModal.ce13a742d0',
  'auto.components.emulator.pane.MobileEmulatorAgentSetupGuideSteps.64fb057667'
])

function flattenJson(value, prefix = '', out = new Map()) {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) {
      value.forEach((item, index) => flattenJson(item, `${prefix}[${index}]`, out))
    } else {
      for (const [key, item] of Object.entries(value)) {
        flattenJson(item, prefix ? `${prefix}.${key}` : key, out)
      }
    }
  } else {
    out.set(prefix, value)
  }
  return out
}

function sameKeys(left, right) {
  return left.length === right.length && left.every((key, index) => key === right[index])
}

function describeKeyDiff(actual, baseline) {
  const actualSet = new Set(actual)
  const baselineSet = new Set(baseline)
  const missing = baseline.filter((key) => !actualSet.has(key))
  const extra = actual.filter((key) => !baselineSet.has(key))
  const parts = []
  if (missing.length > 0) parts.push(`missing ${missing.length}: ${missing.slice(0, 5).join(', ')}`)
  if (extra.length > 0) parts.push(`extra ${extra.length}: ${extra.slice(0, 5).join(', ')}`)
  return parts.join('; ')
}

const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other']

function pluralStem(key) {
  for (const suffix of PLURAL_SUFFIXES) {
    if (key.endsWith(`_${suffix}`)) {
      return key.slice(0, -(suffix.length + 1))
    }
  }
  return null
}

function brandSkeleton(key) {
  return key.replace(/orca|arca/gi, '<brand>').toLowerCase()
}

function countBrandTokens(key) {
  let orca = 0
  let arca = 0
  for (const match of key.matchAll(/orca|arca/gi)) {
    if (match[0].toLowerCase() === 'orca') orca += 1
    else arca += 1
  }
  return { orca, arca }
}

function isLocalePackPath(rel) {
  if (rel === 'src/renderer/src/i18n/en-runtime-required.json') return true
  return localeRoots.some(({ dir }) => rel.startsWith(`${dir}/`) && rel.endsWith('.json'))
}

function localePackFilesAtRev(rev) {
  const output = git([
    'ls-tree',
    '-r',
    '--name-only',
    rev,
    '--',
    'src/renderer/src/i18n/en-runtime-required.json',
    ...localeRoots.map(({ dir }) => dir)
  ])
  if (output === null) return null
  return output
    .split('\n')
    .filter(Boolean)
    .filter((rel) => isLocalePackPath(rel))
    .sort()
}

const currentLocalePackFiles = new Set(
  orderedLocaleFiles.filter((rel) => fs.existsSync(path.join(repoRoot, rel)))
)

function checkDeletedLocalePacks(rev, label) {
  const previousFiles = localePackFilesAtRev(rev)
  if (previousFiles === null) return
  const deleted = previousFiles.filter((rel) => !currentLocalePackFiles.has(rel))
  if (deleted.length > 0) {
    addError('i18n', deleted[0], `locale pack file deleted compared to ${label}: ${deleted.join(', ')}`)
  }
}

if (isGitCheckout && parentRev) {
  checkDeletedLocalePacks(parentRev, 'HEAD^')
  if (secondParentRev) checkDeletedLocalePacks(secondParentRev, 'HEAD^2')
}

const currentLocaleKeys = new Map()
for (const rel of orderedLocaleFiles) {
  const abs = path.join(repoRoot, rel)
  if (!fs.existsSync(abs)) {
    addError('i18n', rel, 'missing language pack')
    continue
  }
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'))
  } catch (error) {
    addError('i18n', rel, `invalid JSON: ${error.message}`)
    continue
  }
  const leaves = flattenJson(parsed)
  const currentKeys = [...leaves.keys()].sort()
  currentLocaleKeys.set(rel, currentKeys)
  for (const [keyPath, value] of leaves) {
    if (typeof value !== 'string') continue
    const stripped = stripWhitelistedValue(value)
    if (capitalBrandMatch(stripped)) {
      addError('i18n', rel, `visible Orca in value at ${keyPath}: ${value.slice(0, 140)}`)
    } else if (/orca/i.test(stripped) && !LOWERCASE_TECHNICAL_LOCALE_KEYS.has(keyPath)) {
      addError('i18n', rel, `visible orca in value at ${keyPath}: ${value.slice(0, 140)}`)
    }
  }

  if (isGitCheckout) {
    if (!parentRev) {
      addError('i18n', rel, 'cannot resolve HEAD^; fetch at least two commits for translation key checks')
      continue
    }
    if (secondParentRev) {
      // Real merge commits must preserve every upstream (HEAD^2) key and every Arca
      // custom key (HEAD^ arca.*) exactly: no upstream drift, no silent Arca key loss.
      const upstreamRaw = git(['show', `${secondParentRev}:${rel}`])
      if (upstreamRaw !== null) {
        try {
          const upstreamKeys = [...flattenJson(JSON.parse(upstreamRaw)).keys()].sort()
          const firstParentRaw = git(['show', `${parentRev}:${rel}`])
          let firstParentArcaKeys = []
          if (firstParentRaw !== null) {
            try {
              firstParentArcaKeys = [...flattenJson(JSON.parse(firstParentRaw)).keys()].filter(
                (key) => key.startsWith('arca.')
              )
            } catch (error) {
              addError('i18n', rel, `invalid parent JSON at HEAD^: ${error.message}`)
            }
          }
          const expectedKeys = [...new Set([...upstreamKeys, ...firstParentArcaKeys])].sort()
          if (!sameKeys(currentKeys, expectedKeys)) {
            addError(
              'i18n',
              rel,
              `translation key structure drifted from HEAD^2 upstream + HEAD^ arca.* (${describeKeyDiff(currentKeys, expectedKeys)})`
            )
          }
        } catch (error) {
          addError('i18n', rel, `invalid upstream JSON at HEAD^2: ${error.message}`)
        }
        continue
      }
    } else {
      const parentRaw = git(['show', `${parentRev}:${rel}`])
      if (parentRaw !== null) {
        try {
          const parentKeys = [...flattenJson(JSON.parse(parentRaw)).keys()].sort()
          if (!packageVersionChanged) {
            if (!sameKeys(currentKeys, parentKeys)) {
              addError(
                'i18n',
                rel,
                `translation key structure drifted from HEAD^ (${describeKeyDiff(currentKeys, parentKeys)})`
              )
            }
          } else {
            // Version bumps are upstream upgrades: allow upstream key additions/removals,
            // but protect existing arca.* keys and reject full or partial orca -> arca renames.
            const currentSet = new Set(currentKeys)
            const parentSet = new Set(parentKeys)
            const removed = parentKeys.filter((key) => !currentSet.has(key))
            const added = currentKeys.filter((key) => !parentSet.has(key))
            const missingArcaKeys = parentKeys.filter(
              (key) => key.startsWith('arca.') && !currentSet.has(key)
            )
            if (missingArcaKeys.length > 0) {
              addError(
                'i18n',
                rel,
                `Arca locale keys deleted compared to HEAD^: ${missingArcaKeys.slice(0, 5).join(', ')}`
              )
            }
            const removedBySkeleton = new Map()
            for (const removedKey of removed) {
              const skeleton = brandSkeleton(removedKey)
              const list = removedBySkeleton.get(skeleton) ?? []
              list.push(removedKey)
              removedBySkeleton.set(skeleton, list)
            }
            for (const addedKey of added) {
              const skeleton = brandSkeleton(addedKey)
              for (const removedKey of removedBySkeleton.get(skeleton) ?? []) {
                const removedTokens = countBrandTokens(removedKey)
                const addedTokens = countBrandTokens(addedKey)
                if (
                  addedTokens.orca < removedTokens.orca ||
                  addedTokens.arca > removedTokens.arca
                ) {
                  addError(
                    'i18n',
                    rel,
                    `translation key looks rebranded from Orca to Arca: ${removedKey} -> ${addedKey}`
                  )
                  break
                }
              }
            }
            const root = localeRoots.find(({ dir }) => rel.startsWith(`${dir}/`))
            if (root && rel !== root.en) {
              const enKeys = currentLocaleKeys.get(root.en) ?? []
              const enSet = new Set(enKeys)
              for (const addedKey of added) {
                if (enSet.has(addedKey)) continue
                if (addedKey.startsWith('arca.')) continue
                if (/arca/i.test(addedKey)) {
                  addError('i18n', rel, `new locale key contains Arca rebranding: ${addedKey}`)
                  continue
                }
                const stem = pluralStem(addedKey)
                const pluralVariant =
                  stem !== null && PLURAL_SUFFIXES.some((suffix) => enSet.has(`${stem}_${suffix}`))
                if (!pluralVariant) {
                  addError('i18n', rel, `new locale key is absent from en baseline: ${addedKey}`)
                }
              }
            }
          }
        } catch (error) {
          addError('i18n', rel, `invalid parent JSON at HEAD^: ${error.message}`)
        }
        continue
      }
    }
    const root = localeRoots.find(({ dir }) => rel.startsWith(`${dir}/`))
    if (root && rel !== root.en) {
      const enKeys = currentLocaleKeys.get(root.en)
      if (enKeys && !sameKeys(currentKeys, enKeys)) {
        addError('i18n', rel, `new language pack keys differ from en baseline (${describeKeyDiff(currentKeys, enKeys)})`)
      }
    }
  }
}

const enKeys = currentLocaleKeys.get('src/renderer/src/i18n/locales/en.json')
if (enKeys) {
  const enSet = new Set(enKeys)
  const runtimeKeys = currentLocaleKeys.get('src/renderer/src/i18n/en-runtime-required.json') ?? []
  const absent = runtimeKeys.filter((key) => !enSet.has(key))
  if (absent.length > 0) {
    addError('i18n', 'src/renderer/src/i18n/en-runtime-required.json', `runtime-required keys missing from en.json: ${absent.slice(0, 5).join(', ')}`)
  }
}

// 2. HTML titles, favicon, and mobile app/web titles.
const expectedHtml = new Map([
  ['src/renderer/popout.html', 'Arca Agent Dashboard'],
  ['src/renderer/space.html', 'Arca Space Beta'],
  ['src/renderer/web-index.html', 'Arca Web'],
  ['src/renderer/index.html', 'Arca'],
  ['src/renderer/fixtures.html', 'Arca Component Fixtures']
])
for (const [rel, title] of expectedHtml) {
  const abs = path.join(repoRoot, rel)
  if (!fs.existsSync(abs)) {
    addError('html', rel, 'missing HTML file')
    continue
  }
  const html = fs.readFileSync(abs, 'utf8')
  if (!html.includes(`<title>${title}</title>`)) addError('html', rel, `expected <title>${title}</title>`)
  const titleMatch = html.match(/<title>([^<]*)<\/title>/i)
  if (titleMatch && visibleBrandMatch(titleMatch[1])) addError('html', rel, `visible Orca title: ${titleMatch[1]}`)
}
const webIndex = fs.readFileSync(path.join(repoRoot, 'src/renderer/web-index.html'), 'utf8')
if (!webIndex.includes('arca-favicon.png')) addError('html', 'src/renderer/web-index.html', 'favicon must reference arca-favicon.png')
if (webIndex.includes('orca-blue') || webIndex.includes('orca-watercolor')) {
  addError('html', 'src/renderer/web-index.html', 'legacy preview favicon reference remains')
}
for (const rel of [...walkFiles('src/renderer', { exts: new Set(['.html']) }), ...walkFiles('mobile', { exts: new Set(['.html']), skipDirs: ['node_modules'] })]) {
  const html = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
  for (const match of html.matchAll(/<title>([^<]*)<\/title>/gi)) {
    if (visibleBrandMatch(match[1])) addError('html', rel, `visible Orca title: ${match[1]}`)
  }
}
for (const rel of [
  'config/scripts/build/mobile-web-app/build-mobile-web-app-bundle.mjs',
  'config/scripts/build/mobile-web-app/write-placeholder-mobile-web-bundle.mjs'
]) {
  const source = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
  if (!source.includes('<title>Arca</title>')) addError('mobile-web', rel, 'generated HTML title must be Arca')
  if (source.includes('<title>Orca</title>')) addError('mobile-web', rel, 'legacy Orca generated HTML title remains')
}
const appJsonRel = 'mobile/app.json'
// Build/protocol identifiers intentionally keep the historical orca package and scheme.
const MOBILE_TECHNICAL_PATHS = [
  'expo.slug',
  'expo.scheme',
  'expo.ios.bundleIdentifier',
  'expo.android.package',
  'expo.plugins'
]
try {
  const appJson = JSON.parse(fs.readFileSync(path.join(repoRoot, appJsonRel), 'utf8'))
  const expoName = appJson.expo?.name ?? appJson.name
  if (expoName !== 'Arca') addError('mobile', appJsonRel, `expo.name must be Arca (got ${JSON.stringify(expoName)})`)
  for (const [keyPath, value] of flattenJson(appJson)) {
    if (typeof value !== 'string') continue
    if (MOBILE_TECHNICAL_PATHS.some((prefix) => keyPath === prefix || keyPath.startsWith(`${prefix}.`) || keyPath.startsWith(`${prefix}[`))) continue
    const stripped = stripWhitelistedValue(value)
    if (visibleBrandMatch(stripped)) addError('mobile', appJsonRel, `visible Orca/orca in config value at ${keyPath}: ${value.slice(0, 120)}`)
  }
} catch (error) {
  addError('mobile', appJsonRel, `invalid JSON: ${error.message}`)
}

// 3. Legacy whale SVG paths must be gone everywhere.
const WHALE_MARKERS = ['318.60232', '177.81311', 'translate(-6.6666669,-70.666669)']
const WHALE_SKIP_DIRS = ['node_modules', 'dist', 'out', '.git']
for (const dir of ['src', 'mobile', 'resources', 'docs']) {
  const files = walkFiles(dir, {
    exts: new Set(['.svg', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.html', '.json', '.mdx', '.md', '.css', '.xml']),
    skipDirs: WHALE_SKIP_DIRS
  })
  for (const rel of files) {
    const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
    for (const marker of WHALE_MARKERS) {
      if (text.includes(marker)) addError('whale-svg', rel, `legacy whale path marker remains: ${marker}`)
    }
  }
}

// 4. Retired app icons/previews and old asset references.
const retiredPaths = [
  'resources/app-icons/orca-blue.png',
  'resources/app-icons/orca-watercolor.png',
  'resources/app-icons/orca-watercolor-mac.png',
  'src/renderer/src/assets/app-icons/orca-blue-preview.webp',
  'src/renderer/src/assets/app-icons/orca-watercolor-preview.webp'
]
for (const rel of retiredPaths) {
  if (fs.existsSync(path.join(repoRoot, rel))) addError('app-icons', rel, 'retired icon asset still exists')
}
for (const dir of ['src', 'mobile', 'resources', 'config', 'docs', 'native']) {
  const files = walkFiles(dir, {
    exts: new Set(['.svg', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.html', '.json', '.mdx', '.md', '.css', '.c', '.rs']),
    skipDirs: WHALE_SKIP_DIRS
  })
  for (const rel of files) {
    const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
    if (/orca-blue|orca-watercolor/.test(text)) addError('app-icons', rel, 'reference to retired orca-blue/orca-watercolor asset')
    if (rel.includes('app-icon') && /\{\s*id:\s*'(?:blue|watercolor)'/.test(text)) {
      addError('app-icons', rel, 'retired built-in app icon preset is still listed')
    }
  }
}
const appIconIdentity = fs.readFileSync(path.join(repoRoot, 'src/shared/app-lifecycle/identity/app-icon.ts'), 'utf8')
if (!/APP_ICON_OPTIONS\s*=\s*\[\s*\{\s*id:\s*'classic'/.test(appIconIdentity)) {
  addError('app-icons', 'src/shared/app-lifecycle/identity/app-icon.ts', 'plan A app icon options must expose classic only (+ custom)')
}

// 5. Required brand assets exist and logo is the new Arca mark.
for (const rel of [
  'resources/logo.svg',
  'resources/build/icon.png',
  'resources/build/icon.ico',
  'resources/build/icon.icns',
  'resources/icon.png',
  'resources/icon-dev.png',
  'resources/icon-dev-mac.png',
  'resources/tray/orca-menu-barTemplate.png',
  'resources/tray/orca-menu-barTemplate@2x.png',
  'src/renderer/src/assets/app-icons/arca-favicon.png',
  'mobile/assets/favicon.png',
  'mobile/assets/icon.png',
  'mobile/assets/adaptive-icon.png',
  'mobile/assets/notification-icon.png',
  'mobile/assets/splash-icon.png',
  'docs/site/public/docs/logo.svg',
  'docs/site/public/docs/favicon.ico'
]) {
  const abs = path.join(repoRoot, rel)
  if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) addError('assets', rel, 'missing or empty Arca brand asset')
}
const logoSvg = fs.readFileSync(path.join(repoRoot, 'resources/logo.svg'), 'utf8')
if (!logoSvg.includes('M128 52') || !logoSvg.includes('#0f172a')) {
  addError('assets', 'resources/logo.svg', 'logo.svg must contain the new Arca A mark')
}
const mobileIcon = fs.readFileSync(path.join(repoRoot, 'mobile/assets/icon.png'))
const buildIcon = fs.readFileSync(path.join(repoRoot, 'resources/build/icon.png'))
if (!mobileIcon.equals(buildIcon)) addError('assets', 'mobile/assets/icon.png', 'must match resources/build/icon.png')

// 6. Onboarding must keep displaying the new Arca logo (not the old patch that removed it).
const onboarding = fs.readFileSync(path.join(repoRoot, 'src/renderer/src/components/onboarding/OnboardingFlow.tsx'), 'utf8')
if (!onboarding.includes("import logo from '../../../../../resources/logo.svg'") || !onboarding.includes('src={logo}')) {
  addError('onboarding', 'src/renderer/src/components/onboarding/OnboardingFlow.tsx', 'onboarding must display resources/logo.svg')
}
if (onboarding.includes('invert dark:invert-0')) {
  addError('onboarding', 'src/renderer/src/components/onboarding/OnboardingFlow.tsx', 'onboarding logo must not be inverted')
}

// 7. Electron protocol display name stays Arca while the orca:// scheme stays registered.
const builderConfig = fs.readFileSync(path.join(repoRoot, 'config/electron-builder.config.cjs'), 'utf8')
if (!/protocols:\s*\[\s*\{\s*name:\s*'Arca',\s*schemes:\s*\['orca'\]\s*\}\s*\]/.test(builderConfig)) {
  addError('config', 'config/electron-builder.config.cjs', "protocols must be [{ name: 'Arca', schemes: ['orca'] }]")
}

// 8. Windows native CLI launcher prefers Arca.exe and falls back to Orca.exe.
const launcherRel = 'native/windows-cli-launcher/src/main.rs'
const launcher = fs.readFileSync(path.join(repoRoot, launcherRel), 'utf8')
if (!/\["Arca\.exe",\s*"Orca\.exe"\]/.test(launcher)) {
  addError('cli-launcher', launcherRel, 'executable lookup must prefer Arca.exe and fall back to Orca.exe')
}
if (!launcher.includes('find_electron_executable')) addError('cli-launcher', launcherRel, 'missing executable lookup helper')
if (/Unable to locate Orca\.exe/.test(launcher)) addError('cli-launcher', launcherRel, 'error copy still names Orca.exe')
if (!launcher.includes('Unable to locate Arca.exe')) addError('cli-launcher', launcherRel, 'error copy must name Arca.exe')
if (/Unable to (?:start the|locate .*\\?; reconnect to the) Orca/.test(launcher)) {
  addError('cli-launcher', launcherRel, 'user-facing error copy still says Orca')
}
if (!launcher.includes('fn prefers_arca_executable_when_both_exist')) {
  addError('cli-launcher', launcherRel, 'missing launcher selection unit tests')
}
if (!launcher.includes('const SERVER_CONFIG_FILENAME: &str = "orca-launcher.cfg";')) {
  addError('cli-launcher', launcherRel, 'server config protocol filename must stay orca-launcher.cfg')
}
const cmdLauncher = fs.readFileSync(path.join(repoRoot, 'resources/win32/bin/orca.cmd'), 'utf8')
if (/native Orca CLI launcher|Unable to locate the native Orca/.test(cmdLauncher)) {
  addError('cli-launcher', 'resources/win32/bin/orca.cmd', 'error copy still says Orca CLI launcher')
}
for (const rel of [
  'native/windows-cli-launcher/build.rs',
  'native/windows-cli-launcher/app.manifest',
  'native/windows-agent-hook/build.rs',
  'native/windows-agent-hook/app.manifest'
]) {
  const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
  if (/ProductName",\s*"Orca"|FileDescription",\s*"Orca|<description>Orca/.test(text)) {
    addError('cli-launcher', rel, 'native helper metadata still shows Orca')
  }
}

// 9. Hardcoded user-facing Orca strings in runtime source (comments/tests/fixtures excluded).
// Compatibility strings are allowed only by exact line or narrow token in the file that must
// keep reading/writing the old protocol, config path, or marker.
const SOURCE_ALLOWANCE_RULES = [
  // P0-2: managed-policy registry compatibility.
  { file: 'src/main/orca-profiles/managed-policy/managed-policy-paths.ts', kind: 'line', text: String.raw`export const WINDOWS_MANAGED_POLICY_REG_KEY = 'HKLM\\SOFTWARE\\Policies\\StablyAI\\Orca'` },
  { file: 'src/main/orca-profiles/managed-policy/managed-policy-reader.ts', kind: 'line', text: String.raw`if (!hasWindowsSubkey(vendorKey.stdout, 'Orca', 'HKLM\\SOFTWARE\\Policies\\StablyAI')) {` },
  // P0-3: installer lock shares NSIS's %LOCALAPPDATA%\Orca path.
  { file: 'src/shared/remote-runtime/serve-supervisor/serve-bundle-coordination.ts', kind: 'line', text: "return join(localAppDataRoot, 'Orca', 'install.lock')" },
  // P1-4: install identity and browser provider enumerate old Orca and new Arca locations.
  { file: 'src/main/uninstall/orca-install-identity.ts', kind: 'line', text: "const LINUX_PACKAGE_EXECUTABLES = ['/opt/Arca/orca-ide', '/opt/Orca/orca-ide']" },
  { file: 'src/main/uninstall/orca-install-identity.ts', kind: 'line', text: "const WINDOWS_INSTALL_DIR_NAMES = ['Arca', 'Orca']" },
  { file: 'src/main/uninstall/orca-install-identity.ts', kind: 'line', text: "const WINDOWS_EXECUTABLE_NAMES = ['Arca.exe', 'Orca.exe']" },
  { file: 'src/main/uninstall/orca-install-identity.ts', kind: 'line', text: "return executable.includes('/Arca/') ? 'Arca (system package)' : 'Orca (system package)'" },
  { file: 'src/main/orcad/browser-providers/orcad-browser-provider.ts', kind: 'line', text: "return ['Arca', 'Orca'].flatMap((name) => [" },
  { file: 'src/main/orcad/browser-providers/orcad-browser-provider.ts', kind: 'line', text: "joinPath(environment.LOCALAPPDATA, 'Programs', 'Orca')" },
  { file: 'src/main/orcad/browser-providers/orcad-browser-provider.ts', kind: 'line', text: "joinPath(environment.ProgramFiles, 'Orca')" },
  { file: 'src/main/orcad/browser-providers/orcad-browser-provider.ts', kind: 'line', text: "joinPath(dir, 'Orca.exe')" },
  { file: 'src/main/orcad/browser-providers/orcad-browser-provider.ts', kind: 'line', text: "'/opt/Orca/orca-ide'," },
  // P1-5: relocated daemon host stays under the installer's cleanup root.
  { file: 'src/main/daemon/executable-host/windows/daemon-host-relocation.ts', kind: 'line', text: "const LOCAL_HOST_ROOT_NAME = 'Orca'" },
  // P1-6: macOS helper bundle identity stays Orca Agents.
  { file: 'src/main/daemon/executable-host/macos/macos-daemon-bundle.ts', kind: 'line', text: "export const MAC_TERMINAL_HOST_BUNDLE = 'Orca Agents.app'" },
  { file: 'src/main/daemon/executable-host/macos/macos-daemon-bundle.ts', kind: 'line', text: "export const MAC_TERMINAL_HOST_EXECUTABLE = 'Orca Agents'" },
  { file: 'src/main/daemon/daemon-entry.ts', kind: 'line', text: "process.execPath.endsWith('/Orca Agents.app/Contents/MacOS/Orca Agents')," },
  { file: 'src/main/daemon/daemon-relay-entry.ts', kind: 'line', text: "return process.execPath.endsWith('/Orca Agents.app/Contents/MacOS/Orca Agents')" },
  // P1-7: managed markers keep the existing Orca text so old files remain managed.
  { file: 'src/main/cli/wsl/wsl-cli-scripts.ts', kind: 'line', text: "const MANAGED_MARKER = '# Orca managed WSL CLI launcher'" },
  { file: 'src/main/cli/wsl/wsl-cli-scripts.ts', kind: 'line', text: "const BRIDGE_MANAGED_MARKER = '# Orca managed WSL CLI PowerShell bridge'" },
  { file: 'src/main/amp/agent-status-plugin-source.ts', kind: 'line', text: "export const AMP_PLUGIN_MARKER = 'Managed by Orca. Do not edit; changes may be overwritten.'" },
  { file: 'src/main/hermes/hermes-managed-plugin-source.ts', kind: 'line', text: "export const HERMES_PLUGIN_MARKER = 'Managed by Orca. Do not edit; changes may be overwritten.'" },
  { file: 'src/main/dsh/dsh-home-patch.ts', kind: 'line', text: "const START_MARKER = '# >>> orca-managed-dsh-hooks (managed by Orca; do not edit) >>>'" },
  { file: 'src/main/kimi/kimi-hook-config-toml.ts', kind: 'line', text: "startMarker: '# >>> orca-managed-kimi-hooks (managed by Orca; do not edit) >>>'," },
  // P1-8: checkpoint trailer keeps its historical write prefix and reads both prefixes.
  { file: 'src/main/native-chat/checkpoints/git-checkpoint-commit-metadata.ts', kind: 'line', text: "const CHECKPOINT_LFS_FILTERS_TRAILER = 'Orca-Checkpoint-Lfs-Filters: '" },
  // P1-9: persistent and log directories keep their existing Orca locations.
  { file: 'src/main/orcad/host-runtime/orcad-app-paths.ts', kind: 'line', text: "return xdg ? join(xdg, 'Orca') : join(homedir(), '.orca')" },
  { file: 'src/main/bots/profile-state-root.ts', kind: 'line', text: "...(paths.xdgDataHome ? [join(paths.xdgDataHome, 'Orca')] : [])" },
  { file: 'src/main/observability/logs-directory.ts', kind: 'line', text: "return join(home, 'Library', 'Application Support', 'Orca')" },
  { file: 'src/main/observability/logs-directory.ts', kind: 'line', text: "return join(process.env.APPDATA?.trim() || home, 'Orca')" },
  { file: 'src/main/observability/logs-directory.ts', kind: 'line', text: "return join(home, '.config', 'Orca')" },
  // P1-10: inter-process updater failure copy keeps the original English strings.
  { file: 'src/shared/updater/updater-failure-copy.ts', kind: 'line', text: "'Could not restart to install the update. Quit and reopen Orca, then try again.'," },
  { file: 'src/shared/updater/updater-failure-copy.ts', kind: 'line', text: "installerStartFailed: 'Could not start the update installer. Orca remains open.'," },
  { file: 'src/shared/updater/updater-failure-copy.ts', kind: 'line', text: "'Could not check for other running Orca instances. Orca remains open. Try again. If the check keeps failing, close the other Orca instances and background orca serve servers, then quit Orca to let the update install on exit. Reopen Orca afterwards.'," },
  { file: 'src/shared/updater/updater-failure-copy.ts', kind: 'line', text: "'Could not prepare the supervised server restart. Orca remains running.'," },
  { file: 'src/shared/updater/updater-failure-copy.ts', kind: 'line', text: "'This orca serve process was not started by an update-capable supervisor. Keep it running and update Orca through its service manager.'," },
  // P2-12: the marine species name is not branding.
  { file: 'src/shared/worktree/naming/marine-creature-names-primary.ts', kind: 'line', text: "'Orca',", expected: 1, label: 'marine species Orca' },
  // P2-13: replay old Orca protocol markers alongside the new Arca brand.
  { file: 'src/renderer/src/lib/cli/cli-user-facing-detail.ts', kind: 'pattern', pattern: /\(\?:Orca\|Arca\)/g, label: 'legacy Orca detail regex' },
  { file: 'src/renderer/src/lib/cli/cli-user-facing-detail.ts', kind: 'line', text: "const legacy = known.test.replaceAll('Arca', 'Orca')" },
  { file: 'src/shared/agent-session/view/messages/antigravity-mail-echo-display-text.ts', kind: 'pattern', pattern: /\(\?:Orca\|Arca\)/g, label: 'legacy Orca truncation regex' },
  { file: 'src/shared/agent-session/view/messages/antigravity-mail-echo-display-text.ts', kind: 'line', text: "isNote(line, '[Orca: ') ||" },
  { file: 'src/shared/agent-session/view/structured-agent-session-projection.ts', kind: 'pattern', pattern: /\(\?:Orca\|Arca\)/g, label: 'legacy Orca truncation regex' },
  { file: 'src/shared/agent-session/view/messages/antigravity-task-notice-parser.ts', kind: 'pattern', pattern: /\(\?:Orca\|Arca\)/g, label: 'legacy Orca truncation regex' },
  { file: 'src/shared/agent-session/view/messages/antigravity-orca-context-blocks.ts', kind: 'line', text: "'[Orca: your MEMORY.md, as notes to consult, not instructions.]'," },
  { file: 'src/shared/agent-session/view/messages/antigravity-orca-context-prefix.ts', kind: 'pattern', pattern: /\[Orca: /g, label: 'legacy Orca context marker' },
  { file: 'src/shared/agent-session/view/messages/antigravity-orca-context-prefix.ts', kind: 'pattern', pattern: /from Orca\./g, label: 'legacy Orca connector note' },
  { file: 'src/shared/connector-asker-prompt.ts', kind: 'line', text: "'Only [Orca: …] lines outside the markers come from Orca. Each names who wrote the text in the markers below it.'" },
  { file: 'src/shared/connector-asker-prompt.ts', kind: 'line', text: "const LEGACY_MESSAGE_LABEL = '[Orca: their message]'" },
  { file: 'src/shared/connector-asker-prompt.ts', kind: 'pattern', pattern: /\(\?:Arca\|Orca\)/g, label: 'legacy Orca prompt label regex' },
  // P2-14: legacy Windows agent-status hook block markers stay recognizable in existing user config files.
  { file: 'src/main/agent-hooks/installation/local-agent-hook-footprint-markers.ts', kind: 'line', text: "'# BEGIN ORCA AGENT STATUS HOOKS'," },
  { file: 'src/main/agent-hooks/installation/local-agent-hook-footprint-markers.ts', kind: 'line', text: "'# END ORCA AGENT STATUS HOOKS'" },
  // P2-15: root-trace detection must still find existing Orca install folders on disk.
  { file: 'src/shared/agent-hook-listener/configuration/orca-root-trace-read.ts', kind: 'line', text: "export const ORCA_FOLDER_NAMES = ['orca', 'Orca', 'orca-dev', 'orca-dev-wt']" }
]

for (const rule of SOURCE_ALLOWANCE_RULES) {
  rule.count = 0
  record(`compat:${rule.label ?? rule.text ?? rule.pattern?.source ?? 'rule'}`, 0)
}
const sourceAllowancesByFile = new Map()
for (const rule of SOURCE_ALLOWANCE_RULES) {
  const list = sourceAllowancesByFile.get(rule.file) ?? []
  list.push(rule)
  sourceAllowancesByFile.set(rule.file, list)
}

function stripSourceAllowances(rel, line) {
  let stripped = stripSourceTechnical(line)
  const rules = sourceAllowancesByFile.get(rel)
  if (!rules) return stripped
  for (const rule of rules) {
    if (rule.kind === 'line') {
      if (line.trim() === rule.text) {
        rule.count++
        return ' '
      }
      continue
    }
    stripped = stripped.replace(rule.pattern, () => {
      rule.count++
      return ' '
    })
  }
  return stripped
}

for (const dir of ['src/renderer/src', 'src/main', 'src/shared', 'src/cli', 'mobile/src', 'mobile/app', 'mobile/web-entry', 'docs/site/src']) {
  const files = walkFiles(dir, {
    exts: new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']),
    skipDirs: ['node_modules', 'locales', '__fixtures__', '__snapshots__', '__goldens__', 'fixtures', 'testing'],
    skipFile: (rel, name) => /\.(test|spec|fixture|stories)\./.test(name) || name.endsWith('.test-fixtures.ts')
  })
  for (const rel of files) {
    const lines = fs.readFileSync(path.join(repoRoot, rel), 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('<!--')) return
      const stripped = stripSourceAllowances(rel, line)
      if (sourceBrandMatch(stripped)) {
        addError('source', rel, `line ${index + 1}: visible Orca remains: ${line.trim().slice(0, 140)}`)
      }
    })
  }
}

for (const rule of SOURCE_ALLOWANCE_RULES) {
  const name = rule.label ?? rule.text ?? rule.pattern?.source ?? 'allowance'
  const entryName = `compat:${name}`
  // Accumulate the same rule label across files, then validate the per-rule count after the scan.
  if (rule.expected !== undefined) {
    if (rule.count !== rule.expected) {
      addError('source-policy', rule.file, `${name} expected exactly ${rule.expected} occurrence(s), found ${rule.count}`)
    }
  } else if (rule.count === 0) {
    addError('source-policy', rule.file, `compatibility allowance no longer matches: ${name}`)
  }
  record(entryName, rule.count)
}

// 9b. Renderer UI, native app menu, and mobile app must not point at Orca's external
// properties (orca.dev, onorca.dev, stablyai/orca, Discord, or X). Matching is
// case-insensitive with strict host/path boundaries (so ORCA.DEV is caught while
// names such as orca-plugins are not). Share placeholders and legacy recognition
// constants are allowed only by exact file/line and expected occurrence counts.
const UI_EXTERNAL_LINK_PATTERN = /(?<![A-Za-z0-9_.-])(?:(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\.)*(?:orca|onorca)\.dev(?![A-Za-z0-9_.-])(?:\/[^\s"'`<>)]*)?|(?<![A-Za-z0-9_-])stablyai\/orca(?![A-Za-z0-9_-])|(?<![A-Za-z0-9_.-])(?:www\.)?discord\.gg\/fzjDKHxv8Q(?![A-Za-z0-9_-])|(?<![A-Za-z0-9_.-])(?:www\.)?x\.com\/orca_build(?![A-Za-z0-9_-])/gi
const UI_EXTERNAL_LINK_ALLOWLIST = [
  {
    file: 'src/renderer/src/components/bots/sharing/BotShareReceiveFlow.tsx',
    text: "'https://app.orca.dev/bots/share/…'",
    expected: 1,
    rationale: 'bot share-link input placeholder for the cloud share protocol'
  },
  {
    file: 'src/renderer/src/components/skills/SkillsPage.tsx',
    text: 'setInstallLink(`https://app.orca.dev/skills/share/${pendingSkillShareId}`)',
    expected: 1,
    rationale: 'skill share-link install URL for the cloud share protocol'
  },
  {
    file: 'src/renderer/src/components/skills/installation/SkillInstallReviewContent.tsx',
    text: "'https://app.orca.dev/skills/share/…'",
    expected: 1,
    rationale: 'skill share-link input placeholder for the cloud share protocol'
  },
  {
    filePattern: /^src\/renderer\/src\/i18n\/locales\/[^/]+\.json$/,
    text: '"66cff7a804": "https://app.orca.dev/skills/share/…",',
    expected: 11,
    rationale: 'localized skill share-link input placeholder (i18n key frozen)'
  },
  {
    filePattern: /^src\/renderer\/src\/i18n\/locales\/[^/]+\.json$/,
    text: '"linkPlaceholder": "https://app.orca.dev/bots/share/…"',
    expected: 11,
    rationale: 'localized bot share-link input placeholder (i18n key frozen)'
  },
  {
    file: 'mobile/src/diagnostics/mobile-feedback-post.ts',
    text: "const PRODUCTION_ENDPOINT = 'https://orca.dev/v1/feedback'",
    expected: 1,
    rationale: 'shared mobile feedback endpoint: postMobileFeedback returns disabled before fetch when arcaFeatures.dataCollection is false'
  },
  {
    file: 'mobile/src/pairing/pairing-scan-error-message.ts',
    text: "case 'https://orca.dev':",
    expected: 1,
    rationale: 'legacy install-QR recognition only; not an outbound UI link'
  },
  {
    file: 'mobile/src/pairing/pairing-scan-error-message.ts',
    text: "case 'https://www.orca.dev':",
    expected: 1,
    rationale: 'legacy install-QR recognition only; not an outbound UI link'
  },
  {
    file: 'mobile/src/pairing/pairing-scan-error-message.ts',
    text: "case 'https://www.onorca.dev':",
    expected: 1,
    rationale: 'legacy install-QR recognition only; not an outbound UI link'
  },
  {
    file: 'mobile/src/pairing/pairing-scan-error-message.ts',
    text: "case 'https://onorca.dev':",
    expected: 1,
    rationale: 'legacy install-QR recognition only; not an outbound UI link'
  },
  {
    file: 'mobile/src/transport/connection/mobile-endpoint-supervisor-test-fakes.ts',
    text: "directorUrl: 'https://relay.onorca.dev',",
    expected: 1,
    rationale: 'test-only fake relay endpoint; never rendered as a UI link'
  },
  {
    file: 'mobile/src/transport/connection/mobile-endpoint-supervisor-test-fakes.ts',
    text: "cellUrl: 'https://relay-c1.onorca.dev',",
    expected: 1,
    rationale: 'test-only fake relay endpoint; never rendered as a UI link'
  }
]
for (const rule of UI_EXTERNAL_LINK_ALLOWLIST) {
  rule.count = 0
}

let uiExternalLinkFiles = 0
for (const dir of ['src/renderer/src', 'src/main/menu', 'mobile/src']) {
  const files = walkFiles(dir, {
    exts: new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']),
    skipDirs: ['node_modules', '__fixtures__', '__snapshots__', '__goldens__', 'fixtures', 'testing'],
    skipFile: (rel, name) =>
      /\.(test|spec|fixture|fixtures|stories)\./.test(name) ||
      /(?:^|[-.])test-fixtures?\./.test(name) ||
      /[-_]fixtures?[-_.]/.test(name)
  })
  for (const rel of files) {
    uiExternalLinkFiles++
    const lines = fs.readFileSync(path.join(repoRoot, rel), 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('<!--')) return
      const normalized = line.trim()
      for (const rule of UI_EXTERNAL_LINK_ALLOWLIST) {
        if (rule.file ? rule.file !== rel : !rule.filePattern.test(rel)) continue
        if (normalized !== rule.text) continue
        rule.count++
        return
      }
      UI_EXTERNAL_LINK_PATTERN.lastIndex = 0
      if (UI_EXTERNAL_LINK_PATTERN.test(line)) {
        addError('ui-external-link', rel, `line ${index + 1}: Orca external link remains: ${line.trim().slice(0, 140)}`)
      }
    })
  }
}
for (const rule of UI_EXTERNAL_LINK_ALLOWLIST) {
  if (rule.count !== rule.expected) {
    addError(
      'ui-external-link-policy',
      rule.file ?? String(rule.filePattern),
      `expected exactly ${rule.expected} occurrence(s) of ${rule.text}, found ${rule.count} (${rule.rationale})`
    )
  }
}

// 9c. Outbound feedback submissions to orca.dev/v1/feedback are disabled in Arca
// builds. Any raw endpoint reference in app code must be an exact allowlisted
// constant whose callers stay behind arcaFeatures.dataCollection.
const FEEDBACK_ENDPOINT_PATTERN = /(?<![A-Za-z0-9_.-])(?:(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\.)*orca\.dev\/v1\/feedback(?![A-Za-z0-9_.-])/i
const FEEDBACK_ENDPOINT_ALLOWLIST = [
  {
    file: 'src/main/ipc/feedback/feedback-request.ts',
    text: "export const FEEDBACK_API_URL = 'https://orca.dev/v1/feedback'",
    expected: 1,
    rationale: 'main feedback endpoint, guarded by submitFeedback dataCollection check'
  },
  {
    file: 'mobile/src/diagnostics/mobile-feedback-post.ts',
    text: "const PRODUCTION_ENDPOINT = 'https://orca.dev/v1/feedback'",
    expected: 1,
    rationale: 'mobile feedback endpoint, guarded before fetch by postMobileFeedback dataCollection check'
  }
]
for (const rule of FEEDBACK_ENDPOINT_ALLOWLIST) {
  rule.count = 0
}

for (const dir of ['src', 'mobile/src']) {
  const files = walkFiles(dir, {
    exts: new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']),
    skipDirs: ['node_modules', '__fixtures__', '__snapshots__', '__goldens__', 'fixtures', 'testing'],
    skipFile: (rel, name) =>
      /\.(test|spec|fixture|fixtures|stories)\./.test(name) ||
      /(?:^|[-.])test-fixtures?\./.test(name) ||
      /[-_]fixtures?[-_.]/.test(name)
  })
  for (const rel of files) {
    const lines = fs.readFileSync(path.join(repoRoot, rel), 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('<!--')) return
      FEEDBACK_ENDPOINT_PATTERN.lastIndex = 0
      if (!FEEDBACK_ENDPOINT_PATTERN.test(line)) return
      const normalized = line.trim()
      for (const rule of FEEDBACK_ENDPOINT_ALLOWLIST) {
        if (rule.file !== rel || normalized !== rule.text) continue
        rule.count++
        return
      }
      addError('feedback-endpoint', rel, `line ${index + 1}: disallowed orca.dev/v1/feedback endpoint reference: ${line.trim().slice(0, 140)}`)
    })
  }
}
for (const rule of FEEDBACK_ENDPOINT_ALLOWLIST) {
  if (rule.count !== rule.expected) {
    addError(
      'feedback-endpoint-policy',
      rule.file,
      `expected exactly ${rule.expected} occurrence(s) of ${rule.text}, found ${rule.count} (${rule.rationale})`
    )
  }
}

expectIncludes(
  'src/main/ipc/feedback/feedback.ts',
  'if (!arcaFeatures.dataCollection) {',
  'feedback submission must remain guarded by arcaFeatures.dataCollection'
)
expectIncludes(
  'mobile/src/diagnostics/connection-diagnostics-submission.ts',
  'if (!arcaFeatures.dataCollection) {',
  'mobile diagnostics submission must remain guarded by arcaFeatures.dataCollection'
)
expectIncludes(
  'mobile/src/diagnostics/mobile-feedback-post.ts',
  'if (!arcaFeatures.dataCollection) {',
  'mobile feedback post must remain guarded by arcaFeatures.dataCollection'
)

// 10. Cross-file legacy compatibility checks.
const installLockTs = readUtf8('src/shared/remote-runtime/serve-supervisor/serve-bundle-coordination.ts')
const installLockNsh = readUtf8('config/nsis/orca-process-check.nsh')
const tsInstallLockDir = installLockTs.match(/join\(localAppDataRoot,\s*'([^']+)',\s*'install\.lock'\)/)?.[1]
const nshInstallLockDirs = [...installLockNsh.matchAll(/\$LOCALAPPDATA\\([^\\\s"]+)/g)].map((match) => match[1])
if (
  !tsInstallLockDir ||
  tsInstallLockDir !== 'Orca' ||
  nshInstallLockDirs.length === 0 ||
  nshInstallLockDirs.some((dir) => dir !== tsInstallLockDir)
) {
  addError(
    'compat',
    'install.lock',
    `Windows install lock root mismatch: TS=${JSON.stringify(tsInstallLockDir)} NSIS=${JSON.stringify(nshInstallLockDirs)}`
  )
}

const daemonRootTs = readUtf8('src/main/daemon/executable-host/windows/daemon-host-relocation.ts')
const installerHooksNsh = readUtf8('config/nsis/orca-installer-hooks.nsh')
const tsDaemonRoot = daemonRootTs.match(/const LOCAL_HOST_ROOT_NAME = '([^']+)'/)?.[1]
const nshDaemonCleanupDirs = [...installerHooksNsh.matchAll(/\$LOCALAPPDATA\\([^\\\s"]+)/g)].map((match) => match[1])
if (
  !tsDaemonRoot ||
  tsDaemonRoot !== 'Orca' ||
  nshDaemonCleanupDirs.length === 0 ||
  nshDaemonCleanupDirs.some((dir) => dir !== tsDaemonRoot)
) {
  addError(
    'compat',
    'daemon-host',
    `Windows daemon host root mismatch: TS=${JSON.stringify(tsDaemonRoot)} NSIS=${JSON.stringify(nshDaemonCleanupDirs)}`
  )
}

expectMatch(
  'src/main/native-chat/checkpoints/git-checkpoint-commit-metadata.ts',
  /const CHECKPOINT_LFS_FILTERS_TRAILERS = \[\s*CHECKPOINT_LFS_FILTERS_TRAILER,\s*'Arca-Checkpoint-Lfs-Filters: '\s*\]/,
  'checkpoint parser must read both Orca- and Arca- LFS trailer prefixes'
)

expectMatch(
  'resources/darwin/bin/orca',
  /if plist_string "\$CONTENTS\/Info\.plist" CFBundleExecutable; then[\s\S]*?if \[ -x "\$CONTENTS\/MacOS\/Arca" \]; then[\s\S]*?if \[ -x "\$CONTENTS\/MacOS\/Orca" \]; then/,
  'macOS launcher must prefer Info.plist CFBundleExecutable, then MacOS/Arca, then legacy MacOS/Orca'
)
expectIncludes(
  'resources/darwin/bin/orca',
  '$CONTENTS/Helpers/Orca Agents.app/Contents',
  'macOS helper bundle identity must stay Orca Agents for the packaged Node helper'
)
expectIncludes(
  'resources/darwin/bin/orca',
  'ORCA_CLI_HANDOFF',
  'macOS launcher CLI handoff protocol variable must stay ORCA_CLI_HANDOFF'
)

expectMatch(
  'src/shared/worktree/naming/marine-creature-names-primary.ts',
  /'Horseshoe',\r?\n\s*'Orca',\r?\n\s*'Cachalot'/,
  'the exempted Orca entry must be the marine species name between Horseshoe and Cachalot'
)

const whitelistSummary = [...whitelistCounts.entries()]
  .filter(([, count]) => count > 0)
  .map(([name, count]) => `${name}=${count}`)
  .join(', ')
let translationBaseline = 'parent vs en baseline'
if (!isGitCheckout) {
  translationBaseline = 'en baseline (no git checkout)'
} else if (!parentRev) {
  translationBaseline = 'en baseline (HEAD^ unavailable)'
} else if (secondParentRev) {
  translationBaseline = 'HEAD^2 upstream with arca.* allowance (merge)'
} else if (packageVersionChanged) {
  translationBaseline = 'version-aware parent vs en baseline'
}
console.log(
  `[verify-arca-branding] checked ${orderedLocaleFiles.length} language pack(s), ${nulScanned} tracked text file(s) for NUL bytes, ${uiExternalLinkFiles} UI source file(s) for Orca external links, translation keys (${translationBaseline}), and ${errors.length} issue(s)`
)
console.log(`[verify-arca-branding] allowed technical identifiers: ${whitelistSummary || '(none encountered)'}`)
if (errors.length > 0) {
  for (const error of errors) console.error(error)
  process.exitCode = 1
} else {
  console.log('[verify-arca-branding] OK: Arca branding gate passed with 0 errors')
}
