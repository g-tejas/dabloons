const fs = require('fs');
const path = require('path');

const {
  IOSConfig,
  createRunOncePlugin,
  withAppDelegate,
  withInfoPlist,
  withXcodeProject,
} = require('@expo/config-plugins');

const SCENE_DELEGATE = `internal import Expo

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  // Extension point for config plugins.
}
`;

function withIos27Scenes(config) {
  config = withInfoPlist(config, (modConfig) => {
    modConfig.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return modConfig;
  });

  config = withAppDelegate(config, (modConfig) => {
    if (modConfig.modResults.language !== 'swift') {
      throw new Error('The iOS 27 scene backport expects a Swift AppDelegate.');
    }

    let source = modConfig.modResults.contents;
    const legacyDeclaration = 'class AppDelegate: ExpoAppDelegate {';
    const sceneDeclaration =
      'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {';

    if (source.includes(legacyDeclaration)) {
      source = source.replace(legacyDeclaration, sceneDeclaration);
    } else if (!source.includes(sceneDeclaration)) {
      throw new Error('Could not add ExpoReactNativeFactoryProvider to AppDelegate.');
    }

    const legacyStart = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

`;

    if (source.includes(legacyStart)) {
      source = source.replace(
        legacyStart,
        '    // SceneDelegate creates the window and starts React Native on iOS 27.\n',
      );
    } else if (source.includes('window = UIWindow(frame: UIScreen.main.bounds)')) {
      throw new Error('Could not migrate the legacy React Native window startup.');
    }

    modConfig.modResults.contents = source;
    return modConfig;
  });

  config = withXcodeProject(config, (modConfig) => {
    const projectName = modConfig.modRequest.projectName;
    const relativePath = `${projectName}/SceneDelegate.swift`;
    const absolutePath = path.join(modConfig.modRequest.platformProjectRoot, relativePath);

    fs.writeFileSync(absolutePath, SCENE_DELEGATE);

    if (!modConfig.modResults.hasFile(relativePath)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath: relativePath,
        groupName: projectName,
        project: modConfig.modResults,
      });
    }
    return modConfig;
  });

  return config;
}

module.exports = createRunOncePlugin(withIos27Scenes, 'with-ios-27-scenes', '1.0.0');
