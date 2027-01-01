import ts from "typescript";

const SETUP_CLASSES = ["DataSource", "EntitySchema"];

/**
 * Keeps the entities, the data source and what they use. A project has its queries in other files,
 * which SafeQL never runs.
 */
export function keepSetup(code: string): string {
  const file = ts.createSourceFile("setup.ts", code, ts.ScriptTarget.ESNext, true);
  const kept = new Set(file.statements.filter(isSetup));

  for (const statement of kept) {
    const names = listNames(statement);
    file.statements
      .filter((each) => listDeclaredNames(each).some((name) => names.has(name)))
      .forEach((each) => kept.add(each));
  }

  return file.statements
    .filter((each) => kept.has(each))
    .map((each) => each.getFullText())
    .join("");
}

function isSetup(statement: ts.Statement): boolean {
  return (
    ts.isImportDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    listVariables(statement).some(({ initializer }) => {
      return (
        initializer &&
        ts.isNewExpression(initializer) &&
        SETUP_CLASSES.includes(initializer.expression.getText())
      );
    })
  );
}

function listDeclaredNames(statement: ts.Statement): string[] {
  if (ts.isFunctionDeclaration(statement) || ts.isEnumDeclaration(statement)) {
    return statement.name ? [statement.name.text] : [];
  }

  return listVariables(statement).flatMap(({ name }) => [...listNames(name)]);
}

function listVariables(statement: ts.Statement): readonly ts.VariableDeclaration[] {
  return ts.isVariableStatement(statement) ? statement.declarationList.declarations : [];
}

function listNames(node: ts.Node): Set<string> {
  const names = new Set<string>();

  const visit = (each: ts.Node) => {
    if (ts.isIdentifier(each)) {
      names.add(each.text);
    }

    ts.forEachChild(each, visit);
  };

  visit(node);
  return names;
}
