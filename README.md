# LE-minecraft-host

A self-hosted Minecraft Paper server stack managed with Docker Compose, featuring a web-based player whitelist registration portal, an admin management panel, a live web RCON console, and PostgreSQL persistence behind a Caddy reverse proxy.

## Features

- **Player Whitelist Portal**: Players enter their Minecraft Java IGN (and optional Discord tag) to automatically get whitelisted via RCON, saved to PostgreSQL, and shown the server connection address with one-click copy.
- **Admin Panel**: Password-protected dashboard to view all registered players, their Discord tags, registration dates, and whitelist/ban status.
- **Player Moderation Modal**: Confirmation-guarded actions to **Kick**, **Ban / Unban** (with optional reason), **Grant / Revoke OP**, or **Remove from Whitelist & Delete** directly from the web UI.
- **Web RCON Client**: Interactive browser terminal for running Minecraft server commands with quick-command buttons (`list`, `whitelist list`) and `ArrowUp` / `ArrowDown` command history.
- **Containerized Stack**: Isolated services on a shared Docker bridge network (`cloud-net`) with persistent volumes for PostgreSQL (`pg-data`) and Minecraft server data (`./mc-data`).

## Architecture

```text
Browser / Players
       │
       ├──► :8080 ──► Caddy (mc-reverse-proxy)
       │                 ├── /        ──► Static Frontend (./frontend/index.html)
       │                 └── /api/*   ──► Node.js / Express API (mc-backend:3000)
       │                                     ├──► PostgreSQL (mc-postgres:5432)
       │                                     └──► RCON (mc-server:25575)
       │
       └──► :25565 ─► PaperMC 1.21.4 (mc-server)
```

### Services

| Service | Image / Build | Container Name | Purpose |
| :--- | :--- | :--- | :--- |
| `proxy` | `caddy:2-alpine` | `mc-reverse-proxy` | Serves the frontend and proxies `/api/*` to the backend |
| `backend` | `./backend` (`node:20-alpine`) | `mc-backend` | Express API, PostgreSQL integration, and RCON client |
| `db` | `postgres:16-alpine` | `mc-postgres` | Stores player registrations and status (`whitelisted` / `banned`) |
| `mc` | `itzg/minecraft-server:latest` | `mc-server` | PaperMC `1.21.4` server with whitelist and RCON enabled |

## Project Structure

```text
.
├── Caddyfile                 # Reverse proxy and static file server config
├── docker-compose.yaml       # Multi-container orchestration
├── backend/
│   ├── Dockerfile            # Node.js 20 Alpine image
│   ├── package.json          # express, pg, rcon-client
│   └── server.js             # REST API, DB initialization, and RCON logic
├── frontend/
│   └── index.html            # Single-page UI (Tailwind CSS) for players & admins
└── mc-data/                  # Persistent Minecraft world, config, logs, and plugins
```

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/)
- *(Optional)* [Tailscale](https://tailscale.com/) if you want to bind ports to a private Tailscale IP and expose the server via MagicDNS (as preconfigured in `docker-compose.yaml`)

## Quick Start

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd LE-minecraft-host
   ```

2. **Review and update configuration in `docker-compose.yaml`**
   Before starting, update the bind IPs, public address, and credentials to match your environment:
   - **Port bindings**: `proxy` (`100.103.34.105:8080:80`) and `mc` (`100.103.34.105:25565:25565`) are bound to a specific Tailscale IP by default. Change `100.103.34.105` to your host/Tailscale IP, or remove the IP prefix (e.g., `"8080:80"`, `"25565:25565"`) to bind on all interfaces.
   - **Passwords & Address**: Update `ADMIN_PASSWORD`, `RCON_PASSWORD`, `POSTGRES_PASSWORD`, `DATABASE_URL`, and `PUBLIC_MC_IP`.

3. **Start the stack**
   ```bash
   docker compose up -d --build
   ```

4. **Wait for initial server boot**
   On first launch, the Minecraft container takes roughly **1–2 minutes** to initialize PaperMC and generate the world. You can monitor progress with:
   ```bash
   docker compose logs -f mc
   ```

5. **Access the web portal**
   Open `http://<your-host-ip>:8080` in your browser:
   - **Player Join** tab: Register a Minecraft Java username (`3–16` characters, alphanumeric and `_`) to get whitelisted and reveal `PUBLIC_MC_IP`.
   - **Admin Panel** tab: Unlock with `ADMIN_PASSWORD` to manage players and run RCON commands.

## Configuration Reference

### Backend (`backend`)

| Variable | Default in `docker-compose.yaml` | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgres://mcadmin:secretpass@db:5432/mchost` | PostgreSQL connection string |
| `PUBLIC_MC_IP` | `mon.tail5ff1ac.ts.net:25565` | Server address shown to players after registration |
| `ADMIN_PASSWORD` | `admin123` | Password required in `x-admin-password` header for admin routes |
| `RCON_HOST` | `mc` | Hostname of the Minecraft container |
| `RCON_PORT` | `25575` | RCON port |
| `RCON_PASSWORD` | `rcon_secret_password` | Must match `mc` service `RCON_PASSWORD` |

### Minecraft (`mc`)

| Variable | Default in `docker-compose.yaml` | Description |
| :--- | :--- | :--- |
| `EULA` | `TRUE` | Accepts the Minecraft EULA |
| `TYPE` | `PAPER` | Server flavor |
| `VERSION` | `1.21.4` | Minecraft version |
| `MEMORY` | `2G` | JVM heap allocation |
| `ENABLE_WHITELIST` | `TRUE` | Enables server whitelist |
| `ENFORCE_WHITELIST` | `TRUE` | Kicks non-whitelisted players on reload |
| `ENABLE_RCON` | `true` | Enables RCON for backend automation |
| `RCON_PORT` | `25575` | RCON listening port |
| `RCON_PASSWORD` | `rcon_secret_password` | RCON password |

## API Endpoints

All admin endpoints require the `x-admin-password` request header matching `ADMIN_PASSWORD`.

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Checks PostgreSQL connection and returns `serverIp` |
| `POST` | `/api/register` | Public | Body: `{ "ign": "Player", "discord": "tag" }`. Validates IGN, runs `whitelist add`, and stores player in PostgreSQL |
| `GET` | `/api/admin/players` | Admin | Lists all registered players ordered by `registered_at DESC` |
| `POST` | `/api/admin/rcon` | Admin | Body: `{ "command": "list" }`. Executes a raw RCON command on the Minecraft server |
| `POST` | `/api/admin/players/:ign/manage` | Admin | Body: `{ "action": "kick\|ban\|unban\|op\|deop\|remove", "reason": "..." }`. Executes moderation actions and syncs DB status |
| `DELETE` | `/api/admin/players/:ign` | Admin | Removes player from whitelist, kicks them, and deletes their DB record |

## Common Operations

```bash
# View logs for all services
docker compose logs -f

# Restart only the backend after code changes
docker compose up -d --build backend

# Stop all services (preserves ./mc-data and pg-data volume)
docker compose down
```

## Security Notes

- Change the default `ADMIN_PASSWORD`, `RCON_PASSWORD`, and `POSTGRES_PASSWORD` values in `docker-compose.yaml` before exposing the service.
- If exposing the web UI over the public internet rather than a private VPN like Tailscale, configure TLS in `Caddyfile` (Caddy automatically provisions HTTPS when given a domain name).
