#!/bin/bash
# 双击运行：把 IPA 安装到已连接的 iPhone
#
# 通用版：放到任意项目内（通常与打包脚本同目录），自动向上查找含 ios/ 工程的项目根，
# 在项目 build/adhoc 等目录中按优先级找包：*-adhoc.ipa（取最新）> *-dev.ipa（取最新）> 目录内唯一 .ipa。
#
# 用法：
#   ./install-ipa.command                 # 自动查找项目内的 IPA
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

# 在目录内按优先级找 IPA：最新 *-adhoc.ipa > 最新 *-dev.ipa > 目录内唯一 .ipa
find_ipa_in_dir() {
    local dir="$1" f best="" count=0 single=""
    [[ -d "$dir" ]] || return 1

    for f in "$dir"/*-adhoc.ipa; do
        [[ -f "$f" ]] || continue
        if [[ -z "$best" || "$f" -nt "$best" ]]; then
            best="$f"
        fi
    done
    if [[ -n "$best" ]]; then
        echo "$best"
        return 0
    fi

    for f in "$dir"/*-dev.ipa; do
        [[ -f "$f" ]] || continue
        if [[ -z "$best" || "$f" -nt "$best" ]]; then
            best="$f"
        fi
    done
    if [[ -n "$best" ]]; then
        echo "$best"
        return 0
    fi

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

PROJECT_ROOT="${PROJECT_ROOT:-}"
if [[ -z "$PROJECT_ROOT" ]]; then
    PROJECT_ROOT="$(find_project_root "$SCRIPT_DIR" || true)"
fi
if [[ -z "$PROJECT_ROOT" ]]; then
    PROJECT_ROOT="$(find_project_root "$PWD" || true)"
fi

# ---------- 1. 选择 IPA ----------
IPA=""
ARG="${1:-}"
if [[ -n "$ARG" ]]; then
    if [[ -d "$ARG" ]]; then
        IPA="$(find_ipa_in_dir "$ARG" || true)"
        [[ -n "$IPA" ]] || fail "目录中未找到 *-adhoc.ipa 或 *-dev.ipa：$ARG"
    elif [[ -f "$ARG" && "$ARG" == *.ipa ]]; then
        IPA="$ARG"
    else
        fail "参数需要是 .ipa 文件或目录：$ARG"
    fi
else
    SEARCH_DIRS=()
    if [[ -n "$PROJECT_ROOT" ]]; then
        SEARCH_DIRS+=("$PROJECT_ROOT/build/adhoc" "$PROJECT_ROOT/ios/build/adhoc" "$PROJECT_ROOT/build" "$PROJECT_ROOT")
    fi
    SEARCH_DIRS+=("$SCRIPT_DIR/build/adhoc" "$SCRIPT_DIR/build" "$SCRIPT_DIR")
    for dir in "${SEARCH_DIRS[@]}"; do
        IPA="$(find_ipa_in_dir "$dir" || true)"
        [[ -n "$IPA" ]] && break
    done
    if [[ -z "$IPA" ]]; then
        if [[ -n "$PROJECT_ROOT" ]]; then
            fail "未找到 *-adhoc.ipa 或 *-dev.ipa（已查找 $PROJECT_ROOT/build/adhoc 等位置）"
        else
            fail "未找到 iOS 项目或 IPA：请把脚本放在项目内，或用 ./install-ipa.command [目录或 ipa 路径] 指定"
        fi
    fi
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
