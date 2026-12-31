#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
flavor="${1:-full}"
abi="${ABI:-arm64-v8a}"
variant="${BUILD_TYPE:-debug}"
case "$variant" in debug|release) ;; *) echo "Invalid BUILD_TYPE" >&2; exit 2 ;; esac
suffix="${variant^}"
case "$flavor" in
  remote) task="assembleRemote$suffix" ;;
  full)
    task="assembleFull$suffix"
    if [[ "${SKIP_RUNTIME:-0}" != 1 ]]; then
      if [[ "$(uname -s)" != Linux ]]; then echo "请在 Linux 或 WSL2 的 Linux 文件系统内构建完整版" >&2; exit 2; fi
      for tool in curl node npm python3 sha256sum tar xz zstd; do command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 2; }; done
      node -e 'if(Number(process.versions.node.split(".")[0])<24)throw Error("Install Node.js 24 LTS")'
      bash runtime/build.sh "$abi"
    fi ;;
  *) echo 'Usage: bash build.sh [full|remote]' >&2; exit 2 ;;
esac
bash gradlew --no-daemon ":app:$task" "-Pabi=$abi"
if [[ "$variant" == release ]]; then
  echo "Unsigned APK: $PWD/app/build/outputs/apk/$flavor/release/app-$flavor-release-unsigned.apk"
else
  echo "APK: $PWD/app/build/outputs/apk/$flavor/debug/app-$flavor-debug.apk"
fi
