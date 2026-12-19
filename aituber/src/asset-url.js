// Resolve bundled asset references relative to this module, not the hosting origin.
// Keep the authored JSON unchanged so exported layouts remain portable.
export function resolveAvatarAssetUrl(asset, moduleUrl = import.meta.url) {
  const prefix = '/aituber/assets/character/';
  if (typeof asset !== 'string' || !asset.startsWith(prefix) || !/^https?:/.test(moduleUrl)) return asset;
  return new URL('../assets/character/' + asset.slice(prefix.length), moduleUrl).href;
}
