#!/bin/bash
# 双击运行：生成 Ad Hoc 方式签名的 IPA（默认 <Scheme>-adhoc.ipa，输出到项目 build/adhoc）
#
# 通用版：放到任意项目内（推荐任意子目录，脚本会向上查找含 ios/*.xcworkspace 或 ios/*.xcodeproj 的目录）。
# 等价于终端执行：./build-adhoc.sh
# 支持环境变量：EXPORT_METHOD / IPA_NAME / TEAM_ID / OUTPUT_DIR / PROJECT_ROOT / NO_WATCHMAN

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_SCRIPT="${BUILD_SCRIPT:-$SCRIPT_DIR/build-adhoc.sh}"
RESULT_FILE="$(mktemp "${TMPDIR:-/tmp}/ipa-build-result.XXXXXX")"
trap 'rm -f "$RESULT_FILE"' EXIT

pause() {
    if [[ -t 0 ]]; then
        echo
        read -n 1 -s -r -p "按任意键关闭窗口…"
        echo
    fi
}

if [[ ! -f "$BUILD_SCRIPT" ]]; then
    echo "❌ 未找到打包脚本：$BUILD_SCRIPT" >&2
    pause
    exit 1
fi
[[ -x "$BUILD_SCRIPT" ]] || chmod +x "$BUILD_SCRIPT"

# IDE 沙盒环境会注入 NODE_OPTIONS 并限制 Watchman 写 LaunchAgent，导致 Metro 打包卡住；
# 在这种环境下自动切换到 NO_WATCHMAN=1 并清掉注入的钩子，普通终端不受影响。
if [[ "${NO_WATCHMAN:-0}" != "1" && "${NODE_OPTIONS:-}" == *WorkBuddy* ]]; then
    export NO_WATCHMAN=1
    unset NODE_OPTIONS
fi

export IPA_RESULT_FILE="$RESULT_FILE"

echo "🚀 开始生成 Ad Hoc IPA（首次或依赖变化时耗时较长，请耐心等待）…"
echo
cd "$SCRIPT_DIR" || exit 1

RC=0
if "$BUILD_SCRIPT" "$@"; then
    echo
    echo "✅ 打包成功"
else
    RC=$?
    echo
    echo "❌ 打包失败。若是 No Accounts / No signing certificate \"iOS Distribution\" found，"
    echo "   请先在 Xcode → Settings（⌘,）→ Accounts 重新登录对应开发者账号，再双击本脚本重试。"
fi

IPA="$(head -n 1 "$RESULT_FILE" 2>/dev/null || true)"
if [[ $RC -eq 0 && -n "$IPA" && -f "$IPA" ]]; then
    SIZE="$(du -h "$IPA" | cut -f1 | tr -d ' ')"
    echo "📦 IPA: $IPA ($SIZE)"
    if [[ -t 0 ]]; then
        printf "\n是否直接安装到手机？回车立即安装，按 ESC 或其他键跳过："
        KEY=""
        if IFS= read -rsn1 KEY && [[ -z "$KEY" || "$KEY" == $'\n' || "$KEY" == $'\r' ]]; then
            printf "\n"
            "$SCRIPT_DIR/install-ipa.command" "$IPA"
            exit $?
        fi
        printf "\n已跳过安装。\n"
    fi
    exit 0
fi

pause
exit $RC
