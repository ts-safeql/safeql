declare module "@nestjs/typeorm" {
  type InjectDecorator = PropertyDecorator & ParameterDecorator;

  export function InjectDataSource(name?: string): InjectDecorator;
  export function InjectEntityManager(name?: string): InjectDecorator;
  export function InjectRepository(entity: unknown, name?: string): InjectDecorator;
}
