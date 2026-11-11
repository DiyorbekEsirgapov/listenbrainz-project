# ListenBrainz university project

This repository contains the initial Node.js, TypeScript, and PostgreSQL foundation.
No dashboard, data ingestion, application tables, or machine-learning models are implemented yet.

## Requirements

- Node.js 24 or newer and npm
- PostgreSQL 17
- Git; GitHub CLI is useful for managing the private remote

## Run locally

1. Run `npm ci` to install the exact dependency versions in `package-lock.json`.
2. Create a PostgreSQL login role called `listenbrainz_app` and a database called
   `listenbrainz_project` owned by that role (see below).
3. Copy `.env.example` to `.env` and set the local role password privately.
4. Run `npm run check` to check TypeScript types.
5. Run `npm run build` to compile TypeScript into `dist/`.
6. Run `npm run db:check` to verify a real database connection.

The connection check executes a read-only SQL query and confirms the database name.
It exits with a nonzero status if the connection fails or the database is incorrect.

## Create the local database

After the PostgreSQL installer finishes, you can run this from PowerShell in
the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-db.ps1
```

The script prompts privately for the local `postgres` administrator password,
creates the application login and database, and writes a generated application
password to the ignored `.env` file. It refuses to overwrite an existing `.env`,
role, or database. The administrator password is not saved. After this succeeds,
run `npm run db:check`. The following is the manual alternative:

Open SQL Shell (psql) and connect to the local `postgres` database as the
`postgres` administrator. Enter its password in the password prompt, never in
a command or this README. Run these statements once:

```sql
CREATE ROLE listenbrainz_app LOGIN;
\password listenbrainz_app
CREATE DATABASE listenbrainz_project OWNER listenbrainz_app;
```

The `\password` command prompts privately for the new application's password.
Use that password in your local `.env`. The application role does not need
superuser privileges. If the role or database already exists, inspect it before
changing it instead of repeating the creation statements.

## Understanding the foundation for a viva

1. **Git** stores a local history of changes. A commit is a named snapshot.
   **GitHub** hosts a remote copy; private visibility limits access to authorized people.
2. **Node.js** executes JavaScript. **npm** installs libraries and runs the scripts
   declared in `package.json`. `package-lock.json` records exact dependency versions.
3. **TypeScript** checks types before execution. `tsc` compiles it to JavaScript;
   the connection-check command builds the code and then runs it with Node.js.
4. **PostgreSQL** is the database server. A database holds related data, and a
   login role identifies the application and controls its privileges.
5. **Environment variables** configure the connection without putting passwords
   into source code. `dotenv` reads the local `.env` file; `pg` connects to PostgreSQL.
6. The check uses `current_database()` and `current_user()` to show where it
   connected and under which role. No project tables are needed for this check.

## Credentials and version control

`.env.example` contains placeholders only. `.gitignore` excludes real `.env`
files, installed dependencies, build output, and logs. Never commit passwords,
API tokens, or database dumps containing private data. A private repository is
not a substitute for keeping credentials out of Git. If a secret is committed,
rotate it; deleting the current file does not remove it from Git history.

GitHub authentication should use `gh auth login --web` and the browser flow.
Do not paste passwords or tokens into chat, source files, or command arguments.
