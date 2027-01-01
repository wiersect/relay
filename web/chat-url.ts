export function chatUrl(url: string, thread?: string) {
  return !thread || thread === 'main'
    ? url
    : url + (url.includes('?') ? '&' : '?') + 'thread=' + encodeURIComponent(thread)
}
