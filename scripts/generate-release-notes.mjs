import { writeFile } from 'node:fs/promises';

/**
 * 生成 GitHub Release 说明。
 *
 * GitHub 自动生成的 notes 适合补充变更列表；这里补齐产品下载、安装和版本状态说明，
 * 保证每次发布都有稳定的信息结构。
 */
const [, , tag, outputPath = 'release-notes.md'] = process.argv;

if (!tag) {
  console.error('Usage: node scripts/generate-release-notes.mjs <tag> [output]');
  process.exit(1);
}

const version = tag.replace(/^v/, '');
const releaseChannel = version.match(/-(alpha|beta|rc)(\.|$)/)?.[1] ?? 'stable';
const releaseTypeByChannel = {
  alpha: '内测版本',
  beta: '公测版本',
  rc: '候选发布版本',
  stable: '正式版本',
};
const releaseType = releaseTypeByChannel[releaseChannel];

const notes = `## 版本信息

- 版本号：${version}
- 发布类型：${releaseType}

## 下载

- macOS Apple Silicon：下载 \`Nocterm-${version}-macos-arm64.dmg\`
- macOS Intel：下载 \`Nocterm-${version}-macos-x64.dmg\`

## 安装说明

下载对应架构的 DMG 文件后，将 Nocterm 拖入 Applications 目录。

当前版本未包含 Windows 和 Linux 安装包。

## 自动生成的更新记录

以下内容由 GitHub 根据本次 tag 和历史发布自动生成。
`;

await writeFile(outputPath, notes);
