import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json + what depends on the build's environment (EAS env variables):
 *
 * - App links: when EXPO_PUBLIC_API_URL is an https address (production / preview builds), the
 *   site's links — shared carts, products, looks, stores, orders — open the installed app
 *   (iOS associatedDomains, Android verified intent filters). Without the app they open the site.
 *   The server proves the link with /.well-known/apple-app-site-association (APPLE_TEAM_ID) and
 *   /.well-known/assetlinks.json (ANDROID_CERT_SHA256) — see api/src/lib/app-links.ts.
 * - Push notifications need the EAS project id (`eas init` writes it into app.json, or set
 *   EAS_PROJECT_ID); without it the app simply does not register for push.
 */
function httpsHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.host : null;
  } catch {
    return null;
  }
}

const APP_LINK_PREFIXES = ['/shared-cart', '/product', '/look', '/store', '/orders', '/driver'];

export default ({ config }: ConfigContext): ExpoConfig => {
  const host = httpsHost(process.env.EXPO_PUBLIC_API_URL);
  const projectId = process.env.EAS_PROJECT_ID ?? (config.extra?.eas as { projectId?: string } | undefined)?.projectId;

  return {
    ...config,
    name: config.name ?? 'ستايلو',
    slug: config.slug ?? 'stylo',
    ios: {
      ...config.ios,
      ...(host ? { associatedDomains: [`applinks:${host}`] } : {}),
    },
    android: {
      ...config.android,
      ...(host
        ? {
            intentFilters: [
              {
                action: 'VIEW',
                autoVerify: true,
                data: APP_LINK_PREFIXES.map((pathPrefix) => ({ scheme: 'https', host, pathPrefix })),
                category: ['BROWSABLE', 'DEFAULT'],
              },
            ],
          }
        : {}),
    },
    extra: {
      ...config.extra,
      ...(projectId ? { eas: { ...(config.extra?.eas as object | undefined), projectId } } : {}),
    },
  };
};
