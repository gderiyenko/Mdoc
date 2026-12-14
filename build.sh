#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="Mdoc"
BUNDLE_ID="com.mdoc.app"
OUT_APP="${ROOT_DIR}/${APP_NAME}.app"
ELECTRON_APP="${ROOT_DIR}/node_modules/electron/dist/Electron.app"

if [[ ! -d "${ELECTRON_APP}" ]]; then
  echo "Electron binary not found at ${ELECTRON_APP}. Installing dependencies..."
  if command -v bun >/dev/null 2>&1; then
    (cd "${ROOT_DIR}" && bun install)
  elif [[ -x /opt/homebrew/bin/bun ]]; then
    (cd "${ROOT_DIR}" && /opt/homebrew/bin/bun install)
  else
    echo "Error: bun is required to install Electron. Install via: brew install oven-sh/bun/bun" >&2
    exit 1
  fi
fi

APP_VERSION="$(/usr/bin/python3 -c "import json; print(json.load(open('${ROOT_DIR}/package.json'))['version'])" 2>/dev/null || echo "1.0.0")"

echo "Building ${APP_NAME}.app (v${APP_VERSION})..."

rm -rf "${OUT_APP}"
ditto "${ELECTRON_APP}" "${OUT_APP}"

# Rename main executable
mv "${OUT_APP}/Contents/MacOS/Electron" "${OUT_APP}/Contents/MacOS/${APP_NAME}"

# Copy application resources into Contents/Resources/app
APP_RES="${OUT_APP}/Contents/Resources/app"
rm -rf "${OUT_APP}/Contents/Resources/default_app.asar" "${APP_RES}"
mkdir -p "${APP_RES}"
cp "${ROOT_DIR}/package.json" "${APP_RES}/package.json"
cp "${ROOT_DIR}/mdoc.png" "${APP_RES}/mdoc.png"
ditto "${ROOT_DIR}/electron" "${APP_RES}/electron"

# Replace app icon
if [[ -f "${ROOT_DIR}/AppIcon.icns" ]]; then
  rm -f "${OUT_APP}/Contents/Resources/electron.icns"
  cp "${ROOT_DIR}/AppIcon.icns" "${OUT_APP}/Contents/Resources/AppIcon.icns"
fi

# Update Info.plist
PLIST="${OUT_APP}/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName ${APP_NAME}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName ${APP_NAME}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable ${APP_NAME}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier ${BUNDLE_ID}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${APP_VERSION}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${APP_VERSION}" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile AppIcon.icns" "${PLIST}"
/usr/libexec/PlistBuddy -c "Set :LSApplicationCategoryType public.app-category.productivity" "${PLIST}"
/usr/libexec/PlistBuddy -c "Delete :ElectronAsarIntegrity" "${PLIST}" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :LSUIElement" "${PLIST}" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "${PLIST}"

# Ad-hoc code sign the bundle (required on Apple Silicon macOS)
codesign --force --deep --sign - "${OUT_APP}" >/dev/null 2>&1

# Touch bundle so Finder / LaunchServices refreshes icon & metadata
touch "${OUT_APP}"

echo "Built ${OUT_APP}"
