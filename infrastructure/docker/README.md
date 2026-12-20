# Local Docker Infrastructure

`docker-compose.yml` in the repository root provisions:

- **PostgreSQL 16** (`flowforge-postgres`) on port `5432` with persistent volume `flowforge_pgdata`
- **Redis 7** (`flowforge-redis`) on port `6379` with AOF enabled and persistent volume `flowforge_redisdata`

Start / stop from repository root:

```bash
docker compose up -d
docker compose ps
docker compose down
```

Note: Do not commit `.env`. Override credentials locally in `.env` based on `.env.example`.
