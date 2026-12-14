import type { CorpusDirectoryHandle } from "./corpus.ts";

type VerifyReport = {
  problems: string[];
};

export function checkCorpus(corpus: CorpusDirectoryHandle): VerifyReport {
  const { problems } = corpus.loadCorpus();

  return {
    problems: [...problems],
  };
}
