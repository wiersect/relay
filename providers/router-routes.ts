// 9Router 0.6.x consumes the first path segment as the gateway provider,
// but removes a repeated vendor prefix from native NVIDIA NIM catalog IDs.
// Keep the public ID for settings, usage and limits. For an unlisted manual
// ID, only repair the known Nemotron family. Never rewrite combos or nested IDs.
export function routerRequestModel(id: string, owner?: string): string {
  if (!/^nvidia\/[a-z0-9._-]+$/i.test(id)) return id
  const native = owner ? owner.toLowerCase() === 'nvidia' : /^nvidia\/nemotron-/i.test(id)
  return native ? 'nvidia/' + id : id
}
