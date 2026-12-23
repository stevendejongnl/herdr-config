export type ArtifactCard = {
  slug: string
  title: string
  url: string
  rel: string
  kind: string
  updatedAt: string
  isPinned: boolean
}

export type ArtifactSpace = {
  account: string
  fetchedAt: string
  cards: ArtifactCard[]
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'artifacts-space': {
      spaces: Shaped<Record<string, ArtifactSpace>>
      active: string
      isLoading: boolean
    }
  }
}
