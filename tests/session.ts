import assert from 'node:assert/strict'

// Exercise the same sign-in and cookie rotations as the browser in HTTP fixtures.
export const testPassword = 'River! Lantern 18 coffee'
export function client(url: string) {
  let cookie = ''
  async function request(route: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie)
    const response = await fetch(url + route, { ...init, headers })
    const next = response.headers.get('set-cookie')
    if (next) cookie = next.split(';')[0]
    return response
  }
  const post = (route: string, data: object, origin = url) =>
    request(route, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'content-type': 'application/json', 'x-relay': '1', origin },
    })
  return {
    url,
    request,
    post,
    get cookie() {
      return cookie
    },
  }
}

export async function authenticated(url: string, first = true) {
  const relay = client(url)
  const login = await relay.post('/api/auth/login', { password: first ? '123456' : testPassword })
  assert.equal(login.status, 200)
  assert.equal((await login.json()).stage, first ? 'password' : 'ready')
  if (first) {
    const reset = await relay.post('/api/auth/password', { newPassword: testPassword })
    assert.equal(reset.status, 200)
    assert.equal((await reset.json()).stage, 'ready')
  }
  return relay
}
