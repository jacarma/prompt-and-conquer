import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Change, Repo } from './orders.ts';

const run = promisify(execFile);

/**
 * A bare git repo the bridge can read (in the sandbox, the volume the agent
 * pushes to, mounted read-only). `url` is how the agent sees it.
 */
export function localRepo(gitDir: string, url = gitDir, web?: string): Repo {
  // The volume belongs to the agent's user: git would refuse it as «dubious ownership».
  const git = async (...args: string[]) => (await run('git', ['-c', 'safe.directory=*', `--git-dir=${gitDir}`, ...args], { maxBuffer: 4 * 1024 * 1024 })).stdout;
  return {
    url,
    ...(web ? { webUrl: (base: string | undefined, head: string) => (base ? `${web}/compare/${base}...${head}` : `${web}/commit/${head}`) } : {}),
    async head() {
      try {
        return (await git('rev-parse', '--verify', '--quiet', 'refs/heads/main')).trim() || undefined;
      } catch {
        return undefined;
      }
    },
    async changes(since) {
      try {
        const range = since ? `${since}..refs/heads/main` : 'refs/heads/main';
        return parseLog(await git('log', '--max-count=50', '--numstat', '--format=%x1e%H%x1f%s', range));
      } catch {
        return [];
      }
    },
  };
}

/**
 * The web page of a repo from its clone URL, for GitHub and GitLab:
 * https://github.com/o/r.git → https://github.com/o/r. Others: none.
 */
export function webOf(cloneUrl: string | undefined): string | undefined {
  const m = /^https:\/\/(?:[^@/]+@)?(github\.com|gitlab\.com)\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(cloneUrl ?? '');
  return m ? `https://${m[1]}/${m[2]}` : undefined;
}

/** `git log --numstat --format=%x1e%H%x1f%s` → changes, newest first, with lines added plus removed. */
export function parseLog(out: string): Change[] {
  return out.split('\x1e').filter((b) => b.trim()).map((block) => {
    const [head, ...stats] = block.split('\n');
    const [sha = '', subject = ''] = head!.split('\x1f');
    let lines = 0;
    for (const l of stats) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(l);
      if (m) lines += (m[1] === '-' ? 0 : Number(m[1])) + (m[2] === '-' ? 0 : Number(m[2]));
    }
    return { id: sha.slice(0, 7), message: subject.slice(0, 120), lines };
  });
}
