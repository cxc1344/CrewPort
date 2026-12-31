# 栖港 CrewPort

Android 开发预览 0.1.0 · 本机运行团队，或连接自己的电脑

**推荐构建 full**。同一个 APK 能切换本机和电脑。手机有自己的工作区，电脑连接会打开电脑上的那支团队。两个引擎各自保存配置、文件、记忆和会话，不会自动同步。中文使用说明和复测步骤在 [docs/使用与验证.md](docs/使用与验证.md)。

<p><img src="docs/start.png" width="29%" alt="本机启动页"> <img src="docs/chat.png" width="29%" alt="测试对话"> <img src="docs/usage-example.png" width="29%" alt="模拟用量统计"></p>

上图是 Chromium 手机尺寸截图。聊天内容和用量来自本地模拟服务，图里的百分比仅用于验证计算与显示。

## 构建 Android

建议使用 Ubuntu 24.04 或 Windows 的 WSL2 Ubuntu，在 Linux 家目录解压，避免 Windows 挂载目录的软链接和文件权限差异。安装 JDK 21、Node.js 24 LTS（至少 24.9）和 npm，配置 Linux 版 Android SDK 的 ANDROID_HOME、命令行工具及相应许可。建议预留 12 GB 构建空间。完整运行环境和 npm 依赖在构建时下载，首次需要网络。

```bash
sudo apt-get update
sudo apt-get install -y openjdk-21-jdk curl git python3 xz-utils zstd tar gpgv unzip
node --version
npm --version
sdkmanager "platforms;android-35" "build-tools;35.0.0"
cd CrewPort
bash build.sh
```

产物为 `app/build/outputs/apk/full/debug/app-full-debug.apk`。使用 ARM64 手机，Android 9 或更高版本，建议更新系统 WebView。默认打包 Ubuntu、Node、Git、Python、DSH、DS Bot、Codex CLI 和 Claude Code。APK 约 630 至 655 MiB，首次部署解压约 1.72 GiB，手机建议至少留 4 GB。应用数据与运行环境分开。安装新运行环境时需额外空间。

| 目标 | 在工程根目录运行 |
| --- | --- |
| 双模式，默认 ARM64 | `bash build.sh full` |
| 仅连接电脑，约 7 MiB | `bash build.sh remote` |
| 仅修改界面或 Java 后复用已生成的引擎 | `SKIP_RUNTIME=1 bash build.sh full` |
| 手机端不内置两个可选 CLI | `WITH_CLI=0 bash build.sh full` |

轻量版输出在 `app/build/outputs/apk/remote/debug/app-remote-debug.apk`，也可以在 Windows 配好 JDK 和 Android SDK 后运行 `gradlew.bat :app:assembleRemoteDebug`。包名不同，可以与完整版并存。Android Studio 打开根目录后，先在 Build Variants 选择 remoteDebug，或先在 Linux 执行 `bash runtime/build.sh arm64-v8a` 再选 fullDebug。Gradle Wrapper 固定 8.11.1。Debug 签名只用于开发测试。

### 正式签名 GitHub Actions

推送到 main 后会自动构建 full Release APK，也可以在 Actions 手动选择 full 或 remote。构建和签名分为两个独立的任务，正式签名仅在 main 执行，不使用 debug keystore。仓库的 Actions Secrets 需要配置 `CREWPORT_KEYSTORE_B64` 和 `CREWPORT_KEYSTORE_PASSWORD`；密钥、密码不得提交到源码仓库。签名步骤核对固定的发行证书 SHA-256 指纹，不符则构建失败。成功后下载名称带 `release-signed` 的 Artifact，其中包含 APK、签名验证结果及 SHA-256 校验。Unsigned Intermediate 不是可安装的正式产物。工作流不自动发布 Release。

## 连接电脑

电脑安装 Node.js 24 LTS，首次运行需要 npm 下载依赖。Windows 双击 `engine/start.cmd`，Linux 或 macOS 运行 `bash engine/start.sh`。浏览器打开终端显示的 **127.0.0.1 私密地址**。在栖港选择电脑，扫码或手动粘贴配对串。电脑与手机需要在同一互通的局域网或可信 VPN。配对页还可从电脑打开原版工作台。

电脑端使用栖港附带的 DSH 启动器。连接既有的其他配对协议或任意 DSH 地址暂不支持。关闭手机端仅断开连接，电脑进程继续运行。电脑端 Ctrl+C 会结束本次配对服务，下次开启会生成新码。配对码在当前进程生存期内可以重复使用，持有人能访问团队及团队有权操作的文件。请勿截图外发或将端口映射到公网。

## 引擎与账号

- 两端都真实加载 **DeepSeek Harness 0.2.2-rc.5 + DS Bot 0.4.15**。两个官方 npm 发布包位于 `engine/vendor`，与原 registry 发布包 SHA-512 相同。两端共用 `engine/profile.mjs` 及 npm 锁文件。Android 使用改自 DSH Go 的 PRoot 运行环境。
- 在团队底部打开「账号与模型」。可配置 DeepSeek API 或自定义服务，或使用当前引擎中检测到的 Codex 和 Claude Code。电脑模式需要电脑本身装有对应的官方 CLI 并可从 PATH 找到。手机完整版默认随构建包含两个 CLI，手机登录状态与电脑分开。
- 点击会话顶部成员名选择模型。选择常规模型时由 DSH 组织上下文并调用提供商。选择 CLI 路线时由 DS Bot 调用对应官方程序执行，该程序负责账号、请求和自身的缓存。需要可用的账号、网络和服务权限。环境中的 API 密钥或自定义供应商也可能影响计费，请先检查当前官方 CLI 的登录方式。不会把订阅换成通用 API 密钥。
- 会话右上角「用量与缓存」读取真实的 DSH / DS Bot 记录。缓存命中率取决于提供商、模型和输入前缀，没有固定命中保证。应用没有在每次请求时拼入手机时间或额外包装提示词。

## 实现范围

栖港的 Android 前台服务管理本机进程或 SSH 隧道。主界面、团队列表、单聊、群聊、成员编辑、记忆、文件发送、排队与插话、任务状态、账号和用量提供移动布局。顶部「完整工作台」直接加载同一进程的上游 DS Bot Web 客户端，用于审批、定时任务、插件和其他详细设置。该入口仍保留上游产品名和初次隐私选择。桌面系统集成、Electron 专属能力、部分文件预览与下载、系统浏览器自动化、远程推送及原版移动端的全部交互未逐一移植或验证。

已在 Linux 上构建两种 Debug APK，验证签名与运行环境分片，并跑通过真实 DSH 加本地模拟模型的收发、配对和浏览器测试。尚未在 Android 真机启动 PRoot，未做真实订阅授权、付费调用、缓存基准或长期后台保活测试。具体限制与验收步骤见 [使用与验证](docs/使用与验证.md)。

## 源码与许可

项目采用 AGPL-3.0，见 [LICENSE](LICENSE)。上游归属、修改说明与第三方许可见 [来源与修改](docs/来源与修改.md)。这是独立适配工程。请勿将其他组件的名称、标识或许可视为对本工程的背书或再分发授权。
