#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
jar=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/com.github.mwiede/jsch/0.2.24/" -name 'jsch-0.2.24.jar' -print -quit)
test -f "$jar" || { echo 'Build either APK first to populate the Gradle cache' >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
javac -encoding UTF-8 -cp "$jar" -d "$tmp" app/src/main/java/dev/crewport/{Pairing,Tunnel}.java tests/PairProbe.java
timeout 70 node engine/check-pair.mjs "$jar:$tmp"
