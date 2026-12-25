// A stand-in for a local model server: it only lists models. For the pictures.
// Usage: node fake-server.mjs [port] [count 0..6]
import { createServer } from 'node:http'

const MODELS = [
  'Qwen4-35B-A3B-IQ4_XS',
  'Qwen3.8-Flash-Next-Q4_K_M',
  'gemma-4-26b-it-Q5_K_M',
  'Devstral-Small-2.2-Q4_K_M',
  'gpt-oss-20b-mxfp4',
  'Mistral-Nemo-12B-Q6_K',
]

const port = Number(process.argv[2] ?? 8000)
const count = Number(process.argv[3] ?? 2)

createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ data: MODELS.slice(0, count).map((id) => ({ id })) }))
}).listen(port, '127.0.0.1')
