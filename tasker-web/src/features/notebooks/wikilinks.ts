import { notePathKey } from '../../../shared/notePathKey.ts'
import type { Task } from '../tasks/types'
import { fileName, notePath } from './utils.ts'

export type WikilinkResolution =
  | { status: 'resolved'; note: Task; scope: 'vault' | 'global' }
  | { status: 'ambiguous'; candidates: Task[]; scope: 'vault' | 'global' }
  | { status: 'unresolved' }

function cleanWikilinkTarget(raw: string): string {
  const withoutAlias = raw.split('|')[0] ?? ''
  const withoutHeading = withoutAlias.split('#')[0] ?? ''
  return withoutHeading
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
}

function parentFolder(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx > 0 ? normalized.slice(0, idx) : ''
}

function noteStem(note: Task): string {
  return fileName(notePath(note)).replace(/\.md$/i, '').trim().toLowerCase()
}

function stripNonLinkRegions(markdown: string): string {
  return markdown
    .replace(/(^|\n)\s*(```+|~~~+)[^\n]*\n[\s\S]*?(?:\n\s*\2\s*(?=\n|$)|$)/g, '$1')
    .replace(/`+[^`]*`+/g, '')
    .replace(/%%[\s\S]*?%%/g, '')
}

export function extractWikilinks(markdown: string): string[] {
  if (!markdown || !markdown.includes('[[')) return []
  const cleaned = stripNonLinkRegions(markdown)
  const links: string[] = []
  const pattern = /(!)?\[\[([^\]]+)\]\]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(cleaned))) {
    if (match[1] === '!') continue // Skip embeds ![[...]]
    const target = cleanWikilinkTarget(match[2])
    if (target) links.push(target)
  }
  return links
}

function matchByPriority(candidates: Task[], target: string, sourceDir: string): Task[] {
  const withMd = target.toLowerCase().endsWith('.md') ? target : `${target}.md`
  const exactKey = notePathKey(withMd)
  const hasSlash = target.includes('/')

  // 1. Exact path match within candidate set
  const exact = candidates.filter((c) => notePathKey(notePath(c)) === exactKey)
  if (exact.length > 0) return exact

  // 2. Relative to source note's folder (for unqualified links inside nested folders)
  if (!hasSlash && sourceDir) {
    const relKey = notePathKey(`${sourceDir}/${withMd}`)
    const relative = candidates.filter((c) => notePathKey(notePath(c)) === relKey)
    if (relative.length > 0) return relative
  }

  // 3. Nested path suffix match when link includes a folder prefix (e.g. [[Sub/Checklist]])
  if (hasSlash) {
    const suffix = `/${exactKey}`
    const suffixMatches = candidates.filter((c) => notePathKey(notePath(c)).endsWith(suffix))
    if (suffixMatches.length > 0) return suffixMatches
    return []
  }

  // 4. Unqualified filename stem or title match
  const cleanStem = target.replace(/\.md$/i, '').trim().toLowerCase()
  const stemMatches = candidates.filter(
    (c) => noteStem(c) === cleanStem || c.title.trim().toLowerCase() === cleanStem,
  )
  return stemMatches
}

export function resolveWikilink(
  rawTarget: string,
  sourceNote: Task,
  allNotes: Task[],
): WikilinkResolution {
  const target = cleanWikilinkTarget(rawTarget)
  if (!target) return { status: 'unresolved' }

  const vaultNotes = allNotes.filter((c) => c.kind !== 'task')
  const sourceVault = sourceNote.section_id ?? 0
  const sourceDir = parentFolder(notePath(sourceNote))

  const sameVault = vaultNotes.filter((c) => (c.section_id ?? 0) === sourceVault)
  const localMatches = matchByPriority(sameVault, target, sourceDir)
  if (localMatches.length === 1) {
    return { status: 'resolved', note: localMatches[0], scope: 'vault' }
  }
  if (localMatches.length > 1) {
    return { status: 'ambiguous', candidates: localMatches, scope: 'vault' }
  }

  const otherVaults = vaultNotes.filter((c) => (c.section_id ?? 0) !== sourceVault)
  const globalMatches = matchByPriority(otherVaults, target, '')
  if (globalMatches.length === 1) {
    return { status: 'resolved', note: globalMatches[0], scope: 'global' }
  }
  if (globalMatches.length > 1) {
    return { status: 'ambiguous', candidates: globalMatches, scope: 'global' }
  }

  return { status: 'unresolved' }
}

export function noteLinksToTarget(
  sourceNote: Task,
  targetNote: Task,
  allNotes: Task[],
  bodyOverride?: string,
): boolean {
  if (sourceNote.id === targetNote.id) return false
  const body = bodyOverride ?? sourceNote.notes ?? ''
  if (!body || !body.includes('[[')) return false
  const links = extractWikilinks(body)
  for (const link of links) {
    const resolved = resolveWikilink(link, sourceNote, allNotes)
    if (resolved.status === 'resolved' && resolved.note.id === targetNote.id) {
      return true
    }
  }
  return false
}
