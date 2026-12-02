const fs = require('fs');
const path = require('path');

/**
 * Dynamic Expo config layered over app.json.
 * Keeps app.json as the static source of truth for version bumps while loading
 * google-services.json from the GOOGLE_SERVICES_JSON file env var (EAS Secret
 * or local path outside OneDrive) instead of hardcoding a synced repo path.
 */
module.exports = ({ config }) => {
  const envGoogleServices = process.env.GOOGLE_SERVICES_JSON?.trim();
  const localFallback = path.resolve(__dirname, 'google-services.json');
  const googleServicesFile =
    envGoogleServices || (fs.existsSync(localFallback) ? './google-services.json' : undefined);

  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};
