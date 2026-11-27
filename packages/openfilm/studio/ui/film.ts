/**
 * `openfilm/film` as Node loads it (the package's `./film`, for a plugin's tests in the repository): the film library's
 * page side as needs no page, its model (plugins/film/src/model.ts). The page has the name from its import map
 * (workbenches.ts), which gives the whole of it (plugins/film/src/index.ts). A package's exports name only its own
 * files, so this one line is where the name leads into the film library.
 */
export * from '../../../../plugins/film/src/model.ts';
