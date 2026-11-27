# AGENTS.md

## Workflow
- Read this file, README.md, docs/ROADMAP.md (if present), and relevant code before editing. Inspect `git status --short`; preserve unrelated user changes.
- Work on exactly one approved iteration. Start with a brief plan and acceptance criteria; do not expand scope silently.
- At the end, report changed files, architectural decisions, actual check results, limitations, and manual verification steps. Suggest a Conventional Commit message and stop.
- Never commit, push, create/switch branches, rewrite history, or start the next iteration without explicit user authorization. Approval to commit is not approval to continue. Stage only the approved changes.

## Architecture
- npm workspaces: `apps/client`, `apps/server`, `apps/simulator`, `packages/shared`. Create folders as needed, not as empty scaffolding.
- Client: React, TypeScript, Vite, FSD. Dependencies flow `app → pages → widgets → features → entities → shared`; import other slices through their public API. No unnecessary slices or deprecated `processes` layer.
- Server: NestJS modular monolith; group by domain, keep controllers thin, use DI and explicit module APIs. Separate device logic from MQTT/Zigbee2MQTT and persistence. Introduce abstractions only where a real boundary warrants them.
- Shared package: serializable API contracts and pure utilities only; no NestJS/React/ORM dependencies or database entities. Validate untrusted data at runtime.
- Simulator and real Zigbee2MQTT use the same MQTT contract. The simulator must not be a production dependency. Treat device state reports as authoritative; publishing a command is not confirmation of execution.

## Code and verification
- TypeScript strict; avoid `any`, unsafe casts, non-null assertions and `@ts-ignore`. Prefer simple, explicit types and functions. Do not suppress errors to make checks pass.
- Use existing conventions; no unrelated refactoring, speculative features, or duplicate libraries. Explain significant new dependencies.
- Add focused tests for behavior changes and regressions. Use deterministic fixtures and mock external systems at their boundaries. Run relevant lint, typecheck, tests and build when applicable; report checks not run and why.
- Keep README setup instructions and `.env.example` in sync. Never commit secrets, local databases, generated output, or credentials. Use migrations for schema changes; do not enable automatic schema synchronization in production.

## Runtime and safety
- Target Raspberry Pi 3B+ (ARM64, 1 GB RAM), local-first operation, and bounded resource usage. Build on a development machine/CI; verify actual ARM64 compatibility before deployment.
- Use validated configuration, bounded timeouts and retry/backoff, graceful shutdown, structured logs without secrets. Do not expose unauthenticated MQTT/API to the internet; anonymous MQTT is loopback-only for local development.
- Validate commands against device capabilities, reject unsupported writes, keep command topics non-retained, and distinguish offline, unknown, pending and reported states.
- AI is optional and server-side. It may invoke only authorized, validated application actions; never arbitrary MQTT, shell or database commands. Require explicit confirmation for sensitive actions. Never allow AI failure to block manual control.

## Communication
- Explain decisions and review instructions in Russian; code identifiers and commit messages in English.
- If blocked, state the blocker and stop rather than inventing results. Prefer the smallest working change.
