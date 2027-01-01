const { withEntitlementsPlist, withXcodeProject } = require('expo/config-plugins');

// Expo defaults the extension's visible name to its internal target name.
// Register before expo-widgets so its target exists when this mod runs.
const withWidgetDisplayName = (config) => withXcodeProject(config, (mod) => {
  mod.modResults.updateBuildProperty('INFOPLIST_KEY_CFBundleDisplayName', JSON.stringify(config.name), undefined, 'ExpoWidgetsTarget');
  return mod;
});

// Keep development independent of production's APNs topic and shared containers.
const extensions = new Set(['expo-widgets', 'expo-share-intent']);
const withoutPush = (config) => withEntitlementsPlist(config, (mod) => {
  delete mod.modResults['aps-environment'];
  return mod;
});

// Opt in only for the separate development client. A normal prebuild is production.
module.exports = ({ config }) => {
  if (process.env.DABLOONS_DEV !== '1') return { ...config, plugins: [withWidgetDisplayName, ...config.plugins] };

  const defaultLaunchURL = process.env.DABLOONS_METRO_URL;
  const infoPlist = config.ios.infoPlist;
  const transport = infoPlist.NSAppTransportSecurity;
  const name = `${config.name} Dev`;
  return {
    ...config,
    name,
    slug: `${config.slug}-dev`,
    scheme: `${config.scheme}-dev`,
    ios: {
      ...config.ios,
      bundleIdentifier: `${config.ios.bundleIdentifier}.dev`,
      infoPlist: {
        ...infoPlist,
        NSAppTransportSecurity: {
          ...transport,
          ...(defaultLaunchURL?.startsWith('http://') && {
            NSExceptionDomains: { [new URL(defaultLaunchURL).hostname]: { NSExceptionAllowsInsecureHTTPLoads: true } },
          }),
        },
      },
    },
    plugins: [
      withoutPush,
      ...config.plugins.filter((plugin) => !extensions.has(Array.isArray(plugin) ? plugin[0] : plugin)),
      ['expo-dev-client', { launchMode: 'most-recent', ...(defaultLaunchURL && { defaultLaunchURL }) }],
    ],
  };
};
