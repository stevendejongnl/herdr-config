import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ArtifactCard, ArtifactSpace } from '../types'

const PAGE_LIMIT = 100
const MAX_PAGES = 5
const FETCH_INTERVAL_MS = 10 * 60 * 1000
// claude.ai's tools connect a little after session.start: a failed fetch is tried again soon.
const RETRY_MS = 20 * 1000
const MAX_RETRIES = 6

const spaces = atom(
  { plugin: 'artifacts-space', key: 'spaces' } as const,
  {},
  { shape: 'spaces-1' },
)
const active = atom({ plugin: 'artifacts-space', key: 'active' } as const, '')
const isLoading = atom(
  { plugin: 'artifacts-space', key: 'isLoading' } as const,
  false,
)

type RawArtifact = {
  slug?: string
  title?: string
  url?: string
  rel?: string
  kind?: string
  type_title?: string
  updated_at?: string
  accepted_at?: string
  pinned?: boolean
}

type RawPage = {
  artifacts?: RawArtifact[]
  shared_by_other_organizations?: RawArtifact[]
  next_cursor?: string
}

function baseName(path: string): string {
  const parts = path.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || 'default'
}

async function accountName($: EngineInterface): Promise<string> {
  const configDir = await $.env.get('CLAUDE_CONFIG_DIR')
  return configDir ? baseName(configDir) : 'default'
}

async function cacheFolder($: EngineInterface): Promise<string> {
  const home = await $.env.get('HOME')
  return `${home}/.claude/shared/artifacts-space`
}

function kindLabel(raw: RawArtifact): string {
  if (raw.type_title) return raw.type_title
  if (raw.kind) return raw.kind.replace(/, not a Doc$/, '')
  return 'artifact'
}

function toCard(raw: RawArtifact): ArtifactCard {
  return {
    slug: raw.slug ?? '',
    title: raw.title ?? '(untitled)',
    url: raw.url ?? '',
    rel: raw.rel ?? 'mine',
    kind: kindLabel(raw),
    updatedAt: raw.updated_at ?? raw.accepted_at ?? '',
    isPinned: raw.pinned === true,
  }
}

function parsePage(blocks: readonly { type: string; text?: string }[]): RawPage {
  for (const block of blocks) {
    if (block.type !== 'text' || !block.text?.trim().startsWith('{')) continue
    try {
      return JSON.parse(block.text) as RawPage
    } catch {
      continue
    }
  }
  throw new Error('list_artifacts answered no JSON')
}

async function fetchPage($: EngineInterface, cursor?: string): Promise<RawPage> {
  const args: Record<string, unknown> = { paged: true, limit: PAGE_LIMIT }
  if (cursor) args.cursor = cursor
  const result = await $.mcp.call('claude-artifacts', 'list_artifacts', args)
  if (result.isError) throw new Error('list_artifacts failed')
  return parsePage(result.content as { type: string; text?: string }[])
}

async function fetchAllCards($: EngineInterface): Promise<ArtifactCard[]> {
  const raws: RawArtifact[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await fetchPage($, cursor)
    raws.push(...(answer.artifacts ?? []))
    if (page === 0) raws.push(...(answer.shared_by_other_organizations ?? []))
    cursor = answer.next_cursor
    if (!cursor) break
  }
  return raws.filter(raw => raw.url).map(toCard)
}

async function writeOwnSpace($: EngineInterface, space: ArtifactSpace): Promise<void> {
  const folder = await cacheFolder($)
  await $.fs.write(`${folder}/${space.account}.json`, JSON.stringify(space, null, 2))
}

async function readCachedSpaces($: EngineInterface): Promise<Record<string, ArtifactSpace>> {
  const folder = await cacheFolder($)
  if (!(await $.fs.exists(folder))) return {}
  const found: Record<string, ArtifactSpace> = {}
  for (const entry of await $.fs.list(folder)) {
    if (!entry.name.endsWith('.json')) continue
    try {
      const space = JSON.parse(await $.fs.read(`${folder}/${entry.name}`)) as ArtifactSpace
      found[space.account] = space
    } catch {
      continue
    }
  }
  return found
}

async function reloadCache($: EngineInterface): Promise<void> {
  const cached = await readCachedSpaces($)
  await update($, spaces, current => ({ ...current, ...cached }))
  await update($, active, current => current || Object.keys(cached).sort()[0] || '')
}

async function refreshOwnSpace($: EngineInterface): Promise<boolean> {
  const account = await accountName($)
  await update($, isLoading, () => true)
  const previous = (await read($, spaces))[account]
  const space: ArtifactSpace = { account, fetchedAt: new Date().toISOString(), cards: [] }
  try {
    space.cards = await fetchAllCards($)
  } catch (error) {
    space.error = error instanceof Error ? error.message : String(error)
    space.cards = previous?.cards ?? []
  }
  await writeOwnSpace($, space)
  await update($, spaces, current => ({ ...current, [account]: space }))
  await update($, active, current => current || account)
  await update($, isLoading, () => false)
  return !space.error
}

async function refreshWithRetries($: EngineInterface, retriesLeft: number): Promise<void> {
  const isFetched = await refreshOwnSpace($)
  if (isFetched || retriesLeft <= 0) return
  $.clock.after(RETRY_MS, () => void refreshWithRetries($, retriesLeft - 1))
}

// Herdr's artifacts panel shows the lists this mod writes; this mod draws nothing itself.
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void reloadCache($).then(() => refreshWithRetries($, MAX_RETRIES))
    $.clock.every(FETCH_INTERVAL_MS, () => void refreshOwnSpace($))

    return next(e)
  })
}
