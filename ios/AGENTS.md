# Mobile-specific agent rules

- Follow the repository-level `AGENTS.md` first.
- This app is on Expo SDK 57. Read the exact versioned documentation at <https://docs.expo.dev/versions/v57.0.0/> before relying on Expo API details.
- Use an Expo development build, not Expo Go, because this app depends on custom native modules.
- Treat `ios/` as generated CNG output and keep durable changes in Expo configuration, packages, or config plugins.
- For visible mobile changes, follow the repository-level Argent inspect-interact-verify workflow and read the applicable `.agents/skills/argent-*/SKILL.md` first. Never choose tap coordinates from screenshots.
- Use Xcode MCP for builds, compiler/native diagnostics, XCTest, and LLDB. Argent is the preferred runtime React Native inspection and simulator-QA layer, not a replacement for Xcode.
