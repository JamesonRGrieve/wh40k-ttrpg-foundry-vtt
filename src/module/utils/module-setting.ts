/**
 * Read another module's setting as text. Its namespace and keys are not part of this
 * system's typed settings, so the read is widened here, once.
 */
export function moduleSetting(moduleId: string, key: string): string {
    // eslint-disable-next-line no-restricted-syntax -- boundary: ClientSettings#get is typed only for registered namespaces; another module's is not one
    const settings = game.settings as unknown as { get: (namespace: string, key: string) => string | number | boolean };
    return String(settings.get(moduleId, key));
}
