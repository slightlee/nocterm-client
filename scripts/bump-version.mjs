import { readFile, writeFile } from 'node:fs/promises';

/**
 * 统一升级客户端发布版本号。
 *
 * 使用场景：
 * - 发布前由维护者手动执行，例如 `pnpm version:bump beta`。
 * - 只计算下一个版本但不写入文件时，追加 `--dry-run`。
 * - 从正式版开启下一个版本周期时，可追加 `--patch`、`--minor` 或 `--major`。
 *
 * 脚本会同步更新：
 * - package.json
 * - src-tauri/tauri.conf.json
 * - src-tauri/Cargo.toml
 */
const channels = ['alpha', 'beta', 'rc', 'stable'];
const prereleaseChannels = ['alpha', 'beta', 'rc'];
const versionLevels = ['patch', 'minor', 'major'];
const supportedFlags = ['dry-run', ...versionLevels];
const channel = process.argv[2];
const extraArgs = process.argv.slice(3);
const flags = getFlags(extraArgs);
const versionLevel = getVersionLevel(flags);
const dryRun = process.argv.includes('--dry-run');

assertNoUnexpectedPositionalArgs(extraArgs);

if (!channels.includes(channel)) {
  printUsage();
  process.exit(1);
}

if (channel === 'stable' && versionLevel) {
  console.error('Version level flags are only supported for alpha, beta and rc channels.');
  process.exit(1);
}

const packageJsonPath = 'package.json';
const tauriConfigPath = 'src-tauri/tauri.conf.json';
const cargoTomlPath = 'src-tauri/Cargo.toml';

const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
const tauriConfig = JSON.parse(await readFile(tauriConfigPath, 'utf8'));
const cargoToml = await readFile(cargoTomlPath, 'utf8');
const cargoVersion = cargoToml.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];

const currentVersion = assertSameVersion({
  [packageJsonPath]: packageJson.version,
  [tauriConfigPath]: tauriConfig.version,
  [cargoTomlPath]: cargoVersion,
});
const nextVersion = getNextVersion(currentVersion, channel, versionLevel);

if (dryRun) {
  console.log(`${currentVersion} -> ${nextVersion}`);
  process.exit(0);
}

packageJson.version = nextVersion;
tauriConfig.version = nextVersion;

const nextCargoToml = cargoToml.replace(/^(\s*version\s*=\s*")[^"]+(")/m, `$1${nextVersion}$2`);

if (nextCargoToml === cargoToml) {
  console.error(`Missing version field in ${cargoTomlPath}.`);
  process.exit(1);
}

await writeJson(packageJsonPath, packageJson);
await writeJson(tauriConfigPath, tauriConfig);
await writeFile(cargoTomlPath, nextCargoToml);

console.log(`${currentVersion} -> ${nextVersion}`);

/**
 * 根据目标发布通道计算下一个版本号。
 *
 * 同一通道连续发布时递增预发布序号；切换通道时从 `.1` 开始。
 * 从正式版进入新的预发布通道时，默认进入下一个 patch 版本周期。
 * 显式传入版本级别时，开启新的 patch/minor/major 版本周期。
 */
function getNextVersion(version, targetChannel, targetVersionLevel) {
  const parsed = parseVersion(version);

  if (targetChannel === 'stable') {
    return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  }

  if (targetVersionLevel) {
    const nextBaseVersion = getNextBaseVersion(parsed, targetVersionLevel);

    return `${nextBaseVersion.major}.${nextBaseVersion.minor}.${nextBaseVersion.patch}-${targetChannel}.1`;
  }

  if (parsed.channel) {
    assertNotDowngrade(parsed.channel, targetChannel);
  }

  if (!parsed.channel) {
    return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}-${targetChannel}.1`;
  }

  if (parsed.channel === targetChannel && parsed.prereleaseNumber) {
    return `${parsed.major}.${parsed.minor}.${parsed.patch}-${targetChannel}.${parsed.prereleaseNumber + 1}`;
  }

  return `${parsed.major}.${parsed.minor}.${parsed.patch}-${targetChannel}.1`;
}

function getFlags(args) {
  const flags = args.filter((arg) => arg.startsWith('--')).map((arg) => arg.slice(2));
  const unsupportedFlags = flags.filter((flag) => !supportedFlags.includes(flag));

  if (unsupportedFlags.length > 0) {
    console.error(`Unsupported flag: --${unsupportedFlags[0]}`);
    printUsage();
    process.exit(1);
  }

  return flags;
}

function assertNoUnexpectedPositionalArgs(args) {
  const unexpectedArg = args.find((arg) => !arg.startsWith('--'));

  if (unexpectedArg) {
    console.error(`Unexpected argument: ${unexpectedArg}`);
    printUsage();
    process.exit(1);
  }
}

function getVersionLevel(flags) {
  const matchedLevels = flags.filter((flag) => versionLevels.includes(flag));

  if (matchedLevels.length > 1) {
    console.error('Only one version level flag is allowed.');
    process.exit(1);
  }

  return matchedLevels[0];
}

function getNextBaseVersion(parsed, versionLevel) {
  if (versionLevel === 'major') {
    return {
      major: parsed.major + 1,
      minor: 0,
      patch: 0,
    };
  }

  if (versionLevel === 'minor') {
    return {
      major: parsed.major,
      minor: parsed.minor + 1,
      patch: 0,
    };
  }

  return {
    major: parsed.major,
    minor: parsed.minor,
    patch: parsed.patch + 1,
  };
}

function assertNotDowngrade(currentChannel, targetChannel) {
  const currentIndex = prereleaseChannels.indexOf(currentChannel);
  const targetIndex = prereleaseChannels.indexOf(targetChannel);

  if (targetIndex < currentIndex) {
    console.error(`Cannot downgrade release channel from ${currentChannel} to ${targetChannel}.`);
    process.exit(1);
  }
}

/**
 * 升级版本前先确认所有版本来源一致，避免用 package.json 的版本覆盖其它文件中的漂移版本。
 */
function assertSameVersion(versions) {
  const uniqueVersions = new Set(Object.values(versions));

  if (uniqueVersions.size !== 1) {
    console.error('Version mismatch:');

    for (const [file, version] of Object.entries(versions)) {
      console.error(`- ${file}: ${version ?? 'missing'}`);
    }

    process.exit(1);
  }

  return [...uniqueVersions][0];
}

/**
 * 解析当前支持的语义化版本格式。
 *
 * 支持正式版 `0.1.0`，以及 `alpha`、`beta`、`rc` 三种预发布通道。
 */
function parseVersion(version) {
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/);

  if (!match) {
    console.error(`Unsupported version format: ${version}`);
    process.exit(1);
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    channel: match[4],
    prereleaseNumber: match[5] ? Number(match[5]) : undefined,
  };
}

async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

function printUsage() {
  console.error(
    `Usage: pnpm version:bump ${channels.join('|')} [--patch|--minor|--major] [--dry-run]`
  );
}
