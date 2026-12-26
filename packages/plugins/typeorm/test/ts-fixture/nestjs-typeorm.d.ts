declare module "@nestjs/typeorm" {
  type InjectDecorator = PropertyDecorator & ParameterDecorator;

  export function InjectDataSource(name?: string): InjectDecorator;
  export function InjectEntityManager(name?: string): InjectDecorator;
}
