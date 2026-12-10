/**
 * App links («فتح الرابط في التطبيق»): an https link of the site (a shared cart, a product…) opens
 * the installed app directly; without the app the same link opens the website.
 *
 * iOS reads /.well-known/apple-app-site-association (needs APPLE_TEAM_ID), Android reads
 * /.well-known/assetlinks.json (needs ANDROID_CERT_SHA256 = the Play app-signing certificate).
 * The app declares the domain at build time (mobile/app.config.ts, from EXPO_PUBLIC_API_URL).
 * Without those settings the files answer 404 and links simply open the website.
 */

/** Paths that open inside the app (everything else stays on the website). */
export const APP_LINK_PATHS = ['/shared-cart/*', '/product/*', '/look/*', '/store/*', '/orders/*', '/driver'];

export function appleAppSiteAssociation(appId: string, teamId: string) {
  return {
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${appId}`],
          components: APP_LINK_PATHS.map((p) => ({ '/': p })),
        },
      ],
    },
  };
}

export function androidAssetLinks(appId: string, fingerprints: string[]) {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: appId, sha256_cert_fingerprints: fingerprints },
    },
  ];
}
