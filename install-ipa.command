#!/bin/bash
# 双击运行：把 IPA 安装到已连接的 iPhone
#
# 默认在项目目录下查找：优先 MusicFree-adhoc.ipa，没有则用 MusicFree-dev.ipa
# 也支持命令行指定目录或 IPA 文件：
#   ./install-ipa.command [目录或 ipa 路径]
#
# 前提：Xcode 已安装；手机已解锁、数据线连接并信任此电脑；设备 UDID 已在描述文件注册列表内。

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
WORK=""
DEV_JSON=""
DEV_LIST=""

cleanup() {
    [[ -n "${WORK:-}" ]] && rm -rf "$WORK"
    [[ -n "${DEV_JSON:-}" ]] && rm -f "$DEV_JSON"
    [[ -n "${DEV_LIST:-}" ]] && rm -f "$DEV_LIST"
}
trap cleanup EXIT

pause() {
    if [[ -t 0 ]]; then
        echo
        read -n 1 -s -r -p "按任意键关闭窗口…"
        echo
    fi
}

fail() {
    echo
    echo "❌ $*" >&2
    pause
    exit 1
}

# 在目录内按优先级找 IPA：MusicFree-adhoc.ipa > MusicFree-dev.ipa > 目录内唯一 .ipa
find_ipa_in_dir() {
    local dir="$1" name f count=0 single=""
    for name in "MusicFree-adhoc.ipa" "MusicFree-dev.ipa"; do
        if [[ -f "$dir/$name" ]]; then
            echo "$dir/$name"
            return 0
        fi
    done
    for f in "$dir"/*.ipa; do
        [[ -f "$f" ]] || continue
        count=$((count + 1))
        single="$f"
    done
    if [[ $count -eq 1 ]]; then
        echo "$single"
        return 0
    fi
    return 1
}

# ---------- 1. 选择 IPA ----------
IPA=""
ARG="${1:-}"
if [[ -n "$ARG" ]]; then
    if [[ -d "$ARG" ]]; then
        IPA="$(find_ipa_in_dir "$ARG" || true)"
        [[ -n "$IPA" ]] || fail "目录中未找到 MusicFree-adhoc.ipa 或 MusicFree-dev.ipa：$ARG"
    elif [[ -f "$ARG" && "$ARG" == *.ipa ]]; then
        IPA="$ARG"
    else
        fail "参数需要是 .ipa 文件或目录：$ARG"
    fi
else
    for dir in "$SCRIPT_DIR/build/adhoc" "$SCRIPT_DIR/ios/build/adhoc" "$SCRIPT_DIR/build" "$SCRIPT_DIR"; do
        IPA="$(find_ipa_in_dir "$dir" || true)"
        [[ -n "$IPA" ]] && break
    done
    [[ -n "$IPA" ]] || fail "未找到 MusicFree-adhoc.ipa 或 MusicFree-dev.ipa（已查找 $SCRIPT_DIR/build/adhoc 等位置）"
fi
echo "📦 IPA: $IPA"

# ---------- 2. 选择设备 ----------
command -v xcrun >/dev/null 2>&1 || fail "未找到 xcrun，请先安装 Xcode"
DEV_JSON="$(mktemp "${TMPDIR:-/tmp}/ipa-devices.XXXXXX.json")"
DEV_LIST="$(mktemp "${TMPDIR:-/tmp}/ipa-devices.XXXXXX.txt")"
xcrun devicectl list devices --json-output "$DEV_JSON" --quiet >/dev/null 2>&1 || fail "获取设备列表失败，请确认 Xcode 可用"

python3 - "$DEV_JSON" "$DEV_LIST" <<'PY'
import json, sys
src, dst = sys.argv[1], sys.argv[2]
try:
    data = json.load(open(src))
except Exception:
    open(dst, 'w').close()
    raise SystemExit(0)
rows = []
for dev in data.get('result', {}).get('devices', []):
    cp = dev.get('connectionProperties', {}) or {}
    dp = dev.get('deviceProperties', {}) or {}
    hp = dev.get('hardwareProperties', {}) or {}
    if cp.get('pairingState') != 'paired':
        continue
    udid = hp.get('udid') or ''
    if not udid:
        continue
    rows.append((dp.get('name') or udid, udid))
with open(dst, 'w') as f:
    for name, udid in rows:
        f.write(f"{udid}\t{name}\n")
PY

DEVS=()
while IFS=$'\t' read -r udid name; do
    [[ -n "${udid:-}" ]] && DEVS+=("$udid"$'\t'"$name")
done < "$DEV_LIST"

if [[ ${#DEVS[@]} -eq 0 ]]; then
    fail "没有找到已配对的 iPhone：请解锁手机并用数据线连接（首次需在手机上点「信任此电脑」）"
elif [[ ${#DEVS[@]} -eq 1 ]]; then
    SEL="${DEVS[0]}"
else
    echo "找到多台设备："
    i=1
    for item in "${DEVS[@]}"; do
        printf "  %d) %s\n" "$i" "${item#*$'\t'}"
        i=$((i + 1))
    done
    read -r -p "请输入要安装的设备序号 [1]: " idx
    idx="${idx:-1}"
    if ! [[ "$idx" =~ ^[0-9]+$ ]] || [[ "$idx" -lt 1 ]] || [[ "$idx" -gt ${#DEVS[@]} ]]; then
        fail "无效的序号：$idx"
    fi
    SEL="${DEVS[$((idx - 1))]}"
fi
TARGET_UDID="${SEL%%$'\t'*}"
TARGET_NAME="${SEL#*$'\t'}"

# ---------- 3. 解包 IPA ----------
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ipa-install.XXXXXX")"
unzip -q "$IPA" -d "$WORK" || fail "解包失败：$IPA 不是有效的 IPA 文件"
APP="$(find "$WORK/Payload" -maxdepth 1 -type d -name "*.app" 2>/dev/null | head -n 1)"
[[ -n "$APP" ]] || fail "IPA 中未找到 Payload/*.app"

# ---------- 4. 安装到手机 ----------
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP/Info.plist" 2>/dev/null || true)"
echo "📱 目标设备: $TARGET_NAME ($TARGET_UDID)"
echo "⬇️  正在安装 ${BUNDLE_ID:+($BUNDLE_ID) }，请保持手机解锁…"

if OUT="$(xcrun devicectl device install app --device "$TARGET_UDID" "$APP" --timeout 180 2>&1)"; then
    echo
    echo "✅ 安装成功：$(basename "$IPA") → $TARGET_NAME"
    if [[ -n "$BUNDLE_ID" ]]; then
        echo "   Bundle ID: $BUNDLE_ID"
    fi
    echo "   若首次打开提示「未受信任的开发者」，请到 iPhone 设置 → 通用 → VPN与设备管理 中信任开发者证书。"
else
    echo "$OUT" | tail -n 15
    fail "安装失败（请确认手机已解锁、数据线连接稳定、设备在描述文件注册列表内）"
fi
pause
