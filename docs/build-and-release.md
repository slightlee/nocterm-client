# 构建与发布

本文档说明 Nocterm Client 的本地打包、GitHub Actions 打包、版本升级和发布流程。

## 本地打包

构建 Web 产物：

```bash
pnpm build
```

构建 macOS 桌面包：

```bash
pnpm package:mac
```

构建产物位于：

```text
src-tauri/target/release/bundle/
```

## GitHub Actions 打包

仓库内置 macOS 打包工作流：

```text
.github/workflows/package-macos.yml
```

触发方式：

- 推送 `v*` 标签，例如 `v0.1.0-beta.1`
- 在 GitHub Actions 页面手动执行 `Package macOS`

当前工作流会分别构建 Apple Silicon 和 Intel 产物，并上传到 GitHub Actions Artifacts。

产物命名规则：

```text
Nocterm-<version>-macos-<arch>.dmg
```

示例：

```text
Nocterm-0.1.0-beta.1-macos-arm64.dmg
Nocterm-0.1.0-beta.1-macos-x64.dmg
```

当前产物定位为未签名内测包。正式分发前需要补充 Apple Developer 证书签名和 notarization 流程。

## 发布通道

| 通道     | 版本格式        | 用途           |
| -------- | --------------- | -------------- |
| `alpha`  | `0.1.0-alpha.N` | 内部测试       |
| `beta`   | `0.1.0-beta.N`  | 外部试用       |
| `rc`     | `0.1.0-rc.N`    | 正式发布候选版 |
| `stable` | `0.1.0`         | 正式版         |

发布通道按 `alpha -> beta -> rc -> stable` 正向流转。脚本会阻止从高阶段回退到低阶段。

跨版本周期时，需要由维护者明确选择版本级别：

```bash
pnpm version:bump alpha --patch
pnpm version:bump alpha --minor
pnpm version:bump alpha --major
```

示例：

```text
0.1.0 -> pnpm version:bump alpha --patch -> 0.1.1-alpha.1
0.1.0 -> pnpm version:bump alpha --minor -> 0.2.0-alpha.1
0.1.0 -> pnpm version:bump alpha --major -> 1.0.0-alpha.1
```

未显式指定版本级别时，从正式版再次进入预发布通道会默认进入下一个 patch 版本周期。

## 升级版本号

升级版本号：

```bash
pnpm version:bump beta
```

该命令会同步更新：

- `package.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml`

检查下一个版本号但不写入文件：

```bash
pnpm version:bump beta --dry-run
```

`--dry-run` 只会在终端输出版本变化，不会修改任何文件。建议发布前先用该参数预览版本升级结果。

示例：

```text
0.1.0-beta.1 -> 0.1.0-beta.2
```

执行通用检查：

```bash
pnpm check
```

`pnpm check` 会执行版本一致性校验，确保 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的版本号一致。

## 发布流程

发布示例：

```bash
pnpm version:bump beta
pnpm check
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
git commit -m "chore: 发布 0.1.0-beta.2"
git tag v0.1.0-beta.2
git push
git push origin v0.1.0-beta.2
```

推送 `v*` 标签后，GitHub Actions 会自动构建 macOS DMG。
