// Probe stub: a minimal Anthropic-style server. Every reply is the text WIN-OK.
import { createServer } from 'node:http'

const port = Number(process.env.STUB_PORT ?? 18555)
const reply = 'WIN-OK'

createServer((req, res) => {
  let body = ''
  req.on('data', chunk => (body += chunk))
  req.on('end', () => {
    let parsed = {}
    try {
      parsed = JSON.parse(body || '{}')
    } catch {}
    const model = parsed.model ?? 'stub-model'
    console.log(`REQUEST ${req.method} ${req.url} model=${parsed.model ?? '-'} auth=${req.headers.authorization ?? '-'}`)

    // Shows that the prompt argument arrived in one piece.
    for (const { content } of parsed.messages ?? []) {
      const texts = typeof content === 'string' ? [content] : content.map(block => block.text ?? '')
      for (const text of texts) {
        if (text.startsWith('Read ')) console.log(`PROMPT ${text}`)
      }
    }

    const json = value => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
      return json({ data: [{ id: 'stub-model', type: 'model' }], has_more: false })
    }
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
      res.writeHead(404)
      return res.end()
    }
    if (req.url.startsWith('/v1/messages/count_tokens')) return json({ input_tokens: 1 })

    const message = {
      id: 'msg_probe', type: 'message', role: 'assistant', model,
      content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }
    if (!parsed.stream) {
      return json({ ...message, content: [{ type: 'text', text: reply }], stop_reason: 'end_turn' })
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    send('message_start', { message })
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: reply } })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
    send('message_stop', {})
    res.end()
  })
}).listen(port, '127.0.0.1', () => console.log(`stub listening on ${port}`))
