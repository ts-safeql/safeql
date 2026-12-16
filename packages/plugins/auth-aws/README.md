# @ts-safeql/plugin-auth-aws

A SafeQL plugin that connects to an AWS RDS database with IAM authentication. It creates a short-lived IAM token and connects over SSL.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-auth-aws
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import awsIamAuth from "@ts-safeql/plugin-auth-aws";

export default [
  safeql.configs.connections({
    plugins: [
      awsIamAuth({
        databaseHost: "<instance>.<id>.<region>.rds.amazonaws.com",
        databaseUser: "iam_user",
        databaseName: "mydb",
        awsRegion: "eu-west-1",
      }),
    ],
    targets: [{ tag: "sql" }],
  }),
];
```

The RDS instance needs IAM authentication turned on, and the user needs the `rds_iam` role.

Read the docs at https://safeql.dev/plugins/auth-aws.html.
