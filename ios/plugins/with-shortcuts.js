const fs = require('fs');
const path = require('path');
const { IOSConfig, withAppDelegate, withXcodeProject } = require('expo/config-plugins');

// Compile in the app target: Shortcuts can launch it headlessly, with access to
// the same Keychain and sandbox. No extension, shared container or Metro needed.
module.exports = function withShortcuts(config) {
  config = withAppDelegate(config, (mod) => {
    const start = 'ShortcutOutbox.observeActivation()';
    const anchor = 'return super.application(application, didFinishLaunchingWithOptions: launchOptions)';
    const source = mod.modResults.contents;
    if (!source.includes(anchor)) throw new Error('Could not register the Shortcuts outbox');
    if (!source.includes(start)) mod.modResults.contents = source.replace(anchor, `${start}\n    ${anchor}`);
    return mod;
  });
  return withXcodeProject(config, (mod) => {
    const { projectName, platformProjectRoot } = mod.modRequest;
    for (const name of ['SendToDabloons.swift', 'ShortcutOutbox.swift']) {
      const filepath = `${projectName}/${name}`;
      fs.copyFileSync(path.join(__dirname, 'shortcuts', name), path.join(platformProjectRoot, filepath));
      if (!mod.modResults.hasFile(filepath)) {
        IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: projectName, project: mod.modResults });
      }
    }
    return mod;
  });
};
