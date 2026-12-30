import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateFiles, writeTree, type Files } from './workspace.ts'

type CommandResult = { ok: boolean; output: string }
const unavailable =
  'Sandbox unavailable. Linux with Bubblewrap, user namespaces and util-linux is required.'

/** Only call with a user-approved command. Neither the project nor the host receives shell writes. */
export async function runSandbox(
  files: Files,
  command: string,
  signal: AbortSignal,
): Promise<CommandResult> {
  validateFiles(files)
  if (signal.aborted) return { ok: false, output: 'Command canceled' }
  if (!command.trim() || command.includes('\0') || Buffer.byteLength(command) > 8192) {
    return { ok: false, output: 'Invalid command' }
  }
  if (process.platform !== 'linux') return { ok: false, output: unavailable }
  const source = mkdtempSync(join(tmpdir(), 'relay-source-'))
  try {
    writeTree(source, files)
    // Only system tools, libraries, Node and a read-only copy of this task are mounted.
    // PID isolation + die-with-parent reap descendants on exit, cancellation or timeout.
    const args = [
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      '--unshare-user',
      '--disable-userns',
      '--uid',
      '65534',
      '--gid',
      '65534',
      '--cap-drop',
      'ALL',
      '--clearenv',
      '--setenv',
      'PATH',
      '/usr/local/bin:/usr/bin',
      '--setenv',
      'HOME',
      '/tmp/home',
      '--setenv',
      'LANG',
      'C.UTF-8',
      '--setenv',
      'NODE_OPTIONS',
      '--max-old-space-size=256',
      '--ro-bind',
      '/usr/bin',
      '/usr/bin',
      '--ro-bind',
      '/usr/lib',
      '/usr/lib',
      '--ro-bind-try',
      '/usr/lib64',
      '/usr/lib64',
      '--ro-bind',
      process.execPath,
      '/usr/local/bin/node',
      '--symlink',
      'usr/lib',
      '/lib',
      '--symlink',
      'usr/lib64',
      '/lib64',
      '--symlink',
      'usr/bin',
      '/bin',
      '--proc',
      '/proc',
      '--remount-ro',
      '/proc',
      '--dev',
      '/dev',
      '--remount-ro',
      '/dev',
      '--size',
      '67108864',
      '--tmpfs',
      '/tmp',
      '--ro-bind',
      source,
      '/source',
      '--remount-ro',
      '/',
      '--chdir',
      '/tmp',
      '--',
      '/usr/bin/prlimit',
      '--nproc=128',
      '--as=2147483648',
      '--nofile=256',
      '--fsize=33554432',
      '--cpu=10',
      '--core=0',
      '--',
      '/bin/sh',
      '-ec',
      'mkdir /tmp/home /tmp/work; cp -R /source/. /tmp/work/; cd /tmp/work; exec /bin/sh -c "$1"',
      'relay',
      command,
    ]
    return await new Promise<CommandResult>((resolve) => {
      const child = spawn('/usr/bin/bwrap', args, {
        cwd: '/',
        env: {},
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const chunks: Buffer[] = []
      let remaining = 64 * 1024
      let failure = ''
      const stop = (reason: string) => {
        if (failure) return
        failure = reason
        child.kill('SIGKILL')
      }
      const cancel = () => stop('Command canceled')
      const timer = setTimeout(() => stop('Command timed out after 15 seconds'), 15_000)
      signal.addEventListener('abort', cancel, { once: true })
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (chunk: Buffer) => {
          if (failure) return
          if (remaining > 0) chunks.push(chunk.subarray(0, remaining))
          remaining -= chunk.length
          if (remaining < 0) stop('Command exceeded 64 KiB of output')
        })
      }
      child.on('error', () => {
        failure ||= unavailable
      })
      child.on('close', (code, reason) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        const text = Buffer.concat(chunks).toString().trim()
        if (code !== 0 && /^bwrap:/.test(text)) failure ||= unavailable
        if (code !== 0) failure ||= `Command exited with ${reason ?? code}`
        resolve({ ok: !failure, output: [text, failure].filter(Boolean).join('\n') })
      })
    })
  } finally {
    rmSync(source, { recursive: true, force: true })
  }
}
