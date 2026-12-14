/** Every token an actor's own changes show on: its synthetic token, or every token linked to it in the world. */
export function tokensOf(actor: Actor.Implementation): TokenDocument.Implementation[] {
    if (actor.isToken) return actor.token === null ? [] : [actor.token];
    const tokens: TokenDocument.Implementation[] = [];
    for (const scene of game.scenes) {
        for (const token of scene.tokens) {
            if (token.actorLink && token.actorId === actor.id) tokens.push(token);
        }
    }
    return tokens;
}
