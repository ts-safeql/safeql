import { findNearestPackageJsonDir } from "../utils/node.utils";
import { workers } from "../workers";
import { createCheckSqlRule } from "./check-sql.rule";

export default {
  "check-sql": createCheckSqlRule({
    checkQueries: workers.check,
    findProjectDir: findNearestPackageJsonDir,
  }),
};
