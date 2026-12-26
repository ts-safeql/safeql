declare module "@nestjs/common" {
  export function Inject(token: unknown): PropertyDecorator & ParameterDecorator;
}
