/**
 * Labels the share extension "dabloons" in the iOS share sheet.
 *
 * expo-share-intent uses `iosShareExtensionName` both as the label and (minus
 * punctuation) as the Xcode target's name, so "dabloons" would collide with
 * the app's own target and the extension would be skipped. The target is
 * named DabloonsShare in app.json (keep TARGET in step), and this sets the
 * label once the extension's Info.plist is written.
 */
const fs = require('fs');
const path = require('path');

const { withXcodeProject } = require('@expo/config-plugins');
const plist = require('@expo/plist').default;

const TARGET = 'DabloonsShare';

module.exports = function withShareExtensionName(config, label = 'dabloons') {
  // Mods run in reverse order of registration: listed before expo-share-intent
  // in app.json, this runs after its Xcode-project mod has written the files.
  return withXcodeProject(config, (config) => {
    const file = path.join(config.modRequest.platformProjectRoot, TARGET, 'ShareExtension-Info.plist');
    if (!fs.existsSync(file)) throw new Error(`with-share-extension-name: ${file} not found`);
    const info = plist.parse(fs.readFileSync(file, 'utf8'));
    info.CFBundleDisplayName = label;
    fs.writeFileSync(file, plist.build(info));
    return config;
  });
};
