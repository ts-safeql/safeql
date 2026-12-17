export class ParseError extends Error {
  readonly position: number | null;

  constructor(message: string, position: number | null) {
    super(message);
    this.name = "ParseError";
    this.position = position;
  }
}

export class GrammarError extends Error {
  readonly location: number;

  constructor(message: string, location: number) {
    super(message);
    this.location = location;
  }
}

export class TokenError extends Error {}
