# VINCE — Model Configuration

## Active Provider: Local Ollama (`http://127.0.0.1:11434`)

Override URL with environment variable `VINCE_OLLAMA_URL`.

## Detected Host Models (Phase 0 Audit)

| Model | Size on Disk | Routing Role |
|---|---|---|
| `qwen3.5:2b` | 2.50 GB | Fast routing, `system.status`, `chat.quick` |
| `qwen3.5:4b` | 3.10 GB | Default balanced reasoning & planning |
| `gemma:latest` | 4.67 GB | Optional manual selection |
| `gemma4:12b` | 7.47 GB | Heavy tasks only when other apps are closed (16 GB RAM host) |

## Inference vs Training Distinction

VINCE performs **inference only** through Ollama. Fine-tuning and training are not configured or invoked.

## Future Approved Providers

Amazon Bedrock and other hosted providers remain **NOT CONNECTED** until credits, IAM scope, privacy boundaries, and explicit owner approval are verified.
