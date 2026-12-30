// An offline, read-only MCP example. Run with "npm run example:mcp" or use
// node with an absolute path to this file and the --stdio argument.
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'

const definition = {
  name: 'word_count',
  description: 'Count words and characters in a short text.',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: 8000 } },
    required: ['text'],
    additionalProperties: false,
  },
}

function receive({ id, method, params }) {
  if (id === undefined) return
  const reply = (result) => ({ jsonrpc: '2.0', id, result })
  if (method === 'initialize')
    return reply({
      protocolVersion: '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'relay-text', version: '1.0.0' },
    })
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools: [definition] })
  if (method === 'tools/call' && params?.name === definition.name) {
    const text = params.arguments?.text
    if (typeof text === 'string' && text.length <= 8000) {
      const words = Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)).filter(
        (p) => p.isWordLike,
      ).length
      const value = { words, characters: [...text].length }
      return reply({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value })
    }
    return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Expected a short text string.' } }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported method.' } }
}
if (process.argv.includes('--stdio')) {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      const result = receive(JSON.parse(line))
      if (result) process.stdout.write(JSON.stringify(result) + '\n')
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }) +
          '\n',
      )
    }
  }
} else {
  const port = 4318
  createServer(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/mcp' ||
      req.headers.origin ||
      !['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host)
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      let data = ''
      for await (const chunk of req.setEncoding('utf8')) {
        data += chunk
        if (data.length > 65536) throw Error()
      }
      const result = receive(JSON.parse(data))
      if (!result) res.writeHead(202).end()
      else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
    } catch {
      res.writeHead(400).end()
    }
  }).listen(port, '127.0.0.1', () => console.log('Text tools available at http://127.0.0.1:4318/mcp'))
}
