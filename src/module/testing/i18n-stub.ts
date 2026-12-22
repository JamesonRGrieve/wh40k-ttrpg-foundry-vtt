/** A stand-in for `game.i18n` that shows what was asked for. */
export interface EchoI18n {
    lang: string;
    localize: (key: string) => string;
    format: (key: string, data: Record<string, string>) => string;
}

/** Echo localiser: a format renders `key{param=value,…}` so a test can see what was asked for. */
export function echoI18n(): EchoI18n {
    return {
        lang: 'en',
        localize: (key) => key,
        format: (key, data) =>
            `${key}{${Object.entries(data)
                .map(([k, v]) => `${k}=${v}`)
                .join(',')}}`,
    };
}
