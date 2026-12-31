import TS from "typescript";

class TSError extends Error {}

/** SafeQL uses it to read the other files of a project. The playground checks one file. */
export const TSEstree = {
  TSError,
  simpleTraverse: () => {},
  parseAndGenerateServices: () => {
    throw new TSError("The playground checks one file");
  },
};

export { TS };
