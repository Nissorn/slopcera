import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}public/agent`;
const require = createRequire(`${root}package.json`);

function packageDir(name: string): string {
  let dir = dirname(require.resolve(name));
  while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name) dir = dirname(dir);
  return dir;
}

/** Minifying drops the bundled packages' license notices, so each one is put back at the top of the file after the build. */
function notices(): string {
  const text = (name: string, file: string) => readFileSync(join(packageDir(name), file), 'utf8');
  const pdfjs = text('pdfjs-dist', 'legacy/build/pdf.mjs').match(/\/\*\*\n \* @licstart[\s\S]*?@licend[\s\S]*?\*\//)?.[0];
  if (!pdfjs) throw new Error('pdf.js no longer starts with its license notice. Update scripts/build-agent-tool.ts.');
  const mit = (name: string) => {
    const copyright = text(name, 'LICENSE').match(/^Copyright.*$/m)?.[0];
    if (!copyright) throw new Error(`${name} has no copyright line in its LICENSE.`);
    return `/*! ${name}, MIT License. ${copyright} */`;
  };
  return [pdfjs, mit('zod'), mit('katex')].join('\n');
}

// Standalone users have no clone and no node_modules, so the tool and pdf.js ship as one module that the site serves.
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  resolve: { alias: { '~': `${root}src` } },
  define: { __COURSE_COMMAND__: JSON.stringify('node "$HOME/.slopsera/course.mjs"') },
  ssr: { noExternal: true },
  build: {
    ssr: 'scripts/course.ts',
    outDir,
    emptyOutDir: false,
    target: 'node22',
    minify: true,
    rollupOptions: { output: { entryFileNames: 'course.mjs', format: 'esm', codeSplitting: false } },
  },
});

const file = `${outDir}/course.mjs`;
writeFileSync(file, `${notices()}\n${readFileSync(file, 'utf8')}`);

// The lesson video skill is plain files plus a lockfile, so it ships as an archive without node_modules.
execFileSync('tar', ['-czf', `${outDir}/slopsera-vid.tar.gz`, '--exclude', 'node_modules', '--exclude', '.env', '-C', `${root}skills`, 'slopsera-vid'], {
  env: { ...process.env, COPYFILE_DISABLE: '1' },
});
