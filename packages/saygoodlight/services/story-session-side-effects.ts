import { CacheManager } from './cache-manager'
import { logger } from '../utils/logger.js'
import { state } from '../runtime/state.js'

export function saveStoryToHistory(storyId: string, pendingParagraphs: string[]): void {
  const title = pendingParagraphs[0]?.substring(0, 15) || '精彩故事'
  const story = {
    storyId,
    title: title + (title.length > 15 ? '...' : ''),
    cover: 'https://images.unsplash.com/photo-1502134249126-9f3755a50d78?w=500',
    paragraphs: [...pendingParagraphs],
    audioUrls: [],
    status: 'generating'
  }
  CacheManager.saveStoryToHistory(story)
}

export function consumeStoryQuota(storyId: string, prompt: string): void {
  const entitlement = state.entitlement
  if (!entitlement) return
  entitlement.consumeQuota(storyId, prompt)
    .then((result: any) => {
      logger.info('StorySession', 'consumeQuota success', { storyId, result })
    })
    .catch((e: Error) => {
      logger.error('StorySession', 'consumeQuota error', e, { storyId })
    })
}
