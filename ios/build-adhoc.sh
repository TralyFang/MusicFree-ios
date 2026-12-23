#!/usr/bin/env bash
# 生成可安装到「已注册设备」的 Ad Hoc IPA
# 等价于 Xcode 图形界面：Product > Archive > Distribute App > Ad Hoc Distribution > Automatically manage signing
#
# 用法：
#   ./ios/build-adhoc.sh
#   TEAM_ID=W865D2PFWV ./ios/build-adhoc.sh
#   IPA_NAME=MusicFree-20261223.ipa ./ios/build-adhoc.sh
#
# 依赖：本机已登录 Xcode 开发者账号（Team 下有 Apple Distribution 证书与 Ad Hoc 描述文件），
#       目标设备的 UDID 已在 Apple Developer 后台 Registered Devices 中注册。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKSPACE="${WORKSPACE:-$ROOT_DIR/ios/MusicFree.xcworkspace}"
SCHEME="${SCHEME:-MusicFree}"
CONFIGURATION="${CONFIGURATION:-Release}"
TEAM_ID="${TEAM_ID:-W865D2PFWV}"
BUNDLE_ID="${BUNDLE_ID:-com.oyetalk.migrate}"
EXPORT_METHOD="${EXPORT_METHOD:-ad-hoc}"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT_DIR/build/adhoc}"
IPA_NAME="${IPA_NAME:-MusicFree-adhoc.ipa}"
ARCHIVE_PATH="$OUTPUT_DIR/$SCHEME.xcarchive"
EXPORT_DIR="$OUTPUT_DIR/export"
EXPORT_OPTIONS="$OUTPUT_DIR/ExportOptions-AdHoc.plist"

if [[ ! -d "$WORKSPACE" ]]; then
    echo "找不到工作区：$WORKSPACE" >&2
    exit 1
fi

# 受限执行环境（如 IDE 沙盒）下 Watchman 无法写 LaunchAgent，会让 Metro 卡住。
# 设置 NO_WATCHMAN=1 时从 PATH 中剔除 watchman，保留 node 目录，让 Metro 回退到 Node 文件扫描。
if [[ "${NO_WATCHMAN:-0}" == "1" ]]; then
    NODE_DIR="$(dirname "$(command -v node)")"
    export PATH="$NODE_DIR:/usr/bin:/bin:/usr/sbin:/sbin"
fi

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

echo "==> [1/3] 归档 $SCHEME ($CONFIGURATION, Team $TEAM_ID, Bundle $BUNDLE_ID)"
xcodebuild \
    -workspace "$WORKSPACE" \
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
if [[ -z "$EXPORTED_IPA" ]]; then
    echo "导出失败：未在 $EXPORT_DIR 找到 .ipa" >&2
    exit 1
fi
cp "$EXPORTED_IPA" "$OUTPUT_DIR/$IPA_NAME"

echo "==> [3/3] 校验签名与描述文件"
python3 - "$OUTPUT_DIR/$IPA_NAME" <<'PY'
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

echo "完成：$OUTPUT_DIR/$IPA_NAME"
echo "提示：双击项目根目录的 install-ipa.command 即可安装到已连接的 iPhone（优先 adhoc，没有则用 dev）。"
