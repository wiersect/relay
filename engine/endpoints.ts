import { routerDefault } from './nine-router.ts'

// Named connections are conveniences for the same OpenAI-compatible transport.
// Explicit base URLs on an individual agent always win.
export const compatibleUrls = {
  deepseek: 'https://api.deepseek.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  ollama: 'http://127.0.0.1:11434/v1',
}
export const apiDefaults = {
  '9router': routerDefault,
  openai: 'https://api.openai.com/v1',
  responses: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  local: 'http://127.0.0.1:11434/v1',
  ...compatibleUrls,
}
