// @ts-check
/**
 * The desktop host can supply a transport for repository imports, including GitHub
 * downloads from the community catalog. The CLI keeps its native fetch and Git config.
 * No changes to global fetch, the process environment or the user's Git settings.
 * @typedef {{ fetch: typeof fetch, gitEnv: NodeJS.ProcessEnv, gitProxy?: string }} RepositoryNetwork
 */
/** @type {RepositoryNetwork | undefined} */
let current;

/** @param {RepositoryNetwork | undefined} network */
export function setRepositoryNetwork(network) {
  current = network;
}

export function repositoryNetwork() {
  return current;
}
