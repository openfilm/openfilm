// @ts-check
/**
 * Listening on this computer: a server of Studio's, of its projects' origin and its plugins' origin, a sign-in's callback,
 * a render's or a look's film served to its browser. On 127.0.0.1 only, at a port a browser opens.
 */

/* the ports browsers refuse to open (the Fetch standard's bad ports, ERR_UNSAFE_PORT) that an OS may hand out */
const BAD_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/**
 * Listen on 127.0.0.1 at `port`; for port 0, at one a browser opens: a port browsers refuse is let go and the OS asked
 * again. The port it listens on.
 * @param {import('node:net').Server} server
 * @param {number} [port]
 * @returns {Promise<number>}
 */
export async function listenLocal(server, port = 0) {
  for (;;) {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(undefined); });
    });
    const got = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
    if (port || !BAD_PORTS.has(got)) return got;
    await new Promise((done) => server.close(() => done(undefined)));
  }
}
