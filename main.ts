// Entrypoint for Last Light Wing. Node runs this file without a build step: it stages the static
// game and screenshots in a resolved output directory, reports the handoff size, and asks the
// vendored make.fun builder to write dossier.json. MAKEFUN_OUTPUT_DIR overrides the default /output.

import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import {
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const DEFAULT_OUTPUT = '/output';
const GAME_DIR = 'game';
const SCREENSHOTS_DIR = 'screenshots';
const DOSSIER_FILE = 'dossier.json';

const CAPS: DossierCaps = {
  text_max_bytes: 163_840,
  screenshots: { max: 4, max_bytes: 262_144 },
  game_max_files: 993,
  game_max_bytes: 50_331_648,
  game_path_max_bytes: 1_000,
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SCREENSHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

type TreeTotals = {
  files: number;
  bytes: number;
};

function numberText(value: number): string {
  return value.toLocaleString('en-US');
}

function countText(files: number, bytes: number): string {
  const fileWord = files === 1 ? 'file' : 'files';
  const byteWord = bytes === 1 ? 'byte' : 'bytes';
  return `${numberText(files)} ${fileWord} (${numberText(bytes)} ${byteWord})`;
}

function measureTree(root: string): TreeTotals {
  const totals: TreeTotals = { files: 0, bytes: 0 };
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop()!;
    let children;
    try {
      children = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      const fullPath = join(current, child.name);
      let info;
      try {
        info = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (info.isDirectory()) pending.push(fullPath);
      else if (info.isFile()) {
        totals.files += 1;
        totals.bytes += info.size;
      }
    }
  }
  return totals;
}

function measureScreenshots(root: string): TreeTotals {
  const totals: TreeTotals = { files: 0, bytes: 0 };
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return totals;
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    try {
      const info = lstatSync(join(root, entry.name));
      if (!info.isFile()) continue;
      totals.files += 1;
      totals.bytes += info.size;
    } catch {
      continue;
    }
  }
  return totals;
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listEntries(path: string, label: string, refusals: string[]) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    refusals.push(`dossier: ${label} cannot be read`);
    return null;
  }
}

function readHeader(path: string): Buffer | null {
  const header = Buffer.alloc(8);
  let handle: number | undefined;
  try {
    handle = openSync(path, 'r');
    readSync(handle, header, 0, header.length, 0);
    return header;
  } catch {
    return null;
  } finally {
    if (handle !== undefined) {
      try {
        closeSync(handle);
      } catch {
        // The header check is already complete; a close error does not change the result.
      }
    }
  }
}

function looksLikeScreenshot(header: Buffer): boolean {
  const isPng = header.equals(PNG_SIGNATURE);
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  return isPng || isJpeg;
}

function collectGameRefusals(outputDir: string, caps: DossierCaps, refusals: string[]): void {
  const gameRoot = join(outputDir, GAME_DIR);
  const maxEntries = caps.game_max_files ?? Infinity;
  const maxBytes = caps.game_max_bytes ?? Infinity;
  const maxPathBytes = caps.game_path_max_bytes ?? GAME_PATH_MAX_BYTES;

  if (!isDirectory(gameRoot)) {
    refusals.push('dossier: game/ is missing or not a directory (it is a directory of static files, its index.html at its root)');
    return;
  }

  let entryCount = 0;
  let fileBytes = 0;
  let indexBytes: number | undefined;
  const files: { path: string; bytes: number }[] = [];
  const directories = new Set<string>();
  const longPaths: string[] = [];
  const branchCounts = new Map<string, number>();
  const pending: string[] = [''];

  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const relativeDir = pending[cursor]!;
    const physicalDir = relativeDir === '' ? gameRoot : join(gameRoot, relativeDir);
    const label = relativeDir === '' ? 'game/' : `game/${relativeDir}/`;

    const entries = listEntries(physicalDir, label, refusals);
    if (entries === null) continue;
    for (const entry of entries) {
      const relativePath = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      const fullPath = join(gameRoot, relativePath);
      const pathBytes = Buffer.byteLength(relativePath, 'utf8');
      if (pathBytes > maxPathBytes) {
        longPaths.push(`dossier cap: game/${relativePath} is a path of ${numberText(pathBytes)} bytes (max ${numberText(maxPathBytes)})`);
      }

      entryCount += 1;
      if (relativeDir !== '') {
        const branch = relativePath.split('/')[0]!;
        branchCounts.set(branch, (branchCounts.get(branch) ?? 0) + 1);
      }

      let info;
      try {
        info = lstatSync(fullPath);
      } catch {
        refusals.push(`dossier: game/${relativePath} cannot be read`);
        continue;
      }

      if (info.isDirectory()) {
        directories.add(relativePath);
        pending.push(relativePath);
      } else if (info.isFile()) {
        files.push({ path: relativePath, bytes: info.size });
        fileBytes += info.size;
        if (relativePath === 'index.html') indexBytes = info.size;
      } else {
        refusals.push(`dossier: game/${relativePath} is a symbolic link or special file (game/ holds plain files and directories only)`);
      }
    }
  }

  refusals.push(...longPaths);

  if (entryCount > maxEntries) {
    const busiest = [...branchCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 3)
      .map(([branch, count]) => `game/${branch}/ (${numberText(count)})`);
    const detail = busiest.length === 0 ? '' : `; the most in ${busiest.join(', ')}`;
    refusals.push(`dossier cap: game/ has ${numberText(entryCount)} files and directories (max ${numberText(maxEntries)})${detail}`);
  }

  if (fileBytes > maxBytes) {
    const biggest = [...files]
      .sort((left, right) => right.bytes - left.bytes)
      .slice(0, 3)
      .map((file) => `game/${file.path} (${numberText(file.bytes)} bytes)`);
    refusals.push(`dossier cap: game/'s files come to ${numberText(fileBytes)} bytes (max ${numberText(maxBytes)}); the largest: ${biggest.join(', ')}`);
  }

  if (directories.has('index.html')) {
    refusals.push('dossier: game/index.html is a directory, not the page');
  } else if (indexBytes === undefined) {
    refusals.push("dossier: game/index.html is missing (the page a browser opens, at game/'s root)");
  } else if (indexBytes > INDEX_HTML_MAX_BYTES) {
    refusals.push(`dossier cap: game/index.html is ${numberText(indexBytes)} bytes (max ${numberText(INDEX_HTML_MAX_BYTES)})`);
  }
}

function collectScreenshotRefusals(outputDir: string, caps: DossierCaps, refusals: string[]): void {
  const shotsRoot = join(outputDir, SCREENSHOTS_DIR);
  const maxImages = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxImageBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);

  if (!isDirectory(shotsRoot)) {
    refusals.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
    return;
  }

  const entries = listEntries(shotsRoot, 'screenshots/', refusals);
  if (entries === null) return;
  const names = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();

  if (names.length === 0) {
    refusals.push('dossier: screenshots/ holds no image (the first by name is the cover)');
  }
  if (names.length > maxImages) {
    refusals.push(`dossier cap: screenshots/ has ${numberText(names.length)} files (max ${numberText(maxImages)}): ${names.join(', ')}`);
  }

  for (const name of names) {
    const filePath = join(shotsRoot, name);
    if (!SCREENSHOT_NAME.test(name)) {
      refusals.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
    }

    let info;
    try {
      info = lstatSync(filePath);
    } catch {
      refusals.push(`dossier: screenshots/${name} cannot be read`);
      continue;
    }
    if (info.size > maxImageBytes) {
      refusals.push(`dossier cap: screenshots/${name} is ${numberText(info.size)} bytes (max ${numberText(maxImageBytes)})`);
    }

    const header = readHeader(filePath);
    if (header === null) {
      refusals.push(`dossier: screenshots/${name} cannot be read`);
    } else if (!looksLikeScreenshot(header)) {
      refusals.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
    }
  }
}

function collectRefusals(outputDir: string, caps: DossierCaps): string[] {
  const refusals: string[] = [];
  collectGameRefusals(outputDir, caps, refusals);
  collectScreenshotRefusals(outputDir, caps, refusals);
  return refusals;
}

function refusalReport(outputDir: string, caps: DossierCaps, failure: DossierError): string {
  let refusals: string[] = [];
  try {
    refusals = collectRefusals(outputDir, caps);
  } catch {
    // A concurrent change can interrupt the scan; buildDossier's own message below is still reported.
  }
  if (refusals.length === 0) {
    return `main.ts: no dossier.json written: ${failure.message}`;
  }
  const reasonCount = refusals.length === 1 ? '1 reason' : `${numberText(refusals.length)} reasons`;
  return [
    `main.ts: no dossier.json written: buildDossier refused this entry (${reasonCount}):`,
    ...refusals.map((reason) => `  ${reason}`),
    `  buildDossier stopped at the first it met: ${failure.message}`,
  ].join('\n');
}

function run(): void {
  const sourceRoot = fileURLToPath(new URL('.', import.meta.url));
  const configuredOutput = process.env.MAKEFUN_OUTPUT_DIR;
  const outputDir = resolve(configuredOutput ?? DEFAULT_OUTPUT);
  const sourceGame = join(sourceRoot, GAME_DIR);
  const sourceScreenshots = join(sourceRoot, SCREENSHOTS_DIR);
  const outputGame = join(outputDir, GAME_DIR);
  const outputScreenshots = join(outputDir, SCREENSHOTS_DIR);
  const dossierPath = join(outputDir, DOSSIER_FILE);

  const origin = configuredOutput === undefined ? 'default' : `MAKEFUN_OUTPUT_DIR=${configuredOutput}`;
  console.log(`main.ts: resolved output directory: ${outputDir} (${origin})`);

  if (!isDirectory(sourceGame)) {
    console.error(`main.ts: source game/ directory is missing at ${sourceGame}`);
    process.exitCode = 1;
    return;
  }

  try {
    mkdirSync(outputDir, { recursive: true });
    cpSync(sourceGame, outputGame, { recursive: true });
    mkdirSync(outputScreenshots, { recursive: true });
    if (existsSync(sourceScreenshots)) {
      cpSync(sourceScreenshots, outputScreenshots, { recursive: true });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`main.ts: staging failed in ${outputDir}: ${detail}`);
    process.exitCode = 1;
    return;
  }

  const gameTotals = measureTree(outputGame);
  const screenshotTotals = measureScreenshots(outputScreenshots);
  const handoffFiles = gameTotals.files + screenshotTotals.files;
  const handoffBytes = gameTotals.bytes + screenshotTotals.bytes;
  console.log(
    `main.ts: handing in ${countText(handoffFiles, handoffBytes)} ` +
      `(game/: ${countText(gameTotals.files, gameTotals.bytes)}; ` +
      `screenshots/: ${countText(screenshotTotals.files, screenshotTotals.bytes)})`,
  );

  try {
    const dossierBytes = buildDossier(outputDir, CAPS);
    writeFileSync(dossierPath, dossierBytes);
    console.log(
      `main.ts: success: ${countText(handoffFiles, handoffBytes)} handed in to ${outputDir}; ` +
        `wrote ${DOSSIER_FILE} (${numberText(dossierBytes.byteLength)} bytes)`,
    );
  } catch (error) {
    if (!(error instanceof DossierError)) throw error;
    console.error(refusalReport(outputDir, CAPS, error));
    process.exitCode = 1;
  }
}

run();