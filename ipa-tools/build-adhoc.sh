#!/usr/bin/env bash
# 通用 iOS IPA 打包脚本（Ad Hoc / Development / 其他导出方式）
#
# 用法：
#   ./build-adhoc.sh [--project <项目根目录>]
#   EXPORT_METHOD=development ./build-adhoc.sh
#   IPA_NAME=MyApp-20261223.ipa ./build-adhoc.sh
#   DRY_RUN=1 ./build-adhoc.sh          # 只打印自动识别到的配置，不真正打包
#
# 脚本会自动定位项目（从脚本所在目录向上找含 ios/*.xcworkspace 或 ios/*.xcodeproj 的目录），
# 也支持用 --project 参数或 PROJECT_ROOT 环境变量显式指定；因此把本目录复制到任意项目内都能用。
#
# 可覆盖的环境变量：
#   PROJECT_ROOT    项目根目录（含 ios/ 目录）
#   WORKSPACE       .xcworkspace 或 .xcodeproj 路径（默认在 <PROJECT_ROOT>/ios 下自动查找，排除 Pods）
#   SCHEME          Scheme 名（默认由 xcodebuild -list 自动取，优先与工程同名，否则第一个）
#   CONFIGURATION   默认 Release
#   TEAM_ID         Development Team（默认从 xcodebuild -showBuildSettings 读取）
#   EXPORT_METHOD   默认 ad-hoc（development 生成 <Scheme>-dev.ipa，ad-hoc 生成 <Scheme>-adhoc.ipa）
#   OUTPUT_DIR      默认 <PROJECT_ROOT>/build/adhoc
#   IPA_NAME        默认 <Scheme>-<adhoc|dev>.ipa
#   NO_WATCHMAN     设为 1 时从 PATH 中剔除 watchman（受限环境 Metro 用）
#   DRY_RUN         设为 1 时只打印识别到的配置后退出
#   IPA_RESULT_FILE 设置后，打包成功会把 IPA 绝对路径写入该文件（供包装脚本读取）
#
# 前提：项目依赖已就绪（node_modules、Pods 已安装），本机 Xcode 已登录对应开发者账号。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() {
    echo "❌ $*" >&2
    exit 1
}

usage() {
    sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

# 目录是否像一个 iOS 项目根（存在非 Pods 的 xcworkspace/xcodeproj）
is_project_root() {
    local root="$1" f base
    [[ -d "$root/ios" ]] || return 1
    for f in "$root/ios"/*.xcworkspace "$root/ios"/*.xcodeproj; do
        [[ -e "$f" ]] || continue
        base="$(basename "$f")"
        [[ "$base" == "Pods.xcworkspace" || "$base" == "Pods.xcodeproj" ]] && continue
        return 0
    done
    return 1
}

# 从给定目录逐级向上查找项目根
find_project_root() {
    local dir="$1"
    [[ -n "$dir" && -d "$dir" ]] || return 1
    dir="$(cd "$dir" && pwd)"
    while [[ -n "$dir" ]]; do
        if is_project_root "$dir"; then
            printf '%s\n' "$dir"
            return 0
        fi
        [[ "$dir" == "/" ]] && break
        dir="$(dirname "$dir")"
    done
    return 1
}

# ---------- 解析参数 ----------
while [[ $# -gt 0 ]]; do
    case "$1" in
        -p|--project)
            [[ $# -ge 2 ]] || die "--project 需要一个目录参数"
            PROJECT_ROOT="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            if [[ -d "$1" && -z "${PROJECT_ROOT:-}" ]]; then
                PROJECT_ROOT="$1"
                shift
            else
                die "无法识别的参数：$1（使用 --help 查看用法）"
            fi
            ;;
    esac
done

# ---------- 1. 定位项目 ----------
if [[ -n "${PROJECT_ROOT:-}" ]]; then
    PROJECT_ROOT="$(cd "$PROJECT_ROOT" 2>/dev/null && pwd)" || die "项目目录不存在：$PROJECT_ROOT"
else
    PROJECT_ROOT="$(find_project_root "$SCRIPT_DIR" || true)"
    if [[ -z "$PROJECT_ROOT" ]]; then
        PROJECT_ROOT="$(find_project_root "$PWD" || true)"
    fi
    [[ -n "$PROJECT_ROOT" ]] || die "未找到 iOS 项目根：请把脚本放在项目内（含 ios/*.xcworkspace 或 ios/*.xcodeproj），或用 --project 指定"
fi
is_project_root "$PROJECT_ROOT" || die "不是有效的 iOS 项目根（需包含 ios/*.xcworkspace 或 ios/*.xcodeproj）：$PROJECT_ROOT"

# ---------- 2. 定位 Xcode 容器（workspace / project） ----------
CONTAINER_TYPE=""
CONTAINER_PATH=""
if [[ -n "${WORKSPACE:-}" ]]; then
    WORKSPACE_PATH="$WORKSPACE"
    case "$WORKSPACE_PATH" in
        /*) ;;
        *)
            if [[ -e "$PROJECT_ROOT/$WORKSPACE_PATH" ]]; then
                WORKSPACE_PATH="$PROJECT_ROOT/$WORKSPACE_PATH"
            elif [[ -e "$SCRIPT_DIR/$WORKSPACE_PATH" ]]; then
                WORKSPACE_PATH="$SCRIPT_DIR/$WORKSPACE_PATH"
            fi
            ;;
    esac
    [[ -e "$WORKSPACE_PATH" ]] || die "找不到 WORKSPACE：$WORKSPACE"
    case "$WORKSPACE_PATH" in
        *.xcworkspace) CONTAINER_TYPE="workspace" ;;
        *.xcodeproj) CONTAINER_TYPE="project" ;;
        *) die "WORKSPACE 需为 .xcworkspace 或 .xcodeproj：$WORKSPACE_PATH" ;;
    esac
    CONTAINER_PATH="$(cd "$(dirname "$WORKSPACE_PATH")" && pwd)/$(basename "$WORKSPACE_PATH")"
else
    for f in "$PROJECT_ROOT/ios"/*.xcworkspace "$PROJECT_ROOT/ios"/*.xcodeproj; do
        [[ -e "$f" ]] || continue
        base="$(basename "$f")"
        [[ "$base" == "Pods.xcworkspace" || "$base" == "Pods.xcodeproj" ]] && continue
        case "$f" in
            *.xcworkspace) CONTAINER_TYPE="workspace" ;;
            *) CONTAINER_TYPE="project" ;;
        esac
        CONTAINER_PATH="$f"
        break
    done
fi
[[ -n "$CONTAINER_PATH" ]] || die "在 $PROJECT_ROOT/ios 下未找到 .xcworkspace 或 .xcodeproj"

CONTAINER_ARGS=()
if [[ "$CONTAINER_TYPE" == "workspace" ]]; then
    CONTAINER_ARGS=(-workspace "$CONTAINER_PATH")
else
    CONTAINER_ARGS=(-project "$CONTAINER_PATH")
fi

# ---------- 3. 自动识别 Scheme ----------
SCHEME="${SCHEME:-}"
if [[ -z "$SCHEME" ]]; then
    LIST_JSON="$(xcodebuild -list -json "${CONTAINER_ARGS[@]}" 2>/dev/null || true)"
    SCHEME="$(printf '%s' "$LIST_JSON" | python3 -c '
import json, sys
raw = sys.stdin.read()
start = raw.find("{")
if start < 0:
    sys.exit(0)
try:
    data, _ = json.JSONDecoder().raw_decode(raw[start:])
except Exception:
    sys.exit(0)
node = data.get("workspace") or data.get("project") or {}
schemes = [s for s in node.get("schemes", []) if s]
if not schemes:
    sys.exit(0)
name = node.get("name", "")
print(name if name in schemes else schemes[0])
' || true)"
    [[ -n "$SCHEME" ]] || die "无法自动识别 Scheme，请设置环境变量 SCHEME 后重试"
fi

# ---------- 4. 读取编译配置 ----------
CONFIGURATION="${CONFIGURATION:-Release}"
TEAM_ID="${TEAM_ID:-}"
APP_BUNDLE_ID=""
SETTINGS_OUT="$(xcodebuild -showBuildSettings "${CONTAINER_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" 2>/dev/null || true)"
if [[ -z "$TEAM_ID" ]]; then
    TEAM_ID="$(printf '%s\n' "$SETTINGS_OUT" | awk -F ' = ' '/^[[:space:]]*DEVELOPMENT_TEAM = /{print $2; exit}' | tr -d ' ')"
fi
APP_BUNDLE_ID="$(printf '%s\n' "$SETTINGS_OUT" | awk -F ' = ' '/^[[:space:]]*PRODUCT_BUNDLE_IDENTIFIER = /{print $2; exit}')"
[[ -n "$TEAM_ID" ]] || die "无法识别 DEVELOPMENT_TEAM，请设置环境变量 TEAM_ID 后重试"

# ---------- 5. 输出位置与命名 ----------
EXPORT_METHOD="${EXPORT_METHOD:-ad-hoc}"
OUTPUT_DIR="${OUTPUT_DIR:-$PROJECT_ROOT/build/adhoc}"
case "$OUTPUT_DIR" in
    /*) ;;
    *) OUTPUT_DIR="$PROJECT_ROOT/$OUTPUT_DIR" ;;
esac
if [[ -z "${IPA_NAME:-}" ]]; then
    case "$EXPORT_METHOD" in
        development) METHOD_TAG="dev" ;;
        ad-hoc) METHOD_TAG="adhoc" ;;
        *) METHOD_TAG="${EXPORT_METHOD//-/}" ;;
    esac
    IPA_NAME="$SCHEME-$METHOD_TAG.ipa"
fi
ARCHIVE_PATH="$OUTPUT_DIR/$SCHEME.xcarchive"
EXPORT_DIR="$OUTPUT_DIR/export"
EXPORT_OPTIONS="$OUTPUT_DIR/ExportOptions.plist"

# ---------- 6. 受限环境：剔除 watchman 让 Metro 回退到 Node 扫描 ----------
if [[ "${NO_WATCHMAN:-0}" == "1" ]]; then
    NODE_BIN="$(command -v node || true)"
    [[ -n "$NODE_BIN" ]] || die "设置了 NO_WATCHMAN=1 但找不到 node"
    export PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin:/usr/sbin:/sbin"
fi

if [[ "${DRY_RUN:-0}" == "1" ]]; then
    echo "PROJECT_ROOT=$PROJECT_ROOT"
    echo "CONTAINER=$CONTAINER_TYPE:$CONTAINER_PATH"
    echo "SCHEME=$SCHEME"
    echo "CONFIGURATION=$CONFIGURATION"
    echo "TEAM_ID=$TEAM_ID"
    echo "BUNDLE_ID=$APP_BUNDLE_ID"
    echo "EXPORT_METHOD=$EXPORT_METHOD"
    echo "OUTPUT_DIR=$OUTPUT_DIR"
    echo "IPA_NAME=$IPA_NAME"
    exit 0
fi

# ---------- 7. 归档并导出 ----------
mkdir -p "$OUTPUT_DIR"
rm -rf "$ARCHIVE_PATH" "$EXPORT_DIR"
mkdir -p "$EXPORT_DIR"

cat > "$EXPORT_OPTIONS" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>destination</key>
    <string>export</string>
    <key>method</key>
    <string>$EXPORT_METHOD</string>
    <key>signingStyle</key>
    <string>automatic</string>
    <key>teamID</key>
    <string>$TEAM_ID</string>
    <key>includeBitcode</key>
    <false/>
    <key>includeSymbols</key>
    <false/>
</dict>
</plist>
PLIST

echo "==> [1/3] 归档 $SCHEME ($CONFIGURATION, Team $TEAM_ID)"
echo "    项目：$PROJECT_ROOT"
echo "    容器：$CONTAINER_TYPE:$CONTAINER_PATH"
xcodebuild \
    "${CONTAINER_ARGS[@]}" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -destination 'generic/platform=iOS' \
    -archivePath "$ARCHIVE_PATH" \
    -allowProvisioningUpdates \
    CODE_SIGN_STYLE=Automatic \
    DEVELOPMENT_TEAM="$TEAM_ID" \
    archive

echo "==> [2/3] 按 $EXPORT_METHOD 方式导出 IPA"
xcodebuild -exportArchive \
    -archivePath "$ARCHIVE_PATH" \
    -exportPath "$EXPORT_DIR" \
    -exportOptionsPlist "$EXPORT_OPTIONS" \
    -allowProvisioningUpdates

EXPORTED_IPA="$(find "$EXPORT_DIR" -maxdepth 1 -name '*.ipa' -print -quit)"
[[ -n "$EXPORTED_IPA" ]] || die "导出失败：未在 $EXPORT_DIR 找到 .ipa"
cp "$EXPORTED_IPA" "$OUTPUT_DIR/$IPA_NAME"
FINAL_IPA="$OUTPUT_DIR/$IPA_NAME"

echo "==> [3/3] 校验签名与描述文件"
python3 - "$FINAL_IPA" <<'PY'
import os, sys, zipfile, subprocess, plistlib, tempfile
ipa = sys.argv[1]
print(f"IPA: {ipa} ({os.path.getsize(ipa) / 1024 / 1024:.1f} MB)")
with zipfile.ZipFile(ipa) as z:
    prov = next((n for n in z.namelist() if n.endswith('embedded.mobileprovision')), None)
    if not prov:
        raise SystemExit("IPA 中缺少 embedded.mobileprovision")
    with tempfile.NamedTemporaryFile(suffix='.mobileprovision', delete=False) as tmp:
        tmp.write(z.read(prov))
        tmp_path = tmp.name
    try:
        data = plistlib.loads(subprocess.check_output(
            ['security', 'cms', '-D', '-i', tmp_path]))
    finally:
        os.unlink(tmp_path)
    ent = data.get('Entitlements', {})
    exp = data.get('ExpirationDate')
    exp_s = exp.strftime('%Y-%m-%d') if hasattr(exp, 'strftime') else str(exp)[:10]
    print(f"Bundle ID: {ent.get('application-identifier', '')}")
    print(f"描述文件: {data.get('Name', '')}")
    print(f"有效期至: {exp_s}")
    print(f"可安装设备数: {len(data.get('ProvisionedDevices', []))}")
    print(f"get-task-allow: {bool(ent.get('get-task-allow'))}（Ad Hoc 应为 False，Development 为 True）")
PY

if [[ -n "${IPA_RESULT_FILE:-}" ]]; then
    printf '%s\n' "$FINAL_IPA" > "$IPA_RESULT_FILE"
fi

echo "完成：$FINAL_IPA"
echo "提示：同目录的 install-ipa.command 可将该 IPA 安装到已连接的 iPhone。"
