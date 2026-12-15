/**
 * True when a `renderChatMessageHTML` payload is a chat message document whose flags
 * can be read. The hook hands handlers whatever Foundry or another module passes, and
 * a throw inside one aborts every later handler for that message.
 */
export function isFlaggedMessage(message: ChatMessage): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- boundary: the renderChatMessageHTML hook payload is whatever Foundry or another module passes, not necessarily a ChatMessage
    return typeof message?.getFlag === 'function';
}
