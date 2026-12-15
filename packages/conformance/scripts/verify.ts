import { CORPUS_ROOT, CorpusDirectoryHandle } from "../src/corpus.ts";
import { formatCounts, checkCorpus } from "../src/verify.ts";

const report = checkCorpus(new CorpusDirectoryHandle(CORPUS_ROOT));

console.log(formatCounts(report.counts));
for (const problem of report.problems) console.error(`problem: ${problem}`);
process.exitCode = report.problems.length === 0 ? 0 : 1;
