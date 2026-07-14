import { rm } from 'node:fs/promises';

/**
 * 清理 Tauri 打包输出目录。
 *
 * `src-tauri/target/release/bundle` 只包含可重新生成的安装包产物和打包临时文件。
 * 打包前清理该目录可以避免上一次失败残留的 `.app`、`.dmg` 或临时镜像污染下一次构建，
 * 同时保留 Rust release 编译缓存，避免每次打包都全量重编译。
 */
await rm('src-tauri/target/release/bundle', { recursive: true, force: true });
