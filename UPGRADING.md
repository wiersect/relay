# Updating Relay and recovering a workspace

Open **Settings → Software updates** to check releases. The adjacent **Database & backups** panel shows the database schema, configuration version and number of local recovery snapshots.

![Software updates and database controls in Settings](docs/maintenance.png)

## Release baseline

Relay v0.1.2 keeps SQLite schema 1 and configuration format 1 from v0.1.0 and v0.1.1. On first startup, Relay takes a local recovery snapshot before recording the new application version. Existing agents keep their providers. You can opt in to [9Router](docs/guide.md#9router) from Settings. Workspaces marked with a higher application version by an experimental build cannot be opened directly. Keep that workspace intact and use a separate data directory for this release. Never edit the database version by hand.

When you upgrade, your current conversation, files, tasks and drafts open as the first chat. **New chat** creates a separate project. Local snapshots include all chats and in-progress jobs. Portable backups include all chats and verified files and omit private task drafts. A portable import replaces every chat in the destination. Use v0.1.2 or newer for multi-chat backups. To return to v0.1.1, recover the snapshot made before the upgrade into a separate directory.

Before updating, finish or stop work and create a recovery snapshot. The [worker recovery controls](docs/guide.md#recover-a-stalled-build) and [team messages](docs/guide.md#team-messages) are included. Automatic repair is a local opt-in. It starts off on a new installation and after a portable import.

## npm installations

Save a snapshot, then stop Relay. For a local installation, run `npm install @wiersect/relay@latest` followed by `npx relay`. For a global install, run `npm install -g @wiersect/relay@latest` followed by `relay`. If using npx directly, run `npx @wiersect/relay@latest`. Return to the same working directory or specify the same `--data` and `--config` paths. The npm CLI supports `relay recover <snapshot directory> <new directory>` for offline recovery.

The in-app GitHub installer is for source installations. npm installations can check release information and use npm for updates.

### Building the npm package

From a checkout that contains the `packaging` directory, run `npm ci`, `npm run pack:npm` and `npm run test:npm`. Install the resulting tarball with `npm install -g ./wiersect-relay-0.1.2.tgz` and run `relay` from your workspace.

The packaging script compiles the server, copies the built browser assets and creates a scoped `@wiersect/relay` tarball. The smoke test installs it in a clean temporary workspace and runs a complete mock build. Only the tarball is intended for npm publication. The checkout manifest stays private to prevent accidental publication under its internal name.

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

The [CI workflow](https://github.com/wiersect/relay/actions/workflows/ci.yml) checks builds, tests and packaging on Node.js 22.18 and 24 for pull requests and pushes to `main`. The [Release workflow](https://github.com/wiersect/relay/actions/workflows/release.yml) repeats these checks on release tags and publishes the tested Node.js 24 archive with its SHA-256 checksum.

For a future release, update both manifests with `npm version <new-version> --no-git-tag-version`, review the changes and merge them into `main`. Once CI passes, check out the exact commit to release. Write the release notes in a Markdown file outside the repository, then tag the commit.

```sh
tag="v$(node -p "require('./package.json').version")"
git tag -a "$tag" -F ../release-notes.md
git push origin "refs/tags/$tag"
```

The tag must match the package version exactly. Its annotation becomes the release notes. The workflow uses the built-in GitHub token. Only the publishing job has write access. The updater expects a release asset named **relay.zip** and the digest provided by GitHub. The packager reads a source allowlist. To inspect the ZIP locally, run `npm ci`, `npm run build`, `npm test` and `npm run release`. The updater limits downloads to 32 MiB compressed, 96 MiB expanded and 2,048 entries.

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
