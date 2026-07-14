import { readFile } from 'node:fs/promises';

/**
 * 校验客户端版本号是否一致。
 *
 * 使用场景：
 * - `pnpm check` 自动执行。
 * - Git pre-commit 自动执行，提交前拦截版本漂移。
 * - GitHub Actions 打包时通过 `--print` 读取统一版本号，用于产物命名。
 *
 * 该脚本只读取文件，不修改任何内容。
 */
const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
const tauriConfig = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'));
const cargoToml = await readFile('src-tauri/Cargo.toml', 'utf8');

const cargoVersion = cargoToml.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];

const versions = {
  'package.json': packageJson.version,
  'src-tauri/tauri.conf.json': tauriConfig.version,
  'src-tauri/Cargo.toml': cargoVersion,
};

const uniqueVersions = new Set(Object.values(versions));

if (uniqueVersions.size !== 1) {
  console.error('Version mismatch:');

  for (const [file, version] of Object.entries(versions)) {
    console.error(`- ${file}: ${version ?? 'missing'}`);
  }

  process.exit(1);
}

const [version] = uniqueVersions;

if (process.argv.includes('--print')) {
  console.log(version);
}
