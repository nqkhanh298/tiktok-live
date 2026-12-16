export const liveQueueKey = 've-vui-live-queue-v1'
export const liveQueueLimit = 3000
export const queueActions = {
  avatar: 'Vẽ avatar',
  chibi: 'Vẽ avatar phong cách Chibi',
  comment: 'Vẽ tùy ý theo bình luận',
  combined: 'Vẽ theo bình luận + lồng avatar',
}

export function readLiveQueue(raw: string | null): string[] {
  return (raw ?? '').slice(0, liveQueueLimit).split(/\r?\n/)
    .map(line => line.trim()).filter(Boolean)
}
