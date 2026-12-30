# Updating Relay and recovering a workspace

Open **Settings → Software updates** to check releases. The adjacent **Database & backups** panel shows the database schema, configuration version and number of local recovery snapshots.

![Software updates and database controls in Settings](docs/maintenance.png)

## Version 1.3.0

This release adds [Team messages and automatic repair](docs/guide.md#team-messages). Existing conversations remain visible under **All builds**. Older messages have no task links or message types. New encrypted exports include these fields and require 1.3.0 or newer to import. Automatic repair is a local opt-in. It starts off on upgrade and after portable import.

The database schema and configuration version remain at 1. Startup takes a pre-upgrade snapshot. No manual SQL or configuration edits are needed.

## Version 1.2.0

This release adds [worker recovery and task handoffs](docs/guide.md#recover-a-stalled-build). Existing 1.1.x workspaces start with their workers enabled. New checkpoint fields record availability, holds, pending proposals and scheduled retries. The SQLite schema and configuration version remain at 1. No manual SQL or configuration edits are needed.

Before upgrading, finish or stop outstanding work and keep a recovery snapshot. Encrypted exports carry disabled worker settings and follow-up tasks. Use 1.2.0 or newer to import a transfer containing those fields. Review or dismiss any pending Coordinator suggestions first. Suggestions are local to the original workspace and are excluded from transfers. To go back, restore a pre-upgrade copy with the corresponding older application.

## Patch 1.1.1

The database and configuration formats remain at version 1. For a manual upgrade, install the new dependencies with `npm install` before running `npm start`. The in-app installer handles dependencies automatically. Start the new version on an available port so it can take a snapshot before upgrading the workspace.

New snapshot manifests record whether a configuration file was present. For snapshots from 1.1.0, check the configuration against your own copy before recovery. The older manifest cannot indicate whether an optional configuration file was lost. Recovery checks the key against existing encrypted credentials when available. An empty credential store without two-factor authentication provides no encrypted record for that check.

## GitHub updates

1. Enter the public GitHub repository as `owner/repository`. The suggested `wiersect/relay` assumes a repository named `relay`. Edit it if you use a different name. Relay makes no request for this suggestion until you check it.
2. Select **Check for updates**. A successful check saves your preference. Relay checks it again when you open Settings, reusing successful results for up to an hour. A manual check fetches the latest release immediately. Use **View release** to review the release notes. Clear the preference to stop checks.
3. To allow installation from a trusted publisher, add the `updateRepository` field below to the existing object in your private `relay.config.json` and restart with `npm start`. Keep all other fields, including `commands` and `mcpServers`. Only use a repository whose maintainers you trust to run software as your local account.

```json
{
  "configVersion": 1,
  "updateRepository": "wiersect/relay"
}
```

4. For a newer compatible release with a verified asset, finish or stop work, choose **Install on restart**, and confirm with the current password and second factor if enabled. The repository in the JSON file controls installation. A web preference alone only enables checking and opening the release page.
5. After Relay confirms the update is ready, stop it with Ctrl+C, then run `npm start` again from the **original installation directory**. Reload your browser and check the version in Settings.

The checker uses GitHub's [latest release endpoint](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) for a public stable release tagged `vX.Y.Z` or `X.Y.Z`. Drafts, prereleases, private repositories and arbitrary branch downloads are unsupported. GitHub receives the repository name and normal connection metadata. No GitHub token, provider key or project data is sent. A missing public release, private repository, network error or GitHub rate limit can prevent a check.

### What the installer does

Relay rechecks the selected version and GitHub asset digest, downloads only the uploaded `relay.zip`, checks its SHA-256 digest, validates archive paths and package versions, and saves a local snapshot before marking it pending. The digest detects changes to the downloaded bytes. It cannot protect against a malicious publisher or a compromised GitHub account.

The next start uses a separate folder under `RELAY_DATA/updates`. It verifies the staged source, runs [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) with lifecycle scripts disabled, builds the release, and tries startup and migrations on a private database copy without running agents. **The build and the application execute the publisher's code with your account permissions.** Installation requires npm registry access, sufficient disk space and a compatible Node version. A failed preparation clears the pending selection and starts the previous installation. Activation is recorded after the new loopback listener starts. The original checkout, private config, workspace location and previous installation stay in place.

For a manual upgrade, extract the release into a separate folder and run `npm install`. Stop the older process, keep the original workspace intact and start the new copy with the same absolute `RELAY_DATA` and `RELAY_CONFIG` paths. The default directory is `.relay` under the original installation. Run only one process per database. Do not replace a working directory with a release ZIP or move just the SQLite file while the database is open.

### Publishing your own release

From a clean checkout, choose a version newer than the installed one. The package already declares 1.3.0. For future releases, use `npm version <new-version> --no-git-tag-version` before building to update both manifests.

```sh
npm install
npm test
npm run build
npm run release
```

Review and commit the package and lockfile changes. Create a public GitHub release for the corresponding tag `v1.3.0` and upload the resulting **relay.zip** as a release asset. Publish it as the latest stable release. GitHub's auto-generated source archives do not have this asset name. Keep the package name `relay-agent-studio` and both version fields in the lockfile consistent. The packager uses a source allowlist. Review the archive for private files before publication. The updater limits downloads to 32 MiB compressed, 96 MiB expanded and 2,048 entries.

## Database and configuration upgrades

- **No manual SQL is needed.** Relay recognizes the previous unversioned database as schema 0. On startup it checks the checkpoint, verifies SQLite integrity, creates a local snapshot, and applies ordered migrations in a transaction. It records schema 1 in SQLite's [user_version](https://www.sqlite.org/pragma.html#pragma_user_version). Failure inside the transaction rolls back the changes. A later application version also gets a pre-upgrade snapshot, even if the schema number stays the same.
- Older unversioned JSON configuration files load as version 1 in memory. Your file stays unchanged. `agents`, `maxSteps` and `maxCost` seed a new database only. Edit existing agents and limits in Settings. The launcher's CLI registry, local MCP server definitions and trusted update repository are read from disk on restart.
- Unsupported newer versions, invalid files, missing workspace keys and failed safety snapshots block the operation. Keep the error and all original files. Do not lower version numbers manually or generate a substitute key. For a downgrade, use a **separate recovery copy** from before the upgrade with the matching older app.
- When developing the next schema, append a migration to `engine/database.ts`, raise the schema version, add a test against an old database, and migrate the config reader and portable format separately if needed. Test both failure and recovery before publishing.

## Local recovery vs. database transfer

| | Create snapshot | Export database |
| --- | --- | --- |
| Purpose | Restore the same machine or roll back a version | Move workspace data into an existing Relay installation |
| Contents | Consistent SQLite copy, vault key and local config if present | Projects and file history, chat, attachments, tasks, agent profiles, limits, messages, usage, skills and saved HTTP server definitions |
| Credentials | Includes sign-in, 2FA and the key needed to recover saved credentials | Excludes account data, sessions, vault keys, API keys, MCP tokens, local commands, local server definitions and update settings |
| Location | Private `RELAY_DATA/backups/` directory | Password-encrypted `.relay` download |
| Restore | Offline recovery command into a fresh directory | **Import database** with preview and explicit confirmation |

**Create snapshot** works while the app is running. Relay uses SQLite's [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto) to include committed WAL changes, verifies the resulting database, then publishes the snapshot directory. It also makes snapshots before an upgrade, staging an update and replacing workspace data. Snapshots contain sensitive files including the master key and potentially plaintext local configuration. Keep them private, back them up separately on encrypted storage and manage retention yourself. They are never offered as a browser download. Leave enough free space for copies of the database.

### Transfer to another workspace

1. Finish or stop all work. Choose **Export database**, set and confirm a separate backup password of 8–128 characters, and save the encrypted file. Keep that password separately. Lost backup passwords cannot be recovered.
2. Log in to the destination. Choose **Import database**, select your trusted `.relay` file and enter its backup password. The portable format is limited to 128 MiB and uses authenticated AES-256-GCM encryption with a key derived by scrypt. The server reads validated data records and accepts no SQL scripts or raw SQLite uploads.
3. Review the date and counts. The preview expires after five minutes, a session change or a workspace edit. The file remains uncommitted until you confirm **Replace workspace** with the destination password and second factor if enabled.
4. Relay creates a local rollback snapshot and replaces the destination workspace in a transaction. The destination login, 2FA and host configuration stay intact. **Provider keys and saved MCP bearer tokens are cleared.** Re-enter the keys, reconnect token-protected HTTP servers, refresh tools and review permissions. Restored skills and servers start disabled. Pending jobs and approvals are excluded. Failed tasks can be retried explicitly.

Only import files from people you trust. Projects, uploads, instructions, chat and tool results can contain sensitive text or instructions. Verify custom provider names on the destination and resolve naming conflicts with local servers before importing.

### Recover a local snapshot

Stop Relay. Pick the desired timestamped directory from `.relay/backups/`. Use the recovery tool from the same or a newer compatible installation. The destination must be a new directory. For example, in a POSIX shell run the following from the original app directory and select the snapshot you want.

```sh
ls -1 .relay/backups
read -r -p 'Snapshot directory name? ' snapshot
npm run recover -- ".relay/backups/$snapshot" ../relay-recovered
```

This creates a separate copy. The old workspace and the source snapshot remain untouched. Browser sessions are invalidated in the copy. Unfinished tasks become failed, pending messages are stopped and approvals are cleared. Review any restored config, especially local executables and server addresses. Use the app version matching that snapshot, with the new data directory and reviewed configuration. For example, if the snapshot included the config file, run the following.

```sh
RELAY_DATA="$PWD/../relay-recovered" RELAY_CONFIG="$PWD/../relay-recovered/relay.config.json" npm start
```

If there was no configuration, use only `RELAY_DATA` and check the install directory for any default config. Sign in using the credentials that were valid at snapshot time. Rotate restored credentials and regenerate recovery codes if older ones could be exposed or reused. Check project files and agents before deciding which installation to keep.
