#!/usr/bin/env bash
# CrewPort Android adaptation of DSH Go 8d197d8, AGPL-3.0, modified 2026-12-30.
# Pinned Linux userland + the same DSH/DS Bot deployment used by the desktop host.
set -euo pipefail

HERE="$(CDPATH= cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="$HERE/.cache"
WORK="$HERE/.work"
OUT="${RUNTIME_OUT:-$HERE/out}"   # the app build reads runtime/out; RUNTIME_OUT stages a build elsewhere
LOCKS="$HERE/locks"
PY=(python3 -I "$HERE/lib/rtbuild.py")

# ---- pinned inputs (override via environment; pinned hashes then must be updated too) ----
NODE_VERSION="${NODE_VERSION:-24.22.3}"
UBUNTU_VERSION="${UBUNTU_VERSION:-24.04.5}"
PROOT_VERSION="5.1.107.106"
TALLOC_VERSION="2.6.0"
SHMEM_VERSION="0.7"
UBUNTU_EXTRA="${UBUNTU_EXTRA:-tzdata ca-certificates git}"   # extra noble debs (+ dependency closure)
PYTHON_VERSION="${PYTHON_VERSION:-3.12.15}"
PBS_RELEASE="${PBS_RELEASE:-20261021}"    # astral-sh/python-build-standalone release tag
SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-1767225600}"  # 2026-01-01T00:00:00Z, fixed tar mtimes

UBUNTU_MIRROR="https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release"
NODE_MIRROR="https://nodejs.org/dist"
TERMUX_REPO="https://packages.termux.dev/apt/termux-main"
UBUNTU_ARCHIVE_AMD64="https://archive.ubuntu.com/ubuntu"        # InRelease verified with gpgv
UBUNTU_ARCHIVE_ARM64="https://ports.ubuntu.com/ubuntu-ports"
UBUNTU_DEB_FALLBACK="https://launchpad.net/ubuntu/+archive/primary/+files"
PBS_OFFICIAL="https://github.com/astral-sh/python-build-standalone/releases/download"
PBS_MIRROR="https://registry.npmmirror.com/-/binary/python-build-standalone"

# sha256 pins, cross-checked against cdimage.ubuntu.com / nodejs.org / the Termux Packages
# index. Unpinned version overrides still resolve the upstream checksum metadata.
declare -A PIN=(
  [ubuntu-base-24.04.5-base-arm64.tar.gz]=a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2
  [ubuntu-base-24.04.5-base-amd64.tar.gz]=e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86
  [node-v24.22.3-linux-arm64.tar.xz]=6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c
  [node-v24.22.3-linux-x64.tar.xz]=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb
  [proot_5.1.107.106_aarch64.deb]=0ac16044ed235e085e9f18ad834ae96220ef46d60a81449b60a65aa18de7c5fa
  [proot_5.1.107.106_x86_64.deb]=e7d830fac451b3af5de9b86fb1aa593d6b63cd3c31794b794342f80347e60dfc
  [libtalloc_2.6.0_aarch64.deb]=9e1a28ccd53d96cf3f45ee51275f006f642cada4ee551dc38a1a96d4978d753d
  [libtalloc_2.6.0_x86_64.deb]=55769ac31bb6ff4ac4ef3df9e12d4d78a48ac788047d3b45581bdcf577c93fff
  [libandroid-shmem_0.7_aarch64.deb]=0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6
  [libandroid-shmem_0.7_x86_64.deb]=ffa9e4c87467b158b148d0ff92dda796aa038276c2075af3269cdcdb06f25797
  [cpython-3.12.15+20261021-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz]=b4567aa5a11f51b540c4dfd9e082ebf23e554f8ac17b85caa6cea23e83693394
  [cpython-3.12.15+20261021-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz]=6d7521138fd33afddc1ccd08abb007d9a2829e38117c2576f9efdc0ec73ce772
  # GPL-2.0 source of the proot binary (same archive Termux's build recipe pins); used for COPYING.
  [proot-v5.1.107.106.zip]=e2c0731f03a8b8812217dd51a08e3cb88586ce96d461d1fd2789050509403cda
)

log() { printf '\033[1;34m[runtime %s]\033[0m %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { printf '\033[1;31m[runtime] error:\033[0m %s\n' "$*" >&2; exit 1; }
sha256() { sha256sum "$1" | cut -d' ' -f1; }


for tool in curl sha256sum python3 tar xz; do
  command -v "$tool" >/dev/null || die "missing host tool: $tool"
done

RUNTIME_INPUT_STORE_URL="${RUNTIME_INPUT_STORE_URL:-}"  # explicit HTTPS or local file:// CAS directory
case "$RUNTIME_INPUT_STORE_URL" in
  ""|https://*|file:///*) ;;
  *) die "RUNTIME_INPUT_STORE_URL must be an HTTPS or absolute file:// URL" ;;
esac

# fetch URL DEST [expected-sha256] [fallback-url]: verified cache, origin, then retained bytes.
fetch() {
  local url="$1" dest="$2" want="${3:-}"
  mkdir -p "$(dirname "$dest")" || die "cannot create download directory for $dest"
  if [[ -f "$dest" && -n "$want" && "$(sha256 "$dest")" == "$want" ]]; then return 0; fi
  if [[ -f "$dest" && -z "$want" ]]; then return 0; fi
  # Handle transport failure here: callers include command substitutions, where
  # errexit is disabled, and a conditional fetch call would disable it too.
  local candidate fetched=0 retained=""
  if [[ -n "$want" && -n "$RUNTIME_INPUT_STORE_URL" ]]; then
    retained="${RUNTIME_INPUT_STORE_URL%/}/sha256-$want"
  fi
  local mirror=""
  case "$url" in
    https://cdimage.ubuntu.com/*) mirror="${url/https:\/\/cdimage.ubuntu.com/https:\/\/mirrors.tuna.tsinghua.edu.cn\/ubuntu-cdimage}";;
    https://nodejs.org/dist/*) mirror="${url/https:\/\/nodejs.org\/dist/https:\/\/npmmirror.com\/mirrors\/node}";;
    https://ports.ubuntu.com/*) mirror="${url/ports.ubuntu.com/mirrors.tuna.tsinghua.edu.cn}";;
    https://packages.termux.dev/*) mirror="${url/https:\/\/packages.termux.dev\/apt/https:\/\/mirrors.tuna.tsinghua.edu.cn\/termux\/apt}";;
  esac
  for candidate in "$url" "$mirror" "${4:-}" "$retained"; do
    [[ -n "$candidate" ]] || continue
    log "download $candidate"
    if curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 -sS -o "$dest.part" "$candidate"; then
      fetched=1; break
    fi
  done
  if [[ "$fetched" != 1 ]]; then
    rm -f "$dest.part"
    if [[ -n "$want" && -z "$RUNTIME_INPUT_STORE_URL" ]]; then
      log "自留回落不可用：未配置 RUNTIME_INPUT_STORE_URL"
    fi
    die "download failed for $dest"
  fi
  if [[ -n "$want" ]]; then
    local got; got="$(sha256 "$dest.part")" || { rm -f "$dest.part"; die "cannot checksum download $dest"; }
    [[ "$got" == "$want" ]] || { rm -f "$dest.part"; die "sha256 mismatch for $dest: got $got want $want"; }
  fi
  mv "$dest.part" "$dest" || { rm -f "$dest.part"; die "cannot publish download $dest"; }
}

pin_of() {
  local name="$1"
  if [[ -n "${PIN[$name]:-}" ]]; then printf '%s' "${PIN[$name]}"; fi
}

# ---------------------------------------------------------------------------
# inputs
# ---------------------------------------------------------------------------
ubuntu_base() {  # $1 = ubuntu arch; echoes path
  local arch="$1" name="ubuntu-base-${UBUNTU_VERSION}-base-$1.tar.gz"
  local dir="$CACHE/ubuntu/$UBUNTU_VERSION"
  local pin; pin="$(pin_of "$name")"
  if [[ -z "$pin" ]]; then
    fetch "$UBUNTU_MIRROR/SHA256SUMS" "$dir/SHA256SUMS"
    pin="$(awk -v f="$name" '{n=$2; sub(/^\*/,"",n); if (n==f) print $1}' "$dir/SHA256SUMS")"
    [[ -n "$pin" ]] || { rm -f "$dir/SHA256SUMS"; die "$name not listed in SHA256SUMS (stale cache removed, rerun)"; }
  fi
  fetch "$UBUNTU_MIRROR/$name" "$dir/$name" "$pin"
  printf '%s' "$dir/$name"
}

node_dist() {  # $1 = node arch (arm64|x64); echoes path
  local name="node-v${NODE_VERSION}-linux-$1.tar.xz" dir="$CACHE/node/v$NODE_VERSION"
  local pin; pin="$(pin_of "$name")"
  if [[ -z "$pin" ]]; then
    fetch "$NODE_MIRROR/v$NODE_VERSION/SHASUMS256.txt" "$dir/SHASUMS256.txt"
    pin="$(awk -v f="$name" '$2==f {print $1}' "$dir/SHASUMS256.txt")"
    [[ -n "$pin" ]] || die "$name not listed in SHASUMS256.txt"
  fi
  fetch "$NODE_MIRROR/v$NODE_VERSION/$name" "$dir/$name" "$pin"
  printf '%s' "$dir/$name"
}

termux_deb() {  # $1 = package, $2 = version, $3 = termux arch; echoes path
  local pkg="$1" ver="$2" arch="$3" name="$1_$2_$3.deb"
  local dest="$CACHE/termux/$name" pin; pin="$(pin_of "$name")"
  local file
  if [[ -n "$pin" ]]; then
    # Debian pool convention: lib* uses four characters, other names use one.
    local pool="${pkg:0:1}"; [[ "$pkg" != lib* ]] || pool="${pkg:0:4}"
    file="pool/main/$pool/$pkg/$name"
  else
    # Unknown overrides still resolve path + hash from the original Packages index.
    local idx="$CACHE/termux/Packages-$arch"
    fetch "$TERMUX_REPO/dists/stable/main/binary-$arch/Packages" "$idx.new" && mv "$idx.new" "$idx"
    local rec; rec="$(awk -v RS= -v p="$pkg" -v v="$ver" \
      '$0 ~ "(^|\n)Package: " p "\n" && $0 ~ "\nVersion: " v "\n"' "$idx")"
    [[ -n "$rec" ]] || die "Termux index no longer has $pkg $ver for $arch (bump the pin in build-runtime.sh)"
    file="$(sed -n 's/^Filename: //p' <<<"$rec")"; pin="$(sed -n 's/^SHA256: //p' <<<"$rec")"
  fi
  fetch "$TERMUX_REPO/$file" "$dest" "$pin"
  printf '%s' "$dest"
}

# Extra Ubuntu noble packages (tzdata, ca-certificates, git and their dependency closure).
# Chain of trust: InRelease of noble / noble-updates / noble-security verified with gpgv against
# ubuntu-archive-keyring.gpg from the checksum-verified Ubuntu Base tarball -> Packages.xz hash
# -> each .deb hash. The resolved set is pinned in runtime/locks/ubuntu-noble-<arch>.json
# (re-resolve with UPDATE_DEB_LOCK=1).
ubuntu_extra_debs() {  # $1 = ubuntu arch, $2 = verified base tarball; echoes deb paths, one per line
  local arch="$1" base="$2" lock="$LOCKS/ubuntu-noble-$1.json" mirror
  [[ "$arch" == amd64 ]] && mirror="$UBUNTU_ARCHIVE_AMD64" || mirror="$UBUNTU_ARCHIVE_ARM64"
  if [[ ! -f "$lock" || "${UPDATE_DEB_LOCK:-0}" == 1 ]] || \
     ! python3 -I -c 'import json,sys; sys.exit(json.load(open(sys.argv[1]))["want"] != sys.argv[2].split())' "$lock" "$UBUNTU_EXTRA"; then
    command -v gpgv >/dev/null || die "gpgv is required to resolve Ubuntu packages"
    local dir="$CACHE/ubuntu/dists-$arch"; rm -rf "$dir"; mkdir -p "$dir"
    python3 -I - "$base" "$dir/archive-keyring.gpg" <<'PYEOF'
import sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as t:
    for m in t:
        if m.name.lstrip("./") == "usr/share/keyrings/ubuntu-archive-keyring.gpg":
            open(sys.argv[2], "wb").write(t.extractfile(m).read()); break
    else:
        sys.exit("keyring not found in base tarball")
PYEOF
    local -a idx=() ; local suite want
    for suite in noble noble-updates noble-security; do
      fetch "$mirror/dists/$suite/InRelease" "$dir/$suite.InRelease"
      gpgv --keyring "$dir/archive-keyring.gpg" "$dir/$suite.InRelease" 2>/dev/null \
        || die "InRelease signature check failed for $suite"
      want="$(awk -v f="main/binary-$arch/Packages.xz" '/^SHA256:/{s=1;next} /^[A-Za-z]/{s=0} s && $3==f {print $1}' "$dir/$suite.InRelease")"
      [[ -n "$want" ]] || die "no Packages.xz hash for $suite/$arch"
      fetch "$mirror/dists/$suite/main/binary-$arch/Packages.xz" "$dir/$suite.Packages.xz" "$want"
      idx+=(--packages "$dir/$suite.Packages.xz")
    done
    mkdir -p "$LOCKS"
    # shellcheck disable=SC2086
    "${PY[@]}" resolve-debs --base "$base" --arch "$arch" "${idx[@]}" --want $UBUNTU_EXTRA --out "$lock" >&2
  fi
  local name file sum
  # pipefail must carry lock-reader errors to the caller, including after output.
  python3 -I -c 'import json,sys; [print(p["filename"], p["sha256"]) for p in json.load(open(sys.argv[1]))["packages"]]' "$lock" |
  while read -r file sum; do
    name="$(basename "$file")"
    # Superseded versions can leave the mirror; keep the locked bytes and hash.
    fetch "$mirror/$file" "$CACHE/ubuntu/debs/$name" "$sum" "$UBUNTU_DEB_FALLBACK/$name"
    printf '%s\n' "$CACHE/ubuntu/debs/$name"
  done
}

# Relocatable CPython (python-build-standalone, install_only_stripped). Checksums come from the
# checked-in pins, or SHA256SUMS on GitHub for an unpinned version override.
python_dist() {  # $1 = aarch64|x86_64; echoes path
  local name="cpython-${PYTHON_VERSION}+${PBS_RELEASE}-$1-unknown-linux-gnu-install_only_stripped.tar.gz"
  local dir="$CACHE/python/$PBS_RELEASE" pin; pin="$(pin_of "$name")"
  if [[ -z "$pin" ]]; then
    fetch "$PBS_OFFICIAL/$PBS_RELEASE/SHA256SUMS" "$dir/SHA256SUMS"
    pin="$(awk -v f="$name" '$2==f {print $1}' "$dir/SHA256SUMS")"
    [[ -n "$pin" ]] || die "$name not in SHA256SUMS of $PBS_RELEASE"
  fi
  fetch "$PBS_MIRROR/$PBS_RELEASE/$name" "$dir/$name" "$pin" \
    "$PBS_OFFICIAL/$PBS_RELEASE/$name"
  printf '%s' "$dir/$name"
}

# Node used to run npm on the build host (the official x64 build; never the foreign one).
build_abi() {
  local abi="$1" ubuntu_arch node_arch npm_cpu termux_arch elf_name
  case "$abi" in
    arm64-v8a) ubuntu_arch=arm64; node_arch=arm64; npm_cpu=arm64; termux_arch=aarch64; elf_name="ARM aarch64" ;;
    x86_64)    ubuntu_arch=amd64; node_arch=x64;   npm_cpu=x64;   termux_arch=x86_64;  elf_name="x86-64" ;;
    *) die "unknown ABI $abi (use arm64-v8a or x86_64)" ;;
  esac
  log "=== $abi ==="
  local work="$WORK/$abi" out="$OUT/$abi"
  local assets="$out/assets/runtime" jni="$out/jniLibs/$abi"
  mkdir -p "$work"
  rm -rf "$out"; mkdir -p "$assets/licenses" "$jni"

  local base node proot_deb talloc_deb shmem_deb proot_src
  base="$(ubuntu_base "$ubuntu_arch")"
  node="$(node_dist "$node_arch")"
  ubuntu_extra_debs "$ubuntu_arch" "$base" > "$work/extra-debs.txt"   # set -e aborts on any failure inside
  local -a extra_debs=(); mapfile -t extra_debs < "$work/extra-debs.txt"
  [[ ${#extra_debs[@]} -gt 0 ]] || die "Ubuntu package resolution produced nothing"
  local python; python="$(python_dist "$termux_arch")"
  proot_deb="$(termux_deb proot "$PROOT_VERSION" "$termux_arch")"
  talloc_deb="$(termux_deb libtalloc "$TALLOC_VERSION" "$termux_arch")"
  shmem_deb="$(termux_deb libandroid-shmem "$SHMEM_VERSION" "$termux_arch")"
  proot_src="$CACHE/termux/proot-v$PROOT_VERSION.zip"
  fetch "https://github.com/termux/proot/archive/v$PROOT_VERSION.zip" "$proot_src" "$(pin_of "proot-v$PROOT_VERSION.zip")"

  # -- jniLibs: Termux binaries, renamed lib*.so so the package manager extracts them --
  local debx="$work/debs"; rm -rf "$debx"
  local d
  for d in "$proot_deb" "$talloc_deb" "$shmem_deb"; do "${PY[@]}" deb-extract "$d" "$debx"; done
  local tprefix="$debx/data/data/com.termux/files/usr"
  cp "$tprefix/bin/proot"                  "$jni/libproot.so"
  cp "$tprefix/libexec/proot/loader"       "$jni/libproot-loader.so"
  cp "$tprefix/lib/libtalloc.so.$TALLOC_VERSION" "$jni/libtalloc.so"
  cp "$tprefix/lib/libandroid-shmem.so"    "$jni/libandroid-shmem.so"
  local orig_proot orig_talloc
  orig_proot="$(sha256 "$jni/libproot.so")"; orig_talloc="$(sha256 "$jni/libtalloc.so")"
  # APKs can only carry lib*.so, so the DT_NEEDED/SONAME "libtalloc.so.2" becomes "libtalloc.so".
  "${PY[@]}" patch-dynstr "$jni/libproot.so" libtalloc.so.2 libtalloc.so >&2
  "${PY[@]}" patch-dynstr "$jni/libtalloc.so" libtalloc.so.2 libtalloc.so >&2
  chmod 0755 "$jni"/*.so
  "${PY[@]}" elf-info "$jni"/*.so > "$work/jni-elf.json"

  python3 -I - "$jni" "$work/jni-elf.json" "$work/jnilibs.json" <<PYEOF
import hashlib, json, os, sys
jni, elf, out = sys.argv[1:4]
info = json.load(open(elf))
src = {
  "libproot.so": ("proot", "$PROOT_VERSION", "$(basename "$proot_deb")", "usr/bin/proot",
                  "DT_NEEDED libtalloc.so.2 -> libtalloc.so", "$orig_proot"),
  "libproot-loader.so": ("proot", "$PROOT_VERSION", "$(basename "$proot_deb")", "usr/libexec/proot/loader", None, None),
  "libtalloc.so": ("libtalloc", "$TALLOC_VERSION", "$(basename "$talloc_deb")", "usr/lib/libtalloc.so.$TALLOC_VERSION",
                   "DT_SONAME libtalloc.so.2 -> libtalloc.so", "$orig_talloc"),
  "libandroid-shmem.so": ("libandroid-shmem", "$SHMEM_VERSION", "$(basename "$shmem_deb")", "usr/lib/libandroid-shmem.so", None, None),
}
res = {}
for name, (pkg, ver, deb, inner, patch, orig) in src.items():
    path = os.path.join(jni, name)
    e = info[path]
    res[name] = {
        "sha256": hashlib.sha256(open(path, "rb").read()).hexdigest(),
        "bytes": os.path.getsize(path),
        "source": "termux-main %s %s (%s:/data/data/com.termux/files/%s)" % (pkg, ver, deb, inner),
        "patch": patch, "originalSha256": orig,
        "machine": e["machine"], "type": e["type"], "needed": e.get("needed"),
        "soname": e.get("soname"), "minLoadAlign": e["minLoadAlign"],
    }
json.dump(res, open(out, "w"), indent=2)
PYEOF
  # licenses for the native bits
  python3 -I - "$proot_src" "$assets/licenses/proot-COPYING.txt" <<'PYEOF'
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
name = next(n for n in z.namelist() if n.endswith("/COPYING") and n.count("/") == 1)
open(sys.argv[2], "wb").write(z.read(name))
PYEOF
  cp "$debx/data/data/com.termux/files/usr/share/doc/libandroid-shmem/copyright" "$assets/licenses/libandroid-shmem-copyright.txt"
  sed -n '1,/\*\//p' "$tprefix/include/talloc.h" > "$assets/licenses/libtalloc-notice.txt"

  local prefix="$work/dsh-prefix"
  rm -rf "$prefix"; mkdir -p "$prefix"
  cp "$HERE/../engine/"{package.json,package-lock.json,profile.mjs,phone.mjs} "$prefix/"
  cp -R "$HERE/../engine/vendor" "$prefix/"
  npm ci --prefix "$prefix" --cpu="$npm_cpu" --os=linux --libc=glibc --ignore-scripts --no-fund --no-audit
  rm -rf "$prefix/vendor"
  test -d "$prefix/node_modules/@deepseek-ai/node-addon-system-linux-$npm_cpu" || die "missing native addon"
  if [[ "${WITH_CLI:-1}" == 1 ]]; then
    local tools="$prefix/cli"
    mkdir -p "$tools"
    cp "$HERE/cli/"package*.json "$tools/"
    npm ci --prefix "$tools" --cpu="$npm_cpu" --os=linux --libc=glibc --ignore-scripts --no-fund --no-audit
    local claude="$tools/node_modules/@anthropic-ai/claude-code-linux-$npm_cpu/claude"
    local codex="$tools/node_modules/@openai/codex-linux-$npm_cpu/vendor"
    chmod 755 "$claude" "$codex"/*/bin/codex "$tools/node_modules/@openai/codex/bin/codex.js"
    ln -sfn "../@anthropic-ai/claude-code-linux-$npm_cpu/claude" "$tools/node_modules/.bin/claude"
  fi
  local runtime_info='{"runtimeVersion":"crewport-0.1.0","ubuntuVersion":"24.04.5","dshVersion":"0.2.2-rc.5","dsBot":"0.4.15"}'
  local archive="$out/rootfs.tar.gz"
  "${PY[@]}" assemble --abi "$abi" --base "$base" --node "$node" --dsh-prefix "$prefix" \
    --out "$archive" --report "$out/build-report.json" --runtime-info "$runtime_info" \
    --compress gz --gzip-level 3 --epoch "$SOURCE_DATE_EPOCH" --prune-dev-metadata "${extra_debs[@]/#/--deb=}" --python "$python"
  python3 -I - "$out/build-report.json" "$assets" "$abi" "${WITH_CLI:-1}" <<'PYEOF'
import json,sys,os,tarfile
report,assets,abi,cli=sys.argv[1:]
r=json.load(open(report))
archive=os.path.join(os.path.dirname(report),"rootfs.tar.gz")
with tarfile.open(archive,"r:gz") as t:
    names={m.name for m in t}
    for path in ["opt/dsh/phone.mjs","opt/dsh/node_modules/ds-bot/index.js","opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js","opt/node/bin/node"] + (["opt/dsh/cli/node_modules/.bin/claude","opt/dsh/cli/node_modules/.bin/codex"] if cli=="1" else []):
        if path not in names: raise SystemExit("missing "+path)
# Bound Android Gradle plugin peak memory per asset. These are slices of a single gzip stream.
import glob,hashlib
for old in glob.glob(os.path.join(assets,"rootfs*.cpbin")): os.unlink(old)
parts=0
digest=hashlib.sha256()
with open(archive,"rb") as f:
    while True:
        part=f.read(24*1024*1024)
        if not part: break
        with open(os.path.join(assets,"rootfs-%03d.cpbin"%parts),"wb") as out: out.write(part)
        digest.update(part)
        parts+=1
if digest.hexdigest()!=r['archiveSha256']: raise SystemExit("archive verification failed")
json.dump(dict(parts=parts,abi=abi,sha256=r["archiveSha256"],bytes=r["uncompressedBytes"],cli=cli=="1"),open(os.path.join(assets,"engine.json"),"w"))
print("CrewPort runtime ready",abi,r["archiveSha256"])
PYEOF
}
mkdir -p "$CACHE" "$WORK" "$OUT"
build_abi "${1:-arm64-v8a}"
