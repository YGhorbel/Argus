# CLAUDE.md — GFS (Git For database Systems)

This file tells Claude Code everything it needs to work effectively inside this repository.
Read it fully before touching any code, running any command, or making any suggestion.

---

## What this project is

GFS brings Git-style version control to databases (PostgreSQL, MySQL). It is written in Rust,
uses Docker to manage database containers, and exposes all operations via a CLI and an MCP server.

Primary users: AI coding agents (Claude Code, Cursor, Cline, Windsurf) and developers who need
safe, reversible database workflows.

**You are an AI agent working inside this codebase. GFS was built for agents like you.
Use it on yourself — commit before risky changes, branch for experiments, roll back if you break something.**

---

## Dev Commands

### Build

```bash
cargo build                  # debug build
cargo build --release        # release build — binary at target/release/gfs
```

### Run commands during development (without installing)

```bash
cargo run --bin gfs -- init --database-provider postgres --database-version 17
cargo run --bin gfs -- commit -m "message"
cargo run --bin gfs -- log
cargo run --bin gfs -- status
cargo run --bin gfs -- query "SELECT 1"
```

Always use `--` to separate cargo args from gfs args.

### Testing

```bash
cargo test                        # all unit tests (parallel)
cargo test -- --test-threads=1    # sequential — required for E2E tests
cargo test <test_name>            # single test
cargo test -- --nocapture         # show stdout during tests
```

If `cargo-nextest` is installed:
```bash
cargo nextest run     # faster output, clearer failures
cargo nt              # alias
```

If `cargo-llvm-cov` is installed:
```bash
cargo llvm-cov --html --open    # coverage report in browser
cargo cov                       # alias
```

**E2E tests require Docker running.** Always run E2E sequentially (`--test-threads=1`).
Unit tests are safe to run in parallel.

### Installing the binary locally for manual testing

```bash
cargo build --release
sudo cp target/release/gfs /usr/local/bin/gfs
gfs --version
```

---

## Repository Layout

```
gfs/
├── Cargo.toml                          # workspace root
├── crates/
│   ├── domain/                         # core business logic — no external I/O
│   │   ├── src/
│   │   │   ├── ports/                  # abstract traits (interfaces)
│   │   │   │   ├── compute.rs          # container lifecycle
│   │   │   │   ├── storage.rs          # snapshot / clone / mount
│   │   │   │   ├── repository.rs       # git-like VCS operations
│   │   │   │   └── database_provider.rs # DB-specific behavior
│   │   │   ├── usecases/repository/    # orchestration (one file per command)
│   │   │   │   ├── init_repo_usecase.rs
│   │   │   │   ├── commit_repo_usecase.rs
│   │   │   │   ├── checkout_repo_usecase.rs
│   │   │   │   ├── extract_schema_usecase.rs
│   │   │   │   └── ...
│   │   │   └── model/                  # domain types (commit, branch, schema, diff...)
│   ├── adapters/
│   │   ├── compute-docker/             # Docker implementation of Compute port
│   │   │   └── src/containers/
│   │   │       ├── postgresql.rs       # PostgreSQL provider
│   │   │       └── mysql.rs            # MySQL provider
│   │   ├── storage-file/               # portable file-copy COW snapshots
│   │   └── storage-apfs/              # macOS APFS clonefile (zero-copy, fast)
│   └── applications/
│       ├── cli/                        # the `gfs` binary (clap derive)
│       │   ├── src/
│       │   │   ├── lib.rs
│       │   │   └── commands/           # one file per CLI command
│       │   └── tests/                  # E2E tests
│       └── mcp/                        # MCP server (stdio + HTTP)
│           └── src/
│               ├── tools.rs            # MCP tool definitions
│               └── main.rs
```

### Architecture rule: hexagonal / ports-and-adapters

- `domain/` has **zero** external dependencies — no Docker, no filesystem, no HTTP
- `adapters/` implement the domain ports with real I/O
- `applications/` wire adapters → domain → CLI/MCP
- Never add I/O calls directly to `domain/`. Always go through a port trait.

---

## GFS Command Reference — Use These When Working in the Repo

### Initialization
```bash
gfs init --database-provider postgres --database-version 17
gfs init --database-provider mysql --database-version 8.0
```

### Status
```bash
gfs status                   # human-readable
gfs status --output json     # machine-readable — use this in scripts
```

The JSON output includes `compute.connection_string` — the live DB URL with the real dynamic port.
**Always get the connection string from `gfs status --output json`, never hardcode a port.**

### Committing
```bash
gfs commit -m "descriptive message"
```

Commit before and after any significant change. If you are about to run a migration, rename a table,
or make any change you might want to undo — commit first.

### Log
```bash
gfs log                      # recent commits
gfs log -n 20                # last 20
gfs log --full-hash          # 64-char hashes
```

### Checkout (time travel + branching)
```bash
gfs checkout <commit_hash>        # restore DB to that exact state
gfs checkout HEAD~1               # previous commit
gfs checkout HEAD~5               # 5 commits back
gfs checkout -b experiment        # create and switch to new branch
gfs checkout main                 # switch back to main
gfs checkout main~3               # 3 commits before main tip
```

### Querying
```bash
gfs query "SELECT * FROM users"   # execute SQL
gfs query                         # interactive psql/mysql terminal
```

Use `gfs query` for all ad-hoc inspection. Never write one-off scripts that require knowing the port.

### Schema operations
```bash
gfs schema extract
gfs schema show HEAD
gfs schema show HEAD~3
gfs schema diff HEAD~5 HEAD       # what changed in last 5 commits
gfs schema diff <hash_a> <hash_b> --pretty
gfs schema diff <hash_a> <hash_b> --json
```

### Export / Import
```bash
gfs export --output-dir ./dumps --format sql
gfs export --output-dir ./dumps --format custom
gfs import --file ./dumps/export.sql
gfs import --file ./dumps/export.dump
gfs import --file ./data.csv
```

### Container management
```bash
gfs compute start
gfs compute stop
gfs compute status
gfs compute logs
```

### Config
```bash
gfs config user.name "Claude"
gfs config user.email "claude@anthropic.com"
```

### Providers
```bash
gfs providers                     # list all
gfs providers postgres            # details for one
```

---

## MCP Server

GFS exposes all operations as MCP tools. When connected via MCP, you can call GFS operations
directly as tools without shell commands.

```bash
# stdio mode (for Claude Code, Cursor, Cline, Windsurf)
gfs mcp --path /path/to/repo

# HTTP daemon mode
gfs mcp start          # start daemon
gfs mcp status         # check it
gfs mcp stop           # stop it
gfs mcp web --port 8080  # foreground, custom port
```

MCP tool definitions live in `crates/applications/mcp/src/tools.rs`.
When adding a new CLI command, add the corresponding MCP tool there too.

---

## Supported Databases

| Database | Versions | Notes |
|----------|----------|-------|
| PostgreSQL | 13, 14, 15, 16, 17, 18 | Primary — most features |
| MySQL | 8.0, 8.1 | Supported |

Run `gfs providers` to see the live list from the binary.

---

## Revision Notation

All commands that accept a commit reference support Git-style notation:

| Notation | Meaning |
|----------|---------|
| `HEAD` | Current commit |
| `main` | Tip of the main branch |
| `abc123...` | Full 64-char hash |
| `abc1234` | Short hash (resolved automatically) |
| `HEAD~1` | One commit before HEAD |
| `HEAD~N` | N commits before HEAD |
| `main~3` | 3 commits before main tip |

---

## Working Safely as an Agent

You are modifying a codebase that manages databases. Follow these rules:

1. **Commit before risky changes.** Before running migrations, dropping columns, or altering
   any table, run `gfs commit -m "before: <description>"`.

2. **Branch for experiments.** If asked to try something uncertain, create a branch:
   ```bash
   gfs checkout -b experiment/my-idea
   # do the work
   gfs checkout main   # discard if it didn't work
   ```

3. **Never hardcode the DB port.** GFS assigns a random host port. Always get it from:
   ```bash
   gfs status --output json | jq '.compute.connection_string'
   ```

4. **Use `gfs query` for ad-hoc SQL.** Don't write Python/bash scripts just to run a SELECT.

5. **Use `gfs schema diff` to verify changes.** After a migration, run:
   ```bash
   gfs schema diff HEAD~1 HEAD --pretty
   ```
   to confirm exactly what changed.

6. **Roll back if something breaks:**
   ```bash
   gfs checkout HEAD~1
   ```

7. **E2E tests need Docker.** Before running the full test suite, confirm:
   ```bash
   docker ps   # must return without error
   ```

---

## Adding a New Database Provider

1. Create `crates/adapters/compute-docker/src/containers/<name>.rs`
2. Implement the `DatabaseProvider` trait — see `postgresql.rs` as the reference implementation
3. Implement at minimum: `name()`, `definition()`, `default_port()`, `connection_string()`,
   `supported_versions()`, `prepare_for_snapshot()`, `export_spec()`, `import_spec()`
4. Register it in the provider registry
5. Add the corresponding CLI command support in `crates/applications/cli/src/commands/cmd_init.rs`
6. Add an E2E test in `crates/applications/cli/tests/`

---

## Adding a New CLI Command

1. Create `crates/applications/cli/src/commands/cmd_<name>.rs`
2. Define the clap struct and implement the handler
3. Register in `crates/applications/cli/src/lib.rs`
4. Add the corresponding use case in `crates/domain/src/usecases/repository/`
5. Add the MCP tool in `crates/applications/mcp/src/tools.rs`
6. Write a unit test in the domain crate and an E2E test in the CLI crate

---

## Environment Requirements

- **Rust** — latest stable (≥ 1.93)
- **Docker** — must be running for any E2E test or `gfs init`
- **Bash/Zsh** — for the install script
- **curl + tar** — for installation

No database client (psql, mysql) needs to be installed on the host — GFS runs them inside containers.

---

## Do Not

- Do not add direct I/O (filesystem, network, Docker API) to `crates/domain/`
- Do not hardcode database ports anywhere — always use dynamic allocation
- Do not commit `.env` files
- Do not run E2E tests in parallel — they share Docker resources
- Do not bypass the port trait system by calling Docker directly from a use case
- Do not add new dependencies to `domain/` without strong justification — keep it pure

---

## Community & Resources

- Discord: https://discord.gg/SEdZuJbc5V
- YouTube demo: https://youtu.be/WlOkLnoY2h8
- Issues: https://github.com/Guepard-Corp/gfs/issues
- License: MIT