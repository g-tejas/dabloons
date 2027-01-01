#!/bin/zsh
# Archive a Release build and upload it to TestFlight. Run on the Mac, signed
# in to Xcode with the team's Apple account. The build number is the UTC time,
# so every upload is newer than the last (TestFlight builds expire after 90 days).
set -euo pipefail
cd "$(dirname "$0")/.."
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
build=$(date -u +%Y%m%d%H%M)
out=ios/build/testflight
archive_path="$out/Penny.xcarchive"

npx expo prebuild -p ios
# The app and its widget extension must share the build number: the app's
# Info.plist has it literally, the widget's comes from CURRENT_PROJECT_VERSION.
find ios -name Info.plist -not -path '*/Pods/*' -not -path '*/build/*' | while read -r plist; do
  if /usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" >/dev/null 2>&1; then
    /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build" "$plist"
  fi
done

rm -rf "$out"
archive() {
  xcodebuild -workspace ios/Penny.xcworkspace -scheme Penny -configuration Release \
    -destination generic/platform=iOS -archivePath "$archive_path" \
    -allowProvisioningUpdates CURRENT_PROJECT_VERSION="$build" archive -quiet
}
# The first archive after a fresh prebuild sometimes fails with no error (Expo's
# prebuilt-framework switch scripts); the second goes through.
archive || { echo "Archive failed; trying once more"; archive; }
xcodebuild -exportArchive -archivePath "$archive_path" \
  -exportOptionsPlist scripts/ExportOptions.plist -exportPath "$out/export" -allowProvisioningUpdates
echo "Uploaded build $build"
