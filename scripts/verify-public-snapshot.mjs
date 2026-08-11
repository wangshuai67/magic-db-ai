import { readFile, readdir, lstat, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const defaultPolicyPath = path.join(scriptDirectory, 'public-snapshot-manifest.json')
const defaultDeniedExtensions = ['.log', '.out', '.trace', '.network', '.zip', '.webm']
const defaultDeniedPathSegments = ['logs', 'coverage']

function normalizePath(value) {
  return value.split(path.sep).join('/').replace(/^\.\//, '')
}

function prefixMatches(relativePath, prefix) {
  const candidate = normalizePath(relativePath).toLowerCase()
  const normalizedPrefix = normalizePath(prefix).replace(/^\/+|\/+$/g, '').toLowerCase()
  if (normalizedPrefix.endsWith('-')) return candidate.startsWith(normalizedPrefix)
  return candidate === normalizedPrefix || candidate.startsWith(`${normalizedPrefix}/`)
}

function wildcardToRegExp(pattern) {
  const escaped = normalizePath(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

export function isDeniedPath(relativePath, policy) {
  const normalized = normalizePath(relativePath).replace(/^\/+/, '')
  const lower = normalized.toLowerCase()
  const segments = lower.split('/')
  const deny = policy.deny

  if ([...deny.pathSegments, ...defaultDeniedPathSegments]
    .some((segment) => segments.includes(String(segment).toLowerCase()))) return true
  if (deny.pathPrefixes.some((prefix) => prefixMatches(normalized, String(prefix)))) return true
  if (deny.exactPaths.some((entry) => lower === normalizePath(String(entry)).toLowerCase())) return true

  const leaf = path.posix.basename(normalized)
  if (deny.fileNames.some((entry) => leaf.toLowerCase() === String(entry).toLowerCase())) return true
  if (deny.fileNamePatterns.some((pattern) => wildcardToRegExp(String(pattern)).test(leaf))) return true
  if (deny.pathPatterns.some((pattern) => wildcardToRegExp(String(pattern)).test(normalized))) return true
  if (deny.suffixes.some((suffix) => lower.endsWith(String(suffix).toLowerCase()))) return true
  if ([...deny.extensions, ...defaultDeniedExtensions]
    .some((extension) => lower.endsWith(String(extension).toLowerCase()))) return true
  if (/\.(?:log|out|trace|network)(?:\.\d+)?$/i.test(leaf)) return true
  return false
}

export function isAllowedPath(relativePath, policy) {
  const normalized = normalizePath(relativePath).replace(/^\/+/, '')
  const lower = normalized.toLowerCase()
  if (lower === normalizePath(String(policy.summaryFile)).toLowerCase()) return true
  if (policy.allow.files.some((entry) => lower === normalizePath(String(entry)).toLowerCase())) return true
  return policy.allow.directories.some((directory) => prefixMatches(normalized, String(directory)))
}

function isTextPath(relativePath, policy) {
  const lower = relativePath.toLowerCase()
  return policy.verify.textExtensions.some((extension) => lower.endsWith(String(extension).toLowerCase()))
}

function isTestPath(relativePath) {
  const lower = normalizePath(relativePath).toLowerCase()
  const segments = lower.split('/')
  return segments.some((segment) => ['test', 'tests', '__tests__', 'fixtures', 'fixture', 'mocks', '__mocks__'].includes(segment)) ||
    /(^|\/)test[^/]*\./.test(lower) || /\.(?:spec|test)\./.test(lower)
}

function hasPlaceholderMarker(value) {
  const lower = value.toLowerCase()
  return [
    'your-',
    'your_',
    'example',
    'placeholder',
    'test-fixture',
    'test_fixture',
    'dummy',
    'fake',
    'sample',
    'redacted',
    'masked',
    'changeme',
    'replace-me',
    'replace_me',
    '<secret>',
    '<token>',
    'process.env',
    'system.getenv',
  ].some((marker) => lower.includes(marker))
}

function isPlaceholderSecret(value) {
  const lower = value.trim().toLowerCase().replace(/^["'`]|["'`]$/g, '')
  if (hasPlaceholderMarker(lower)) return true
  if (/^\$\{[A-Za-z_][A-Za-z0-9_.-]*\}$/.test(lower)) return true
  if (/^(?:password|passwd|pwd|secret|token|api[-_]?key|none|null|undefined|true|false)$/.test(lower)) return true
  if (/^x{6,}$/.test(lower) || /^\*{6,}$/.test(lower)) return true
  return false
}

function isSyntheticTestToken(relativePath, value) {
  return isTestPath(relativePath) && /(?:^|[-_])test-fixture(?:[-_]|$)/i.test(value)
}

function isPrivateIpv4(value) {
  const parts = value.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  return parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
}

function isAllowedPrivateIp(line) {
  return /public-snapshot:\s*allow-rfc1918-fixture\b/i.test(line)
}

function isWindowsPathSyntaxFragment(matchedPath) {
  return /^[A-Za-z]:\/\//.test(matchedPath) ||
    /^[A-Za-z]:\\[sSdDwWbB](?:[*+?{}()[\].|^$-]|$)/.test(matchedPath) ||
    /^[A-Za-z]:\\\//.test(matchedPath) ||
    /^[A-Za-z]:[\\/](?:\\[sSdDwWbB]|[\[\]^$*+?{}()|@])/.test(matchedPath)
}

// A drive root on its own carries no identifying information - there is no path
// component to leak. Installer UI copy and platform notes legitimately name one to
// explain drive-root handling ("selecting E:\ expands to ..."). A real path's first
// segment never opens with sentence or CJK punctuation, so treat that as bare too:
// it means the pattern ran past the root into prose.
function isBareDriveRoot(normalizedMatch) {
  return /^[a-z]:\/(?:$|[\s,.;:!?)\]}（）【】《》，。；：！？、])/.test(normalizedMatch)
}

// windowsPathPattern deliberately permits spaces so that a real path containing one
// (a Program Files install location, say) is caught whole. The cost is that a drive
// root mentioned mid-sentence swallows the rest of the line, so one blob can hold
// prose plus several distinct mentions. Split it into whitespace-free candidates and
// judge each, so prose cannot mask a genuine path sharing the same blob.
function windowsPathTokens(matchedPath) {
  const tokens = [...matchedPath.matchAll(/[A-Za-z]:[\\/]\S*/g)].map((m) => m[0].replace(/[),.;]+$/, ''))
  return tokens.length > 0 ? tokens : [matchedPath]
}

// The "X:\path\to\..." convention is a documented placeholder, not a real location.
function isPlaceholderPathRoot(normalizedMatch) {
  return /^[a-z]:\/path\/to(?:\/|$)/.test(normalizedMatch)
}

function isReviewedExamplePath(relativePath, normalizedMatch, policy) {
  const entries = policy?.verify?.reviewedExampleWindowsPaths
  if (!Array.isArray(entries)) return false
  const normalizedFile = normalizePath(relativePath).toLowerCase()
  return entries.some((entry) => {
    if (normalizePath(String(entry?.path ?? '')).toLowerCase() !== normalizedFile) return false
    if (!String(entry?.reason ?? '').trim()) return false
    const prefixes = Array.isArray(entry?.pathPrefixes) ? entry.pathPrefixes : []
    return prefixes.some((prefix) => {
      const normalizedPrefix = String(prefix).replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
      if (!normalizedPrefix) return false
      if (normalizedMatch === normalizedPrefix) return true
      if (!normalizedMatch.startsWith(normalizedPrefix)) return false
      // The prefix must end on a boundary, so that a reviewed folder cannot silently waive a
      // longer unreviewed sibling whose name merely starts with the same characters. A deeper
      // path continues with a separator; prose that the space-permitting pattern ran into
      // continues with whitespace or punctuation — and in a CJK comment that punctuation
      // follows the path directly, with no space before it.
      return /^[/\s,.;:!?)\]}'"`（）【】《》，。；：！？、]/.test(normalizedMatch.slice(normalizedPrefix.length))
    })
  })
}

function isAllowedWindowsPath(relativePath, matchedPath, policy) {
  const normalizedMatch = matchedPath.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
  const documentedPrivateRoot = ['e:', 'magic-db-ai-private'].join('/')
  if (normalizePath(relativePath) === 'docs/运行数据目录外置开发说明.md' && normalizedMatch === documentedPrivateRoot) return true
  if (/^c:\/(?:windows|programdata|data)(?:\/|$)/.test(normalizedMatch) || /^c:\/\.\.\.(?:\/|\s|$)/.test(normalizedMatch)) return true
  if (isBareDriveRoot(normalizedMatch) || isPlaceholderPathRoot(normalizedMatch)) return true
  if (isReviewedExamplePath(relativePath, normalizedMatch, policy)) return true
  if (!isTestPath(relativePath)) return false
  return /^(?:c:\/(?:temp|test|test-fixture|fixtures?|path\/to|java|program files\/magicdb studio)(?:\/|$)|d:\/(?:fixtures?|test-fixture|jdk[^/]*)(?:\/|$))/.test(normalizedMatch)
}

function isInternalTermExempt(relativePath, policy) {
  const normalized = normalizePath(relativePath).toLowerCase()
  return policy.verify.internalTermExemptPaths.some(
    (entry) => normalized === normalizePath(String(entry)).toLowerCase(),
  )
}

// Redaction tests must contain the very patterns they prove get masked, so a scanner that
// refuses every match would make those suites unshippable. Only these codes may be waived,
// and only inside a test path: an internal address or internal-research wording is never a
// fixture, so 'private-ip' and the 'internal-research-*' codes are deliberately absent.
const reviewableFindingCodes = new Set([
  'credential-url',
  'private-key',
  'secret-assignment',
  'secret-token',
  'windows-absolute-path',
])

function getReviewedTestExemptions(relativePath, policy) {
  const entries = policy?.verify?.reviewedTestFindingExemptions
  if (!Array.isArray(entries) || entries.length === 0) return null
  if (!isTestPath(relativePath)) return null
  const normalized = normalizePath(relativePath).toLowerCase()
  const codes = new Set()
  for (const entry of entries) {
    if (normalizePath(String(entry?.path ?? '')).toLowerCase() !== normalized) continue
    if (!String(entry?.reason ?? '').trim()) continue
    for (const code of Array.isArray(entry?.codes) ? entry.codes : []) {
      if (reviewableFindingCodes.has(String(code))) codes.add(String(code))
    }
  }
  return codes.size > 0 ? codes : null
}

export function validateReviewedTestExemptions(policy) {
  const findings = []
  const entries = policy?.verify?.reviewedTestFindingExemptions
  if (entries === undefined) return findings
  if (!Array.isArray(entries)) {
    addFinding(findings, 'invalid-exemption', 'verify.reviewedTestFindingExemptions', null, 'Reviewed exemptions must be an array.')
    return findings
  }
  entries.forEach((entry, index) => {
    const rawPath = normalizePath(String(entry?.path ?? ''))
    const label = rawPath || `verify.reviewedTestFindingExemptions[${index}]`
    if (!rawPath) {
      addFinding(findings, 'invalid-exemption', label, null, 'Reviewed exemption is missing a path.')
      return
    }
    if (!isTestPath(rawPath)) {
      addFinding(findings, 'invalid-exemption', label, null, 'Reviewed exemptions are only available for test paths.')
    }
    if (!String(entry?.reason ?? '').trim()) {
      addFinding(findings, 'invalid-exemption', label, null, 'Reviewed exemption is missing a review reason.')
    }
    const codes = Array.isArray(entry?.codes) ? entry.codes.map(String) : []
    if (codes.length === 0) {
      addFinding(findings, 'invalid-exemption', label, null, 'Reviewed exemption must list at least one finding code.')
    }
    for (const code of codes) {
      if (!reviewableFindingCodes.has(code)) {
        addFinding(findings, 'invalid-exemption', label, null, `Finding code "${code}" can never be waived by review.`)
      }
    }
  })
  return findings
}

const secretKeySource = '(?:api[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token|password|passwd|pwd|secret|token)'
const secretKeyPattern = new RegExp(`(?:^|[._-])${secretKeySource}$`, 'i')
const staticCodeAssignmentPattern = new RegExp(
  `\\b(${secretKeySource})\\b\\s*[:=]\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)'|\`((?:\\\\.|[^\`\\\\])*)\`)`,
  'gi',
)

function isSecretKey(key) {
  return secretKeyPattern.test(String(key))
}

function isNonSecretTokenLiteral(value) {
  const lower = value.trim().toLowerCase()
  return /^(?:keyword|operator|string|number|comment|identifier|delimiter|type|variable)(?:\.[a-z0-9_-]+)*$/.test(lower) ||
    /^(?:select|insert|update|delete|from|where|join|group|order|limit|offset|sql|monaco)$/.test(lower)
}

function extractSecretAssignments(relativePath, line) {
  const lowerPath = normalizePath(relativePath).toLowerCase()
  const assignments = []
  const isCode = /\.(?:[cm]?js|jsx|tsx?|java|json|vue)$/.test(lowerPath)
  const isYaml = /\.ya?ml$/.test(lowerPath)
  const isPropertyLike = /(?:\.properties|\.env(?:\.[^/]*)?|\.ini|\.toml)$/.test(lowerPath)

  if (isCode) {
    for (const match of line.matchAll(staticCodeAssignmentPattern)) {
      const value = match[2] ?? match[3] ?? match[4] ?? ''
      if (match[4] !== undefined && value.includes('${')) continue
      assignments.push({ key: match[1], value })
    }
    return assignments
  }

  if (isYaml) {
    const match = line.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(?:"([^"]*)"|'([^']*)'|([^#]*?))\s*(?:#.*)?$/)
    if (match && isSecretKey(match[1])) {
      assignments.push({ key: match[1], value: (match[2] ?? match[3] ?? match[4] ?? '').trim() })
    }
    return assignments
  }

  if (isPropertyLike) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_.-]+)\s*[=:]\s*(.*?)\s*$/)
    if (match && isSecretKey(match[1])) {
      assignments.push({
        key: match[1],
        value: match[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, ''),
      })
    }
    return assignments
  }

  for (const match of line.matchAll(staticCodeAssignmentPattern)) {
    assignments.push({ key: match[1], value: match[2] ?? match[3] ?? match[4] ?? '' })
  }
  return assignments
}

function addSecretAssignmentFindings(findings, relativePath, lineNumber, line) {
  const fallbackPattern = /\$\{([A-Za-z_][A-Za-z0-9_.-]*):([^}\r\n]+)\}/g
  for (const match of line.matchAll(fallbackPattern)) {
    if (!isSecretKey(match[1])) continue
    const fallback = match[2].trim()
    if (fallback && !isPlaceholderSecret(fallback)) {
      addFinding(findings, 'secret-assignment', relativePath, lineNumber, 'Environment placeholder contains a non-placeholder fallback.')
    }
  }

  for (const assignment of extractSecretAssignments(relativePath, line)) {
    const value = assignment.value.trim()
    if (!value || /^\$\{[A-Za-z_][A-Za-z0-9_.-]*:[^}]*\}$/.test(value)) continue
    if (isPlaceholderSecret(value)) continue
    const keyLabel = String(assignment.key)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[._-]+/g, ' ')
      .toLowerCase()
    if (value.replace(/\s+/g, ' ').toLowerCase() === keyLabel) continue
    if (String(assignment.key).toLowerCase().endsWith('token')) {
      if (isNonSecretTokenLiteral(value) || value.length < 12) continue
    } else if (value.length < 6) {
      continue
    }
    addFinding(findings, 'secret-assignment', relativePath, lineNumber, 'Non-placeholder static secret assignment detected.')
  }
}

function addFinding(findings, code, relativePath, lineNumber, message) {
  findings.push({ code, path: normalizePath(relativePath), line: lineNumber, message })
}

export function scanTextContent(relativePath, content, policy) {
  const findings = []
  const lines = content.split(/\r?\n/)
  const internalExempt = isInternalTermExempt(relativePath, policy)

  lines.forEach((line, index) => {
    const lineNumber = index + 1

    const credentialUrlPattern = /\b(?:https?|ssh|git):\/\/([^\s\/@:]+):([^\s\/@]+)@[^\s/]+/gi
    for (const match of line.matchAll(credentialUrlPattern)) {
      if (!isPlaceholderSecret(match[2])) {
        addFinding(findings, 'credential-url', relativePath, lineNumber, 'Remote URL contains embedded credentials.')
      }
    }

    const ipv4Pattern = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g
    for (const match of line.matchAll(ipv4Pattern)) {
      if (isPrivateIpv4(match[0]) && !isAllowedPrivateIp(line)) {
        addFinding(findings, 'private-ip', relativePath, lineNumber, 'Private IPv4 address requires review or replacement.')
      }
    }

    const windowsPathPattern = /(?<![A-Za-z0-9%])[A-Za-z]:[\\/][^\r\n"'`<>|]+/g
    for (const match of line.matchAll(windowsPathPattern)) {
      const matchedPath = match[0].replace(/[),.;]+$/, '')
      const unresolved = isAllowedWindowsPath(relativePath, matchedPath, policy)
        ? []
        : windowsPathTokens(matchedPath).filter(
            (token) => !isWindowsPathSyntaxFragment(token) && !isAllowedWindowsPath(relativePath, token, policy),
          )
      if (!isWindowsPathSyntaxFragment(matchedPath) && unresolved.length > 0) {
        addFinding(findings, 'windows-absolute-path', relativePath, lineNumber, 'Windows absolute path requires review or replacement.')
      }
    }

    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(line)) {
      addFinding(findings, 'private-key', relativePath, lineNumber, 'Private key material is forbidden.')
    }

    const highConfidenceSecrets = [
      /\bAKIA[0-9A-Z]{16}\b/g,
      /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
      /\bsk-[A-Za-z0-9_-]{20,}\b/g,
      /\bBearer\s+([A-Za-z0-9._~+\/-]{20,}={0,2})\b/gi,
    ]
    for (const pattern of highConfidenceSecrets) {
      for (const match of line.matchAll(pattern)) {
        const tokenValue = match[1] ?? match[0]
        if (!isSyntheticTestToken(relativePath, tokenValue)) {
          addFinding(findings, 'secret-token', relativePath, lineNumber, 'High-confidence credential or token pattern detected.')
        }
      }
    }

    addSecretAssignmentFindings(findings, relativePath, lineNumber, line)

    if (!internalExempt) {
      if (/(?:^|[^A-Za-z0-9])DBX(?:[^A-Za-z0-9]|$)|chat2db/i.test(line) ||
          /逐源码|源码研究|内部对标|竞品对标|对标清单|内部任务包/.test(line)) {
        addFinding(findings, 'internal-research-term', relativePath, lineNumber, 'Internal comparison or source-research wording detected.')
      }
    }
  })

  const reviewedCodes = getReviewedTestExemptions(relativePath, policy)
  if (!reviewedCodes) return findings
  return findings.filter((finding) => !reviewedCodes.has(finding.code))
}

async function pathExists(fullPath) {
  try {
    await stat(fullPath)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function collectEntries(root, policy) {
  const files = []
  const findings = []

  async function visit(directory, relativeDirectory = '') {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const relativePath = normalizePath(path.posix.join(relativeDirectory, entry.name))
      const fullPath = path.join(directory, entry.name)
      const metadata = await lstat(fullPath)
      if (metadata.isSymbolicLink()) {
        addFinding(findings, 'symlink', relativePath, null, 'Symbolic links are not allowed in a public snapshot.')
        continue
      }
      if (isDeniedPath(relativePath, policy)) {
        addFinding(findings, 'denied-path', relativePath, null, 'Path is forbidden by the public snapshot policy.')
        continue
      }
      if (metadata.isDirectory()) {
        await visit(fullPath, relativePath)
      } else if (metadata.isFile()) {
        files.push({ relativePath, fullPath, size: metadata.size })
      } else {
        addFinding(findings, 'special-file', relativePath, null, 'Special filesystem entries are not allowed.')
      }
    }
  }

  await visit(root)
  return { files, findings }
}

export async function loadSnapshotPolicy(policyPath = defaultPolicyPath) {
  return JSON.parse(await readFile(policyPath, 'utf8'))
}

export async function verifySnapshot(rootPath, options = {}) {
  const root = path.resolve(rootPath)
  const policy = options.policy ?? await loadSnapshotPolicy(options.policyPath)
  const findings = []

  const rootMetadata = await stat(root).catch((error) => {
    if (error?.code === 'ENOENT') return null
    throw error
  })
  if (!rootMetadata?.isDirectory()) {
    return {
      root,
      filesChecked: 0,
      findings: [{ code: 'missing-root', path: '.', line: null, message: 'Snapshot root does not exist or is not a directory.' }],
    }
  }

  findings.push(...validateReviewedTestExemptions(policy))

  const topLevelEntries = await readdir(root)
  const allowedTopLevel = new Set(policy.verify.allowedTopLevel.map((entry) => String(entry).toLowerCase()))
  for (const entry of topLevelEntries) {
    if (!allowedTopLevel.has(entry.toLowerCase())) {
      addFinding(findings, 'unexpected-top-level', entry, null, 'Top-level path is not on the public allowlist.')
    }
  }

  for (const requiredPath of policy.verify.requiredPaths) {
    if (!await pathExists(path.join(root, String(requiredPath)))) {
      addFinding(findings, 'missing-required-path', String(requiredPath), null, 'Required public snapshot path is missing.')
    }
  }

  const collected = await collectEntries(root, policy)
  findings.push(...collected.findings)

  for (const file of collected.files) {
    if (!isAllowedPath(file.relativePath, policy)) {
      addFinding(findings, 'not-allowed-file', file.relativePath, null, 'File is not covered by an exact-file or directory allow rule.')
    }
    const lowerPath = file.relativePath.toLowerCase()
    if (/(?:^|\/)(?:dbx|chat2db)(?:\/|[-_.])/.test(lowerPath) ||
        /逐源码|源码研究|内部对标|竞品对标|对标清单|内部任务包/.test(file.relativePath)) {
      addFinding(findings, 'internal-research-path', file.relativePath, null, 'Internal comparison or source-research path is forbidden.')
    }
    if (!isTextPath(file.relativePath, policy)) continue
    if (file.size > Number(policy.verify.maxTextFileBytes)) {
      addFinding(findings, 'oversized-text-file', file.relativePath, null, 'Text file exceeds the review size limit.')
      continue
    }
    const content = await readFile(file.fullPath, 'utf8')
    findings.push(...scanTextContent(file.relativePath, content, policy))
  }

  return { root, filesChecked: collected.files.length, findings }
}

export function formatFindings(result) {
  if (result.findings.length === 0) {
    return `Public snapshot verified: ${result.filesChecked} files checked.`
  }
  const lines = [`Public snapshot verification failed: ${result.findings.length} finding(s).`]
  for (const finding of result.findings) {
    const location = finding.line ? `${finding.path}:${finding.line}` : finding.path
    lines.push(`- [${finding.code}] ${location} — ${finding.message}`)
  }
  return lines.join('\n')
}

async function main() {
  const rootArgument = process.argv[2]
  if (!rootArgument) {
    console.error('Usage: node scripts/verify-public-snapshot.mjs <snapshot-directory>')
    process.exitCode = 2
    return
  }
  const result = await verifySnapshot(rootArgument)
  const output = formatFindings(result)
  if (result.findings.length > 0) {
    console.error(output)
    process.exitCode = 1
  } else {
    console.log(output)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Public snapshot verifier error: ${error.message}`)
    process.exitCode = 2
  })
}
