/**
 * @file A connection that drops while the system starts. Foundry reloads the page itself
 * after five seconds offline; a shorter drop only reconnects. The reply to a request in
 * flight at that moment never arrives, so a startup step waiting for it would wait for
 * good, leaving the Event Tracker and the world-time widget missing until a reload.
 */

/** The part of socket.io's connection manager this reads. */
interface ReconnectSource {
    on: (event: 'reconnect', listener: () => void) => object;
    off: (event: 'reconnect', listener: () => void) => object;
}

/**
 * Reload the client if its connection drops and returns before `startup` has finished.
 * Once startup is over, a short drop is Foundry's to handle.
 * @param startup     The startup work.
 * @param connection  The socket's connection manager; absent outside a live client.
 * @param reload      Reloads the client.
 */
export async function reloadOnReconnectDuring(startup: Promise<void>, connection: ReconnectSource | undefined, reload: () => void): Promise<void> {
    connection?.on('reconnect', reload);
    try {
        await startup;
    } finally {
        connection?.off('reconnect', reload);
    }
}
