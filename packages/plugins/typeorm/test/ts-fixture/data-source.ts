import { DataSource, DefaultNamingStrategy } from "typeorm";

class SnakeCase extends DefaultNamingStrategy {
  override tableName(targetName: string, userSpecifiedName: string | undefined): string {
    return userSpecifiedName ?? `${targetName.toLowerCase()}s`;
  }

  override columnName(propertyName: string, customName: string | undefined): string {
    return customName ?? propertyName.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }
}

export const dataSource = new DataSource({
  type: "postgres",
  namingStrategy: new SnakeCase(),
  cache: true,
});
