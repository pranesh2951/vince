# VINCE — Development Guide

## Prerequisites
- Rust `stable` (`rustup` + MSVC linker + Windows SDK)
- Node.js `>= 20` and `npm`
- Local Ollama (`http://127.0.0.1:11434`)

## Commands
- Rust check/test: `cargo test --workspace`
- Start backend: `cargo run -p vince-core`
- Frontend typecheck: `cd frontend && npm run typecheck`
- Frontend build: `cd frontend && npm run build`
- Frontend dev server: `cd frontend && npm run dev`
