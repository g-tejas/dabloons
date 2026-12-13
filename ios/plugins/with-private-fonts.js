// expo-font's config plugin, given the fonts in assets/fonts/private/: it embeds
// them in the iOS app, when there are any.
// That folder is kept out of git because the fonts in it are paid ones (TX-02,
// for numbers: see Numerals in src/constants/theme.ts); without them the app
// falls back to the system font.
const fs = require('fs');
const path = require('path');
const withFonts = require('expo-font/app.plugin').default;

module.exports = function withPrivateFonts(config) {
  const dir = path.join(__dirname, '..', 'assets', 'fonts', 'private');
  const fonts = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => /\.(otf|ttf)$/i.test(name)).map((name) => path.join(dir, name))
    : [];
  return withFonts(config, fonts.length > 0 ? { ios: { fonts } } : undefined);
};
