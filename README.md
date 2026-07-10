# ModelBridge

ModelBridge is a small local HTTP service that gives applications one interface for model access. It can use an existing command-line subscription or an optional API key.

Supported providers:

- `claude-cli`
- `codex-cli`
- `cursor-cli`
- `copilot-cli`
- `claude-api`
- `codex-api`

## Run it

Requires [Bun](https://bun.sh/).

```sh
bun install
cp .env.example .env
bun start
```

The service listens on `127.0.0.1:4141` by default. It reads API keys only from its environment; keys are never accepted in request bodies. Set `MODELBRIDGE_TOKEN` to require `Authorization: Bearer <token>` on model routes.

## HTTP interface

```text
GET  /health
GET  /v1/providers
POST /v1/generate
```

Text request:

```json
{
  "provider": "auto",
  "model": "sonnet",
  "prompt": "Summarize these changes",
  "output": { "type": "text" }
}
```

Structured request:

```json
{
  "provider": "claude-cli",
  "prompt": "Extract the title",
  "output": {
    "type": "json_schema",
    "name": "result",
    "schema": {
      "type": "object",
      "properties": { "title": { "type": "string" } },
      "required": ["title"],
      "additionalProperties": false
    }
  }
}
```

Response:

```json
{
  "provider": "claude-cli",
  "model": "sonnet",
  "text": "{\"title\":\"Example\"}",
  "structured": { "title": "Example" },
  "durationMs": 1234
}
```

`auto` selects the first ready provider in this order: Claude CLI, Codex CLI, Cursor CLI, GitHub Copilot CLI, Claude API, then Codex API.

## Safety and behavior

- Each command-line request runs in a new temporary directory.
- CLI adapters disable write-capable tools and repository instructions.
- Requests are serialized per provider to avoid overlapping subscription sessions.
- Claude CLI, Codex CLI, and both APIs use native schema-constrained output.
- Cursor CLI and Copilot CLI receive a schema instruction and ModelBridge validates the returned JSON before responding.
- ModelBridge does not cache prompts or responses. Calling applications own caching and persistence.

## Development

```sh
bun run check
```
