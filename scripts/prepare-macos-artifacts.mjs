import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * 规范化 macOS 打包产物名称。
 *
 * 使用场景：
 * - GitHub Actions 在 Tauri 构建完成后自动执行。
 *
 * Tauri 默认生成的 DMG 名称由 bundler 决定。该脚本会读取统一校验后的版本号和指定 target 的 DMG，
 * 复制到 dist-artifacts，并命名为 `Nocterm-<version>-macos-<arch>.dmg`。
 */
const target = process.argv[2];

const targetArchNames = {
  'aarch64-apple-darwin': 'arm64',
  'x86_64-apple-darwin': 'x64',
};

const archName = targetArchNames[target];

if (!archName) {
  console.error(`Unsupported macOS target: ${target ?? 'missing'}`);
  process.exit(1);
}

const version = await readCheckedVersion();
const bundleDir = path.join('src-tauri', 'target', target, 'release', 'bundle', 'dmg');
const files = await readdir(bundleDir);
const dmgFiles = files.filter((file) => file.endsWith('.dmg'));

if (dmgFiles.length !== 1) {
  console.error(`Expected exactly one DMG in ${bundleDir}, found ${dmgFiles.length}.`);
  process.exit(1);
}

const outputDir = 'dist-artifacts';
const outputFile = `Nocterm-${version}-macos-${archName}.dmg`;

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await copyFile(path.join(bundleDir, dmgFiles[0]), path.join(outputDir, outputFile));

console.log(path.join(outputDir, outputFile));

async function readCheckedVersion() {
  const { stdout } = await execFileAsync('node', ['scripts/check-version.mjs', '--print']);

  return stdout.trim();
}
